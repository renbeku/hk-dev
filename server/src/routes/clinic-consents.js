// «Конфиденциальность» пациента: каким медцентрам он открыл дату рождения, пол и город, и отзыв; от чьих поздравлений отказался.
import { HttpError } from '../lib.js';

export default async function (app) {
  const { db } = app, auth = () => app.appAuth(), me = (req) => req.auth.user.id;
  app.get('/app/me/clinic-access', { preHandler: auth() }, async (req) => (await db.query(`SELECT c.clinic_id AS id, hk_pub_name(u.display_name, u.role) AS name, (SELECT kind FROM clinics k WHERE k.user_id = u.id) AS org, c.granted_at AS since
    FROM clinic_consents c JOIN users u ON u.id = c.clinic_id WHERE c.user_id = $1 AND c.revoked_at IS NULL ORDER BY c.granted_at DESC`, [me(req)])).rows);
  app.delete('/app/me/clinic-access/:id', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } } }, async (req) => {
    if (!(await db.query('UPDATE clinic_consents SET revoked_at = now() WHERE user_id = $1 AND clinic_id = $2 AND revoked_at IS NULL', [me(req), req.params.id])).rowCount) throw new HttpError(404, 'not_found');
    return { ok: true };
  });
  // «Не получать» под поздравлением. Действует сразу и только для этого медцентра, новая запись его не отменяет.
  app.get('/app/me/greetings', { preHandler: auth() }, async (req) => (await db.query(`SELECT o.clinic_id AS id, hk_pub_name(u.display_name, u.role) AS name
    FROM clinic_greeting_offs o JOIN users u ON u.id = o.clinic_id WHERE o.user_id = $1 ORDER BY o.created_at DESC`, [me(req)])).rows);
  app.put('/app/me/greetings/:id', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } },
    body: { type: 'object', required: ['on'], additionalProperties: false, properties: { on: { type: 'boolean' } } } } }, async (req) => {
    if (req.body.on) await db.query('DELETE FROM clinic_greeting_offs WHERE user_id = $1 AND clinic_id = $2', [me(req), req.params.id]);
    else await db.query('INSERT INTO clinic_greeting_offs(user_id, clinic_id) SELECT $1, user_id FROM clinics WHERE user_id = $2 ON CONFLICT DO NOTHING', [me(req), req.params.id]);
    return { ok: true };
  });
}
