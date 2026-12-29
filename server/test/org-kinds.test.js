// Аптека и лаборатория: тот же кабинет, что у медцентра, но без врачей и записи. Новый вид нигде не показывает ни врачей, ни кнопку записи.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import dict from '../../clinic/dict.mjs';
import { setup, cli, tokenFrom, Authenticator, Client } from './helpers.js';
import { closedRoutes } from '../src/clinic.js';
import { KINDS, KIND_RIGHTS, kindText } from '../../clinic/kinds.mjs';

let app, db, hk, patient, doctor;
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan', X = {};
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); };
async function enter(key, device) {
  const c = new Client(app), k = new Authenticator(), s = good(await c.post(A + '/activate', { key }));
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' }));
  const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: k.get(o.options) }));
  return c;
}
const key = async (c, id) => good(await c.post(`${A}/members/${id}/key`)).code;
async function make(kind, name) {
  const id = good(await hk.post('/api/panel/clinics', { ...(kind ? { kind } : {}), legalName: name, name, city: 'Ереван', email: name.toLowerCase() + '@org.am', timezone: T, currency: 'AMD', licenseNo: 'L1', licenseUntil: '2030-01-01', owner: { name: 'Хозяин ' + name, phone: '+37499111111' } })).id;
  const mid = good(await hk.get('/api/panel/clinics/' + id)).members[0].id;
  const c = await enter(good(await hk.post(`/api/panel/clinics/${id}/members/${mid}/key`, { identity: 'document' })).code, 'Главный');
  good(await hk.post(`/api/panel/clinics/${id}/status`, { status: 'active', reason: 'документы проверены' }));
  await db.query(`UPDATE profiles SET nick = $2, published = true WHERE user_id = $1`, [id, name.toLowerCase()]);
  return { id, c, main: good(await c.get(A + '/branches'))[0].id };
}
const login = async (phone) => { const c = new Client(app); good(await c.post('/api/app/auth/sms/verify', { phone, code: '123456' })); return c; };

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, new Authenticator()); await hk.login(k1); await hk.stepup(k1);
  X.clinic = await make(null, 'Alfa'); X.pharmacy = await make('pharmacy', 'Apteka'); X.lab = await make('lab', 'Labora');
  patient = await login('+37499200001');
  doctor = await login('+37499200002');
  const id = good(await doctor.get('/api/app/me')).id;
  await db.query(`UPDATE users SET role = 'doctor', display_name = 'Doc Two' WHERE id = $1`, [id]); await db.query(`INSERT INTO profiles(user_id, kind, published) VALUES($1,'doctor',true) ON CONFLICT DO NOTHING`, [id]); doctor.id = id;
});
after(async () => { await app.close(); await db.end(); });

test('вид выбирают при создании, прежние остаются медцентрами, потом он не меняется', async () => {
  bad(await hk.post('/api/panel/clinics', { kind: 'shop', legalName: 'Х', name: 'Хх', city: 'Ереван', email: 'x@org.am', timezone: T, currency: 'AMD', owner: { name: 'Хозяин', phone: '+37499111111' } }), 400);
  const list = good(await hk.get('/api/panel/clinics'));
  for (const k of KINDS) { assert.equal(list.find((x) => x.id === X[k].id).kind, k); assert.equal(good(await hk.get('/api/panel/clinics/' + X[k].id)).kind, k); assert.equal(good(await X[k].c.get(A + '/me')).clinic.kind, k); }
  good(await hk.put('/api/panel/clinics/' + X.lab.id, { legalName: 'Лаб', timezone: T, currency: 'AMD' })); assert.equal((await db.query('SELECT kind FROM clinics WHERE user_id = $1', [X.lab.id])).rows[0].kind, 'lab', 'правка данных вид не меняет');
  await assert.rejects(db.query(`UPDATE clinics SET kind = 'clinic' WHERE user_id = $1`, [X.lab.id]), /kind is fixed/);
  // Общего входа нет: он обошёл бы и должности, и закрытые разделы.
  bad(await X.pharmacy.c.put(A + '/settings', { lockMinutes: 5, sharedLogin: true }), 409, 'no_shared_login');
  await assert.rejects(db.query('UPDATE clinics SET shared_login = true WHERE user_id = $1', [X.pharmacy.id]), /shared_login_kind/);
});

