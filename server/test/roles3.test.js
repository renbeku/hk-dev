// Ошибки третьей проверки ролей: записи медцентра, лист ожидания, услуги ушедшего врача, заявки людей и колокольчик панели.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client, openAlways, decide } from './helpers.js';
import { waitsTick } from '../src/routes/clinic-waits.js';
import { purgeUser } from '../src/purge.js';
import { tx } from '../src/lib.js';
import { addDays, dowOf, localDay, momentOf, toMin } from '../src/zone.js';

let app, db, hk, O, clinic, main, r1, r2, r3;
const D = {}, ID = {}, A = '/clinic/api/app/clinic', C = '/clinic/api/app', T = 'Asia/Yerevan';
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
const today = localDay(new Date(), T), mon = addDays(today, 7 + ((8 - dowOf(today)) % 7));
const at = (hm, day = mon) => momentOf(day, toMin(hm), T).toISOString();
const card = async (id) => good(await O.get(`${A}/appts/${id}`));
const set = async (id, status, x = {}) => O.post(`${A}/appts/${id}/status`, { v: (await card(id)).v, status, ...x });
const app1 = async (phone, role, name) => { const c = new Client(app); good(await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role, name })); const id = good(await c.get('/api/app/me')).id; await db.query('UPDATE users SET display_name = $2 WHERE id = $1', [id, name]); return [c, id]; };
const book = async (doctorId, hm, x = {}) => good(await O.post(A + '/appts', { doctorId, branchId: main.id, roomId: r1, at: at(hm), minutes: 30, patient: { name: 'Пациент ' + hm }, status: 'confirmed', ...x })).id;
/** Приём как будто сегодня: время ставим в базе, часы работы здесь не проверяются. */
const shift = (id, minutesAgo, status) => db.query(`UPDATE appointments SET starts_at = date_trunc('minute', now()) - make_interval(mins => $2), status = $3, ver = ver + 1 WHERE id = $1`, [id, minutesAgo, status]);
const change = async (c) => good(await c.get('/api/app/me/profile-change')).request;
const ask = (c, b) => c.post('/api/app/me/profile-change', b);

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), k = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, new Authenticator()); await hk.login(k1); await hk.stepup(k1);
  clinic = good(await hk.post('/api/panel/clinics', { legalName: 'Альфа', name: 'Альфа', city: 'Ереван', email: 'a@clinic.am', timezone: T, currency: 'AMD', owner: { name: 'Владелец', phone: '+37499111111' } })).id;
  await openAlways(db, clinic); await db.query(`UPDATE clinics SET status = 'active' WHERE user_id = $1`, [clinic]);
  const mid = good(await hk.get('/api/panel/clinics/' + clinic)).members[0].id, key = good(await hk.post(`/api/panel/clinics/${clinic}/members/${mid}/key`, { identity: 'document' })).code;
  O = new Client(app); const s = (await O.post(A + '/activate', { key })).json; good(await O.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device: 'Главный', terms: true, phone: '+37477123456' }));
  const o = good(await O.post(A + '/unlock/options')); good(await O.post(A + '/unlock', { challengeId: o.challengeId, response: k.get(o.options) }));
  main = good(await O.get(A + '/branches'))[0];
  [r1, r2, r3] = await Promise.all(['101', '102', '103'].map(async (name) => good(await O.post(`${A}/branches/${main.id}/rooms`, { name })).id));
  for (const [i, n] of ['anna', 'boris', 'vera'].entries()) { [D[n], ID[n]] = await app1('+3749920000' + i, 'doctor', 'Doc ' + n); await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, ID[n]]); }
  [D.pat, ID.pat] = await app1('+37499300001', 'patient', 'Ashot Petrosyan');
  await db.query(`INSERT INTO subscriptions(user_id, plan_id, effective_at) SELECT x, 'pro', now() FROM unnest($1::uuid[]) x`, [[clinic, ID.anna, ID.boris]]);
  for (const [d, r] of [['anna', r1], ['boris', r2]]) {
    good(await O.post(A + '/shifts', { doctorId: ID[d], branchId: main.id, roomId: r, from: mon, start: '09:00', end: '18:00' }));
    await db.query(`INSERT INTO clinic_doctor_hours(clinic_id, doctor_id, branch_id, week, slot, notice, horizon, max_per_day) VALUES($1,$2,$3,'{}',30,0,60,0) ON CONFLICT (clinic_id, doctor_id, branch_id) DO UPDATE SET notice = 0, horizon = 60`, [clinic, ID[d], main.id]);
  }
});
after(async () => { await app.close(); await db.end(); });

