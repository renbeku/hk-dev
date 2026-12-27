// Поздравления пациентов от медцентра: кто получает, отказ, лимиты, история, права и то, чего медцентру не видно.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, openAlways } from './helpers.js';
import { secret } from '../src/clinic-book.js';
import { OCCASIONS, PEOPLE, isOpen, verdict, yearOf } from '../src/greetings.js';
import { lineOf, localize } from '../src/lang.js';
import { addDays, localDay } from '../src/zone.js';
import { when } from '../src/booking.js';

let app, db, hk, O, P, S, N, clinic, other, doc, main, north;
const A = '/clinic/api/app/clinic', T = 'Asia/Yerevan', today = localDay(new Date(), T);
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); };
const born = (year) => { const d = `${year}${today.slice(4)}`; return d.endsWith('-02-29') && year % 4 ? `${year}-02-28` : d; };
async function join(cid, mid, by) {
  const key = good(by ? await by.post(`${A}/members/${mid}/key`) : await hk.post(`/api/panel/clinics/${cid}/members/${mid}/key`, { identity: 'document' })).code, c = new Client(app), k = new Authenticator();
  const s = (await c.post(A + '/activate', { key })).json;
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device: 'ПК', terms: true, phone: '+37477123456' }));
  c.k = k; return c;
}
const unlock = async (c) => { const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: c.k.get(o.options) })); };
/** Пациент с аккаунтом. app: записался сам; иначе аккаунт привязал сотрудник. */
async function person(login, birth, { sex = 'Женский', self = true, branch = main.id, cid = clinic } = {}) {
  const c = new Client(app);
  good(await c.post('/api/app/auth/register', { login, password: 'Secret12', last: 'Test', first: 'Test', mid: '', birth: '1990-01-01', sex, city: 'Ереван', email: login + '@example.com', phone: '+374771' + String(Math.random()).slice(2, 7) }));
  c.id = (await db.query('UPDATE users SET birth = $2 WHERE login = $1 RETURNING id', [login, birth])).rows[0].id;
  c.card = (await db.query('INSERT INTO clinic_patients(clinic_id, user_id, name, branch_id) VALUES($1,$2,$3,$4) RETURNING id', [cid, c.id, login, cid === clinic ? branch : null])).rows[0].id;
  if (self) await visit(c, cid, branch);
  return c;
}
let shift = 0;
const visit = (c, cid = clinic, branch = main.id) => db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, kind, status, clinic_id, clinic_patient_id, branch_id, source) VALUES($1,$2, now() - make_interval(days => $3), 30, 'offline', 'done', $4, $5, $6, 'app')`, [doc, c.id, 100 + shift++, cid, c.card, cid === clinic ? branch : null]);
const list = async (c = O, q = '') => good(await c.get(A + '/greetings' + q)), bday = async (c = O) => { const { to, rest } = (await list(c)).occasions.find((x) => x.key === 'birthday'); return [to, rest]; };
/** Точный разбор по причинам, которого кабинет не показывает. */
const count = async () => { const out = {}; for (const p of (await db.query(PEOPLE, [clinic, today])).rows) { const v = verdict(p, 'birthday', today, { birth: secret(app.cfg).open(p.birth_enc, `clinic_patient|${p.id}|birth`) }); if (v) out[v] = (out[v] || 0) + 1; } return out; };
const got = async (c) => good(await c.get('/api/app/notifications')).items.filter((n) => n.kind === 'clinic_greeting');

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), k2 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, k2); await hk.login(k1); await hk.stepup(k1);
  const mk = async (name, email) => good(await hk.post('/api/panel/clinics', { legalName: name, name, city: 'Ереван', email, timezone: T, currency: 'AMD', owner: { name: 'Владелец ' + name, phone: '+37499111111' } })).id;
  clinic = await mk('Альфа', 'a@clinic.am'); other = await mk('Бета', 'b@clinic.am'); await openAlways(db, clinic, other);
  const own = async (cid) => join(cid, good(await hk.get('/api/panel/clinics/' + cid)).members[0].id);
  O = await own(clinic); P = await own(other);
  doc = (await db.query(`INSERT INTO users(role, status, display_name, login, city) VALUES('doctor','active','Анна','anna_doc','Ереван') RETURNING id`)).rows[0].id;
  main = good(await O.get(A + '/branches'))[0]; await unlock(O);
  north = good(await O.post(A + '/branches', { name: 'Север', tz: T })).id;
  const add = async (post, branchId) => join(clinic, good(await O.post(A + '/members', { name: post + branchId.slice(0, 3), post, branchIds: [branchId] })).id, O);
  await unlock(O); N = await add('admin', north); S = await add('reception', main.id);
});
after(async () => { await app.close(); await db.end(); });

test('отправляют владелец и администратор, остальным закрыто', async () => {
  bad(await S.get(A + '/greetings'), 403, 'missing_permission'); bad(await S.post(A + '/greetings', { occasion: 'birthday' }), 403);
  const m = good(await O.get(A + '/members')), rec = m.find((x) => x.post === 'reception');
  assert.ok(m.find((x) => x.post === 'admin').permissions.includes('greet') && !rec.permissions.includes('greet'));
  await O.req('PATCH', `${A}/members/${rec.id}`, { permissions: ['appts.view', 'greet'] });
  bad(await S.get(A + '/greetings'), 403);
  bad(await O.post(A + '/greetings', { occasion: 'birthday' }), 409, 'greet_nobody');
  bad(await O.post(A + '/greetings', { occasion: 'sale' }), 400);
});

test('кто получает: сам записался, есть 16 лет, не отказался', async () => {
  const anna = await person('anna_p', born(1990)), kid = await person('kid_p', born(+today.slice(0, 4) - 12)), nick = await person('nick_p', born(1985), { self: false });
  const no = await person('no_p', born(1980)), far = await person('far_p', addDays(today, -40).replace(/^\d{4}/, '1990')), up = await person('up_p', born(1970), { branch: north });
  await person('alien_p', born(1990), { cid: other });
  // Аккаунт привязал сотрудник: о дне рождения медцентр не узнаёт даже по числу. Внесённая им самим дата считается.
  assert.deepEqual(await bday(), ['few', 'few']);
  good(await O.req('PATCH', `${A}/patients/${nick.card}`, { birth: born(1985) })); assert.deepEqual(await count(), { to: 3, young: 1, account: 1 });
  good(await no.req('PUT', '/api/app/me/greetings/' + clinic, { on: false })); assert.deepEqual(await count(), { to: 2, young: 1, account: 1, off: 1 });
  assert.deepEqual(await bday(N), ['few', 0], 'администратор филиала видит своих');
  // Двойное нажатие: уходит один раз.
  const two = await Promise.all([1, 2].map(() => O.post(A + '/greetings', { occasion: 'birthday' })));
  assert.deepEqual(two.map((r) => r.status).sort(), [200, 409]); assert.equal((await db.query('SELECT sent FROM clinic_greetings')).rows[0].sent, 2);
  assert.deepEqual(await count(), { sent: 2, young: 1, account: 1, off: 1 }); assert.deepEqual(await bday(), [0, 5]); bad(await N.post(A + '/greetings', { occasion: 'birthday' }), 409, 'greet_nobody');
  for (const [c, n] of [[anna, 1], [up, 1], [kid, 0], [nick, 0], [no, 0], [far, 0]]) assert.equal((await got(c)).length, n);
  const n = (await got(anna))[0]; assert.deepEqual([n.who, n.what, n.rest, n.clinic], ['Альфа', 'С днём рождения!', OCCASIONS.birthday.text, { id: clinic, off: false }]);
  assert.equal((await db.query("SELECT count(*)::int n FROM chats")).rows[0].n, 0, 'в переписку не попадает');
});

test('история: число полное, имена только с разрешения показывать дату рождения', async () => {
  const h = (await list()).history; assert.equal(h.length, 1); assert.deepEqual([h[0].sent, h[0].by, h[0].title], ['few', 'Владелец Альфа', 'С днём рождения!']);
  const open = async (c = O) => good(await c.get(`${A}/greetings/${h[0].id}`)), id = async (l) => (await db.query('SELECT p.id, p.user_id FROM clinic_patients p JOIN users u ON u.id = p.user_id WHERE u.login = $1', [l])).rows[0];
  assert.deepEqual(await open(), { people: [] });
  const a = await id('anna_p'), up = await id('up_p'), card = async (x) => good(await O.get(`${A}/patients/${x.id}`)).greetings.map((g) => g.occasion);
  assert.deepEqual(await card(a), [], 'карточка тоже не выдаёт день рождения');
  await db.query("INSERT INTO clinic_consents(user_id, clinic_id, version, lang) VALUES($1,$2,'2026-12-28','ru')", [a.user_id, clinic]);
  good(await O.req('PATCH', `${A}/patients/${up.id}`, { birth: born(1970) }));
  assert.deepEqual((await open()).people.map((p) => p.name), ['anna_p']); assert.deepEqual(await card(a), ['birthday']);
  assert.deepEqual((await open(N)).people, [], 'чужой филиал без имён');
  bad(await P.get(`${A}/greetings/${h[0].id}`), 404); assert.equal((await list(P)).history.length, 0);
  const log = (await db.query("SELECT after FROM clinic_audit WHERE action = 'greet.send' AND result = 'ok'")).rows; assert.deepEqual(log.map((r) => r.after), [{ greeting: 'birthday' }]);
  assert.ok(!JSON.stringify((await db.query('SELECT * FROM clinic_greetings')).rows).includes('anna_p'), 'имён в истории нет');
});

test('«Не получать» действует сразу, для одного медцентра и переживает новую запись', async () => {
  const c = await person('off_p', born(1991)); await db.query('INSERT INTO clinic_patients(clinic_id, user_id, name) VALUES($1,$2,$3)', [other, c.id, 'off_p']);
  await db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, kind, status, clinic_id, clinic_patient_id, source) SELECT $1, $2, now() - interval '9 days', 30, 'offline', 'done', $3, id, 'app' FROM clinic_patients WHERE clinic_id = $3 AND user_id = $2`, [doc, c.id, other]);
  good(await c.req('PUT', '/api/app/me/greetings/' + clinic, { on: false })); good(await c.req('PUT', '/api/app/me/greetings/' + clinic, { on: false }));
  assert.deepEqual(good(await c.get('/api/app/me/greetings')), [{ id: clinic, name: 'Альфа' }]);
  await visit(c); bad(await O.post(A + '/greetings', { occasion: 'birthday' }), 409, 'greet_nobody');
  good(await P.post(A + '/greetings', { occasion: 'birthday' })); assert.equal((await got(c)).length, 1, 'другой медцентр поздравил');
  good(await c.req('PUT', '/api/app/me/greetings/' + clinic, { on: true })); good(await O.post(A + '/greetings', { occasion: 'birthday' })); assert.equal((await got(c)).length, 2);
  await db.query('INSERT INTO user_blocks(blocker_id, blocked_id) VALUES($1,$2)', [c.id, clinic]);
  assert.equal((await bday())[0], 0); bad(await new Client(app).get('/api/app/me/greetings'), 401);
  bad(await O.get('/clinic/api/app/me/greetings'), 403);
});

