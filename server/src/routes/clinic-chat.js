import { copyBlobIfEnabled, reserveExternalBlob, confirmExternalBlob } from '../blob-storage.js';
import { messengerPartReader } from '../messenger-storage.js';
// Чат сотрудников: общий на всё учреждение и личные. Содержимое шифруют компьютеры сотрудников (clinic/crew-keys.mjs), здесь только шифр и открытые ключи.
// Общий чат видят все, кому открыт вход. Личный видят только двое: ни владельцу, ни HealKap он не открыт.
// Человек видит сообщения под теми ключами, в составе которых он был: новый сотрудник читает с того дня, как пришёл, уволенный не читает ничего.
import { tx, HttpError } from '../lib.js';
import { clinicAudit } from '../clinic.js';
import { ENTRY } from '../clinic-posts.js';
import { newToken } from '../crypto.js';
import { sendStored } from '../media.js';
import { PHOTO_V, photoUrl } from './clinic-photos.js';

const uuid = { type: 'string', format: 'uuid' }, B64 = (min, max) => ({ type: 'string', minLength: min, maxLength: max, pattern: '^[A-Za-z0-9+/]+=*$' });
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const byId = { params: obj({ id: uuid }) }, PUB = B64(88, 88), SIG = B64(88, 88), WRAP = B64(100, 400), num = { type: 'integer', minimum: 1, maximum: 1e6 };
const wrapOf = { type: 'array', minItems: 1, maxItems: 500, items: obj({ key: uuid, wrap: WRAP, sig: SIG }, ['key', 'wrap', 'sig']) };
const MAX_FILE = 25 * 1024 * 1024, PAGE = 100, limit = (max) => ({ rateLimit: { max, timeWindow: '1 minute' } });

/** Кому сегодня открыт вход в кабинет учреждения $1. */
const STAFF = `SELECT m.id FROM clinic_members m WHERE m.clinic_id = $1 AND m.status = 'active' AND ${ENTRY}`;
/** Действующий ключ рабочего места k: его не заменили и само место не закрыли. */
const LIVE_KEY = `(k.revoked_at IS NULL AND EXISTS (SELECT 1 FROM clinic_devices d WHERE d.id = k.device_id AND d.status = 'active'))`;
/** Открыто ли сообщение x сотруднику $2. */
const SEEN = `EXISTS (SELECT 1 FROM clinic_chat_keys e WHERE e.chat_id = x.chat_id AND e.n = x.n AND $2 = ANY(e.members))`;

/** Файлы, которые загрузили, но не отправили, стираются через сутки. */
export const purgeCrewFiles = (db) => db.query(`DELETE FROM clinic_chat_files f WHERE f.created_at < now() - interval '1 day' AND NOT EXISTS (SELECT 1 FROM clinic_chat_messages x WHERE x.file_id = f.id)`);