test('начатый приём перенесли на другой день: отметки о приходе снимаются', async () => {
  for (const status of ['arrived', 'started']) {
    const id = await book(ID.anna, '09:00'); await shift(id, 5, status);
    const c = await card(id); good(await O.patch(`${A}/appts/${id}`, { v: c.v, at: at('15:00'), reason: 'Попросил позже' }));
    const n = await card(id); assert.equal(n.status, 'confirmed');
    assert.deepEqual([n.log[0].action, n.log[0].before.status, n.log[0].after.status], ['move', status, 'confirmed'], 'видно в истории');
    good(await set(id, 'cancelled', { reason: 'Тест' }));
  }
  const id = await book(ID.anna, '09:00'); await shift(id, 5, 'arrived'); const c = await card(id);
  good(await O.patch(`${A}/appts/${id}`, { v: c.v, comment: 'Без переноса' })); assert.equal((await card(id)).status, 'arrived', 'обычная правка статус не трогает');
  good(await set(id, 'started')); good(await set(id, 'done'));
});

test('возврат из «Не явился»: кабинет уже отдали другому врачу', async () => {
  const a = await book(ID.anna, '09:00'), b = await book(ID.boris, '10:00', { roomId: r3 });
  await shift(a, 20, 'confirmed'); good(await set(a, 'no_show'));
  await shift(b, 20, 'confirmed'); await db.query('UPDATE appointments SET room_id = $2 WHERE id = $1', [b, r1]);
  bad(await set(a, 'arrived'), 409, 'room_busy'); assert.equal((await card(a)).status, 'no_show');
  good(await set(b, 'no_show')); good(await set(a, 'arrived'));
  good(await set(a, 'no_show')); await db.query(`INSERT INTO clinic_room_blocks(who, clinic_id, room_id, starts_at, ends_at) VALUES('Тест', $2, $1, now() - interval '1 hour', now() + interval '1 hour')`, [r1, clinic]);
  bad(await set(a, 'arrived'), 409, 'room_busy'); await db.query('DELETE FROM clinic_room_blocks WHERE room_id = $1', [r1]);
});

const mine = (doctorId, hm) => D.pat.post('/api/app/appointments', { doctorId, clinicId: clinic, at: at(hm) });
const waitOf = async (id) => (await db.query('SELECT status, offer_at FROM clinic_waits WHERE id = $1', [id])).rows[0];
test('лист ожидания: отказ медцентра оставляет пациента в нём, подтверждение закрывает', async () => {
  const x = good(await mine(ID.anna, '11:00')), pid = (await db.query('SELECT clinic_patient_id AS id FROM appointments WHERE id = $1', [x.id])).rows[0].id;
  good(await set(x.id, 'cancelled', { reason: 'Врач занят' }));
  const w = good(await O.post(A + '/waits', { patientId: pid, doctorId: ID.anna, branchId: main.id, minutes: 30, from: mon, till: mon })).id;
  const y = good(await mine(ID.anna, '11:00')); assert.equal((await waitOf(w)).status, 'waiting', 'пока ждёт подтверждения, лист не закрыт');
  await waitsTick(app); assert.equal((await waitOf(w)).offer_at, null, 'и другого времени не предлагаем');
  good(await set(y.id, 'cancelled', { reason: 'Врач занят' })); await waitsTick(app);
  const z = await waitOf(w); assert.equal(z.status, 'waiting'); assert.ok(z.offer_at, 'после отказа поиск продолжается');
  // Запись, которую медцентр не подтвердил, после её времени не бывает «Не явился».
  const u = good(await mine(ID.anna, '11:00')); await shift(u.id, 30, 'new'); assert.equal((await card(u.id)).unconfirmed, true);
  bad(await set(u.id, 'no_show'), 409, 'appt_unconfirmed'); await db.query('UPDATE appointments SET starts_at = $2 WHERE id = $1', [u.id, at('11:00')]);
  good(await set(u.id, 'confirmed', { roomId: r1 })); assert.equal((await waitOf(w)).status, 'booked'); assert.equal((await card(u.id)).unconfirmed, undefined);
});