test('дни отправки, год и один раз в день', () => {
  assert.deepEqual(['2026-12-24', '2026-12-25', '2027-01-07', '2027-01-08'].map((d) => isOpen('new_year', d)), [false, true, true, false]);
  assert.deepEqual([yearOf('new_year', '2026-12-31'), yearOf('new_year', '2027-01-02'), yearOf('birthday', '2026-12-31')], [2027, 2027, 2026]);
  assert.ok(isOpen('women', '2027-03-08') && !isOpen('women', '2027-03-09') && isOpen('birthday', '2027-05-05'));
  const p = { user_id: 1, booked: true, adult: true, off: false, had: [], today: false, account: { birth: '2000-02-29', sex: 'Мужской' } };
  assert.equal(verdict(p, 'birthday', '2027-02-28', {}), 'to'); assert.equal(verdict(p, 'birthday', '2028-02-28', {}), null);
  assert.equal(verdict(p, 'women', '2027-03-08', { sex: 'Женский' }), null, 'пол берём из аккаунта'); assert.equal(verdict({ ...p, today: true }, 'health', '2027-04-07', {}), 'today');
  assert.equal(verdict({ ...p, had: ['new_year2027'] }, 'new_year', '2027-01-02', {}), 'sent');
});

test('тексты на трёх языках, без цен, ссылок и рекламы; push без повода и медцентра', () => {
  for (const [key, o] of Object.entries(OCCASIONS)) for (const l of ['en', 'hy']) {
    const n = localize({ kind: 'clinic_greeting', title: o.title, body: `X. ${o.text}`, who: 'X' }, l), w = lineOf(n, l);
    assert.ok(!/[а-яё]/i.test(n.title + n.body), `${key} ${l}`); assert.equal(w.who, 'X'); assert.ok(w.rest && !/^[.։\s]/.test(w.rest)); assert.ok(!/https?:|%|\d{3}/.test(n.body));
    assert.ok(!/[а-яё]/i.test(localize({ kind: 'clinic_greeting', title: 'Вас поздравляют в HealKap', body: '' }, l).title));
  }
});

