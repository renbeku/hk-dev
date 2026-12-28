// Главная панели и колокольчик: админ получает только то, на что у него есть право.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_PERMISSIONS } from '../src/lib.js';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';

let app, db, owner, admin, adminId;
const QUEUE = { complaints: ['complaints'], verify_review: ['registrations', 'verification'], moderate: ['hiddenReviews'], records: ['pendingRecords'] };
const home = async (c) => { const r = await c.get('/api/panel/dashboard'); assert.equal(r.status, 200); return r.json; };
const give = (perms, head = false) => db.query('UPDATE admin_profiles SET permissions = $2, head = $3 WHERE user_id = $1', [adminId, perms, head]);

before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor')), k1 = new Authenticator();
  const c = new Client(app); await c.enroll(token, k1); await c.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(k1); await owner.stepup(k1);
  const inv = await owner.post('/api/panel/admins/invite', { name: 'Admin One', permissions: ['support'] });
  const ak = new Authenticator(); admin = new Client(app);
  await admin.enroll(tokenFrom(inv.json.inviteLink), ak); await admin.login(ak);
  adminId = (await db.query(`SELECT id FROM users WHERE display_name = 'Admin One'`)).rows[0].id;
  const p = new Client(app);
  await p.post('/api/app/auth/sms/verify', { phone: '+37499000031', code: '123456', role: 'patient', name: 'Pat Test' });
  assert.equal((await p.post('/api/app/complaints', { targetType: 'message', targetId: 'm-1', severity: 'serious', text: 'Текст жалобы' })).status, 200);
  await db.query(`UPDATE platform_settings SET value = value || jsonb_build_object('allow', jsonb_build_array($1::text)) WHERE key = 'maintenance'`, [adminId]);
});
after(async () => { await app.close(); await db.end(); });

test('каждое право по отдельности и без прав: на главной только своё', async () => {
  for (const perm of [null, ...ADMIN_PERMISSIONS]) {
    await give(perm ? [perm] : []);
    const d = await home(admin), name = perm || 'без прав';
    const keys = ['maintenance', 'platform', 'queue', ...(perm === 'complaints' ? ['seriousComplaints'] : [])];
    assert.deepEqual(Object.keys(d).sort(), keys.sort(), name);
    assert.deepEqual(Object.keys(d.queue).sort(), [...(QUEUE[perm] || [])].sort(), name);
    assert.deepEqual(Object.keys(d.maintenance).sort(), ['enabled', 'message'], name);
    assert.equal(JSON.stringify(d).includes('Текст жалобы'), perm === 'complaints', name);
    const inbox = await admin.get('/api/panel/inbox');
    assert.equal(inbox.status, 200);
    assert.equal(inbox.json.items.some((x) => x.sub === 'complaints'), perm === 'complaints', name);
    assert.equal((await admin.post('/api/panel/inbox/clear', { ids: [] })).status, 403, name);   // «Очистить» только у владельца
  }
});

test('несколько прав складываются, главный админ видит все очереди, владелец всю главную', async () => {
  await give(['moderate', 'records']);
  assert.deepEqual(Object.keys((await home(admin)).queue).sort(), ['hiddenReviews', 'pendingRecords']);
  await give([], true);
  const h = await home(admin);
  assert.deepEqual(Object.keys(h.queue).sort(), [...Object.values(QUEUE).flat(), 'staffChanges'].sort());
  assert.equal(h.seriousComplaints.length, 1);
  assert.equal(h.stats, undefined); assert.equal(h.recent, undefined);
  const o = await home(owner);
  assert.equal(o.seriousComplaints.length, 1); assert.equal(o.stats.openComplaints, 1); assert.equal(o.charts.reviews.length, 14);
  assert.ok(o.recent.length);
});