export default async function (app) {
  const { db } = app;
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_FILE + 1024 }, (req, body, done) => done(null, body));
  const guard = [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }], open = { preHandler: guard };
  const mine = (req) => [req.auth.member.clinic_id, req.auth.member.id];

  /** Чат, в котором этот сотрудник состоит; о чужом не говорим, что он есть. */
  async function chatOf(q, req, id, lock = '') {
    const c = (await q.query(`SELECT * FROM clinic_chats WHERE id = $1 AND clinic_id = $2 AND (a IS NULL OR $3 IN (a, b)) ${lock}`, [id, ...mine(req)])).rows[0];
    if (!c) throw new HttpError(404, 'not_found');
    return c;
  }
  /** Кто в чате сегодня. Личный чат без одного из двоих закрыт для новых сообщений. */
  const people = async (q, c) => (await q.query(`${STAFF} AND ($2::uuid[] IS NULL OR m.id = ANY($2)) ORDER BY m.id`, [c.clinic_id, c.a ? [c.a, c.b] : null])).rows.map((r) => r.id);
  const closed = (c, now) => !!c.a && now.length < 2;
  /** Последний ключ чата. fits: состав с тех пор прежний, и ни одно рабочее место не закрыли. */
  async function lastKey(q, c, now) {
    const e = (await q.query(`SELECT e.n, e.members, NOT EXISTS (SELECT 1 FROM clinic_chat_wraps w JOIN clinic_chat_devices k ON k.id = w.key_id WHERE w.chat_id = e.chat_id AND w.n = e.n AND NOT ${LIVE_KEY}) AS clean
      FROM clinic_chat_keys e WHERE e.chat_id = $1 ORDER BY e.n DESC LIMIT 1`, [c.id])).rows[0];
    return { n: e?.n || 0, fits: !!e && e.clean && e.members.length === now.length && now.every((id) => e.members.includes(id)) };
  }
  /** Ключ этого сотрудника на этом рабочем месте. */
  async function myKey(q, req) {
    const k = (await q.query(`SELECT k.* FROM clinic_chat_devices k WHERE k.member_id = $1 AND k.device_id = $2 AND k.revoked_at IS NULL`, [req.auth.member.id, req.auth.device.id])).rows[0];
    if (!k) throw new HttpError(409, 'chat_no_key');
    return k;
  }
  async function common(clinicId) {
    const find = async () => (await db.query('SELECT id FROM clinic_chats WHERE clinic_id = $1 AND a IS NULL', [clinicId])).rows[0]?.id;
    return (await find()) || (await db.query('INSERT INTO clinic_chats(clinic_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id', [clinicId])).rows[0]?.id || find();
  }
  const MSG = `x.id, x.seq, x.chat_id, x.n, x.member_id, x.key_id, x.enc, x.sig, x.file_id, x.created_at, x.deleted_at IS NOT NULL AS deleted, x.deleted_by`;
  const out = (x) => x && ({ id: x.id, seq: Number(x.seq), n: x.n, by: x.member_id, key: x.key_id, enc: x.enc, sig: x.sig, file: x.file_id, at: x.created_at, ...(x.deleted ? { deleted: x.deleted_by === x.member_id ? 'self' : 'owner' } : {}) });
  const UNREAD = `(SELECT count(*)::int FROM clinic_chat_messages x WHERE x.chat_id = c.id AND x.member_id <> $2 AND x.deleted_at IS NULL AND x.seq > coalesce((SELECT seq FROM clinic_chat_reads r WHERE r.chat_id = c.id AND r.member_id = $2), 0) AND ${SEEN})`;

  // ---- Список ----
  app.get('/chat', open, async (req) => {
    const all = await common(req.auth.member.clinic_id);
    const chats = (await db.query(`SELECT c.id, CASE WHEN c.a = $2 THEN c.b ELSE c.a END AS peer, c.last_at, ${UNREAD} AS unread, l.* FROM clinic_chats c
        LEFT JOIN LATERAL (SELECT ${MSG.replace('x.id,', 'x.id AS mid,')} FROM clinic_chat_messages x WHERE x.chat_id = c.id AND ${SEEN} ORDER BY x.seq DESC LIMIT 1) l ON true
      WHERE c.clinic_id = $1 AND (c.a IS NULL OR $2 IN (c.a, c.b))`, mine(req))).rows;
    const list = (await db.query(`SELECT m.id, m.full_name, m.role, m.post, m.position, ${PHOTO_V('p.updated_at')} AS v, m.id IN (${STAFF}) AS open FROM clinic_members m LEFT JOIN clinic_photos p ON p.member_id = m.id WHERE m.clinic_id = $1
      AND (m.id IN (${STAFF}) OR EXISTS (SELECT 1 FROM clinic_chat_messages x JOIN clinic_chats c ON c.id = x.chat_id WHERE x.member_id = m.id AND (c.a IS NULL OR $2 IN (c.a, c.b))) OR EXISTS (SELECT 1 FROM clinic_chats c WHERE $2 IN (c.a, c.b) AND m.id IN (c.a, c.b)))
      ORDER BY lower(m.full_name), m.id`, mine(req))).rows;
    return { all, chats: chats.map((c) => ({ id: c.id, peer: c.peer, unread: c.unread, last: c.mid ? out({ ...c, id: c.mid }) : null })),
      people: list.map((m) => ({ id: m.id, name: m.full_name, role: m.role, post: m.post, position: m.position, photo: photoUrl(m.id, m.v), open: m.open })) };
  });
  // Для значка в меню: сколько непрочитанных, от кого, и каким рабочим местам не хватает ключей, которые есть у этого.
  app.get('/chat/unread', open, async (req) => {
    const rows = (await db.query(`SELECT c.id, c.a IS NULL AS all, ${UNREAD} AS unread, l.id AS mid, l.full_name FROM clinic_chats c
        LEFT JOIN LATERAL (SELECT x.id, m.full_name FROM clinic_chat_messages x JOIN clinic_members m ON m.id = x.member_id WHERE x.chat_id = c.id AND x.member_id <> $2 AND x.deleted_at IS NULL AND ${SEEN} ORDER BY x.seq DESC LIMIT 1) l ON true
      WHERE c.clinic_id = $1 AND (c.a IS NULL OR $2 IN (c.a, c.b))`, mine(req))).rows.filter((r) => r.unread);
    return { unread: rows.reduce((s, r) => s + r.unread, 0), last: rows.map((r) => ({ id: r.mid, chat: r.id, all: r.all, name: r.full_name })), wait: [...new Set((await gaps(req)).map((g) => g.key))] };
  });
  app.post('/chat/with', { ...open, config: limit(60), schema: { body: obj({ member: uuid }, ['member']) } }, async (req) => {
    const [clinic, me] = mine(req), to = req.body.member;
    if (to === me || !(await db.query(`${STAFF} AND m.id = $2`, [clinic, to])).rowCount) throw new HttpError(404, 'not_found');
    const pair = [me, to].sort();
    return (await db.query('INSERT INTO clinic_chats(clinic_id, a, b) VALUES($1,$2,$3) ON CONFLICT (a, b) WHERE a IS NOT NULL DO UPDATE SET a = EXCLUDED.a RETURNING id', [clinic, ...pair])).rows[0];
  });

  // ---- Ключи рабочих мест ----
  app.get('/chat/device', open, async (req) => {
    const k = await myKey(db, req).catch(() => null);
    return k ? { id: k.id, enc: k.enc_pub, sig: k.sig_pub, unlock: k.unlock } : { unlock: newToken() };
  });
  app.post('/chat/device', { ...open, config: limit(10), schema: { body: obj({ enc: PUB, sig: PUB, self: SIG, unlock: { type: 'string', minLength: 40, maxLength: 100, pattern: '^[\\w-]+$' } }, ['enc', 'sig', 'self', 'unlock']) } }, async (req) => tx(db, async (q) => {
    const at = [req.auth.member.id, req.auth.device.id], b = req.body;
    await q.query('SELECT 1 FROM clinic_members WHERE id = $1 FOR UPDATE', [at[0]]);
    await q.query('UPDATE clinic_chat_devices SET revoked_at = now() WHERE member_id = $1 AND device_id = $2 AND revoked_at IS NULL', at);
    return (await q.query('INSERT INTO clinic_chat_devices(member_id, device_id, enc_pub, sig_pub, self_sig, unlock) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [...at, b.enc, b.sig, b.self, b.unlock])).rows[0];
  }));
  // Коллега подтвердил, что новый компьютер действительно этого человека. Подпись проверяют компьютеры остальных.
  app.post('/chat/vouch', { ...open, config: limit(60), schema: { body: obj({ key: uuid, sig: SIG }, ['key', 'sig']) } }, async (req) => {
    const by = await myKey(db, req);
    const k = (await db.query('SELECT m.full_name FROM clinic_chat_devices k JOIN clinic_members m ON m.id = k.member_id WHERE k.id = $1 AND m.clinic_id = $2', [req.body.key, req.auth.member.clinic_id])).rows[0];
    if (!k) throw new HttpError(404, 'not_found');
    const r = await db.query('INSERT INTO clinic_chat_vouches(key_id, by_key, sig) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [req.body.key, by.id, req.body.sig]);
    if (r.rowCount) await clinicAudit(db, { req, action: 'chat.trust', target: k.full_name });
    return { ok: true };
  });

  // ---- Ключи чата ----
  /** Рабочие места людей из состава, которым ещё не передан ключ, а у этого он есть: передаст любой, кто увидит первым. */
  const gaps = async (req) => (await db.query(`SELECT w.chat_id AS chat, w.n, k.id AS key FROM clinic_chat_devices i JOIN clinic_chat_wraps w ON w.key_id = i.id JOIN clinic_chat_keys e ON e.chat_id = w.chat_id AND e.n = w.n JOIN clinic_chats c ON c.id = e.chat_id
      JOIN clinic_chat_devices k ON k.member_id = ANY(e.members) AND ${LIVE_KEY} JOIN clinic_members m ON m.id = k.member_id AND m.status = 'active' AND ${ENTRY}
    WHERE i.member_id = $1 AND i.device_id = $2 AND i.revoked_at IS NULL AND NOT EXISTS (SELECT 1 FROM clinic_chat_wraps z WHERE z.chat_id = e.chat_id AND z.n = e.n AND z.key_id = k.id) ORDER BY w.chat_id, w.n DESC LIMIT 200`, [req.auth.member.id, req.auth.device.id])).rows;
  app.get('/chat/gaps', open, gaps);
  app.post('/chat/wraps', { ...open, config: limit(120), schema: { body: obj({ items: { type: 'array', minItems: 1, maxItems: 200, items: obj({ chat: uuid, n: num, key: uuid, wrap: WRAP, sig: SIG }, ['chat', 'n', 'key', 'wrap', 'sig']) } }, ['items']) } }, async (req) => {
    const by = await myKey(db, req), ok = new Set((await gaps(req)).map((g) => `${g.chat}|${g.n}|${g.key}`)); let done = 0;
    for (const i of req.body.items) if (ok.has(`${i.chat}|${i.n}|${i.key}`)) done += (await db.query('INSERT INTO clinic_chat_wraps(chat_id, n, key_id, by_key, wrap, sig) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [i.chat, i.n, i.key, by.id, i.wrap, i.sig])).rowCount;
    return { done };
  });
  /** Отметка о ключах чата: сменилась, значит их нужно спросить заново. */
  const revOf = async (q, c, last, key) => (await q.query(`SELECT concat_ws('.', $2::int, $3::bool, (SELECT count(*) FROM clinic_chat_wraps WHERE chat_id = $1 AND key_id = $4), (SELECT count(*) FROM clinic_chat_devices k JOIN clinic_members m ON m.id = k.member_id WHERE m.clinic_id = $5),
      (SELECT count(*) FROM clinic_chat_vouches v JOIN clinic_chat_devices k ON k.id = v.key_id JOIN clinic_members m ON m.id = k.member_id WHERE m.clinic_id = $5)) AS r`, [c.id, last.n, last.fits, key?.id ?? null, c.clinic_id])).rows[0].r;
  app.get('/chat/:id/keys', { ...open, schema: byId }, async (req) => {
    const c = await chatOf(db, req, req.params.id), key = await myKey(db, req), now = await people(db, c), last = await lastKey(db, c, now), rev = await revOf(db, c, last, key), pair = c.a ? [c.a, c.b] : null;
    const keys = (await db.query(`SELECT k.id, k.member_id AS member, k.enc_pub AS enc, k.sig_pub AS sig, k.self_sig AS self, k.created_at AS at, ${LIVE_KEY} AS live FROM clinic_chat_devices k JOIN clinic_members m ON m.id = k.member_id
      WHERE m.clinic_id = $1 AND ($2::uuid[] IS NULL OR m.id = ANY($2)) ORDER BY k.created_at`, [c.clinic_id, pair])).rows;
    const vouches = (await db.query('SELECT key_id AS key, by_key AS by, sig FROM clinic_chat_vouches WHERE key_id = ANY($1) AND by_key = ANY($1)', [keys.map((k) => k.id)])).rows;
    const wraps = (await db.query('SELECT n, by_key AS by, wrap, sig FROM clinic_chat_wraps WHERE chat_id = $1 AND key_id = $2 ORDER BY n', [c.id, key.id])).rows;
    return { rev, n: last.n, fits: last.fits, closed: closed(c, now), pair, members: now, keys, vouches, wraps };
  });
  app.post('/chat/:id/key', { ...open, config: limit(30), schema: { ...byId, body: obj({ n: num, members: { type: 'array', minItems: 1, maxItems: 1000, items: uuid }, wraps: wrapOf }, ['n', 'members', 'wraps']) } }, async (req) => tx(db, async (q) => {
    const c = await chatOf(q, req, req.params.id, 'FOR UPDATE'), by = await myKey(q, req), now = await people(q, c), last = await lastKey(q, c, now), b = req.body;
    if (closed(c, now)) throw new HttpError(409, 'chat_closed');
    const same = b.members.length === now.length && now.every((id) => b.members.includes(id));
    if (b.n !== last.n + 1 || !same) throw new HttpError(409, 'chat_key_old');
    const live = (await q.query(`SELECT k.id FROM clinic_chat_devices k WHERE k.member_id = ANY($1) AND ${LIVE_KEY}`, [now])).rows.map((r) => r.id);
    if (!b.wraps.some((w) => w.key === by.id) || b.wraps.some((w) => !live.includes(w.key)) || new Set(b.wraps.map((w) => w.key)).size !== b.wraps.length) throw new HttpError(409, 'chat_key_old');
    await q.query('INSERT INTO clinic_chat_keys(chat_id, n, members) VALUES($1,$2,$3)', [c.id, b.n, now]);
    await q.query(`INSERT INTO clinic_chat_wraps(chat_id, n, key_id, by_key, wrap, sig) SELECT $1, $2, x.key, $3, x.wrap, x.sig FROM jsonb_to_recordset($4::jsonb) AS x(key uuid, wrap text, sig text)`, [c.id, b.n, by.id, JSON.stringify(b.wraps)]);
    return { n: b.n };
  }));

  // ---- Сообщения ----
  app.get('/chat/:id/messages', { ...open, schema: { ...byId, querystring: obj({ after: { type: 'integer', minimum: 0 }, before: { type: 'integer', minimum: 1 }, sync: { type: 'boolean' } }) } }, async (req) => {
    const c = await chatOf(db, req, req.params.id), key = await myKey(db, req), now = await people(db, c), { after = null, before = null } = req.query;
    const rows = (await db.query(`WITH unread AS (SELECT min(x.seq) AS first FROM clinic_chat_messages x WHERE x.chat_id = $1 AND ${SEEN} AND x.member_id <> $2 AND x.deleted_at IS NULL AND x.seq > coalesce((SELECT seq FROM clinic_chat_reads r WHERE r.chat_id=$1 AND r.member_id=$2), 0)),
      recent AS (SELECT x.seq FROM clinic_chat_messages x WHERE x.chat_id = $1 AND ${SEEN} ORDER BY x.seq DESC OFFSET ${PAGE - 1} LIMIT 1),
      catchup AS (SELECT CASE WHEN $5::boolean AND $3::bigint IS NULL AND $4::bigint IS NULL AND (SELECT seq FROM recent) > (SELECT first FROM unread) THEN (SELECT first FROM unread) END AS first)
      SELECT * FROM (SELECT ${MSG} FROM clinic_chat_messages x WHERE x.chat_id = $1 AND ${SEEN} AND ($3::bigint IS NULL OR x.seq > $3) AND ($4::bigint IS NULL OR x.seq < $4)
      AND ((SELECT first FROM catchup) IS NULL OR x.seq >= (SELECT first FROM catchup))
      ORDER BY CASE WHEN $3::bigint IS NOT NULL OR (SELECT first FROM catchup) IS NOT NULL THEN x.seq END ASC, x.seq DESC LIMIT ${PAGE}) t ORDER BY seq`, [c.id, req.auth.member.id, after, before, !!req.query.sync])).rows;
    // Удалённые за сутки: чтобы они исчезли и там, где чат уже открыт.
    const gone = after === null ? [] : (await db.query(`SELECT ${MSG} FROM clinic_chat_messages x WHERE x.chat_id = $1 AND ${SEEN} AND x.deleted_at > now() - interval '1 day' AND x.seq <= $3`, [c.id, req.auth.member.id, after])).rows;
    const read = c.a && (await db.query('SELECT seq FROM clinic_chat_reads WHERE chat_id = $1 AND member_id <> $2', [c.id, req.auth.member.id])).rows[0];
    return { rev: await revOf(db, c, await lastKey(db, c, now), key), closed: closed(c, now), more: after === null && rows.length === PAGE, read: Number(read?.seq || 0), messages: rows.map(out), gone: gone.map(out) };
  });
  app.post('/chat/:id/messages', { ...open, config: limit(60), schema: { ...byId, body: obj({ id: uuid, n: num, enc: B64(40, 40000), sig: SIG, file: uuid }, ['id', 'n', 'enc', 'sig']) } }, async (req) => tx(db, async (q) => {
    const c = await chatOf(q, req, req.params.id, 'FOR UPDATE'), key = await myKey(q, req), now = await people(q, c), last = await lastKey(q, c, now), b = req.body, me = req.auth.member.id;
    if (closed(c, now)) throw new HttpError(409, 'chat_closed');
    if (!last.fits || b.n !== last.n) throw new HttpError(409, 'chat_key_old');
    if (b.file && !(await q.query('SELECT 1 FROM clinic_chat_files f WHERE f.id = $1 AND f.chat_id = $2 AND f.member_id = $3 AND NOT EXISTS (SELECT 1 FROM clinic_chat_messages x WHERE x.file_id = f.id)', [b.file, c.id, me])).rowCount) throw new HttpError(400, 'bad_media');
    const r = (await q.query(`INSERT INTO clinic_chat_messages AS x (id, chat_id, n, member_id, key_id, enc, sig, file_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING RETURNING ${MSG}`, [b.id, c.id, b.n, me, key.id, b.enc, b.sig, b.file ?? null])).rows[0];
    if (!r) throw new HttpError(409, 'conflict');
    await q.query('UPDATE clinic_chats SET last_at = now() WHERE id = $1', [c.id]);
    return out(r);
  }));
  app.post('/chat/:id/read', { ...open, schema: { ...byId, body: obj({ seq: { type: 'integer', minimum: 1 } }, ['seq']) } }, async (req) => {
    const c = await chatOf(db, req, req.params.id);
    await db.query(`INSERT INTO clinic_chat_reads(chat_id, member_id, seq) SELECT $1, $2, max(x.seq) FROM clinic_chat_messages x WHERE x.chat_id = $1 AND x.seq <= $3 AND ${SEEN} HAVING max(x.seq) IS NOT NULL
      ON CONFLICT (chat_id, member_id) DO UPDATE SET seq = greatest(clinic_chat_reads.seq, EXCLUDED.seq)`, [c.id, req.auth.member.id, req.body.seq]);
    return { ok: true };
  });
  // Удалить у всех: своё в любом чате, владелец в общем чате любое. Шифр и файл стираются сразу.
  app.post('/chat/:id/messages/:mid/delete', { ...open, schema: { params: obj({ id: uuid, mid: uuid }) } }, async (req) => tx(db, async (q) => {
    const c = await chatOf(q, req, req.params.id), me = req.auth.member;
    const x = (await q.query(`SELECT x.*, m.full_name FROM clinic_chat_messages x JOIN clinic_members m ON m.id = x.member_id WHERE x.chat_id = $1 AND x.id = $3 AND ${SEEN} FOR UPDATE OF x`, [c.id, me.id, req.params.mid])).rows[0];
    if (!x) throw new HttpError(404, 'not_found');
    const own = x.member_id === me.id;
    if (!own && (c.a || me.role !== 'owner')) throw new HttpError(403, 'missing_permission');
    if (x.deleted_at) return { ok: true };
    await q.query('UPDATE clinic_chat_messages SET enc = NULL, sig = NULL, file_id = NULL, deleted_at = now(), deleted_by = $2 WHERE id = $1', [x.id, me.id]);
    if (x.file_id) await q.query('DELETE FROM clinic_chat_files WHERE id = $1', [x.file_id]);
    if (!own) await clinicAudit(q, { req, action: 'chat.delete', target: x.full_name });
    return { ok: true };
  }));

  // ---- Файлы: приходят уже зашифрованными ----
  app.post('/chat/:id/files', { onRequest: guard, bodyLimit: MAX_FILE + 1024, config: limit(30), schema: byId }, async (req) => {
    const c = await chatOf(db, req, req.params.id);
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'bad_media');
    if(app.cfg.messengerS3Only){
      const prepared=await reserveExternalBlob(db,app.objectStorage,'clinic_chat_files','messenger',req.body);
      return tx(db,async q=>{
        const current=await chatOf(q,req,c.id);
        await q.query('INSERT INTO clinic_chat_files(id,chat_id,member_id,data,storage_object_id) VALUES($1,$2,$3,NULL,$4)',[prepared.id,current.id,req.auth.member.id,await confirmExternalBlob(q,prepared)]);
        return {id:prepared.id};
      });
    }
    const r=(await db.query('INSERT INTO clinic_chat_files(chat_id, member_id, data) VALUES($1,$2,$3) RETURNING id', [c.id, req.auth.member.id, req.body])).rows[0];
    await copyBlobIfEnabled(app,req,'clinic_chat_files',r.id);
    return r;
  });
  app.get('/chat/file/:id', { ...open, schema: byId }, async (req, reply) => {
    const loadAllowed=async ()=>(await db.query(`SELECT f.storage_object_id,f.data IS NULL AS external_only,CASE WHEN f.data IS NULL THEN o.size_bytes ELSE octet_length(f.data) END AS size FROM clinic_chat_files f JOIN clinic_chat_messages x ON x.file_id=f.id JOIN clinic_chats c ON c.id=x.chat_id LEFT JOIN storage_objects o ON o.id=f.storage_object_id AND o.source_type='clinic_chat_files' AND o.source_id=f.id AND o.class='messenger' AND o.state='verified' WHERE f.id = $3 AND c.clinic_id = $1 AND (c.a IS NULL OR $2 IN (c.a, c.b)) AND ${SEEN}`, [...mine(req), req.params.id])).rows[0];
    const f=await loadAllowed();
    if (!f) throw new HttpError(404, 'not_found');
    reply.header('content-type', 'application/octet-stream').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").header('cache-control', 'private, max-age=3600');
    const reader=await messengerPartReader(db,app.objectStorage,'clinic_chat_files',req.params.id,loadAllowed,f);
    if(f.external_only&&!reader)throw new HttpError(503,'object_storage_unavailable');
    return sendStored(db, req, reply, 'clinic_chat_files', req.params.id, { size: f.size, mime: 'application/octet-stream' },reader);
  });
}