test('из карточки: поздравить одного, только с его разрешения', async () => {
  const c = await person('one_p', born(1988)), d = await person('two_p', born(1989)), url = `${A}/patients/${c.card}`, one = (who, x) => who.post(A + '/greetings', { occasion: 'birthday', patientId: x.card });
  assert.deepEqual(good(await O.get(url)).greet, []); bad(await one(O, c), 409, 'greet_not_now');
  await db.query("INSERT INTO clinic_consents(user_id, clinic_id, version, lang) VALUES($1,$2,'2026-12-28','ru')", [c.id, clinic]);
  assert.ok(good(await O.get(url)).greet.includes('birthday'));
  bad(await one(S, c), 403, 'missing_permission'); bad(await one(N, c), 409, 'greet_not_now'); bad(await one(P, c), 409, 'greet_not_now');
  // Отказался: кнопка на месте, ответ общий.
  good(await c.req('PUT', '/api/app/me/greetings/' + clinic, { on: false })); assert.ok(good(await O.get(url)).greet.includes('birthday')); bad(await one(O, c), 409, 'greet_not_now'); good(await c.req('PUT', '/api/app/me/greetings/' + clinic, { on: true }));
  good(await one(O, c)); assert.equal((await got(c)).length, 1); assert.equal((await got(d)).length, 0, 'остальным не ушло');
  assert.ok(!good(await O.get(url)).greet.length, 'сегодня уже поздравили'); bad(await one(O, c), 409, 'greet_not_now');
});

