// Сквозное шифрование переписки (E2EE): открытые ключи, резервная копия ключа и подключение нового устройства.
// Ключ переписки создаёт и хранит телефон. Сервер видит только открытые ключи и зашифрованные данные:
// резервная копия зашифрована кодом восстановления, ключ для нового устройства — временным ключом этого устройства.
import { HttpError } from '../lib.js';

const uuid = { type: 'string', format: 'uuid' };
const B64 = '^[A-Za-z0-9+/=_-]+$';
const pubKey = { type: 'string', minLength: 40, maxLength: 200, pattern: B64 };
const LINK_TTL = "interval '15 minutes'";

// Устройство одной строкой по User-Agent: показывается на подключённом телефоне в вопросе «Открыть переписку на новом устройстве?».
const device = (ua = '') => {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Устройство';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os}, ${br}` : os;
};

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();
  const keyOut = (r) => r ? { encPub: r.enc_pub, sigPub: r.sig_pub, hasBackup: !!r.backup, updatedAt: r.updated_at } : null;

  // Мой ключ на сервере (открытые части) и есть ли резервная копия.
  app.get('/app/e2ee/me', { preHandler: auth() }, async (req) => {
    const r = (await db.query('SELECT * FROM e2ee_keys WHERE user_id = $1', [req.auth.user.id])).rows[0];
    return { userId: req.auth.user.id, key: keyOut(r) };
  });

  // Опубликовать ключ: первый раз или новый ключ (тогда старые сообщения на устройствах без старого ключа не откроются).
  // replace обязателен, если ключ уже есть: случайно перезаписать ключ нельзя. Новый ключ — без старой резервной копии.
  app.put('/app/e2ee/key', {
    preHandler: auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['encPub', 'sigPub'], additionalProperties: false,
      properties: { encPub: pubKey, sigPub: pubKey, replace: { type: 'boolean' } } } },
  }, async (req) => {
    const me = req.auth.user.id, b = req.body;
    const ex = (await db.query('SELECT enc_pub, sig_pub FROM e2ee_keys WHERE user_id = $1', [me])).rows[0];
    if (ex && ex.enc_pub === b.encPub && ex.sig_pub === b.sigPub) return { ok: true, same: true };
    if (ex && !b.replace) throw new HttpError(409, 'key_exists');
    await db.query(`INSERT INTO e2ee_keys(user_id, enc_pub, sig_pub) VALUES($1,$2,$3)
      ON CONFLICT (user_id) DO UPDATE SET enc_pub = EXCLUDED.enc_pub, sig_pub = EXCLUDED.sig_pub, backup = NULL, updated_at = now()`, [me, b.encPub, b.sigPub]);
    return { ok: true };
  });

  // Резервная копия ключа, зашифрованная кодом восстановления (на телефоне). Только для текущего ключа.
  app.put('/app/e2ee/backup', {
    preHandler: auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['encPub', 'backup'], additionalProperties: false,
      properties: { encPub: pubKey, backup: { type: 'string', minLength: 40, maxLength: 8000 } } } },
  }, async (req) => {
    const r = await db.query('UPDATE e2ee_keys SET backup = $3, updated_at = now() WHERE user_id = $1 AND enc_pub = $2', [req.auth.user.id, req.body.encPub, req.body.backup]);
    if (!r.rowCount) throw new HttpError(409, 'key_changed');
    return { ok: true };
  });
  app.get('/app/e2ee/backup', { preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req) => {
    const r = (await db.query('SELECT backup FROM e2ee_keys WHERE user_id = $1', [req.auth.user.id])).rows[0];
    if (!r || !r.backup) throw new HttpError(404, 'no_backup');
    return { backup: r.backup };
  });

  // Открытые ключи собеседника: только того, с кем есть переписка. Ключа ещё нет — key: null.
  app.get('/app/e2ee/keys/:id', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => {
    const me = req.auth.user.id, peer = req.params.id;
    const ok = peer === me || (await db.query(`SELECT 1 FROM chats WHERE (starter_id = $1 AND pro_id = $2) OR (starter_id = $2 AND pro_id = $1)`, [me, peer])).rowCount;
    if (!ok) throw new HttpError(404, 'not_found');
    const r = (await db.query('SELECT * FROM e2ee_keys WHERE user_id = $1', [peer])).rows[0];
    return { key: r ? { encPub: r.enc_pub, sigPub: r.sig_pub, updatedAt: r.updated_at } : null };
  });

  // Новое устройство просит ключ у уже подключённого.
  app.post('/app/e2ee/link', {
    preHandler: auth(), config: { rateLimit: { max: 10, timeWindow: '10 minutes' } },
    schema: { body: { type: 'object', required: ['pub'], additionalProperties: false, properties: { pub: pubKey } } },
  }, async (req) => {
    const me = req.auth.user.id;
    await db.query(`DELETE FROM e2ee_links WHERE user_id = $1 AND created_at < now() - ${LINK_TTL}`, [me]);
    const n = (await db.query('SELECT count(*)::int AS n FROM e2ee_links WHERE user_id = $1', [me])).rows[0].n;
    if (n >= 5) throw new HttpError(429, 'too_many_links');
    const r = await db.query('INSERT INTO e2ee_links(user_id, pub, agent) VALUES($1,$2,$3) RETURNING id', [me, req.body.pub, device(req.headers['user-agent'])]);
    return { id: r.rows[0].id };
  });
  // Ожидающие запросы (их видит подключённое устройство и спрашивает человека).
  app.get('/app/e2ee/link', { preHandler: auth() }, async (req) => {
    const rows = (await db.query(`SELECT id, pub, agent, created_at FROM e2ee_links WHERE user_id = $1 AND box IS NULL AND created_at > now() - ${LINK_TTL} ORDER BY created_at`, [req.auth.user.id])).rows;
    return rows.map((r) => ({ id: r.id, pub: r.pub, device: r.agent, created_at: r.created_at }));
  });
  // Подключённое устройство отвечает: ключ, зашифрованный временным ключом нового устройства.
  app.post('/app/e2ee/link/:id', {
    preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } },
      body: { type: 'object', required: ['box'], additionalProperties: false, properties: { box: { type: 'string', minLength: 40, maxLength: 8000 } } } },
  }, async (req) => {
    const r = await db.query(`UPDATE e2ee_links SET box = $3 WHERE id = $1 AND user_id = $2 AND box IS NULL AND created_at > now() - ${LINK_TTL}`, [req.params.id, req.auth.user.id, req.body.box]);
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    return { ok: true };
  });
  // Отклонить запрос.
  app.delete('/app/e2ee/link/:id', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => {
    await db.query('DELETE FROM e2ee_links WHERE id = $1 AND user_id = $2', [req.params.id, req.auth.user.id]);
    return { ok: true };
  });
  // Новое устройство забирает ответ (один раз: после выдачи запрос удаляется).
  app.get('/app/e2ee/link/:id', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => {
    const r = (await db.query(`SELECT box FROM e2ee_links WHERE id = $1 AND user_id = $2 AND created_at > now() - ${LINK_TTL}`, [req.params.id, req.auth.user.id])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    if (!r.box) return { box: null };
    await db.query('DELETE FROM e2ee_links WHERE id = $1', [req.params.id]);
    return { box: r.box };
  });
}
