// Главный админ, названия, зарплаты и штрафы, общий чат команды.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, localDay } from '../src/zone.js';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';

let app, db;
const S = {}, K = {}, ID = {};
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor'));
  const k1 = new Authenticator();
  const c = new Client(app); await c.enroll(token, k1); await c.enroll(token, new Authenticator());
  S.owner = new Client(app); await S.owner.login(k1); await S.owner.stepup(k1);
});
after(async () => { await app.close(); await db.end(); });

async function join(by, name, body) {
  const inv = await by.post('/api/panel/admins/invite', { name, ...body });
  assert.equal(inv.status, 200, JSON.stringify(inv.json));
  const k = new Authenticator(); const c = new Client(app);
  await c.enroll(tokenFrom(inv.json.inviteLink), k); await c.login(k);
  S[name] = c; K[name] = k; ID[name] = inv.json.id;
  return c;
}

test('главного админа создаёт только супер админ; главный руководит обычными, но не главными', async () => {
  await join(S.owner, 'Head', { head: true, title: 'Управляющий' });
  await join(S.owner, 'Head2', { head: true });
  const me = (await S.Head.get('/api/panel/me')).json;
  assert.equal(me.head, true); assert.equal(me.title, 'Управляющий');
  assert.ok(me.permissions.includes('moderate') && me.permissions.includes('stats'), 'у главного все права админа');
  // Главный приглашает модератора; главного пригласить не может.
  await join(S.Head, 'Mod', { permissions: ['moderate'] });
  assert.equal((await S.Head.post('/api/panel/admins/invite', { name: 'Новый главный', head: true })).status, 403);
  // Обычный админ управлять персоналом не может.
  assert.equal((await S.Mod.get('/api/panel/admins')).status, 403);
  assert.equal((await S.Mod.post('/api/panel/admins/invite', { name: 'Y', permissions: ['moderate'] })).status, 403);
  // Роль, права, название модератору — можно; главному и себе — нет.
  const roles = (await S.Head.get('/api/panel/roles')).json.roles;
  assert.equal((await S.Head.patch(`/api/panel/admins/${ID.Mod}/role`, { roleId: roles[0].id, reason: 'Повышение' })).status, 200);
  assert.equal((await S.Head.patch(`/api/panel/admins/${ID.Mod}/title`, { title: 'Старший модератор', reason: 'Назначение' })).status, 200);
  assert.equal((await S.Head.patch(`/api/panel/admins/${ID.Head2}/title`, { title: 'Никто', reason: 'Попытка' })).status, 403);
  assert.equal((await S.Head.patch(`/api/panel/admins/${ID.Head}/title`, { title: 'Король', reason: 'Себе' })).status, 403);
  assert.equal((await S.Head.post(`/api/panel/admins/${ID.Head2}/suspend`, { reason: 'Попытка' })).status, 403);
  // Список: главный видит всех, управлять может только обычными.
  const list = (await S.Head.get('/api/panel/admins')).json;
  assert.equal(list.find((a) => a.id === ID.Mod).can_manage, true);
  assert.equal(list.find((a) => a.id === ID.Head2).can_manage, false);
  // Заблокировать и разморозить модератора.
  assert.equal((await S.Head.post(`/api/panel/admins/${ID.Mod}/suspend`, { reason: 'Нарушение' })).status, 200);
  assert.equal((await S.Mod.get('/api/panel/me')).status, 401, 'сеансы завершены');
  assert.equal((await S.Head.post(`/api/panel/admins/${ID.Mod}/restore`, { reason: 'Исправился' })).status, 200);
  await S.Mod.login(K.Mod);
  // Разжаловать модератора — снимаются права.
  assert.equal((await S.Head.post(`/api/panel/admins/${ID.Mod}/demote`, { reason: 'Понижение' })).status, 200);
  assert.deepEqual((await S.Mod.get('/api/panel/me')).json.permissions, []);
  // Супер админ: разжаловать главного и снова назначить, заблокировать, удалить.
  assert.equal((await S.owner.post(`/api/panel/admins/${ID.Head2}/demote`, { reason: 'Понижение' })).status, 200);
  assert.equal((await S.Head2.get('/api/panel/me')).json.head, false);
  assert.equal((await S.owner.post(`/api/panel/admins/${ID.Head2}/promote`, { reason: 'Повышение' })).status, 200);
  assert.equal((await S.Head2.get('/api/panel/me')).json.head, true);
  assert.equal((await S.owner.post(`/api/panel/admins/${ID.Head2}/suspend`, { reason: 'Заморозка' })).status, 200);
  assert.equal((await S.owner.post(`/api/panel/admins/${ID.Head2}/restore`, { reason: 'Разморозка' })).status, 200);
  assert.equal((await S.owner.post(`/api/panel/admins/${ID.Head2}/delete`, { reason: 'Увольнение', confirm: true })).status, 200);
  assert.ok(!(await S.owner.get('/api/panel/admins')).json.some((a) => a.id === ID.Head2), 'удалённого нет в списке');
  await S.Head2.login(K.Head2);
  assert.equal((await S.Head2.get('/api/panel/me')).status, 401, 'удалённый не входит');
});