test('лист ожидания предлагает те же окна, что видит пациент: кабинет смены закрыт, есть другой', async () => {
  await db.query(`INSERT INTO clinic_room_blocks(who, room_id, starts_at, ends_at, clinic_id) VALUES('Тест', $1, $2, $3, $4)`, [r1, at('09:00'), at('18:00'), clinic]);
  const id = good(await O.post(A + '/patients', { name: 'Ждёт время' })).id, add = async (x = {}) => good(await O.post(A + '/waits', { patientId: id, doctorId: ID.anna, branchId: main.id, minutes: 30, from: mon, till: mon, ...x })).id;
  const w = await add(), of = async () => good(await O.get(A + '/waits')).find((x) => x.id === w).offer, slots = good(await D.pat.get(`/api/app/doctors/${ID.anna}/slots?clinic=${clinic}&from=${mon}&days=1`)).days.flatMap((d) => d.slots).filter((s) => s.free);
  const o = await of(); assert.equal(new Date(o.at).toISOString(), slots[0].at); assert.equal(o.roomId, r3, 'и сразу называем свободный кабинет');
  good(await O.post(A + '/appts', { doctorId: ID.anna, branchId: main.id, roomId: o.roomId, at: o.at, minutes: 30, patientId: id })); assert.equal((await waitOf(w)).status, 'booked');
  const all = await add({ from: addDays(mon, 7), till: addDays(mon, 7) }); assert.equal((await waitOf(all)).offer_at, null);
  await db.query('DELETE FROM clinic_room_blocks WHERE room_id = $1', [r1]);
});

test('заявка на изменение данных: возврат к прежнему значению убирает правку', async () => {
  const c = D.vera, was = 'vera_old';
  await db.query(`UPDATE users SET city = 'Yerevan', login = $2 WHERE id = $1`, [ID.vera, was]);
  good(await ask(c, { name: 'Doc Oshibka' })); good(await ask(c, { name: 'Doc vera', city: 'Гюмри' }));
  assert.deepEqual((await change(c)).data, { city: 'Gyumri' }, 'имя вернули, город остался');
  good(await ask(c, { login: 'vera_new1' })); assert.equal(good(await ask(c, { login: was, city: 'Ереван' })).pending, false);
  assert.equal(await change(c), null, 'пустая заявка снята'); assert.equal(good(await hk.get('/api/panel/profile-changes')).length, 0);
  bad(await ask(c, { name: 'Doc vera' }), 400, 'nothing_to_change'); bad(await ask(c, { login: was }), 400, 'nothing_to_change');
  good(await ask(c, { page: { bio: 'С ошибкой', hours: 'Пн' } })); good(await ask(c, { page: { bio: '', hours: 'Пн' } }));
  assert.deepEqual((await change(c)).data, { page: { hours: 'Пн' } });
  assert.equal(good(await ask(c, { page: { bio: '', hours: '' } })).pending, false); assert.equal(await change(c), null);
  // Новое фото в заявке остаётся, даже если поля вернули.
  const d = D.boris;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  good(await ask(d, { name: 'Doc Oshibka' })); good(await d.upload('/api/app/me/avatar', png)); assert.equal(good(await ask(d, { name: 'Doc boris' })).pending, true);
  const r = await change(d); assert.deepEqual([r.data, r.photo], [{}, true]); good(await decide(hk, 'profile-changes', r.id, 'approve'));
  assert.equal(good(await d.get('/api/app/me')).name, 'Doc boris');
});