test('закрытые разделы сервер не отдаёт даже владельцу', async () => {
  // У медцентра закрыты только результаты анализов: их присылает лаборатория.
  assert.deepEqual(closedRoutes('clinic').filter((x) => !x.includes(' /app/clinic/results')), []); bad(await X.clinic.c.get(A + '/results/keys'), 403, 'section_closed');
  const no = '00000000-0000-4000-8000-000000000000';
  for (const kind of ['pharmacy', 'lab']) {
    const closed = closedRoutes(kind); assert.ok(closed.length > 35);
    for (const x of closed) {
      const [method, url] = x.split(' '), path = '/clinic/api' + url.replace(/:day/g, '2030-01-01').replace(/:act/g, 'remove').replace(/:\w+/g, no), c = X[kind].c;
      const r = method === 'GET' ? await c.get(path) : method === 'DELETE' ? await c.req('DELETE', path) : await c[method.toLowerCase()](path, {});
      assert.ok(r.status === 403 ? r.json.error === 'section_closed' : r.status === 400, `${kind} ${x}: ${r.status} ${JSON.stringify(r.json)}`);   // 400: тело не прошло схему, до данных дело не дошло
    }
    for (const x of ['GET /app/clinic/doctors', 'GET /app/clinic/shifts', 'GET /app/clinic/waits', 'GET /app/clinic/asks', 'GET /app/clinic/departments', 'GET /app/workplaces', 'GET /app/workplaces/search', 'GET /app/schedule/calendar', 'GET /app/doctors/:id/slots']) assert.ok(closed.includes(x), x);
    for (const x of ['GET /app/schedule', 'GET /app/chats', 'GET /app/sales', 'GET /app/posts/my', 'GET /app/clinic/branches', 'GET /app/clinic/branch-hours', 'GET /app/clinic/people', 'GET /app/clinic/pay']) { assert.ok(!closed.includes(x), x); good(await X[kind].c.get('/clinic/api' + x.split(' ')[1])); }
  }
  for (const x of ['patients', 'greetings', 'services', 'appts/waiting', 'rooms?day=2030-01-01']) { bad(await X.pharmacy.c.get(`${A}/${x}`), 403, 'section_closed'); good(await X.lab.c.get(`${A}/${x}`)); }
});

