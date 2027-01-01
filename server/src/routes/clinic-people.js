// Кабинет медцентра: персонал. Все, кто работает в центре, и те, кому вход не нужен: медсёстры, уборщики, охрана. Сумм здесь нет, они в clinic-pay.js.
import { tx, HttpError, PHONE_PATTERN } from '../lib.js';
import { branchScope, clinicAudit, needStepup } from '../clinic.js';
import { hires } from '../clinic-posts.js';
import { endActing } from '../clinic-acting.js';
import { secret } from '../clinic-book.js';
import { KEY, contactAad, contacts, loadPeople, runsPerson, seesPerson } from '../clinic-people.js';
import { cutAccess, memberOut } from './clinic.js';
import { addDays, localDay, validDay, zoneOf } from '../zone.js';
import { photoUrl } from './clinic-photos.js';

const uuid = { type: 'string', format: 'uuid' };
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
// Required names/positions must still contain two characters after trimming.
const line = (max, min = 0) => ({ type: 'string', minLength: min, maxLength: max, ...(min === 2 ? { allOf: [{ type: 'string', pattern: '\\S[\\s\\S]*\\S' }] } : {}), pattern: '^[^<>{}\\[\\]\\\\]*$' });
const ids = { type: 'array', maxItems: 50, uniqueItems: true, items: uuid }, empty = { type: 'string', maxLength: 0 };
const day = { anyOf: [{ type: 'string', format: 'date' }, { type: 'null' }] };
const BODY = { name: line(120, 2), position: line(80, 2), branchIds: { ...ids, minItems: 1 }, departmentIds: ids, phone: { anyOf: [{ type: 'string', pattern: PHONE_PATTERN }, empty] }, email: { anyOf: [{ type: 'string', format: 'email', maxLength: 120 }, empty] }, startedOn: day };
const LIMIT = 2000;

