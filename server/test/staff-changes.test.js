// Свои данные сотрудников (имя, фото) — только через модерацию:
// заявку админа решает главный админ (или супер админ), заявку главного админа — только супер админ; супер админ меняет сам.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';

let app, db;
const S = {};
const PNG = Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'), Buffer.alloc(40)]);
const join = async (by, body) => {
  const inv = await by.post('/api/panel/admins/invite', body); assert.equal(inv.status, 200, JSON.stringify(inv.json));
  const c = new Client(app), k = new Authenticator(); await c.enroll(tokenFrom(inv.json.inviteLink), k); await c.login(k); c.id = (await c.get('/api/panel/me')).json.id; return c;
};
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Owner'));
  const k = new Authenticator(); const c = new Client(app); await c.enroll(token, k); await c.enroll(token, new Authenticator());
  S.owner = new Client(app); await S.owner.login(k); await S.owner.stepup(k);
  S.head = await join(S.owner, { name: 'Head Admin', head: true });
  S.head2 = await join(S.owner, { name: 'Second Head', head: true });
  S.admin = await join(S.head, { name: 'Anna Admin', permissions: ['records'] });
  S.other = await join(S.head, { name: 'Other Admin', permissions: ['records'] });
});
after(async () => { await app.close(); await db.end(); });

const me = (c) => c.get('/api/panel/me').then((r) => r.json);
const list = (c) => c.get('/api/panel/staff-changes').then((r) => r.json);

test('фото админа: заявка, свою не одобрить, обычный админ не решает, главный одобряет', async () => {
  const r = await S.admin.upload('/api/panel/me/avatar', PNG);
  assert.equal(r.status, 200); assert.equal(r.json.pending, true);
  assert.equal((await me(S.admin)).avatarUrl, null, 'до одобрения фото не меняется');
  assert.deepEqual((await S.admin.get('/api/panel/me/changes')).json.map((c) => [c.kind, c.status]), [['avatar', 'pending']]);
  assert.equal((await S.admin.post(`/api/panel/staff-changes/${r.json.id}/approve`, {})).status, 403, 'свою заявку не одобрить');
  assert.equal((await S.other.post(`/api/panel/staff-changes/${r.json.id}/approve`, {})).status, 403, 'обычный админ не решает');
  assert.deepEqual(await list(S.other), []);
  assert.equal((await S.head.get('/api/panel/dashboard')).json.queue.staffChanges, 1);
  const l = await list(S.head); assert.equal(l.length, 1); assert.equal(l[0].user_name, 'Anna Admin');
  assert.equal((await S.head.get(`/api/panel/staff-changes/${r.json.id}/avatar`)).status, 200, 'главный админ видит новое фото до решения');
  assert.equal((await S.head.post(`/api/panel/staff-changes/${r.json.id}/approve`, {})).status, 200);
  assert.ok((await me(S.admin)).avatarUrl.startsWith('/api/panel/avatar/'));
  assert.equal((await S.head.post(`/api/panel/staff-changes/${r.json.id}/approve`, {})).status, 404, 'повторно не решить');
  // Убрать фото — тоже заявка.
  const del = await S.admin.post('/api/panel/me/avatar/delete', {}); assert.equal(del.json.pending, true);
  assert.ok((await me(S.admin)).avatarUrl, 'до одобрения фото на месте');
});

test('имя админа: заявка, отказ с причиной, новая заявка заменяет прежнюю', async () => {
  assert.equal((await S.admin.post('/api/panel/me/name', { name: '<script>' })).status, 400);
  const a = await S.admin.post('/api/panel/me/name', { name: 'Anna Petrosyan' }); assert.equal(a.json.pending, true);
  const b = await S.admin.post('/api/panel/me/name', { name: 'Anna Petrosian' });
  assert.equal((await S.head.post(`/api/panel/staff-changes/${a.json.id}/approve`, {})).status, 404, 'прежняя заявка заменена');
  assert.equal((await S.head.post(`/api/panel/staff-changes/${b.json.id}/reject`, {})).status, 400, 'отказ — с причиной');
  assert.equal((await S.head.post(`/api/panel/staff-changes/${b.json.id}/reject`, { reason: 'Нужно как в паспорте' })).status, 200);
  assert.equal((await me(S.admin)).name, 'Anna Admin');
  const mine = (await S.admin.get('/api/panel/me/changes')).json.find((c) => c.id === b.json.id);
  assert.equal(mine.status, 'rejected'); assert.equal(mine.reason, 'Нужно как в паспорте');
  const c = await S.admin.post('/api/panel/me/name', { name: 'Анна Петросян' });
  assert.equal((await S.admin.post(`/api/panel/me/changes/${c.json.id}/cancel`, {})).status, 200, 'свою заявку можно отозвать');
  const d = await S.admin.post('/api/panel/me/name', { name: 'Анна Петросян' });
  assert.equal((await S.owner.post(`/api/panel/staff-changes/${d.json.id}/approve`, {})).status, 200, 'супер админ тоже решает заявки админов');
  assert.equal((await me(S.admin)).name, 'Анна Петросян');
});

test('главный админ: заявку решает только супер админ', async () => {
  const r = await S.head.post('/api/panel/me/name', { name: 'Head Main' }); assert.equal(r.json.pending, true);
  assert.equal((await S.head.post(`/api/panel/staff-changes/${r.json.id}/approve`, {})).status, 403, 'свою не одобрить');
  assert.equal((await S.head2.post(`/api/panel/staff-changes/${r.json.id}/approve`, {})).status, 403, 'другой главный админ не решает');
  assert.equal((await list(S.head2)).some((c) => c.id === r.json.id), false);
  assert.equal((await S.owner.get('/api/panel/dashboard')).json.staffChanges >= 1, true);
  assert.equal((await S.owner.post(`/api/panel/staff-changes/${r.json.id}/approve`, {})).status, 200);
  assert.equal((await me(S.head)).name, 'Head Main');
});

test('супер админ меняет своё фото сразу; имя супер админа — надпись в шапке', async () => {
  const r = await S.owner.upload('/api/panel/me/avatar', PNG);
  assert.equal(r.status, 200); assert.ok(r.json.url);
  assert.equal((await S.owner.post('/api/panel/me/name', { name: 'New Owner' })).status, 409);
});

test('создание аккаунта супер админом: имя без разметки', async () => {
  const base = { role: 'patient', phone: '+37491000111', email: 'nm1@example.com', reason: 'Проверка имени' };
  assert.equal((await S.owner.post('/api/panel/accounts', { ...base, name: '<b>X</b>' })).status, 400);
  assert.equal((await S.owner.post('/api/panel/accounts', { ...base, name: 'Ok', city: '{x}' })).status, 400);
  const ok = await S.owner.post('/api/panel/accounts', { ...base, name: "Anna O'Neil", city: '' });
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
});
