// Скорость бегущих строк: меняет только супер админ, приложение берёт её из общих настроек, в журнале остаётся запись.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';

let app, db, owner, admin;
const S = '/api/panel/settings/row-speed';
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor')), k1 = new Authenticator(), k2 = new Authenticator(), c = new Client(app);
  await c.enroll(token, k1); await c.enroll(token, k2); owner = new Client(app); await owner.login(k1); await owner.stepup(k1);
  const inv = await owner.post('/api/panel/admins/invite', { name: 'Admin', permissions: ['moderate'] }), k = new Authenticator();
  admin = new Client(app); await admin.enroll(tokenFrom(inv.json.inviteLink), k); await admin.login(k);
});
after(async () => { await app.close(); });
const pub = async () => (await new Client(app).get('/api/public/config')).json.rowSpeed;

test('скорость бегущих строк', async () => {
  assert.equal(await pub(), 100, 'пока не меняли, обычная');
  assert.equal((await new Client(app).put(S, { pct: 50 })).status, 401);
  assert.equal((await admin.put(S, { pct: 50 })).status, 403, 'только супер админ');
  for (const pct of [-1, 501, 1.5, 'x']) assert.equal((await owner.put(S, { pct })).status, 400);
  assert.equal((await owner.put(S, { pct: 0 })).status, 200);
  assert.equal(await pub(), 0, 'ноль: строки стоят');
  assert.equal((await owner.put(S, { pct: 260 })).status, 200);
  assert.equal(await pub(), 260);
  const got = await owner.get(S);
  assert.equal(got.status, 200); assert.equal(got.json.pct, 260); assert.ok(Array.isArray(got.json.clinics) && Array.isArray(got.json.doctors));
  const log = (await db.query(`SELECT before, after FROM audit_log WHERE action = 'settings.row_speed' ORDER BY id`)).rows;
  assert.deepEqual(log.map((x) => x.after.pct), [0, 260]); assert.equal(log[1].before.pct, 0);
});