test('должности: управляющий и один администратор на филиал, прав на врачей нет ни у кого, записи ведёт только лаборатория', async () => {
  for (const kind of ['pharmacy', 'lab']) {
    const { c, main } = X[kind], add = (body) => c.post(A + '/members', { name: 'Человек', ...body });
    const own = good(await c.get(A + '/me')).member.permissions;
    assert.ok(!own.some((p) => ['doctors.manage', 'departments.manage'].includes(p))); for (const p of ['patients', 'appts.manage']) assert.equal(own.includes(p), kind === 'lab');
    for (const post of ['chief', 'head', 'reception', 'other']) bad(await add({ post, permissions: [], departmentIds: [] }), 400, 'post_closed');
    const m = good(await add({ name: 'Управляющий', post: 'manager' })).id, mc = await enter(await key(c, m), 'Мой стол');
    assert.deepEqual([...good(await mc.get(A + '/me')).member.permissions].sort(), [...KIND_RIGHTS[kind].manager].sort());
    bad(await mc.post(A + '/members', { name: 'Врач', post: 'chief' }), 400, 'post_closed');
    const a = good(await mc.post(A + '/members', { name: 'Администратор', post: 'admin' })).id, ac = await enter(await key(c, a), 'Касса');
    assert.deepEqual([...good(await ac.get(A + '/me')).member.permissions].sort(), [...KIND_RIGHTS[kind].admin].sort());
    bad(await add({ name: 'Второй', post: 'admin' }), 409, 'admin_exists'); bad(await ac.get(A + '/members'), 403); assert.equal((await ac.get(A + '/branch-hours')).status, kind === 'lab' ? 200 : 403, 'часы филиала нужны там, где ведут запись');
    good(await mc.get(A + '/branch-hours')); good(await mc.put(`${A}/branch-hours/${main}`, { week: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [['00:00', '24:00']]])), breaks: [] }));
    // Лишнее право не даётся, даже если его прислали.
    good(await c.patch(`${A}/members/${a}`, { permissions: ['chats', 'orders', 'doctors.manage', 'staff.manage', 'departments.manage'] })); assert.deepEqual([...good(await ac.get(A + '/me')).member.permissions].sort(), ['chats', 'orders']);
    if (kind === 'lab') { good(await mc.post(A + '/patients', { name: 'Анна', phone: '+37477000001' })); assert.equal(good(await mc.get(A + '/patients')).length, 1); }
    // Замещение: администратор на время получает права управляющего своего вида (звонки и сообщения, включённые ему владельцем, остаются при нём), потом они кончаются. Врача поставить нельзя.
    const until = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10), stand = (body) => c.post(`${A}/members/${m}/acting`, { until, ...body });
    const no = await stand({ doctorId: doctor.id }); assert.ok(no.status >= 400 && no.status < 500, JSON.stringify(no.json)); assert.equal((await db.query('SELECT count(*)::int AS n FROM clinic_acting WHERE clinic_id = $1', [X[kind].id])).rows[0].n, 0);
    good(await stand({ memberId: a })); const now = good(await ac.get(A + '/me')).member;
    assert.equal(now.post, 'manager'); assert.ok(now.permissions.every((p) => p === 'chats' || KIND_RIGHTS[kind].manager.includes(p)), now.permissions.join()); good(await ac.get(A + '/members')); if (kind === 'pharmacy') bad(await ac.get(A + '/appts?from=2030-01-01'), 403, 'section_closed'); else good(await ac.get(A + '/appts?from=2030-01-01'));
    good(await c.post(`${A}/members/${m}/acting/end`)); assert.equal(good(await ac.get(A + '/me')).member.post, 'admin'); bad(await ac.get(A + '/members'), 403);
  }
});

test('слова кабинета: вместо медцентра аптека и лаборатория на всех трёх языках', () => {
  for (const kind of ['pharmacy', 'lab']) for (const row of dict) for (const s of row) assert.ok(!/медцентр|medical cent|բժշկական կենտրոն/i.test(kindText(s, kind)), kindText(s, kind));
  assert.equal(kindText('Медцентр не активен, поэтому публиковать посты нельзя.', 'pharmacy'), 'Аптека не активна, поэтому публиковать посты нельзя.');
  assert.equal(kindText('Одна подписка действует на весь медцентр', 'lab'), 'Одна подписка действует на всю лабораторию');
  assert.equal(kindText('Вход для сотрудников медцентра', 'clinic'), 'Вход для сотрудников медцентра');
});