test('зарплаты и бухгалтерия: оклад, начисление за месяц, премия, штраф, выплата', async () => {
  const H = S.Head;
  assert.equal((await H.put(`/api/panel/staff/${ID.Mod}/salary`, { salaryMinor: 5000000, reason: 'Оклад' })).status, 200);
  assert.equal((await H.put(`/api/panel/staff/${ID.Head}/salary`, { salaryMinor: 99900000, reason: 'Себе' })).status, 403, 'себе — нет');
  assert.equal((await S.owner.put(`/api/panel/staff/${ID.Head}/salary`, { salaryMinor: 9000000, reason: 'Оклад главного' })).status, 200);
  assert.equal((await S.Mod.put(`/api/panel/staff/${ID.Mod}/salary`, { salaryMinor: 1, reason: 'Себе' })).status, 403);
  const month = localDay().slice(0, 7), next = addDays(month + '-28', 7).slice(0, 7);
  for (const m of [next, '2030-05']) assert.equal((await S.owner.post('/api/panel/staff/payroll', { month: m, reason: 'Зарплата' })).json.error, 'future_month', m);
  assert.equal((await H.get('/api/panel/staff/pay')).json.thisMonth, month);
  const pr = (await H.post('/api/panel/staff/payroll', { month, reason: 'Зарплата' })).json;
  assert.equal(pr.people, 1, 'главный начисляет только подчинённым'); assert.deepEqual(pr.total, [{ currency: 'USD', amount: 5000000 }]);
  assert.equal((await H.post('/api/panel/staff/payroll', { month, reason: 'Ещё раз' })).json.people, 0, 'повторно не начисляется');
  assert.equal((await S.owner.post('/api/panel/staff/payroll', { month, reason: 'Зарплата' })).json.people, 1, 'супер админ — главному');
  assert.equal((await H.post(`/api/panel/staff/${ID.Mod}/entry`, { kind: 'bonus', amountMinor: 1000000, reason: 'За скорость' })).status, 200);
  const fine = (await H.post(`/api/panel/staff/${ID.Mod}/entry`, { kind: 'fine', amountMinor: 500000, reason: 'Опоздание' })).json.id;
  assert.equal((await H.post(`/api/panel/staff/${ID.Mod}/entry`, { kind: 'payout', amountMinor: 2000000, reason: 'Аванс' })).status, 200);
  let me = (await S.Mod.get('/api/panel/staff/me')).json;
  assert.deepEqual(me.balance, [{ currency: 'USD', amount: 5000000 + 1000000 - 500000 - 2000000 }]);
  assert.equal(me.entries.length, 4);
  // Отмена ошибочного штрафа.
  assert.equal((await H.post(`/api/panel/staff/entries/${fine}/cancel`, { reason: 'Ошибка' })).status, 200);
  me = (await S.Mod.get('/api/panel/staff/me')).json;
  assert.deepEqual(me.balance, [{ currency: 'USD', amount: 4000000 }]);
  const pay = (await H.get('/api/panel/staff/pay?month=' + month)).json;
  const m = pay.staff.find((x) => x.id === ID.Mod);
  assert.deepEqual(m.money, [{ currency: 'USD', salary: 5000000, bonus: 1000000, fine: 0, payout: 2000000, balance: 4000000 }]);
  assert.equal(pay.totals.length, 1); assert.equal(pay.totals[0].payroll, 14000000);
  assert.equal(pay.staff.find((x) => x.id === ID.Head).can_manage, false);
  assert.equal((await S.Mod.get('/api/panel/staff/pay')).status, 403);
  assert.equal((await S.owner.get('/api/panel/staff/me')).status, 403, 'у супер админа нет зарплаты');
});

