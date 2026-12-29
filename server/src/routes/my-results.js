// Результаты анализов у пациента: список, файл (шифр), удаление у себя и разрешение лаборатории. Открывает и проверяет подпись само приложение (e2ee.js).
import { tx, HttpError } from '../lib.js';
import { CONSENT } from '../clinic-consent.js';
import { sendStored } from '../media.js';
import { ROW, askResults, grantResults, rowOut } from '../lab-results.js';

const uuid = { type: 'string', format: 'uuid' }, byId = { params: { type: 'object', properties: { id: uuid } } };

export default async function (app) {
  const { db } = app, auth = () => app.appAuth(), me = (req) => req.auth.user.id;
  // st: список ключей результатов с подписью лаборатории. gone: аккаунта лаборатории в HealKap уже нет.
  app.get('/app/me/results', { preHandler: auth() }, async (req, reply) => {
    const rows = (await db.query(`SELECT ${ROW}, s.st, s.chain, NOT EXISTS (SELECT 1 FROM users u WHERE u.id = r.lab_id) AS gone FROM lab_results r LEFT JOIN lab_result_keys s ON s.lab_id = r.lab_id WHERE r.patient_id = $1 AND r.hidden_at IS NULL ORDER BY r.created_at DESC LIMIT 500`, [me(req)])).rows, labs = {};
    for (const r of rows) labs[r.lab_id] ||= { name: r.lab_name, st: r.st, ...(r.gone ? { gone: true, chain: r.chain || [] } : {}) };
    reply.header('Cache-Control', 'no-store');
    return { labs, items: rows.map(rowOut) };
  });
  app.get('/app/me/results/:id/file', { preHandler: auth(), schema: byId }, async (req, reply) => {
    const r = (await db.query('SELECT id, size, data IS NULL AS erased FROM lab_results WHERE id = $1 AND patient_id = $2 AND hidden_at IS NULL', [req.params.id, me(req)])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    if (r.erased) throw new HttpError(410, 'res_stopped');
    await db.query('UPDATE lab_results SET opened_at = now() WHERE id = $1 AND opened_at IS NULL', [r.id]);   // лаборатория видит «Открыт» в записи
    reply.header('content-type', 'application/octet-stream').header('x-content-type-options', 'nosniff').header('content-security-policy', "default-src 'none'; sandbox").header('cache-control', 'private, no-store');
    return sendStored(db, req, reply, 'lab_results', r.id, { size: r.size, mime: 'application/octet-stream' });
  });
  // Пациент удаляет у себя. Лаборатория ещё может открыть свою копию до конца срока, потом файл стирается целиком.
  app.delete('/app/me/results/:id', { preHandler: auth(), schema: byId }, async (req) => tx(db, async (q) => {
    const r = (await q.query('UPDATE lab_results SET hidden_at = now() WHERE id = $1 AND patient_id = $2 AND hidden_at IS NULL RETURNING id, lk', [req.params.id, me(req)])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    if (!r.lk) await q.query('DELETE FROM lab_results WHERE id = $1', [r.id]);
    return { ok: true };
  }));

  // ---- Разрешение: каким лабораториям можно присылать результаты ----
  app.get('/app/me/result-access', { preHandler: auth() }, async (req) => (await db.query(`SELECT x.lab_id AS id, hk_pub_name(u.display_name, u.role) AS name, x.granted_at AS since FROM lab_result_consents x JOIN users u ON u.id = x.lab_id WHERE x.user_id = $1 AND x.revoked_at IS NULL ORDER BY x.granted_at DESC`, [me(req)])).rows);
  app.get('/app/me/result-access/:id', { preHandler: auth(), schema: byId }, async (req) => ({ ask: await askResults(db, me(req), req.params.id) }));
  app.put('/app/me/result-access/:id', { preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { ...byId, body: CONSENT } }, async (req) => { await grantResults(db, me(req), req.params.id, req.body); return { ok: true }; });
  app.delete('/app/me/result-access/:id', { preHandler: auth(), schema: byId }, async (req) => {
    if (!(await db.query('UPDATE lab_result_consents SET revoked_at = now() WHERE user_id = $1 AND lab_id = $2 AND revoked_at IS NULL', [me(req), req.params.id])).rowCount) throw new HttpError(404, 'not_found');
    return { ok: true };
  });
}
