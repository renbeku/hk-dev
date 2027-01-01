// График врача и запись пациентов: правила, выходные, закрытые окна, запись только пациентом, перенос и отмена.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup, Client, ENV } from './helpers.js';
import { hmac } from '../src/crypto.js';

let app, db;
const U = {};
before(async () => {
  ({ app, db } = await setup());
  const mk = async (name, phone, role) => {
    const c = new Client(app);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    const id = (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id;
    await db.query('UPDATE users SET display_name = $2 WHERE id = $1', [id, name]);
    U[name] = { c, id };
  };
  await mk('Пациент', '+37499700001');
  await mk('Пациент2', '+37499700002');
  await mk('Врач', '+37499700003', 'doctor');
  await mk('Врач2', '+37499700004', 'doctor');
  await mk('Клиника', '+37499700005', 'clinic');
});

test('к врачу без медцентра не записаться; после подключения запись открывается', async () => {
  const P = U['Пациент'].c, doc = U['Врач'].id, org = U['Клиника'].id, url = `/api/app/doctors/${doc}/slots?days=7`;
  assert.deepEqual((await P.get(url)).json, { booking: false, reason: 'not_connected', days: [] });
  const at = new Date(Date.now() + 3 * 864e5).toISOString();
  const no = await P.post('/api/app/appointments', { doctorId: doc, at }); assert.equal(no.status, 409); assert.equal(no.json.error, 'not_connected');
  assert.equal((await P.get(`/api/app/doctors/${org}/slots`)).json.reason, 'not_connected', 'у медцентра нет ни одного врача');
  assert.equal((await U['Врач'].c.get('/api/app/schedule/calendar')).json.connected, false);
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [org, doc]);
  await db.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2)', [org, U['Врач2'].id]);
  assert.equal((await P.get(url)).json.booking, true); assert.equal((await P.get(`/api/app/doctors/${org}/slots`)).json.booking, true);
  assert.equal((await P.get(`${url}&clinic=${U['Пациент2'].id}`)).json.reason, 'not_connected', 'чужой медцентр');
  const c = (await U['Врач'].c.get('/api/app/schedule/calendar')).json; assert.equal(c.connected, true); assert.equal(c.managed, false);
  await db.query("UPDATE users SET status = 'suspended' WHERE id = $1", [org]);
  assert.equal((await P.get(url)).json.reason, 'not_connected', 'медцентр заблокирован');
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [org]);
});
after(async () => { await app.close(); await db.end(); });