const S = A + '/services', svc = async (id) => good(await O.get(S)).items.find((s) => s.id === id);
const page = async () => (await db.query('SELECT services FROM profiles WHERE user_id = $1', [clinic])).rows[0].services.flatMap((g) => g.items.map((i) => [i.name, i.price]));
test('врач ушёл из медцентра: его цена и услуги уходят из каталога и со страницы', async () => {
  const mk = async (name, x) => good(await O.post(S, { category: 'Приём', name, minutes: 30, price: 1000000, ...x })).id;
  const both = await mk('Общая', { doctors: [ID.boris, ID.vera], prices: [{ doctorId: ID.vera, price: 500000 }] }), own = await mk('Только Вера', { doctors: [ID.vera] }), all = await mk('Все врачи');
  good(await O.post(S + '/publish')); const p = good(await hk.get('/api/panel/profile-changes')).find((x) => x.user_id === clinic); good(await decide(hk, 'profile-changes', p.id, 'approve'));
  assert.deepEqual(await page(), [['Все врачи', 10000], ['Общая', 5000], ['Только Вера', 10000]]);
  good(await O.put(`${S}/${all}`, { category: 'Приём', name: 'Все врачи', minutes: 30, price: 1200000 })); good(await O.post(S + '/publish'));
  good(await O.post(C + '/workplaces/remove', { peerId: ID.vera }));
  assert.deepEqual(await page(), [['Все врачи', 10000], ['Общая', 10000]], 'непроверенная цена на страницу не попала');
  const wait = (await db.query(`SELECT data->'page'->'services' AS s FROM profile_change_requests WHERE user_id = $1 AND status = 'pending'`, [clinic])).rows[0].s;
  assert.deepEqual(wait.flatMap((g) => g.items.map((i) => [i.name, i.price])), [['Все врачи', 12000], ['Общая', 10000]], 'и в заявке её больше нет');
  const b = await svc(both), o = await svc(own); assert.deepEqual([b.doctors, b.prices, b.noDoctors], [[ID.boris], [], false]); assert.equal(o.noDoctors, true);
  const n = (await db.query(`SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'clinic_services'`, [clinic])).rows; assert.equal(n.length, 1); assert.match(n[0].body, /Только Вера/); assert.doesNotMatch(n[0].body, /Общая/);
  good(await O.put(`${S}/${both}`, { category: 'Приём', name: 'Общая', minutes: 30, price: 1000000, doctors: b.doctors, prices: b.prices }));
  // Сохранили, никого не отметив, или загрузили файл: услуга всё ещё скрыта, а не «все врачи».
  good(await O.put(`${S}/${own}`, { category: 'Приём', name: 'Только Вера', minutes: 45, price: 1000000, doctors: [], prices: [] })); assert.deepEqual([(await svc(own)).noDoctors, (await svc(own)).minutes], [true, 45]);
  good(await O.post(S + '/import', { items: [{ category: 'Приём', name: 'Только Вера', price: 1100000 }] })); assert.equal((await svc(own)).noDoctors, true);
  good(await O.put(`${S}/${own}`, { category: 'Приём', name: 'Только Вера', minutes: 45, price: 1100000, doctors: [ID.boris] })); assert.equal((await svc(own)).noDoctors, false);
  // Аккаунт врача стёрли совсем: правило то же.
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [clinic, ID.vera]); const gone = await mk('Снова Вера', { doctors: [ID.vera] });
  await tx(db, (q) => purgeUser(q, ID.vera, app)); assert.equal((await svc(gone)).noDoctors, true);
});

test('место работы не одобряется, если аккаунт врача или медцентра не работает', async () => {
  const [c, id] = await app1('+37499200009', 'doctor', 'Doc Off'), l = good(await c.post('/api/app/workplaces', { peerId: clinic })).id;
  good(await O.post(`${C}/workplaces/${l}/accept`)); const go = (act, b = {}) => hk.post(`/api/panel/workplaces/${l}/${act}`, b), st = (u, s) => db.query('UPDATE users SET status = $2 WHERE id = $1', [u, s]);
  for (const s of ['suspended', 'deleted']) { await st(id, s); bad(await go('approve'), 409, 'workplace_doctor_off'); }
  await st(id, 'active'); await st(clinic, 'suspended'); bad(await go('approve'), 409, 'workplace_clinic_off'); await st(clinic, 'active');
  assert.equal((await db.query('SELECT 1 FROM clinic_staff WHERE doctor_id = $1', [id])).rowCount, 0);
  // Одобрение и блокировка в одно время: одобрение ждёт и видит уже новый статус.
  const q = await db.connect(); await q.query('BEGIN'); await q.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [id]);
  const r = go('approve'); await new Promise((ok) => setTimeout(ok, 150)); await q.query('COMMIT'); q.release(); bad(await r, 409, 'workplace_doctor_off');
  good(await go('reject', { reason: 'Аккаунт врача заблокирован' }));
});

test('колокольчик: повторная заявка на верификацию видна после «Очистить»', async () => {
  const inbox = async () => good(await hk.get('/api/panel/inbox')), has = (b) => b.items.some((i) => i.title === 'Заявки на верификацию');
  good(await D.anna.post('/api/app/verification-request')); let b = await inbox(); assert.ok(has(b));
  good(await hk.post('/api/panel/inbox/clear', { ids: b.ids })); assert.equal(has(await inbox()), false);
  good(await D.anna.post('/api/app/verification-request')); assert.equal(has(await inbox()), false, 'та же заявка не возвращается');
  good(await hk.post(`/api/panel/profiles/${ID.anna}/recommend`, { note: 'Нет документов', reject: true })); good(await D.anna.post('/api/app/verification-request'));
  assert.ok(has(await inbox()), 'новая заявка видна');
});
