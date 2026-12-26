// «Конфиденциальность» пациента: каким медцентрам он открыл дату рождения, пол и город, и отзыв.
import { HttpError } from '../lib.js';

export default async function (app) {
  const { db } = app, auth = () => app.appAuth(), me = (req) => req.auth.user.id;
  app.get('/app/me/clinic-access', { preHandler: auth() }, async (req) => (await db.query(`SELECT c.clinic_id AS id, hk_pub_name(u.display_name, u.role) AS name, c.granted_at AS since
    FROM clinic_consents c JOIN users u ON u.id = c.clinic_id WHERE c.user_id = $1 AND c.revoked_at IS NULL ORDER BY c.granted_at DESC`, [me(req)])).rows);
  app.delete('/app/me/clinic-access/:id', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } } }, async (req) => {
    if (!(await db.query('UPDATE clinic_consents SET revoked_at = now() WHERE user_id = $1 AND clinic_id = $2 AND revoked_at IS NULL', [me(req), req.params.id])).rowCount) throw new HttpError(404, 'not_found');
    return { ok: true };
  });
}