const rules = { slot: 60, week: { 0: [['10:00', '14:00']], 1: [['10:00', '14:00']], 2: [['10:00', '14:00']], 3: [['10:00', '14:00']], 4: [['10:00', '14:00']], 5: [['10:00', '14:00']], 6: [['10:00', '14:00']] }, breaks: [['12:00', '13:00']], horizon: 20, notice: 0, maxPerDay: 0 };
const tomorrow = () => { const d = new Date(Date.now() + 2 * 864e5); return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Yerevan' }).format(d); };

test('врач задаёт правила графика; пациенту видны свободные окна', async () => {
  const D = U['Врач'].c, P = U['Пациент'].c;
  assert.equal((await P.get('/api/app/schedule')).status, 403, 'у пациента нет графика');
  assert.equal((await D.put('/api/app/schedule/rules', { rules: { ...rules, slot: 7 } })).status, 400);
  assert.equal((await D.put('/api/app/schedule/rules', { rules: { ...rules, week: { 1: [['14:00', '10:00']] } } })).status, 400);
  assert.equal((await D.put('/api/app/schedule/rules', { rules })).status, 200);
  for (const bad of [ { ...rules, week: { 1: [[['10:00'], ['14:00']]] } }, { ...rules, breaks: [[['12:00'], '13:00']] } ]) {
    assert.equal((await D.put('/api/app/schedule/rules', { rules: bad })).status, 400);
    assert.deepEqual((await db.query('SELECT rules FROM doctor_schedules WHERE user_id = $1', [U['Врач'].id])).rows[0].rules, rules);
  }
  const day = tomorrow();
  const s = (await P.get(`/api/app/doctors/${U['Врач'].id}/slots?from=${day}&days=1`)).json;
  assert.deepEqual(s.days[0].slots.map((x) => x.t), ['10:00', '11:00', '13:00'], 'перерыв 12–13 исключён');
  assert.ok(s.days[0].slots.every((x) => x.free));
  assert.equal(s.days[0].slots[0].at.endsWith('06:00:00.000Z'), true, 'Ереван UTC+4');
});

test('запись: только пациент; занятое окно второй раз не занять; врач видит, кто записан; отмена и перенос', async () => {
  const D = U['Врач'].c, D2 = U['Врач2'].c, P = U['Пациент'].c, P2 = U['Пациент2'].c, doc = U['Врач'].id;
  const day = tomorrow(), slots = (await P.get(`/api/app/doctors/${doc}/slots?from=${day}&days=1`)).json.days[0].slots;
  const r = await D2.post('/api/app/appointments', { doctorId: doc, at: slots[0].at });
  assert.equal(r.status, 403); assert.equal(r.json.error, 'pro_cannot_book', 'врач не записывается к другому врачу');
  const a = await P.post('/api/app/appointments', { doctorId: doc, at: slots[0].at, service: 'Консультация' });
  assert.equal(a.status, 200); assert.equal(a.json.minutes, 60);
  assert.equal((await P2.post('/api/app/appointments', { doctorId: doc, at: slots[0].at })).status, 409);
  assert.equal((await P2.post('/api/app/appointments', { doctorId: doc, at: new Date(Date.parse(slots[0].at) + 15 * 60000).toISOString() })).status, 409, 'не по сетке графика');
  const cal = (await D.get(`/api/app/schedule/calendar?from=${day}&days=1`)).json.days[0].slots;
  assert.equal(cal[0].status, 'booked'); assert.equal(cal[0].appt.patient, 'Пациент');
  assert.equal((await P2.get(`/api/app/doctors/${doc}/slots?from=${day}&days=1`)).json.days[0].slots.some((x) => x.at === slots[0].at), false, 'занятое окно не показываем');
  assert.equal((await P2.get(`/api/app/doctors/${doc}/slots?from=${day}&days=1`)).json.days[0].slots[0].appt, undefined, 'другой пациент не видит, кто записан');

  await db.query('UPDATE appointments SET reminded_at = now() WHERE id = $1', [a.json.id]);
  const mv = await P.post(`/api/app/appointments/${a.json.id}/move`, { at: slots[1].at });
  assert.equal((await db.query('SELECT reminded_at FROM appointments WHERE id = $1', [a.json.id])).rows[0].reminded_at, null, 'о новом времени напомним ещё раз');
  assert.equal(mv.status, 200);
  const list = (await P.get('/api/app/appointments')).json;
  assert.equal(list.length, 1); assert.equal(new Date(list[0].at).toISOString(), slots[1].at); assert.equal(list[0].doctor.name, 'Dr Врач');
  assert.equal((await P2.post(`/api/app/appointments/${a.json.id}/cancel`)).status, 404, 'чужую запись не отменить');
  assert.equal((await D.post(`/api/app/appointments/${a.json.id}/cancel`)).status, 200, 'врач отменяет запись');
  assert.equal((await P.get('/api/app/appointments')).json[0].status, 'cancelled');
  // Уведомления: врачу — новая запись и перенос, пациенту — отмена врачом; прочитать — счётчик обнуляется.
  const dn = (await D.get('/api/app/notifications')).json;
  assert.deepEqual(dn.items.map((n) => n.kind).sort(), ['appt_moved', 'appt_new']);
  assert.equal(dn.unread, 2);
  const pn = (await P.get('/api/app/notifications')).json;
  assert.equal(pn.items[0].kind, 'appt_cancelled');
  assert.equal(pn.items[0].title, 'Запись отменена врачом');
  assert.equal((await P2.get('/api/app/notifications')).json.items.length, 0, 'чужие уведомления не видны');
  await D.post('/api/app/notifications/read', {});
  assert.equal((await D.get('/api/app/notifications/count')).json.unread, 0);
  // Очистка: свайпом одно, кнопкой «Очистить» — все; чужие не удаляются.
  const [n1] = dn.items;
  assert.equal((await P.post('/api/app/notifications/delete', { ids: [n1.id] })).json.removed, 0, 'чужое уведомление не удалить');
  assert.equal((await D.post('/api/app/notifications/delete', { ids: [n1.id] })).json.removed, 1);
  assert.equal((await D.get('/api/app/notifications')).json.items.length, 1);
  assert.equal((await D.post('/api/app/notifications/delete', { ids: [] })).status, 400);
  for (const body of [{ id: n1.id }, { typo: true }, { ids: [n1.id], typo: 1 }]) {
    assert.equal((await D.post('/api/app/notifications/delete', body)).status, 400);
    assert.equal((await D.get('/api/app/notifications')).json.items.length, 1, 'опечатка не стирает всё');
  }
  assert.equal((await D.post('/api/app/notifications/delete', {})).json.removed, 1);
  assert.equal((await D.get('/api/app/notifications')).json.items.length, 0);
  assert.equal((await P.get('/api/app/notifications')).json.items.length, 1, 'у пациента остались');
});

test('выходной день, другие часы и закрытое окно', async () => {
  const D = U['Врач'].c, P = U['Пациент'].c, doc = U['Врач'].id, day = tomorrow();
  const next = new Date(Date.parse(day + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
  assert.equal((await D.put(`/api/app/schedule/days/${day}`, { off: true })).status, 200);
  assert.equal((await P.get(`/api/app/doctors/${doc}/slots?from=${day}&days=1`)).json.days.some((d) => d.day === day), false);
  assert.equal((await D.put(`/api/app/schedule/days/${day}`, { off: false, ranges: [['15:00', '17:00']] })).status, 200);
  assert.deepEqual((await P.get(`/api/app/doctors/${doc}/slots?from=${day}&days=1`)).json.days[0].slots.map((x) => x.t), ['15:00', '16:00']);
  assert.equal((await D.post(`/api/app/schedule/days/${day}/reset`)).status, 200);
  const s = (await P.get(`/api/app/doctors/${doc}/slots?from=${next}&days=1`)).json.days[0].slots;
  assert.equal((await D.post('/api/app/schedule/blocks', { at: s[0].at, on: true })).status, 200);
  assert.equal((await P.get(`/api/app/doctors/${doc}/slots?from=${next}&days=1`)).json.days[0].slots.some((x) => x.at === s[0].at), false);
  assert.equal((await D.get(`/api/app/schedule/calendar?from=${next}&days=1`)).json.days[0].slots[0].status, 'closed');
  assert.equal((await P.post('/api/app/appointments', { doctorId: doc, at: s[0].at })).status, 409, 'на закрытое окно не записаться');
  // Предел записей в день и горизонт записи.
  await D.put('/api/app/schedule/rules', { rules: { ...rules, maxPerDay: 1, horizon: 1 } });
  const far = new Date(Date.parse(day + 'T00:00:00Z') + 5 * 864e5).toISOString().slice(0, 10);
  assert.ok((await P.get(`/api/app/doctors/${doc}/slots?from=${far}&days=1`)).json.days.length === 0, 'дальше горизонта запись закрыта');
});

test('в поиске врач всегда первым видит себя, дальше — по логике платформы', async () => {
  for (const name of ['Врач', 'Врач2']) {
    const dir = (await U[name].c.get('/api/app/directory')).json;
    assert.equal(dir[0].id, U[name].id, name + ' — первым у себя');
    assert.equal(dir[0].me, true);
    assert.equal(dir.filter((d) => d.me).length, 1);
  }
  const pd = (await U['Пациент'].c.get('/api/app/directory')).json;
  assert.ok(!pd.some((d) => d.me), 'у пациента «это вы» нет');
});

test('смена длительности приёма: окно, которое пересекается с записью на другое время, занято; перенос сам себе не мешает', async () => {
  const D = U['Врач2'].c, P = U['Пациент'].c, P2 = U['Пациент2'].c, doc = U['Врач2'].id, day = tomorrow();
  const slots = async () => Object.fromEntries((await P2.get(`/api/app/doctors/${doc}/slots?from=${day}&days=1`)).json.days[0].slots.map((s) => [s.t, s]));
  await D.put('/api/app/schedule/rules', { rules: { ...rules, slot: 30, breaks: [] } });
  const s30 = await slots();
  const a = await P.post('/api/app/appointments', { doctorId: doc, at: s30['10:30'].at });
  assert.equal(a.status, 200);
  await D.put('/api/app/schedule/rules', { rules: { ...rules, slot: 60, breaks: [] } });
  const s60 = await slots(), ten = s30['10:00'].at;
  assert.equal(s60['10:00'], undefined, '10:00–11:00 пересекается с записью 10:30–11:00');
  assert.equal(s60['11:00'].free, true, 'соседнее окно свободно');
  assert.equal((await P2.post('/api/app/appointments', { doctorId: doc, at: ten })).status, 409);
  const cal = (await D.get(`/api/app/schedule/calendar?from=${day}&days=1`)).json.days[0].slots;
  assert.deepEqual(cal.slice(0, 2).map((s) => [s.t, s.status]), [['10:00', 'busy'], ['10:30', 'booked']]);
  // Та же запись переносится на 10:00: пересекается только сама с собой.
  assert.equal((await P.post(`/api/app/appointments/${a.json.id}/move`, { at: ten })).status, 200);
  // Приём стал короче: запись на час закрывает оба получасовых окна.
  await D.put('/api/app/schedule/rules', { rules: { ...rules, slot: 30, breaks: [] } });
  const back = await slots();
  assert.equal(back['10:30'], undefined); assert.equal(back['11:00'].free, true);
  await P.post(`/api/app/appointments/${a.json.id}/cancel`);
});

test('возможность «Запись на приём»: отключена платформой, тарифом или лично — записаться нельзя', async () => {
  const D = U['Врач2'].c, P = U['Пациент'].c, doc = U['Врач2'].id, day = tomorrow(), url = `/api/app/doctors/${doc}/slots?from=${day}&days=1`;
  const at = (await P.get(url)).json.days[0].slots[0].at;
  const a = await P.post('/api/app/appointments', { doctorId: doc, at });
  assert.equal(a.status, 200, 'на бесплатном тарифе запись по умолчанию открыта');
  const closed = async (what) => {
    const s = (await P.get(url)).json;
    assert.equal(s.booking, false, what); assert.deepEqual(s.days, [], what);
    const next = new Date(Date.parse(at) + 30 * 60000).toISOString();
    const r = await P.post('/api/app/appointments', { doctorId: doc, at: next });
    assert.equal(r.status, 403, what); assert.equal(r.json.error, 'booking_off');
    assert.equal((await P.post(`/api/app/appointments/${a.json.id}/move`, { at: next })).status, 403, what + ': перенос');
    assert.equal((await D.get('/api/app/schedule/calendar?days=1')).json.booking, false, what + ': врач это видит');
  };
  await db.query(`UPDATE platform_settings SET value = '["booking"]' WHERE key = 'disabled_features'`);
  await closed('платформа');
  await db.query(`UPDATE platform_settings SET value = '[]' WHERE key = 'disabled_features'`);
  await db.query(`UPDATE plan_features SET value = 'false' WHERE plan_id = 'free' AND feature_key = 'booking'`);
  await closed('тариф');
  await db.query(`UPDATE plan_features SET value = 'true' WHERE plan_id = 'free' AND feature_key = 'booking'`);
  assert.equal((await P.get(url)).json.booking, true);
  assert.equal((await P.post(`/api/app/appointments/${a.json.id}/cancel`)).status, 200);
});

test('после начала приёма запись не отменить: пациент может оставить отзыв', async () => {
  const D = U['Врач2'].c, P = U['Пациент'].c;
  const id = (await db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, service, kind, status) VALUES($1,$2, now() - interval '2 hours', 30, '', 'offline', 'confirmed') RETURNING id`, [U['Врач2'].id, U['Пациент'].id])).rows[0].id;
  for (const c of [D, P]) {
    const r = await c.post(`/api/app/appointments/${id}/cancel`);
    assert.equal(r.status, 409); assert.equal(r.json.error, 'already_started');
  }
  const before = (await db.query('SELECT starts_at, ver FROM appointments WHERE id=$1', [id])).rows[0];
  const free = (await P.get(`/api/app/doctors/${U['Врач2'].id}/slots?from=${tomorrow()}&days=7`)).json.days.flatMap(d => d.slots).find(s => s.free);
  assert.ok(free, 'есть доступное будущее окно');
  const move = await P.post(`/api/app/appointments/${id}/move`, { at: free.at });
  assert.equal(move.status, 409); assert.equal(move.json.error, 'not_booked');
  assert.deepEqual((await db.query('SELECT starts_at, ver FROM appointments WHERE id=$1', [id])).rows[0], before);
  const due = (await P.get('/api/app/reviews/due')).json.items.find((x) => x.id === id);
  assert.ok(due, 'отзыв доступен'); assert.match(due.t, /^\d\d:\d\d$/);
});

test('время записи приходит по часам врача, а не телефона', async () => {
  const id = (await db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, service, kind, status) VALUES($1,$2, '2031-03-04T21:30:00Z', 30, '', 'offline', 'confirmed') RETURNING id`, [U['Врач2'].id, U['Пациент'].id])).rows[0].id;
  const a = (await U['Пациент'].c.get('/api/app/appointments')).json.find((x) => x.id === id);
  assert.deepEqual([a.day, a.t], ['2031-03-05', '01:30']);
});

test('пациент видит свободные дни до конца открытой записи и может записаться на последний', async () => {
  const D = U['Врач2'], P = U['Пациент2'].c, ask = readFileSync(new URL('../../cabinet.js', import.meta.url), 'utf8').match(/slots\?days=(\d+)/)[1];   // сколько дней просит приложение
  const last = async (n) => { assert.equal((await D.c.put('/api/app/schedule/rules', { rules: { ...rules, horizon: n } })).status, 200); const r = await P.get(`/api/app/doctors/${D.id}/slots?days=${ask}`); assert.equal(r.status, 200); return r.json.days; };
  const on = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Yerevan' }).format(new Date(Date.now() + n * 864e5));
  for (const n of [14, 90, 180]) { const d = await last(n); assert.equal(d.at(-1).day, on(n)); assert.ok(d.length >= n, 'без пропусков'); }
  const d = await last(90); assert.equal((await P.post('/api/app/appointments', { doctorId: D.id, at: d.at(-1).slots[0].at, service: 'Консультация' })).status, 200);
});

test('личный календарь: пропуск времени весной, повтор осенью и сохранённый приём', async (t) => {
  const { calendar } = await import('../src/booking.js');
  const { localDay, localTime } = await import('../src/zone.js');
  const doc = (await db.query("INSERT INTO users(role, status, display_name) VALUES('doctor','active','Врач') RETURNING id")).rows[0].id;
  await db.query("INSERT INTO clinics(user_id, legal_name, status, timezone) VALUES($1,'Тест','active','Europe/Berlin')", [doc]);
  const week = { 0: [['01:30', '03:00']], 6: [['01:30', '03:00']] };
  await db.query('INSERT INTO doctor_schedules(user_id, rules) VALUES($1,$2)', [doc, { ...rules, week, slot: 30 }]);
  t.mock.method(Date, 'now', () => Date.parse('2027-03-20T12:00Z'));
  const slots = async (day, tz = 'Europe/Berlin') => {
    const list = (await calendar(db, doc, day, 1, { own: true })).days[0].slots;
    for (const s of list) {
      assert.equal(localDay(new Date(s.at), tz), day);
      assert.equal(localTime(s.at, tz), s.t);
    }
    return list;
  };
  const ordinary = ['01:30', '02:00', '02:30'];
  assert.deepEqual((await slots('2027-03-27')).map((s) => s.t), ordinary);
  assert.deepEqual((await slots('2027-03-28')).map((s) => [s.t, s.status]), [['01:30', 'free']]);
  await db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, service, kind, status)
    VALUES($1,$2,'2027-03-28T01:00Z',30,'Консультация','online','confirmed')`, [doc, U['Пациент'].id]);
  assert.deepEqual((await slots('2027-03-28')).map((s) => [s.t, s.status]), [['01:30', 'free'], ['03:00', 'booked']]);
  assert.deepEqual((await slots('2027-10-31')).map((s) => s.at), ['2027-10-30T23:30:00.000Z', '2027-10-31T01:00:00.000Z', '2027-10-31T01:30:00.000Z']);
  for (const tz of ['Asia/Yerevan', 'Asia/Kathmandu', 'Australia/Lord_Howe']) {
    await db.query('UPDATE clinics SET timezone = $2 WHERE user_id = $1', [doc, tz]);
    assert.deepEqual((await slots('2027-10-03', tz)).map((s) => s.t), tz === 'Australia/Lord_Howe' ? ['01:30', '02:30'] : ordinary);
  }
});
