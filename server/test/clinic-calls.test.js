// Звонки пациента в медцентр, аптеку и лабораторию: кому звонит, кто отвечает, что видит пациент и что остаётся в журнале.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, cli, tokenFrom, Authenticator, Client } from './helpers.js';

let app, db, hk;
const X = {}, P = [], A = '/clinic/api/app/clinic', S = '/clinic/api/app', OFFER = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\n', ANSWER = 'v=0\r\no=- 3 4 IN IP4 127.0.0.1\r\ns=-\r\n';
const good = (r) => { assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
const bad = (r, status, error) => { assert.equal(r.status, status, JSON.stringify(r.json)); if (error) assert.equal(r.json.error, error); return r.json; };
async function enter(key, device) {
  const c = new Client(app), k = new Authenticator(), s = good(await c.post(A + '/activate', { key }));
  good(await c.post(A + '/activate/finish', { ticket: s.ticket, response: k.create(s.options), device, terms: true, phone: '+37477123456' }));
  c.unlock = async () => { const o = good(await c.post(A + '/unlock/options')); good(await c.post(A + '/unlock', { challengeId: o.challengeId, response: k.get(o.options) })); };
  await c.unlock(); return c;
}
async function make(kind, name) {
  const id = good(await hk.post('/api/panel/clinics', { ...(kind ? { kind } : {}), legalName: name, name, city: 'Ереван', email: name.toLowerCase() + '@org.am', timezone: 'Asia/Yerevan', currency: 'AMD', licenseNo: 'L1', licenseUntil: '2030-01-01', publicPhone: '+37410111111', owner: { name: 'Хозяин', phone: '+37499111111' } })).id;
  const mid = good(await hk.get('/api/panel/clinics/' + id)).members[0].id;
  const c = await enter(good(await hk.post(`/api/panel/clinics/${id}/members/${mid}/key`, { identity: 'document' })).code, 'Главный');
  good(await hk.post(`/api/panel/clinics/${id}/status`, { status: 'active', reason: 'документы проверены' }));
  await db.query('UPDATE profiles SET published = true WHERE user_id = $1', [id]);
  return { id, c, mid, main: good(await c.get(A + '/branches'))[0].id };
}
/** Сотрудник: должность и включены ли ему звонки. */
async function hire(o, name, body, on) {
  const id = good(await o.c.post(A + '/members', { name, ...body })).id;
  if (on) good(await o.c.patch(`${A}/members/${id}`, { permissions: [...perms(await o.c.get(A + '/members'), id), 'chats'] }));
  const c = await enter(good(await o.c.post(`${A}/members/${id}/key`)).code, name); c.id = id; return c;
}
const perms = (r, id) => good(r).find((m) => m.id === id).permissions;
const switchOn = async (o, id, on) => good(await o.c.patch(`${A}/members/${id}`, { permissions: [...perms(await o.c.get(A + '/members'), id).filter((p) => p !== 'chats'), ...(on ? ['chats'] : [])] }));
const call = (n, org, body = {}) => P[n].c.post(`/api/app/chats/${P[n].chat[org]}/calls`, { offer: OFFER, ...body });
const incoming = async (c) => good(await c.get(S + '/calls/incoming')), st = async (n, id) => good(await P[n].c.get('/api/app/calls/' + id));
const answer = (c, id) => c.post(`${S}/calls/${id}/answer`, { answer: ANSWER }), end = (c, id, reason) => c.post(`${S}/calls/${id}/end`, reason ? { reason } : {});
/** Все кабинеты закрыты: никто давно не спрашивал о звонках. */
const silence = () => db.query('UPDATE sessions SET calls_seen_at = NULL');
const log = async (c) => good(await c.get(A + '/audit')).filter((e) => e.action.startsWith('call.'));

before(async () => {
  ({ app, db } = await setup());
  const k1 = new Authenticator(), token = tokenFrom(cli('owner-init', 'Владелец'));
  hk = new Client(app); await hk.enroll(token, k1); await hk.enroll(token, new Authenticator()); await hk.login(k1); await hk.stepup(k1);
  X.clinic = await make(null, 'Alfa'); X.pharmacy = await make('pharmacy', 'Apteka'); X.lab = await make('lab', 'Labora');
  for (let i = 0; i < 3; i++) {
    const c = new Client(app); good(await c.post('/api/app/auth/sms/verify', { phone: '+3749920000' + i, code: '123456' })); const id = good(await c.get('/api/app/me')).id;
    await db.query('UPDATE users SET display_name = $2 WHERE id = $1', [id, 'Пациент ' + i]); P.push({ c, id, chat: {} });
    for (const k of Object.keys(X)) P[i].chat[k] = good(await c.post('/api/app/chats', { to: X[k].id })).id;
  }
  X.anna = await hire(X.clinic, 'Анна', { post: 'admin', branchIds: [X.clinic.main] }, true);
  X.boris = await hire(X.clinic, 'Борис', { post: 'reception', branchIds: [X.clinic.main] }, true);
  X.vera = await hire(X.clinic, 'Вера', { post: 'manager', branchIds: [X.clinic.main] }, false);
});
after(async () => { await app.close(); await db.end(); });

test('звонит владельцу и тем, кому он включил; отвечает первый, у остальных гаснет; имя сотрудника видно только внутри', async () => {
  const o = X.clinic.c, { anna, boris, vera } = X; await silence();
  bad(await vera.get(S + '/calls/incoming'), 403, 'missing_permission'); bad(await vera.get(S + '/chats'), 403); bad(await vera.get(S + '/ice'), 403);
  for (const c of [o, anna, boris]) assert.deepEqual(await incoming(c), {});
  const id = good(await call(0, 'clinic', { video: true })).id;
  for (const c of [o, anna, boris]) { const k = await incoming(c); assert.equal(k.id, id); assert.equal(k.from.name, 'Пациент 0'); assert.equal(k.video, true); }
  bad(await answer(vera, id), 403); bad(await end(vera, id, 'declined'), 403);
  good(await answer(boris, id)); bad(await answer(anna, id), 409, 'call_ended');
  assert.deepEqual(await incoming(anna), {}); assert.deepEqual(await incoming(boris), {});
  for (const r of ['declined', 'hangup', 'failed']) good(await end(anna, id, r)); assert.equal((await st(0, id)).status, 'active', 'чужой разговор не обрывается');
  await db.query(`UPDATE chat_calls SET answered_at = now() - interval '75 seconds' WHERE id = $1`, [id]);
  good(await end(boris, id)); const s = await st(0, id); assert.equal(s.status, 'ended'); assert.equal(s.phones, undefined, 'поговорили: номер не нужен'); assert.doesNotMatch(JSON.stringify(s), /Борис/);
  const inside = good(await anna.get(`${S}/chats/${P[0].chat.clinic}/messages`)).messages.at(-1); assert.equal(inside.answeredBy, 'Борис');
  const mine = await P[0].c.get(`/api/app/chats/${P[0].chat.clinic}/messages`); assert.equal(mine.json.messages.at(-1).type, 'call'); assert.doesNotMatch(JSON.stringify(mine.json), /Борис|answeredBy/);
  assert.doesNotMatch(JSON.stringify((await P[0].c.get('/api/app/calls')).json), /Борис/);
  const [e] = await log(o); assert.deepEqual([e.action, e.name, e.patient, e.after.video], ['call.answered', 'Борис', 'Пациент 0', true]); assert.ok(e.after.seconds >= 75); assert.equal(e.after.patient, undefined);
  assert.deepEqual(await log(vera), [], 'журнал звонков видит только владелец');
  assert.doesNotMatch(JSON.stringify(good(await hk.get(`/api/panel/clinics/${X.clinic.id}/audit`))), /call\./);
});

test('занят человек, а не медцентр: второй пациент дозванивается до свободного, двух разговоров у одного нет', async () => {
  const { anna, boris } = X; await silence(); await incoming(anna); await incoming(boris);
  const a = good(await call(0, 'clinic')).id; good(await answer(anna, a));
  const b = good(await call(1, 'clinic')).id; assert.deepEqual(await incoming(anna), {}, 'говорящему второй звонок не звонит'); assert.equal((await incoming(boris)).id, b);
  bad(await answer(anna, b), 409, 'busy'); good(await answer(boris, b));
  const no = bad(await call(2, 'clinic'), 409, 'busy'); assert.deepEqual(no.phones, [{ name: '', phone: '+37410111111' }]);
  assert.equal((await st(0, a)).status, 'active'); good(await end(anna, a)); good(await end(boris, b));
  assert.equal((await log(X.clinic.c)).find((e) => e.action === 'call.missed').after.why, 'busy');
});

test('отклонил один: звонит дальше у остальных; отклонили все: пациенту предлагают номер', async () => {
  const { anna, boris } = X; await silence(); await incoming(anna); await incoming(boris);
  const id = good(await call(0, 'clinic')).id; good(await end(anna, id, 'declined'));
  assert.deepEqual(await incoming(anna), {}); assert.equal((await incoming(boris)).id, id); assert.equal((await st(0, id)).status, 'ringing');
  good(await end(anna, id, 'declined')); assert.equal((await st(0, id)).status, 'ringing', 'второе окно того же человека');
  good(await end(boris, id, 'declined')); const s = await st(0, id); assert.equal(s.endReason, 'declined'); assert.equal(s.phones[0].phone, '+37410111111');
});

test('кабинеты закрыты или тариф без переписки: пациент сразу узнаёт и видит номер, пропущенный остаётся в переписке', async () => {
  const { anna } = X; await silence();
  assert.equal(bad(await call(0, 'clinic'), 409, 'nobody').phones.length, 1);
  const m = good(await anna.get(`${S}/chats/${P[0].chat.clinic}/messages`)).messages.at(-1); assert.deepEqual([m.call.result, m.answeredBy], ['missed', undefined]);
  await incoming(anna); await db.query(`UPDATE plan_features SET value = 'false' WHERE feature_key = 'chat.reply'`);
  bad(await call(0, 'clinic'), 409, 'nobody'); await db.query(`UPDATE plan_features SET value = 'true' WHERE feature_key = 'chat.reply'`);
  // Не взяли за минуту.
  const id = good(await call(0, 'clinic')).id; await db.query(`UPDATE chat_calls SET created_at = now() - interval '61 seconds' WHERE id = $1`, [id]);
  const s = await st(0, id); assert.equal(s.endReason, 'missed'); assert.equal(s.phones.length, 1);
  // Несколько филиалов: первым номер филиала, куда человек записан, одинаковые номера один раз, без номера филиал не показываем.
  const north = good(await X.clinic.c.post(A + '/branches', { name: 'Север', tz: 'Asia/Yerevan', phone: '+37410222222' })).id; good(await X.clinic.c.post(A + '/branches', { name: 'Юг', tz: 'Asia/Yerevan' }));
  assert.deepEqual((await st(0, id)).phones.map((p) => p.phone), ['+37410111111', '+37410222222']); assert.ok(north);
});

test('закрытый экран: звонок слышен без имени, ответить нельзя, пока не открыли', async () => {
  const { anna } = X; await silence(); await incoming(anna); const id = good(await call(1, 'clinic')).id;
  good(await anna.post(A + '/lock')); assert.deepEqual(await incoming(anna), { id, video: false, locked: true });
  bad(await answer(anna, id), 423, 'locked'); bad(await anna.get(S + '/chats'), 423);
  await anna.unlock(); assert.equal((await incoming(anna)).from.name, 'Пациент 1'); good(await answer(anna, id)); good(await end(anna, id));
  good(await X.vera.post(A + '/lock')); bad(await X.vera.get(S + '/calls/incoming'), 423); await X.vera.unlock();
});

test('право выключили во время разговора: он обрывается, переписка закрыта; переключатель есть только у владельца', async () => {
  const { anna, boris, vera } = X; await X.clinic.c.unlock(); await vera.unlock(); await silence(); await incoming(boris); await incoming(anna);
  const id = good(await call(2, 'clinic')).id; good(await answer(boris, id));
  await switchOn(X.clinic, boris.id, false); bad(await boris.get(`${S}/calls/${id}`), 403, 'missing_permission');
  good(await anna.get(`${S}/calls/${id}`)); await db.query(`UPDATE chat_calls SET callee_seen = now() - interval '21 seconds' WHERE id = $1`, [id]);
  good(await anna.get(`${S}/calls/${id}`)); assert.equal((await st(2, id)).endReason, 'lost', 'чужое окно разговор не продлевает');
  bad(await vera.patch(`${A}/members/${boris.id}`, { permissions: ['appts.view', 'chats'] }), 403, 'rights_exceed');
  good(await vera.patch(`${A}/members/${anna.id}`, { permissions: ['appts.view'] })); assert.ok(perms(await X.clinic.c.get(A + '/members'), anna.id).includes('chats'), 'управляющий её не выключит');
  await switchOn(X.clinic, vera.id, true); assert.deepEqual(await incoming(vera), {});
});

test('аптека и лаборатория: то же самое', async () => {
  for (const k of ['pharmacy', 'lab']) {
    await silence(); const o = X[k], a = await hire(o, 'Админ ' + k, { post: 'admin', branchIds: [o.main] }, false); bad(await a.get(S + '/calls/incoming'), 403, 'missing_permission');
    await o.c.unlock(); await switchOn(o, a.id, true); assert.deepEqual(await incoming(a), {});
    const id = good(await call(0, k)).id; assert.equal((await incoming(a)).id, id); good(await answer(a, id)); good(await end(a, id));
    const [e] = await log(o.c); assert.deepEqual([e.action, e.name], ['call.answered', 'Админ ' + k]);
  }
});

test('звонок пациенту из кабинета: кто звонил, видно только внутри; разговор одного не мешает другим', async () => {
  const { anna, vera } = X, boris = X.boris, chat = P[0].chat.clinic, dial = (c, n = 0) => c.post(`${S}/chats/${P[n].chat.clinic}/calls`, { offer: OFFER });
  await X.clinic.c.unlock(); await anna.unlock(); await switchOn(X.clinic, anna.id, true); await switchOn(X.clinic, vera.id, false); await silence();
  bad(await dial(vera), 403, 'missing_permission'); await switchOn(X.clinic, boris.id, true); await boris.unlock(); await incoming(boris); await incoming(anna);
  const id = good(await dial(anna)).id, k = good(await P[0].c.get('/api/app/calls/incoming')); assert.equal(k.id, id); assert.equal(k.from.name, 'Alfa'); assert.doesNotMatch(JSON.stringify(k), /Анна/);
  bad(await dial(boris), 409, 'busy');   // пациенту уже звонят
  const no = good(await boris.get(`${S}/chats/${chat}/messages`)).messages.at(-1); assert.deepEqual([no.call.result, no.calledBy], ['busy', 'Борис']);
  const b = good(await dial(boris, 1)).id; assert.equal(good(await anna.get(`${S}/calls/${id}`)).status, 'ringing', 'звонок коллеги чужой вызов не сбрасывает');
  assert.deepEqual(await incoming(anna), {}); bad(await call(2, 'clinic'), 409, 'busy');   // оба заняты своими вызовами
  good(await end(boris, id)); assert.equal(good(await anna.get(`${S}/calls/${id}`)).status, 'ringing', 'коллега чужой вызов не обрывает');
  good(await P[0].c.post(`/api/app/calls/${id}/answer`, { answer: ANSWER }));
  assert.equal(good(await boris.get(`${S}/calls/${id}`)).answer, null); assert.equal(good(await anna.get(`${S}/calls/${id}`)).answer, ANSWER);
  await db.query(`UPDATE chat_calls SET caller_seen = now() - interval '21 seconds' WHERE id = $1`, [b]); good(await boris.get(`${S}/calls/${id}`)); 
  good(await end(anna, id)); assert.equal(good(await P[0].c.get('/api/app/calls/' + id)).status, 'ended');
  const last = good(await boris.get(`${S}/chats/${chat}/messages`)).messages.filter((m) => m.call?.result === 'answered').at(-1); assert.deepEqual([last.me, last.calledBy], [true, 'Анна']);
  assert.doesNotMatch(JSON.stringify((await P[0].c.get(`/api/app/chats/${chat}/messages`)).json), /Анна|calledBy/);
  const c = good(await dial(anna, 1)).id; good(await P[1].c.post(`/api/app/calls/${c}/end`, { reason: 'declined' })); assert.equal(good(await anna.get(`${S}/calls/${c}`)).endReason, 'declined');
  const out = (await log(X.clinic.c)).filter((e) => e.action === 'call.out'), one = out.find((e) => e.after.seconds !== undefined); assert.deepEqual([one.name, one.patient], ['Анна', 'Пациент 0']);
  assert.deepEqual(out.filter((e) => e.after.why).map((e) => [e.name, e.after.why]).sort(), [['Анна', 'out_declined'], ['Борис', 'out_busy'], ['Борис', 'out_cancelled']]);
  good(await anna.post(A + '/lock')); bad(await dial(anna), 423, 'locked'); await anna.unlock();
});