test('карточка по просьбе пациента: без приёмов стирается, с приёмами закрывается; только владелец', async () => {
  const c = await person('close_p', born(1987)), e = await person('empty_p', born(1986), { self: false }), rm = (who, id) => who.post(`${A}/patients/${id}/remove`), end = (who, id, b = { termOver: true }) => who.post(`${A}/patients/${id}/erase`, b);
  const row = async (x) => (await db.query('SELECT closed_at, closed_by FROM clinic_patients WHERE id = $1', [x.card])).rows[0], names = async (who = O) => good(await who.post(A + '/patients/search', {})).map((p) => p.name);
  const book = async (x, status) => (await db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, kind, status, clinic_id, clinic_patient_id, branch_id, source) VALUES($1,$2, now() + interval '3 days', 30, 'offline', $3, $4, $5, $6, 'app') RETURNING id, number`, [doc, x.id, status, clinic, x.card, main.id])).rows[0];
  await db.query("INSERT INTO clinic_consents(user_id, clinic_id, version, lang) VALUES($1,$2,'2026-12-28','ru')", [c.id, clinic]);
  await db.query('UPDATE clinic_sessions SET stepup_until = NULL').catch(() => db.query('UPDATE sessions SET stepup_until = NULL'));
  for (const w of [N, S]) { bad(await rm(w, c.card), 403); bad(await end(w, c.card), 403); bad(await w.get(A + '/patients/closed'), 403); }
  bad(await rm(O, c.card), 403, 'stepup_required'); bad(await end(O, c.card), 403, 'stepup_required'); await unlock(O); await unlock(P);
  bad(await rm(P, c.card), 404, 'patient_not_found'); bad(await end(O, c.card), 404, 'patient_not_found');
  // Есть предстоящая запись: сначала её отменяют.
  const a = await book(e, 'pending'); bad(await rm(O, e.card), 409, 'patient_booked'); await db.query("UPDATE appointments SET status = 'cancelled' WHERE id = $1", [a.id]);
  await db.query("INSERT INTO notifications(user_id, kind, title, body) VALUES($1,'appt_new','Запись',$2), ($1,'appt_new','Запись',$3)", [clinic, `№ ${a.number} · empty_p`, `№ ${a.number}1 · other_p`]);
  assert.deepEqual(good(await rm(O, e.card)), { closed: false }); assert.equal(await row(e), undefined);
  assert.equal((await db.query('SELECT 1 FROM appointments WHERE id = $1', [a.id])).rowCount, 0); assert.deepEqual((await db.query("SELECT body FROM notifications WHERE user_id = $1 AND title = 'Запись'", [clinic])).rows.map((r) => r.body), [`№ ${a.number}1 · other_p`]);
  assert.equal((await db.query('SELECT 1 FROM users WHERE id = $1', [e.id])).rowCount, 1, 'аккаунт пациента не тронут');
  // Приёмы были: карточка закрыта, её нет ни в списке, ни в поиске, ни в поздравлениях, разрешение отозвано.
  const lastNo = (await db.query("SELECT number FROM appointments WHERE clinic_patient_id = $1 AND status = 'done'", [c.card])).rows[0].number;
  await db.query("INSERT INTO notifications(user_id, kind, title, body) VALUES($1,'appt_new','Закрытие',$2), ($1,'appt_new','Закрытие',$3), ($4,'appt_new','Закрытие','close_p · приём')", [clinic, `№ ${lastNo} · close_p · 29 дек., 10:00`, `№ ${lastNo}1 · other_p`, doc]);
  const before = (await count()).to; assert.deepEqual(good(await rm(O, c.card)), { closed: true }); assert.ok((await row(c)).closed_at && (await row(c)).closed_by);
  assert.ok(!(await names()).includes('close_p')); bad(await O.get(`${A}/patients/${c.card}`), 404); bad(await O.req('PATCH', `${A}/patients/${c.card}`, { city: 'Гюмри' }), 404); bad(await rm(O, c.card), 404);
  bad(await O.post(A + '/patients', { name: 'Close', nick: 'close_p' }), 409, 'patient_closed'); bad(await O.post(A + '/greetings', { occasion: 'birthday', patientId: c.card }), 409, 'greet_not_now');
  assert.equal((await db.query('SELECT 1 FROM clinic_consents WHERE user_id = $1 AND revoked_at IS NULL', [c.id])).rowCount, 0);
  if (before > 1) { good(await O.post(A + '/greetings', { occasion: 'birthday' })); } assert.equal((await got(c)).length, 0, 'общее поздравление закрытому не уходит');
  const list1 = good(await O.get(A + '/patients/closed')); assert.deepEqual(list1.map((p) => p.name), ['close_p']); assert.ok(list1[0].last); assert.equal(good(await P.get(A + '/patients/closed')).length, 0);
  // Прошлый приём в расписании остаётся. Имя, комментарий и причины видит только владелец, телефона и ника нет ни у кого.
  const gone = (await db.query("SELECT id, ver, to_char(starts_at - interval '1 day', 'YYYY-MM-DD') AS day FROM appointments WHERE clinic_patient_id = $1 AND status = 'done'", [c.card])).rows[0], inList = async (w) => good(await w.get(`${A}/appts?from=${gone.day}&days=3`)).appts.find((x) => x.id === gone.id);
  await db.query('UPDATE appointments SET branch_id = $2, comment_enc = $3 WHERE id = $1', [gone.id, main.id, secret(app.cfg).seal('Звонить close_p', `appt_comment|${gone.id}`)]);
  await db.query("INSERT INTO clinic_appt_log(appt_id, who, action, reason_enc) VALUES($1,'Пациент close_p','create',NULL), ($1,'x','edit',$2)", [gone.id, secret(app.cfg).seal('Просил close_p', `appt_reason|${gone.id}`)]);
  assert.deepEqual([(await inList(O)).patient, (await inList(O)).cardClosed], ['close_p', true]); assert.deepEqual([(await inList(S)).patient, (await inList(S)).cardClosed], ['', true]);
  const own1 = good(await O.get(`${A}/appts/${gone.id}`)), his = good(await S.get(`${A}/appts/${gone.id}`));
  assert.deepEqual(own1.patient, { closed: true, name: 'close_p', number: list1[0].number }); assert.equal(own1.comment, 'Звонить close_p');
  assert.deepEqual(his.patient, { closed: true, name: '', number: null }); assert.ok(!JSON.stringify(his).includes('close_p')); assert.equal(his.status, 'done');
  assert.deepEqual([own1, his].map((x) => x.log.map((l) => l.who)), [['x', 'Пациент close_p'], ['x', 'Пациент']]);
  // Уведомления медцентра с именем пропали уже при закрытии, соседний номер и уведомление врача остались.
  assert.deepEqual((await db.query("SELECT body FROM notifications WHERE title = 'Закрытие' ORDER BY body")).rows.map((r) => r.body), ['close_p · приём', `№ ${lastNo}1 · other_p`].sort());
  assert.ok(!JSON.stringify(good(await O.get('/clinic/api/app/notifications'))).includes('close_p'));
  await db.query("DELETE FROM notifications WHERE title = 'Закрытие'");
  await db.query("UPDATE appointments SET status = 'no_show' WHERE id = $1", [gone.id]); bad(await O.post(`${A}/appts/${gone.id}/status`, { v: gone.ver, status: 'arrived' }), 409, 'patient_closed'); await db.query("UPDATE appointments SET status = 'done' WHERE id = $1", [gone.id]);
  // Уведомления врача: стираются этого пациента, нынешнее и прежнее время, а у полного тёзки остаются.
  const past = (await db.query("SELECT id, starts_at FROM appointments WHERE clinic_patient_id = $1 AND status = 'done'", [c.card])).rows[0], old = new Date(+past.starts_at - 864e5), alien = new Date(+past.starts_at - 5 * 864e5);
  await db.query("INSERT INTO clinic_appt_log(appt_id, who, action, before, after) VALUES($1,'x','move',$2,$3)", [past.id, { at: old }, { at: past.starts_at }]);
  await db.query("INSERT INTO clinic_patients(clinic_id, name) VALUES($1,'close_p')", [clinic]);
  for (const at of [past.starts_at, old, alien]) await db.query("INSERT INTO notifications(user_id, kind, title, body) VALUES($1,'appt_moved','Врачу',$2)", [doc, `close_p · ${when(at, T)}`]);
  await db.query("INSERT INTO notifications(user_id, kind, title, body, actor_id) VALUES($1,'appt_free','Лист',$2,$3), ($1,'appt_free','Лист',$2,NULL)", [clinic, 'close_p · Анна', c.id]);
  // Стереть закрытую можно только с подтверждением, что срок закончился.
  bad(await end(O, c.card, {}), 400); bad(await end(O, c.card, { termOver: false }), 400); bad(await end(P, c.card), 404); good(await end(O, c.card)); assert.equal(await row(c), undefined);
  assert.deepEqual((await db.query("SELECT body FROM notifications WHERE title = 'Врачу'")).rows.map((r) => r.body), [`close_p · ${when(alien, T)}`]); assert.equal((await db.query("SELECT 1 FROM notifications WHERE title = 'Лист'")).rowCount, 1, 'тёзку из листа ожидания не трогаем');
  const log = (await db.query("SELECT action, target FROM clinic_audit WHERE action IN ('patient.close','patient.erase') AND result = 'ok' ORDER BY id")).rows;
  assert.deepEqual(log.map((r) => r.action), ['patient.erase', 'patient.close', 'patient.erase']); assert.ok(log.every((r) => /^№ \d+$/.test(r.target)), 'без имени');
});
