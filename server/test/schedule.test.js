// График врача и запись пациентов: правила, выходные, закрытые окна, запись только пациентом, перенос и отмена.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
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
  assert.equal((await P2.get(`/api/app/doctors/${doc}/slots?from=${day}&days=1`)).json.days[0].slots[0].free, false);
  assert.equal((await P2.get(`/api/app/doctors/${doc}/slots?from=${day}&days=1`)).json.days[0].slots[0].appt, undefined, 'другой пациент не видит, кто записан');

  const mv = await P.post(`/api/app/appointments/${a.json.id}/move`, { at: slots[1].at });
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
  assert.equal((await D.post('/api/app/notifications/delete', {})).json.removed, 1);
  assert.equal((await D.get('/api/app/notifications')).json.items.length, 0);
  assert.equal((await P.get('/api/app/notifications')).json.items.length, 1, 'у пациента остались');
});

test('выходной день, другие часы и закрытое окно', async () => {
  const D = U['Врач'].c, P = U['Пациент'].c, doc = U['Врач'].id, day = tomorrow();
  const next = new Date(Date.parse(day + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
  assert.equal((await D.put(`/api/app/schedule/days/${day}`, { off: true })).status, 200);
  assert.equal((await P.get(`/api/app/doctors/${doc}/slots?from=${day}&days=1`)).json.days[0].slots.length, 0);
  assert.equal((await D.put(`/api/app/schedule/days/${day}`, { off: false, ranges: [['15:00', '17:00']] })).status, 200);
  assert.deepEqual((await P.get(`/api/app/doctors/${doc}/slots?from=${day}&days=1`)).json.days[0].slots.map((x) => x.t), ['15:00', '16:00']);
  assert.equal((await D.post(`/api/app/schedule/days/${day}/reset`)).status, 200);
  const s = (await P.get(`/api/app/doctors/${doc}/slots?from=${next}&days=1`)).json.days[0].slots;
  assert.equal((await D.post('/api/app/schedule/blocks', { at: s[0].at, on: true })).status, 200);
  assert.equal((await P.get(`/api/app/doctors/${doc}/slots?from=${next}&days=1`)).json.days[0].slots[0].free, false);
  assert.equal((await D.get(`/api/app/schedule/calendar?from=${next}&days=1`)).json.days[0].slots[0].status, 'closed');
  assert.equal((await P.post('/api/app/appointments', { doctorId: doc, at: s[0].at })).status, 409, 'на закрытое окно не записаться');
  // Предел записей в день и горизонт записи.
  await D.put('/api/app/schedule/rules', { rules: { ...rules, maxPerDay: 1, horizon: 1 } });
  const far = new Date(Date.parse(day + 'T00:00:00Z') + 5 * 864e5).toISOString().slice(0, 10);
  assert.ok((await P.get(`/api/app/doctors/${doc}/slots?from=${far}&days=1`)).json.days[0].slots.every((x) => !x.free), 'дальше горизонта запись закрыта');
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