export default async function (app) {
  const { db, cfg } = app;
  const guard = [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }];
  const staff = (extra = {}) => ({ ...extra, preHandler: guard }), critical = (extra = {}) => ({ ...extra, preHandler: [...guard, async (req) => needStepup(req)] });
  const cid = (req) => req.auth.member.clinic_id, owner = (req) => req.auth.member.role === 'owner';
  const lock = (q, req) => q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['clinic:' + cid(req)]);
  const byId = { params: obj({ id: uuid }, ['id']) };

  app.get('/people', staff(), async (req) => {
    const list = (await loadPeople(db, cid(req))).filter((p) => seesPerson(req, p));
    return list.map((p) => {
      const runs = runsPerson(req, p);
      return { key: p.key, name: p.name, kind: p.kind, memberId: p.member?.id ?? null, doctorId: p.doctor?.id ?? null, photo: p.member ? photoUrl(p.member.id, p.member.photo_v) : null, post: p.post === 'owner' ? null : p.post, role: p.member?.role ?? null, position: p.position, specialty: p.specialty,
        branchIds: p.branchIds || [], departmentIds: p.departmentIds, departments: p.departments, startedOn: p.startedOn, endedOn: p.endedOn, over: p.over, edit: runs, ...(runs ? contacts(cfg, p.row) : {}) };
    }).sort((a, b) => a.over - b.over || a.name.localeCompare(b.name));
  });

  /** Филиалы и отделения человека: только действующие и только те, что открыты сотруднику. Отделение должно быть в одном из этих филиалов. */
  async function placeOf(q, req, branches, departments) {
    const open = (await q.query('SELECT id FROM clinic_branches WHERE clinic_id = $1 AND archived_at IS NULL', [cid(req)])).rows.map((r) => r.id), mine = branchScope(req);
    if (!branches?.length) { const own = mine ? open.filter((b) => mine.includes(b)) : open; if (own.length !== 1) throw new HttpError(400, 'branch_required'); branches = own; }
    if (!branches.every((b) => open.includes(b) && (!mine || mine.includes(b)))) throw new HttpError(404, 'branch_not_found');
    if ((await q.query('SELECT 1 FROM clinic_departments WHERE clinic_id = $1 AND archived_at IS NULL AND id = ANY($2) AND branch_id = ANY($3)', [cid(req), departments, branches])).rowCount !== departments.length) throw new HttpError(404, 'department_not_found');
    return branches;
  }
  async function saveContacts(q, id, b) {
    for (const f of ['phone', 'email']) if (b[f] !== undefined) await q.query(`UPDATE clinic_people SET ${f}_enc = $2 WHERE id = $1`, [id, secret(cfg).seal(b[f], contactAad(id, f))]);
  }
  async function dates(q, req, d) {
    const today = localDay(new Date(), await zoneOf(q, cid(req)));
    if (d && (!validDay(d) || d < '1950-01-01' || d > addDays(today, 366))) throw new HttpError(400, 'bad_date');
    return today;
  }
  /** Человек без входа, которого сотрудник ведёт. Чужого не показываем даже ошибкой. */
  async function one(q, req) {
    await lock(q, req);
    const p = (await loadPeople(q, cid(req))).find((x) => x.row?.id === req.params.id);
    if (!p || !runsPerson(req, p)) throw new HttpError(404, 'not_found');
    return p;
  }

  app.post('/people', staff({ schema: { body: obj(BODY, ['name', 'position']) } }), (req) => tx(db, async (q) => {
    if (!owner(req) && !hires(req.auth.member).length) throw new HttpError(403, 'hire_by_manager');
    await lock(q, req);
    const b = req.body, name = b.name.trim(), depts = b.departmentIds || [], branches = await placeOf(q, req, b.branchIds, depts);
    await dates(q, req, b.startedOn);
    if ((await q.query('SELECT count(*)::int AS n FROM clinic_people WHERE clinic_id = $1', [cid(req)])).rows[0].n >= LIMIT) throw new HttpError(409, 'too_many');
    const id = (await q.query('INSERT INTO clinic_people(clinic_id, plain, full_name, position, branch_ids, department_ids, started_on) VALUES($1,true,$2,$3,$4,$5,$6) RETURNING id', [cid(req), name, b.position.trim(), branches, depts, b.startedOn || null])).rows[0].id;
    await saveContacts(q, id, b);
    await clinicAudit(q, { req, action: 'person.create', target: name, branches, after: { position: b.position.trim() } });
    return { key: 'p:' + id };
  }));
  app.patch('/people/:id', staff({ schema: { ...byId, body: { ...obj(BODY), minProperties: 1 } } }), (req) => tx(db, async (q) => {
    const p = await one(q, req), b = req.body, r = p.row, name = (b.name ?? r.full_name).trim(), position = (b.position ?? r.position).trim(), depts = b.departmentIds ?? p.departmentIds;
    const branches = b.branchIds || b.departmentIds ? await placeOf(q, req, b.branchIds ?? r.branch_ids, depts) : r.branch_ids;
    await dates(q, req, b.startedOn);
    if (b.startedOn && r.ended && b.startedOn > r.ended) throw new HttpError(400, 'bad_date');
    await q.query('UPDATE clinic_people SET full_name = $2, position = $3, branch_ids = $4, department_ids = $5, started_on = $6, updated_at = now() WHERE id = $1', [r.id, name, position, branches, depts, b.startedOn === undefined ? r.started_on : b.startedOn]);
    await saveContacts(q, r.id, b);
    await clinicAudit(q, { req, action: 'person.edit', target: name, branches, before: { position: r.position }, after: { position } });
    return { key: p.key };
  }));
  /** Увольнение и возвращение. Карточка уходит в архив, начисления остаются. */
  app.post('/people/:id/:act', staff({ schema: { params: obj({ id: uuid, act: { enum: ['dismiss', 'restore'] } }), body: obj({ day: { type: 'string', format: 'date' } }) } }), (req) => tx(db, async (q) => {
    const p = await one(q, req), out = req.params.act === 'dismiss', today = await dates(q, req, req.body?.day), d = out ? req.body?.day || today : null;
    if (out === p.over) throw new HttpError(409, 'bad_state');
    if (d && (d > today || (p.startedOn && d < p.startedOn))) throw new HttpError(400, 'bad_date');
    await q.query('UPDATE clinic_people SET ended_on = $2, updated_at = now() WHERE id = $1', [p.row.id, d]);
    await clinicAudit(q, { req, action: 'person.' + req.params.act, target: p.name, branches: p.branchIds || [], after: d ? { until: d } : undefined });
    return { ok: true };
  }));
  /** Владелец стирает телефон и почту уволенного: и человека без входа, и бывшего сотрудника. Имя и начисления остаются для учёта. */
  app.post('/people/erase', critical({ schema: { body: obj({ key: KEY }, ['key']) } }), (req) => tx(db, async (q) => {
    await lock(q, req);
    const p = (await loadPeople(q, cid(req))).find((x) => x.key === req.body.key || 'm:' + x.member?.id === req.body.key);
    if (!p) throw new HttpError(404, 'not_found');
    if (!p.over) throw new HttpError(409, 'bad_state');
    if (p.row) await q.query('UPDATE clinic_people SET phone_enc = NULL, email_enc = NULL, updated_at = now() WHERE id = $1', [p.row.id]);
    const member = p.member?.id ?? p.row?.member_id;
    if (member) await q.query(`UPDATE clinic_members SET phone_enc = NULL, email_enc = NULL, updated_at = now() WHERE id = $1 AND status = 'dismissed'`, [member]);
    await clinicAudit(q, { req, action: 'person.erase', target: p.name, branches: p.branchIds || [] });
    return { ok: true };
  }));
  /** Сотрудник с «другой должностью» переходит в персонал без входа: вход закрывается, как при увольнении, а человек, его ставки и начисления остаются. */
  app.post('/people/from-member', critical({ schema: { body: obj({ memberId: uuid }, ['memberId']) } }), (req) => tx(db, async (q) => {
    await lock(q, req);
    const p = (await loadPeople(q, cid(req))).find((x) => x.member?.id === req.body.memberId && !x.over), m = p?.member;
    if (!m) throw new HttpError(404, 'not_found');
    if (m.post !== 'other' || p.doctor || p.row?.doctor_id) throw new HttpError(409, 'bad_state');
    const { phone, email } = memberOut(cfg, m, []), branches = p.branchIds || (await q.query('SELECT id FROM clinic_branches WHERE clinic_id = $1 AND archived_at IS NULL', [cid(req)])).rows.map((r) => r.id);
    const id = p.row?.id ?? (await q.query('INSERT INTO clinic_people(clinic_id, full_name, member_id) VALUES($1,$2,$3) RETURNING id', [cid(req), p.name, m.id])).rows[0].id;
    await q.query('UPDATE clinic_people SET plain = true, full_name = $2, position = $3, branch_ids = $4, department_ids = $5, started_on = $6, ended_on = NULL, updated_at = now() WHERE id = $1', [id, p.name, m.position || 'Сотрудник', branches, p.departmentIds, m.started_on]);
    await saveContacts(q, id, { phone, email });
    await q.query(`UPDATE clinic_members SET status = 'dismissed', phone_enc = NULL, email_enc = NULL, updated_at = now() WHERE id = $1`, [m.id]);
    await endActing(q, m.id); await cutAccess(q, m.id);
    await clinicAudit(q, { req, action: 'person.unlogin', target: p.name, branches });
    return { key: 'p:' + id };
  }));
}