test('чат команды: пишут админы, супер админ читает и пишет, чат главных, блокировки на время и навсегда, выключение', async () => {
  assert.equal((await S.Mod.post('/api/panel/staff/chat', { body: 'Всем привет' })).status, 200);
  assert.equal((await S.Head.post('/api/panel/staff/chat', { body: 'Привет!' })).status, 200);
  const ch = (await S.Mod.get('/api/panel/staff/chat')).json;
  assert.deepEqual(ch.messages.map((m) => m.body), ['Всем привет', 'Привет!']);
  assert.equal(ch.messages[0].mine, true); assert.equal(ch.canModerate, false);
  assert.equal((await S.Head.get('/api/panel/staff/chat')).json.canModerate, true);
  // Супер админ читает общий чат и пишет в него.
  assert.deepEqual((await S.owner.get('/api/panel/staff/chat')).json.messages.map((m) => m.body), ['Всем привет', 'Привет!']);
  assert.equal((await S.owner.post('/api/panel/staff/chat', { body: 'Всем хорошего дня' })).status, 200);
  const om = (await S.Mod.get('/api/panel/staff/chat')).json.messages.at(-1);
  assert.equal(om.name, 'Супер админ'); assert.equal(om.owner, true);
  // Чат главных: супер админ и главные админы; обычному админу закрыт.
  assert.equal((await S.owner.post('/api/panel/staff/chat', { channel: 'heads', body: 'Планёрка в 10' })).status, 200);
  assert.equal((await S.Head.post('/api/panel/staff/chat', { channel: 'heads', body: 'Буду' })).status, 200);
  assert.deepEqual((await S.Head.get('/api/panel/staff/chat?channel=heads')).json.messages.map((m) => m.body), ['Планёрка в 10', 'Буду']);
  assert.equal((await S.Mod.get('/api/panel/staff/chat?channel=heads')).status, 403);
  assert.equal((await S.Mod.post('/api/panel/staff/chat', { channel: 'heads', body: 'x' })).status, 403);
  assert.ok(!(await S.Mod.get('/api/panel/staff/chat')).json.messages.some((m) => m.body === 'Буду'), 'каналы не смешиваются');
  // Главный запрещает писать на 60 минут.
  assert.equal((await S.Head.post(`/api/panel/staff/chat/${ID.Mod}/ban`, { minutes: 60, reason: 'Флуд' })).status, 200);
  const b = await S.Mod.post('/api/panel/staff/chat', { body: 'Можно?' });
  assert.equal(b.status, 403); assert.equal(b.json.error, 'chat_banned');
  assert.ok((await S.Mod.get('/api/panel/staff/chat')).json.ban.until);
  // Срок истёк — снова можно.
  await db.query(`UPDATE staff_chat_bans SET until = now() - interval '1 second' WHERE user_id = $1`, [ID.Mod]);
  assert.equal((await S.Mod.post('/api/panel/staff/chat', { body: 'Снова тут' })).status, 200);
  // Навсегда и разблокировка.
  await S.Head.post(`/api/panel/staff/chat/${ID.Mod}/ban`, { reason: 'Совсем' });
  assert.equal((await S.Mod.post('/api/panel/staff/chat', { body: 'x' })).status, 403);
  assert.equal((await S.Head.post(`/api/panel/staff/chat/${ID.Mod}/unban`, {})).status, 200);
  assert.equal((await S.Mod.post('/api/panel/staff/chat', { body: 'Спасибо' })).status, 200);
  // Главного блокирует только супер админ.
  assert.equal((await S.Mod.post(`/api/panel/staff/chat/${ID.Head}/ban`, { reason: 'x' })).status, 403);
  assert.equal((await S.owner.post(`/api/panel/staff/chat/${ID.Head}/ban`, { minutes: 5, reason: 'Пауза' })).status, 200);
  const mem = (await S.owner.get('/api/panel/staff/chat/members')).json.members;
  assert.equal(mem.find((x) => x.id === ID.Head).banned, true);
  // Выключить чат может только супер админ.
  assert.equal((await S.Head.put('/api/panel/staff/chat/settings', { enabled: false })).status, 403);
  assert.equal((await S.owner.put('/api/panel/staff/chat/settings', { enabled: false })).status, 200);
  assert.equal((await S.Mod.get('/api/panel/staff/chat')).json.enabled, false);
  assert.equal((await S.Mod.post('/api/panel/staff/chat', { body: 'x' })).json.error, 'chat_disabled');
  assert.equal((await S.Mod.get('/api/panel/me')).json.staffChat, false);
  assert.equal((await S.owner.get('/api/panel/staff/chat')).json.enabled, false, 'супер админ видит, что выключен');
  assert.ok((await S.owner.get('/api/panel/staff/chat')).json.messages.length, 'и читает историю');
  assert.equal((await S.Head.post('/api/panel/staff/chat', { channel: 'heads', body: 'x' })).json.error, 'chat_banned', 'запрет действует во всех чатах');
  await S.owner.post(`/api/panel/staff/chat/${ID.Head}/unban`, {});
  assert.equal((await S.Head.post('/api/panel/staff/chat', { channel: 'heads', body: 'Чат главных работает' })).status, 200);
  await S.owner.put('/api/panel/staff/chat/settings', { enabled: true });
});


