// Результаты анализов в кабинете лаборатории: ключ результатов, отправка, отзыв, повтор. Право включает только владелец отдельным переключателем.
// Файл и его имя шифрует компьютер сотрудника (clinic/result-keys.mjs). Сервер следит за границей филиала, согласием пациента и сроком.
import { tx, HttpError } from '../lib.js';
import { branchScope, clinicAudit } from '../clinic.js';
import { ENTRY } from '../clinic-posts.js';
import { unconfirmed } from '../clinic-book.js';
import { signedBy } from '../crypto.js';
import { sendStored } from '../media.js';
import { notify } from '../notify.js';
import { notDemo } from '../demo.js';
import { ALLOWED_BY, MAX_FILES, MAX_MB, ROW, accountKey, keysText, resultsOn, rowOut } from '../lab-results.js';

const uuid = { type: 'string', format: 'uuid' }, B64 = (min, max) => ({ type: 'string', minLength: min, maxLength: max, pattern: '^[A-Za-z0-9+/]+=*$' }), num = { type: 'integer', minimum: 1, maximum: 1e6 };
const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, required, properties });
const byId = { params: obj({ id: uuid }) }, PUB = B64(88, 88), SIG = B64(88, 88), WRAP = obj({ key: uuid, wrap: B64(100, 40000), sig: SIG }), AT = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$' };
const ENV = { type: 'string', minLength: 100, maxLength: 6000, pattern: '^\\{[A-Za-z0-9+/=":,{}_]+\\}$' }, HASH = B64(44, 44);
const BODY = obj({ id: uuid, appt: uuid, tests: { type: 'array', minItems: 1, maxItems: 30, items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string', maxLength: 300 } } }, v: { const: 1 }, prev: { ...uuid, type: ['string', 'null'] }, n: num, at: AT, hash: HASH, env: ENV, lab: B64(40, 200), sig: SIG });
const REASONS = ['person', 'error', 'other'], limit = (max) => ({ rateLimit: { max, timeWindow: '1 minute' } });
const LIVE_KEY = `(k.revoked_at IS NULL AND EXISTS (SELECT 1 FROM clinic_devices d WHERE d.id = k.device_id AND d.status = 'active'))`;
/** Кому сегодня открыты результаты лаборатории $1. */
const HOLDERS = `SELECT m.id FROM clinic_members m WHERE m.clinic_id = $1 AND m.status = 'active' AND ${ENTRY} AND (m.role = 'owner' OR 'results' = ANY(m.permissions))`;

export default async function (app) {
  const { db } = app;
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_MB * 1024 * 1024 + 64 * 1024 }, (req, body, done) => done(null, body));
  const guard = [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }], open = (extra = {}) => ({ ...extra, preHandler: guard });
  const lab = (req) => req.auth.member.clinic_id;
  const mustOn = async (q) => { if (!(await resultsOn(q))) throw new HttpError(409, 'results_off'); };
  async function myKey(q, req) {
    const k = (await q.query('SELECT id FROM clinic_chat_devices WHERE member_id = $1 AND device_id = $2 AND revoked_at IS NULL', [req.auth.member.id, req.auth.device.id])).rows[0];
    if (!k) throw new HttpError(409, 'chat_no_key');
    return k.id;
  }
  const holders = async (q, req) => (await q.query(`${HOLDERS} ORDER BY m.id`, [lab(req)])).rows.map((r) => r.id);
  const state = async (q, id, lock = '') => (await q.query(`SELECT n, st FROM lab_result_keys WHERE lab_id = $1 ${lock}`, [id])).rows[0];

  // ---- Ключ результатов ----
  app.get('/results/keys', open(), async (req) => {
    const key = await myKey(db, req).catch(() => null), s = await state(db, lab(req));
    const chat = (await db.query('SELECT id FROM clinic_chats WHERE clinic_id = $1 AND a IS NULL', [lab(req)])).rows[0]?.id || (await db.query('INSERT INTO clinic_chats(clinic_id) VALUES($1) ON CONFLICT DO NOTHING RETURNING id', [lab(req)])).rows[0]?.id;
    const wraps = key ? (await db.query('SELECT n, by_key AS by, wrap, sig FROM lab_result_wraps WHERE lab_id = $1 AND key_id = $2 ORDER BY n DESC', [lab(req), key])).rows : [];
    // Место, которому передан действующий ключ, закрыли или заменили: ключ пора сменить.
    const dead = !!s && (await db.query(`SELECT 1 FROM lab_result_wraps w JOIN clinic_chat_devices k ON k.id = w.key_id WHERE w.lab_id = $1 AND w.n = $2 AND NOT ${LIVE_KEY} LIMIT 1`, [lab(req), s.n])).rowCount > 0;
    return { lab: lab(req), chat, st: s?.st || null, chain: (await accountKey(db, lab(req))).chain, roster: await holders(db, req), wraps, dead };
  });
  app.post('/results/keys', open({ config: limit(20), schema: { body: obj({
    st: obj({ n: num, keys: { type: 'array', minItems: 1, maxItems: 1000, items: obj({ n: num, sig: PUB, copy: HASH }) }, members: { type: 'array', minItems: 1, maxItems: 1000, items: uuid }, signer: PUB, proof: SIG }),
    wraps: { type: 'array', minItems: 1, maxItems: 500, items: WRAP } }) } }), async (req) => tx(db, async (q) => {
    await mustOn(q); await q.query('SELECT 1 FROM clinics WHERE user_id = $1 FOR UPDATE', [lab(req)]);
    const { st, wraps } = req.body, was = await state(q, lab(req)), by = await myKey(q, req), all = await holders(q, req);
    // Прежние ключи остаются в списке: ими подписаны уже отправленные файлы.
    // Заново список начинают, только если прежнего ключа не осталось ни на одном действующем компьютере.
    const lost = !!was && !(await q.query(`SELECT 1 FROM lab_result_wraps w JOIN clinic_chat_devices k ON k.id = w.key_id WHERE w.lab_id = $1 AND w.n = $2 AND k.member_id = ANY($3) AND ${LIVE_KEY}`, [lab(req), was.n, all])).rowCount;
    const past = lost && st.keys.length === 1 ? [] : was?.st.keys || [], grown = st.keys.length === past.length + 1 && past.every((k, i) => k.n === st.keys[i].n && k.sig === st.keys[i].sig && k.copy === st.keys[i].copy) && st.keys.at(-1).n === st.n;
    if (st.n !== (was?.n || 0) + 1 || !grown || !st.members.includes(req.auth.member.id) || st.members.some((id) => !all.includes(id))) throw new HttpError(409, 'res_key_old');
    if ((await q.query('SELECT sig_pub FROM e2ee_keys WHERE user_id = $1', [lab(req)])).rows[0]?.sig_pub !== st.signer) throw new HttpError(409, 'res_key_old');
    if (!signedBy(st.signer, keysText(lab(req), st), st.proof)) throw new HttpError(400, 'bad_proof');
    const live = (await q.query(`SELECT k.id FROM clinic_chat_devices k WHERE k.member_id = ANY($1) AND ${LIVE_KEY}`, [st.members])).rows.map((r) => r.id), to = wraps.map((w) => w.key);
    if (!to.includes(by) || to.some((id) => !live.includes(id)) || new Set(to).size !== to.length) throw new HttpError(409, 'res_key_old');
    await q.query('INSERT INTO lab_result_keys(lab_id, n, st) VALUES($1,$2,$3) ON CONFLICT (lab_id) DO UPDATE SET n = EXCLUDED.n, st = EXCLUDED.st, updated_at = now()', [lab(req), st.n, JSON.stringify(st)]);
    await q.query('INSERT INTO lab_result_wraps(lab_id, n, key_id, by_key, wrap, sig) SELECT $1, $2, x.key, $3, x.wrap, x.sig FROM jsonb_to_recordset($4::jsonb) AS x(key uuid, wrap text, sig text)', [lab(req), st.n, by, JSON.stringify(wraps)]);
    return { n: st.n };
  }));
  /** Компьютеры тех, кому выдан действующий ключ, у которых его ещё нет. */
  const gaps = async (q, req) => (await q.query(`SELECT k.id FROM lab_result_keys s JOIN clinic_chat_devices k ON s.st->'members' ? k.member_id::text AND ${LIVE_KEY}
    WHERE s.lab_id = $1 AND k.member_id IN (${HOLDERS}) AND NOT EXISTS (SELECT 1 FROM lab_result_wraps w WHERE w.lab_id = s.lab_id AND w.n = s.n AND w.key_id = k.id) LIMIT 200`, [lab(req)])).rows.map((r) => r.id);
  app.get('/results/gaps', open(), (req) => gaps(db, req));
  app.post('/results/wraps', open({ config: limit(60), schema: { body: obj({ n: num, items: { type: 'array', minItems: 1, maxItems: 200, items: WRAP } }) } }), async (req) => tx(db, async (q) => {
    const by = await myKey(q, req), s = await state(q, lab(req), 'FOR UPDATE'), ok = await gaps(q, req); let done = 0;
    if (s?.n !== req.body.n || !(await q.query('SELECT 1 FROM lab_result_wraps WHERE lab_id = $1 AND n = $2 AND key_id = $3', [lab(req), s.n, by])).rowCount) throw new HttpError(409, 'res_key_old');
    for (const i of req.body.items) if (ok.includes(i.key)) done += (await q.query('INSERT INTO lab_result_wraps(lab_id, n, key_id, by_key, wrap, sig) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [lab(req), s.n, i.key, by, i.wrap, i.sig])).rowCount;
    return { done };
  }));

  // ---- Результаты записи ----
  /** Запись в границах сотрудника. Карточка закрыта по просьбе пациента: результатов нет ни у кого. */
  async function apptOf(q, req, id, lock = '') {
    const a = (await q.query(`SELECT a.*, cp.user_id AS account, cp.closed_at IS NOT NULL AS shut, u.status AS account_status, ${ALLOWED_BY('a.patient_id', 'a.clinic_id')} AS allowed
      FROM appointments a JOIN clinic_patients cp ON cp.id = a.clinic_patient_id LEFT JOIN users u ON u.id = a.patient_id WHERE a.id = $1 AND a.clinic_id = $2 AND a.doctor_id = a.clinic_id ${lock}`, [id, lab(req)])).rows[0], own = branchScope(req);
    if (!a || a.shut || (own && !own.includes(a.branch_id))) throw new HttpError(404, 'appt_not_found');
    return a;
  }
  /** Почему по этой записи отправить нельзя. */
  const whyNot = (a, key) => (!a.patient_id || a.patient_id !== a.account || a.account_status !== 'active' ? 'no_account' : unconfirmed(a) || ['cancelled', 'no_show'].includes(a.status) || +a.starts_at > Date.now() ? 'early' : !a.allowed ? 'no_consent' : !key ? 'res_patient_no_key' : null);
  const list = async (req, id) => (await db.query(`SELECT ${ROW}, r.lk, r.ln, m.full_name AS member FROM lab_results r LEFT JOIN clinic_members m ON m.id = r.member_id WHERE r.appt_id = $1 AND r.lab_id = $2 ORDER BY r.created_at`, [id, lab(req)])).rows;
  app.get('/results/appt/:id', open({ schema: byId }), async (req) => {
    const a = await apptOf(db, req, req.params.id), on = await resultsOn(db), k = a.patient_id ? await accountKey(db, a.patient_id) : { key: null, chain: [] };
    const rows = await list(req, a.id);
    return { on, why: on ? whyNot(a, k.key) : 'results_off', tests: (a.tests || []).map((t) => [t.id, t.name]), patient: a.patient_id ? { id: a.patient_id, ...k } : null,
      left: MAX_FILES - rows.filter((r) => !r.stop).length, results: rows.map((r) => ({ ...rowOut(r), lk: r.lk, ln: r.ln, member: r.member || '' })) };
  });
  const tell = (q, a, title, kind = 'result_ready') => notify(q, app, a.patient_id, { kind, title, body: 'Откройте его в разделе «Мои записи».', open: 'appointments' });
  // Тело: 4 байта длины, описание JSON, затем шифр файла. Одним запросом: файл без описания не остаётся.
  app.post('/results', { onRequest: guard, bodyLimit: MAX_MB * 1024 * 1024 + 64 * 1024, config: limit(30) }, async (req) => {
    const b = req.body, len = Buffer.isBuffer(b) && b.length > 4 ? b.readUInt32BE(0) : 0; let r = null;
    if (len && len <= 32768 && b.length > 4 + len) try { r = JSON.parse(b.subarray(4, 4 + len).toString()); } catch { /* ниже */ }
    if (!r || !req.validateInput(r, BODY)) throw new HttpError(400, 'bad_media');
    const data = b.subarray(4 + len); if (data.length > MAX_MB * 1024 * 1024 + 16) throw new HttpError(400, 'bad_media');
    return tx(db, async (q) => {
      await mustOn(q);
      const a = await apptOf(q, req, r.appt, 'FOR UPDATE OF a'), why = whyNot(a, a.patient_id && (await accountKey(q, a.patient_id)).key), s = await state(q, lab(req));
      if (why) throw new HttpError(409, why);
      await notDemo(q, a.patient_id);
      if (s?.n !== r.n) throw new HttpError(409, 'res_key_old');
      const ours = new Map((a.tests || []).map((t) => [t.id, t.name]));
      if (new Set(r.tests.map(([id]) => id)).size !== r.tests.length || r.tests.some(([id, name]) => ours.get(id) !== name)) throw new HttpError(409, 'changed');
      if ((await q.query('SELECT count(*)::int AS n FROM lab_results WHERE appt_id = $1 AND stop IS NULL', [a.id])).rows[0].n >= MAX_FILES) throw new HttpError(409, 'res_too_many');
      if (r.prev && !(await q.query('SELECT 1 FROM lab_results r WHERE id = $1 AND appt_id = $2 AND stop IS NULL AND NOT EXISTS (SELECT 1 FROM lab_results z WHERE z.prev = r.id)', [r.prev, a.id])).rowCount) throw new HttpError(409, 'changed');
      const done = await q.query(`INSERT INTO lab_results(id, lab_id, lab_name, patient_id, appt_id, branch_id, tests, v, prev, n, at, env, hash, sig, lk, ln, size, data, member_id)
        SELECT $1, $2, u.display_name, $3, $4, $5, $6, 1, $7, $8, $9, $10, $11, $12, $13, $8, $14, $15, $16 FROM users u WHERE u.id = $2 ON CONFLICT (id) DO NOTHING`,
      [r.id, lab(req), a.patient_id, a.id, a.branch_id, JSON.stringify(r.tests), r.prev, r.n, r.at, r.env, r.hash, r.sig, r.lab, data.length, data, req.auth.member.id]);
      if (!done.rowCount) throw new HttpError(409, 'conflict');
      await clinicAudit(q, { req, action: r.prev ? 'result.replace' : 'result.send', target: `№ ${a.number}`, branch: a.branch_id });
      await tell(q, a, r.prev ? 'Лаборатория прислала исправленный результат' : 'Результат готов');
      return { id: r.id };
    });
  });
  async function resultOf(q, req, id) {
    const x = (await q.query('SELECT appt_id FROM lab_results WHERE id = $1 AND lab_id = $2', [id, lab(req)])).rows[0]; if (!x) throw new HttpError(404, 'not_found');
    const a = await apptOf(q, req, x.appt_id), r = (await q.query('SELECT * FROM lab_results WHERE id = $1 FOR UPDATE', [id])).rows[0];
    return { a, r };
  }
  // Пациент создал новый ключ и прежний файл не открывает: тот же файл с ключом, упакованным заново.
  app.post('/results/:id/again', open({ config: limit(30), schema: { ...byId, body: obj({ v: num, n: num, at: AT, env: ENV, sig: SIG }) } }), async (req) => tx(db, async (q) => {
    await mustOn(q); const { a, r } = await resultOf(q, req, req.params.id), b = req.body, why = whyNot(a, (await accountKey(q, r.patient_id)).key);
    if (why) throw new HttpError(409, why);
    if (r.stop || !r.lk) throw new HttpError(409, 'res_closed');
    if (b.v !== r.v + 1) throw new HttpError(409, 'changed');
    if ((await state(q, lab(req)))?.n !== b.n) throw new HttpError(409, 'res_key_old');
    await q.query('UPDATE lab_results SET v = $2, n = $3, at = $4, env = $5, sig = $6, opened_at = NULL, hidden_at = NULL WHERE id = $1', [r.id, b.v, b.n, b.at, b.env, b.sig]);
    await clinicAudit(q, { req, action: 'result.again', target: `№ ${a.number}`, branch: a.branch_id });
    await tell(q, a, 'Результат готов');
    return { ok: true };
  }));
  // Отзыв работает всегда, даже если функцию выключили. Файл стирается сразу, у пациента остаётся подписанная отметка.
  app.post('/results/:id/stop', open({ config: limit(30), schema: { ...byId, body: obj({ reason: { enum: REASONS }, n: num, at: AT, sig: SIG }) } }), async (req) => tx(db, async (q) => {
    const { a, r } = await resultOf(q, req, req.params.id), b = req.body;
    if (r.stop) return { ok: true };
    if ((await state(q, lab(req)))?.n !== b.n) throw new HttpError(409, 'res_key_old');
    await q.query('UPDATE lab_results SET stop = $2, data = NULL, env = NULL, lk = NULL, ln = NULL WHERE id = $1', [r.id, JSON.stringify(b)]);
    await clinicAudit(q, { req, action: 'result.stop', target: `№ ${a.number}`, branch: a.branch_id, after: { reason: b.reason } });
    if (!r.hidden_at) await notify(q, app, r.patient_id, { kind: 'result_stopped', title: 'Лаборатория отозвала результат', body: 'Причина указана в разделе «Мои записи».', open: 'appointments' });
    return { ok: true };
  }));
  app.get('/results/:id/file', open({ schema: byId }), async (req, reply) => {
    const { a, r } = await resultOf(db, req, req.params.id);
    if (!r.lk || !r.data) throw new HttpError(410, 'res_closed');
    await clinicAudit(db, { req, action: 'result.open', target: `№ ${a.number}`, branch: a.branch_id });
    reply.header('content-type', 'application/octet-stream').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").header('cache-control', 'private, no-store');
    return sendStored(db, req, reply, 'lab_results', r.id, { size: r.size, mime: 'application/octet-stream' });
  });
}