test('пациенты: без врачей и без записи к врачу, со своим названием и филиалами', async () => {
  const dir = good(await patient.get('/api/app/directory'));
  for (const kind of KINDS) {
    const d = dir.find((x) => x.id === X[kind].id); assert.equal(d.kind, 'clinic'); assert.equal(d.org, kind); assert.deepEqual(d.staff, []);
  }
  assert.equal(dir.find((x) => x.id === doctor.id)?.org, undefined);
  for (const [kind, word, desc] of [['pharmacy', 'Аптека', 'Товары'], ['lab', 'Лаборатория', 'Анализы']]) {
    const { id, c } = X[kind], nick = kind === 'pharmacy' ? 'apteka' : 'labora';
    bad(await patient.post('/api/app/appointments', { doctorId: id, at: new Date(Date.now() + 864e5).toISOString() }), 409, 'no_booking');
    assert.deepEqual(good(await patient.get(`/api/app/doctors/${id}/slots`)), { booking: false, reason: 'no_booking', days: [] });
    good(await c.post(A + '/branches', { name: 'Север', address: 'ул. Туманяна 1', phone: '+37477123123', tz: T, ...(kind === 'pharmacy' ? { duty: true } : {}) }));
    const p = good(await patient.get('/api/public/profile/' + nick)); assert.equal(p.org, kind); assert.deepEqual(p.staff, []);
    assert.deepEqual(p.branches.map((b) => [b.name, b.duty, b.allDay]), [['Основной филиал', false, true], ['Север', kind === 'pharmacy', true]]);   // часы новый филиал берёт у основного
    assert.equal(good(await patient.get(`/api/app/profiles/${id}/page`)).branches.length, 2);
    const html = (await patient.get('/api/public/page/' + nick)).text ?? (await app.inject({ url: '/api/public/page/' + nick })).body;
    assert.ok(html.includes(word)); assert.ok(html.includes(desc)); assert.ok(!html.includes('Запись на приём')); assert.ok(!html.includes('Медцентр'));
  }
  bad(await X.lab.c.patch(`${A}/branches/${X.lab.main}`, { duty: true }), 400, 'pharmacy_only');
  assert.deepEqual(good(await patient.get('/api/public/profile/alfa')).branches, []);
});

test('врач не может указать аптеку или лабораторию местом работы, и связать их нельзя никак', async () => {
  for (const kind of ['pharmacy', 'lab']) {
    const { id } = X[kind];
    bad(await doctor.post('/api/app/workplaces', { peerId: id }), 400, 'bad_peer');
    bad(await hk.put(`/api/panel/profiles/${id}/staff`, { doctorIds: [doctor.id], reason: 'проверка связи' }), 400, 'not_clinic');
    await assert.rejects(db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [id, doctor.id]), /no doctors/); await assert.rejects(db.query(`INSERT INTO clinic_links(clinic_id, doctor_id, initiated_by) VALUES($1,$2,'doctor')`, [id, doctor.id]), /no doctors/);
  }
  const names = good(await doctor.get('/api/app/workplaces/search?q=a')).items; assert.equal(names.length, 0);
  assert.deepEqual(good(await doctor.get('/api/app/workplaces/search?q=la')).items.map((x) => x.id), []); assert.deepEqual(good(await doctor.get('/api/app/workplaces/search?q=al')).items.map((x) => x.id), [X.clinic.id]);
});

test('режим чтения: аптека и лаборатория открыты сразу, закрытый пациент им не пишет', async () => {
  const pid = good(await patient.get('/api/app/me')).id;
  await db.query(`INSERT INTO platform_settings(key, value) VALUES('read_only', '{"enabled":true}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  try {
    for (const [kind, name] of [['pharmacy', 'Rophar'], ['lab', 'Rolab']]) {
      const { id, c } = await make(kind, name);
      assert.equal((await db.query('SELECT is_open FROM users WHERE id = $1', [id])).rows[0].is_open, true);
      good(await c.post(A + '/branches', { name: 'Второй', address: 'Mashtots 5', phone: '+37477123123', tz: T }));
      assert.ok(good(await patient.get('/api/app/directory')).some((x) => x.id === id));
      await db.query('UPDATE users SET opened_at = NULL WHERE id = $1', [pid]);
      bad(await patient.post('/api/app/chats', { to: id }), 403, 'read_only');
      await db.query('UPDATE users SET opened_at = now() WHERE id = $1', [pid]);
      good(await patient.post('/api/app/chats', { to: id }));
    }
  } finally { await db.query(`DELETE FROM platform_settings WHERE key = 'read_only'`); await db.query('UPDATE users SET opened_at = now() WHERE id = $1', [pid]); }
});