test('опрос чата не пропускает сообщения после курсора при накоплении 301 сообщения', async () => {
  for (const channel of ['team', 'heads']) {
    const cursor = (await S.owner.get(`/api/panel/staff/chat?channel=${channel}`)).json.messages.at(-1).id;
    const owner = (await db.query("SELECT id FROM users WHERE role='superadmin' LIMIT 1")).rows[0].id;
    const inserted = (await db.query(`INSERT INTO staff_chat(user_id, body, channel) SELECT $1, 'Тест ' || n, $2 FROM generate_series(1,301) n RETURNING id`, [owner, channel])).rows.map(r => +r.id).sort((a,b)=>a-b);
    const a = await S.owner.get(`/api/panel/staff/chat?channel=${channel}&after=${cursor}`); assert.equal(a.status,200);
    assert.deepEqual(a.json.messages.map(m=>m.id),inserted.slice(0,300));
    const b = await S.owner.get(`/api/panel/staff/chat?channel=${channel}&after=${a.json.messages.at(-1).id}`); assert.equal(b.status,200);
    assert.deepEqual(b.json.messages.map(m=>m.id),inserted.slice(300));
    const c = await S.owner.get(`/api/panel/staff/chat?channel=${channel}`); assert.deepEqual(c.json.messages.map(m=>m.id),inserted.slice(-300));
    const fromZero = await S.owner.get(`/api/panel/staff/chat?channel=${channel}&after=0`); const expected = (await db.query('SELECT id FROM staff_chat WHERE channel=$1 ORDER BY id LIMIT 300',[channel])).rows.map(r=>+r.id); assert.deepEqual(fromZero.json.messages.map(m=>m.id),expected);
  }
});
