// Кабинет медцентра: отделения филиалов и врачи в них. По отделению врача сервер решает, чьи записи видит сотрудник с границей (doctorScope в src/clinic.js),
// поэтому состав отделения меняется только после подтверждения личности.
import { forgetLater, tx, HttpError } from '../lib.js';
import { branchScope as scope, clinicAudit, needStepup } from '../clinic.js';
import { TEMP_OVER } from '../clinic-posts.js';
import { keepActing, movedActing } from '../clinic-acting.js';

const uuid = { type: 'string', format: 'uuid' };
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const byId = { params: obj({ id: uuid }) };
const body = { name: { type: 'string', minLength: 2, maxLength: 80, pattern: '^[^<>{}\\[\\]\\\\]*$' }, doctorIds: { type: 'array', maxItems: 500, uniqueItems: true, items: uuid }, branchId: uuid };
const LIMIT = 100;

export default async function (app) {
  const { db } = app;
  const guard = [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }];
  const staff = (extra = {}) => ({ ...extra, preHandler: guard }), critical = (extra = {}) => ({ ...extra, preHandler: [...guard, async (req) => needStepup(req)] });
  const cid = (req) => req.auth.member.clinic_id;
  const lock = (q, req) => q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['clinic:' + cid(req)]);
  const sameName = (e) => { throw e.code === '23505' ? new HttpError(409, 'conflict') : e; };
  const one = async (q, req) => {
    const d = (await q.query('SELECT * FROM clinic_departments WHERE id = $1 AND clinic_id = $2 AND archived_at IS NULL', [req.params.id, cid(req)])).rows[0], allowed = scope(req);
    if (!d || (allowed && !allowed.includes(d.branch_id))) throw new HttpError(404, 'department_not_found');
    return d;
  };
  /** Филиал отделения. Программы, которые о филиалах отделений не знают, его не присылают: тогда единственный доступный или основной. */
  async function branchOf(q, req, id) {
    const allowed = scope(req), list = (await q.query('SELECT id, main FROM clinic_branches WHERE clinic_id = $1 AND archived_at IS NULL AND ($2::uuid[] IS NULL OR id = ANY($2))', [cid(req), allowed])).rows;
    const b = id ? list.find((x) => x.id === id) : list.find((x) => x.main) || (list.length === 1 && list[0]);
    if (!b) throw id ? new HttpError(404, 'branch_not_found') : new HttpError(400, 'branch_required');
    return b.id;
  }
  const branchName = async (q, id) => (await q.query('SELECT name FROM clinic_branches WHERE id = $1', [id])).rows[0].name;
  /** Врачи отделения d: список целиком. Врач из другого отделения того же филиала переходит в это. Возвращает имена тех, кто пришёл и ушёл. */
  async function setDoctors(q, req, d, list) {
    if ((await q.query('SELECT count(*)::int AS n FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = ANY($2)', [cid(req), list])).rows[0].n !== list.length) throw new HttpError(404, 'doctor_not_found');
    const was = (await q.query('SELECT doctor_id FROM clinic_staff_departments WHERE department_id = $1', [d.id])).rows.map((r) => r.doctor_id), came = list.filter((x) => !was.includes(x)), gone = was.filter((x) => !list.includes(x));
    if (!came.length && !gone.length) return null;
    await q.query('DELETE FROM clinic_staff_departments WHERE clinic_id = $1 AND ((department_id = $2 AND doctor_id = ANY($3)) OR (branch_id = $4 AND doctor_id = ANY($5)))', [cid(req), d.id, gone, d.branch_id, came]);
    await q.query('INSERT INTO clinic_staff_departments(clinic_id, doctor_id, department_id, branch_id) SELECT $1, x, $2, $3 FROM unnest($4::uuid[]) x', [cid(req), d.id, d.branch_id, came]);
    const names = async (ids) => (await q.query('SELECT hk_pub_name(display_name, role) AS name FROM users WHERE id = ANY($1) ORDER BY 1', [ids])).rows.map((r) => r.name);
    return { added: await names(came), removed: await names(gone) };
  }

  /** Владелец видит все отделения, управляющий и главврач отделения своих филиалов, заведующий только свои. */
  app.get('/departments', staff(), async (req) => {
    const m = req.auth.member, mine = m.role === 'owner' || m.permissions.includes('departments.manage') ? null : m.dept_ids, allowed = scope(req), args = [cid(req), mine, allowed];
    const [list, doctors] = await Promise.all([
      db.query(`SELECT d.id, d.name, d.branch_id AS "branchId", h.id AS "headId", h.full_name AS head,
          coalesce((SELECT json_agg(json_build_object('id', m.id, 'name', m.full_name, 'post', m.post) ORDER BY m.full_name) FROM clinic_members m WHERE m.clinic_id = d.clinic_id AND m.status <> 'dismissed' AND m.reach = 'departments' AND d.id = ANY(m.department_ids) AND NOT ${TEMP_OVER}), '[]') AS members
        FROM clinic_departments d LEFT JOIN clinic_members h ON h.id = d.head_id WHERE d.clinic_id = $1 AND d.archived_at IS NULL AND ($2::uuid[] IS NULL OR d.id = ANY($2)) AND ($3::uuid[] IS NULL OR d.branch_id = ANY($3)) ORDER BY lower(d.name)`, args),
      db.query(`SELECT u.id, hk_pub_name(u.display_name, u.role) AS name, coalesce(p.specialty, '') AS specialty, x.ids AS "departmentIds" FROM clinic_staff s JOIN users u ON u.id = s.doctor_id LEFT JOIN profiles p ON p.user_id = u.id
          CROSS JOIN LATERAL (SELECT ARRAY(SELECT e.department_id FROM clinic_staff_departments e WHERE e.clinic_id = s.clinic_id AND e.doctor_id = s.doctor_id AND ($2::uuid[] IS NULL OR e.department_id = ANY($2)) AND ($3::uuid[] IS NULL OR e.branch_id = ANY($3))) AS ids) x
        WHERE s.clinic_id = $1 AND ($2::uuid[] IS NULL OR cardinality(x.ids) > 0) ORDER BY u.display_name`, args),
    ]);
    // departmentId читают программы версии 1.0.10 и старше: у них у врача одно отделение.
    return { departments: list.rows, doctors: doctors.rows.map((d) => ({ ...d, departmentId: d.departmentIds[0] ?? null })) };
  });
  app.post('/departments', critical({ schema: { body: obj(body, ['name']) } }), (req) => tx(db, async (q) => {
    const name = req.body.name.trim();
    await lock(q, req);
    if ((await q.query('SELECT count(*)::int AS n FROM clinic_departments WHERE clinic_id = $1 AND archived_at IS NULL', [cid(req)])).rows[0].n >= LIMIT) throw new HttpError(409, 'too_many');
    const d = (await q.query('INSERT INTO clinic_departments(clinic_id, name, branch_id) VALUES($1,$2,$3) RETURNING id, branch_id', [cid(req), name, await branchOf(q, req, req.body.branchId)]).catch(sameName)).rows[0];
    const moved = await setDoctors(q, req, d, req.body.doctorIds || []);
    await clinicAudit(q, { req, action: 'department.create', target: name, branch: d.branch_id, after: moved ? { doctors: moved } : undefined });
    return { id: d.id };
  }));
  /** Кого коснётся перенос отделения d в филиал branch: заведующий и все, кто ограничен этим отделением. Новый филиал добавляется, прежний остаётся, только если там есть другое их отделение.
   * Кому открыты все филиалы (список пуст), у тех ничего не меняется. */
  const movedMembers = async (q, d, branch) => (await q.query(`SELECT m.id, m.full_name AS name, m.post, m.branch_ids AS was, ARRAY(SELECT DISTINCT x FROM unnest(m.branch_ids || $3::uuid) x WHERE x = $3 OR x <> $4
        OR EXISTS (SELECT 1 FROM clinic_departments o WHERE o.clinic_id = m.clinic_id AND o.archived_at IS NULL AND o.id <> $1 AND o.branch_id = $4 AND (o.head_id = m.id OR o.id = ANY(m.department_ids)))) AS now
      FROM clinic_members m WHERE m.clinic_id = $2 AND m.status <> 'dismissed' AND m.reach = 'departments' AND m.branch_ids <> '{}' AND NOT ${TEMP_OVER} AND (m.id = $5 OR $1 = ANY(m.department_ids)) ORDER BY m.full_name`, [d.id, d.clinic_id, branch, d.branch_id, d.head_id])).rows
    .filter((m) => m.was.length !== m.now.length || m.now.some((x) => !m.was.includes(x)));
  /** Сменить филиалы сотрудникам и тем, кто их замещает. people: у кого сменились, ended: кому после этого замещать нельзя, их замещение закончено. */
  async function movePeople(q, req, d, branch) {
    const members = await movedMembers(q, d, branch), subs = await movedActing(q, d, branch), ended = [];
    for (const m of members) await q.query('UPDATE clinic_members SET branch_ids = $2, updated_at = now() WHERE id = $1', [m.id, m.now]);
    for (const a of subs) await q.query('UPDATE clinic_acting SET branch_ids = $2 WHERE id = $1', [a.actingId, a.now]);
    const people = [...new Map([...members, ...subs].map((m) => [m.id, { id: m.id, name: m.name, post: m.post }])).values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    for (const m of people) ended.push(...await keepActing(q, req, m.id));
    return { people, ended };
  }
  // check: ничего не менять, а показать, у кого сменятся филиалы и закончится замещение. Проверка делает перенос по-настоящему и отменяет его: так показанное всегда совпадает со сделанным.
  app.patch('/departments/:id', critical({ schema: { ...byId, body: { ...obj({ ...body, check: { type: 'boolean' } }), minProperties: 1 } } }), (req) => tx(db, async (q) => {
    await lock(q, req);
    const d = await one(q, req), name = (req.body.name ?? d.name).trim(), branch = req.body.branchId ? await branchOf(q, req, req.body.branchId) : d.branch_id, from = d.branch_id;
    if (req.body.check) await q.query('SAVEPOINT preview');
    const { people, ended } = branch === from ? { people: [], ended: [] } : await movePeople(q, req, d, branch);
    if (req.body.check) { await q.query('ROLLBACK TO SAVEPOINT preview'); forgetLater(q); return { people, ended }; }
    if (branch !== from) {
      // Вместе с отделением в другой филиал переходят его врачи и сотрудники, которым открыто только оно. Врач, у которого там уже есть отделение, остаётся в том.
      await q.query('DELETE FROM clinic_staff_departments x USING clinic_staff_departments y WHERE x.department_id = $1 AND y.clinic_id = x.clinic_id AND y.doctor_id = x.doctor_id AND y.branch_id = $2', [d.id, branch]);
    }
    await q.query('UPDATE clinic_departments SET name = $2, branch_id = $3, updated_at = now() WHERE id = $1', [d.id, name, branch]).catch(sameName);
    d.branch_id = branch;
    const moved = req.body.doctorIds ? await setDoctors(q, req, d, req.body.doctorIds) : null;
    await clinicAudit(q, { req, action: 'department.edit', target: d.name, branches: [...new Set([from, branch])],
      before: { name: d.name, ...(branch !== from ? { branch: await branchName(q, from) } : {}) }, after: { name, ...(branch !== from ? { branch: await branchName(q, branch) } : {}), ...(people.length ? { people: people.map((m) => m.name) } : {}), ...(moved ? { doctors: moved } : {}) } });
    return { ok: true };
  }));
  // Отделение с людьми в архив не уходит: сначала их переводят.
  app.post('/departments/:id/archive', critical({ schema: byId }), (req) => tx(db, async (q) => {
    await lock(q, req);
    const d = await one(q, req);
    if (d.head_id || (await q.query('SELECT 1 FROM clinic_staff_departments WHERE department_id = $1 LIMIT 1', [d.id])).rowCount
      || (await q.query(`SELECT 1 FROM clinic_members m WHERE m.clinic_id = $1 AND m.status <> 'dismissed' AND $2 = ANY(m.department_ids) AND NOT ${TEMP_OVER} LIMIT 1`, [cid(req), d.id])).rowCount) throw new HttpError(409, 'department_in_use');
    await q.query('UPDATE clinic_departments SET archived_at = now(), updated_at = now() WHERE id = $1', [d.id]);
    await clinicAudit(q, { req, action: 'department.archive', target: d.name, branch: d.branch_id });
    return { ok: true };
  }));
}
