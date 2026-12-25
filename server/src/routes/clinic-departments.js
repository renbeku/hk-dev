// Кабинет медцентра: отделения и врачи в них. По отделению врача сервер решает, чьи записи видит сотрудник с границей (doctorScope в src/clinic.js),
// поэтому состав отделения меняется только после подтверждения личности.
import { tx, HttpError } from '../lib.js';
import { clinicAudit, needStepup } from '../clinic.js';

const uuid = { type: 'string', format: 'uuid' };
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const byId = { params: obj({ id: uuid }) };
const body = { name: { type: 'string', minLength: 2, maxLength: 80, pattern: '^[^<>{}\\[\\]\\\\]*$' }, doctorIds: { type: 'array', maxItems: 500, uniqueItems: true, items: uuid } };
const LIMIT = 100;

export default async function (app) {
  const { db } = app;
  const guard = [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }];
  const staff = (extra = {}) => ({ ...extra, preHandler: guard }), critical = (extra = {}) => ({ ...extra, preHandler: [...guard, async (req) => needStepup(req)] });
  const cid = (req) => req.auth.member.clinic_id;
  const lock = (q, req) => q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['clinic:' + cid(req)]);
  const sameName = (e) => { throw e.code === '23505' ? new HttpError(409, 'conflict') : e; };
  const one = async (q, req) => {
    const d = (await q.query('SELECT * FROM clinic_departments WHERE id = $1 AND clinic_id = $2 AND archived_at IS NULL', [req.params.id, cid(req)])).rows[0];
    if (!d) throw new HttpError(404, 'department_not_found');
    return d;
  };
  /** Врачи отделения: список целиком. Врач из другого отделения переходит в это. Возвращает имена тех, кто пришёл и ушёл. */
  async function setDoctors(q, req, id, list) {
    if ((await q.query('SELECT count(*)::int AS n FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = ANY($2)', [cid(req), list])).rows[0].n !== list.length) throw new HttpError(404, 'doctor_not_found');
    const rows = (await q.query(`UPDATE clinic_staff s SET department_id = CASE WHEN s.doctor_id = ANY($3) THEN $2::uuid END FROM users u
      WHERE u.id = s.doctor_id AND s.clinic_id = $1 AND (s.doctor_id = ANY($3)) <> (s.department_id IS NOT DISTINCT FROM $2::uuid) RETURNING s.department_id IS NOT NULL AS came, hk_pub_name(u.display_name, u.role) AS name`, [cid(req), id, list])).rows;
    const names = (came) => rows.filter((r) => r.came === came).map((r) => r.name).sort();
    return rows.length ? { added: names(true), removed: names(false) } : null;
  }

  /** Владелец и главврач видят все отделения, заведующий только свои. */
  app.get('/departments', staff(), async (req) => {
    const m = req.auth.member, mine = m.role === 'owner' || m.post === 'chief' ? null : m.dept_ids;
    const [list, doctors] = await Promise.all([
      db.query(`SELECT d.id, d.name, h.id AS "headId", h.full_name AS head,
          coalesce((SELECT json_agg(json_build_object('id', m.id, 'name', m.full_name, 'post', m.post) ORDER BY m.full_name) FROM clinic_members m WHERE m.clinic_id = d.clinic_id AND m.status <> 'dismissed' AND m.reach = 'departments' AND d.id = ANY(m.department_ids)), '[]') AS members
        FROM clinic_departments d LEFT JOIN clinic_members h ON h.id = d.head_id WHERE d.clinic_id = $1 AND d.archived_at IS NULL AND ($2::uuid[] IS NULL OR d.id = ANY($2)) ORDER BY lower(d.name)`, [cid(req), mine]),
      db.query(`SELECT u.id, hk_pub_name(u.display_name, u.role) AS name, coalesce(p.specialty, '') AS specialty, s.department_id AS "departmentId" FROM clinic_staff s JOIN users u ON u.id = s.doctor_id LEFT JOIN profiles p ON p.user_id = u.id WHERE s.clinic_id = $1 AND ($2::uuid[] IS NULL OR s.department_id = ANY($2)) ORDER BY u.display_name`, [cid(req), mine]),
    ]);
    return { departments: list.rows, doctors: doctors.rows };
  });
  app.post('/departments', critical({ schema: { body: obj(body, ['name']) } }), (req) => tx(db, async (q) => {
    const name = req.body.name.trim();
    await lock(q, req);
    if ((await q.query('SELECT count(*)::int AS n FROM clinic_departments WHERE clinic_id = $1 AND archived_at IS NULL', [cid(req)])).rows[0].n >= LIMIT) throw new HttpError(409, 'too_many');
    const { id } = (await q.query('INSERT INTO clinic_departments(clinic_id, name) VALUES($1,$2) RETURNING id', [cid(req), name]).catch(sameName)).rows[0];
    const moved = await setDoctors(q, req, id, req.body.doctorIds || []);
    await clinicAudit(q, { req, action: 'department.create', target: name, after: moved ? { doctors: moved } : undefined });
    return { id };
  }));
  app.patch('/departments/:id', critical({ schema: { ...byId, body: { ...obj(body), minProperties: 1 } } }), (req) => tx(db, async (q) => {
    await lock(q, req);
    const d = await one(q, req), name = (req.body.name ?? d.name).trim();
    await q.query('UPDATE clinic_departments SET name = $2, updated_at = now() WHERE id = $1', [d.id, name]).catch(sameName);
    const moved = req.body.doctorIds ? await setDoctors(q, req, d.id, req.body.doctorIds) : null;
    await clinicAudit(q, { req, action: 'department.edit', target: d.name, before: { name: d.name }, after: { name, ...(moved ? { doctors: moved } : {}) } });
    return { ok: true };
  }));
  // Отделение с людьми в архив не уходит: сначала их переводят.
  app.post('/departments/:id/archive', critical({ schema: byId }), (req) => tx(db, async (q) => {
    await lock(q, req);
    const d = await one(q, req);
    if (d.head_id || (await q.query('SELECT 1 FROM clinic_staff WHERE clinic_id = $1 AND department_id = $2 LIMIT 1', [cid(req), d.id])).rowCount
      || (await q.query(`SELECT 1 FROM clinic_members WHERE clinic_id = $1 AND status <> 'dismissed' AND $2 = ANY(department_ids) LIMIT 1`, [cid(req), d.id])).rowCount) throw new HttpError(409, 'department_in_use');
    await q.query('UPDATE clinic_departments SET archived_at = now(), updated_at = now() WHERE id = $1', [d.id]);
    await clinicAudit(q, { req, action: 'department.archive', target: d.name });
    return { ok: true };
  }));
}
