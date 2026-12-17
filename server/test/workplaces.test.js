// Место работы врача: согласие обеих сторон + модерация. Страница врача/медцентра — заполняет сам владелец, через модерацию.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';

let app, db;
const S = {}, ID = {};
const login = async (phone, extra = {}) => {
  const c = new Client(app);
  assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', ...extra })).status, 200);
  return c;
};
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor'));
  const k1 = new Authenticator();
  const c = new Client(app); await c.enroll(token, k1); await c.enroll(token, new Authenticator());
  S.owner = new Client(app); await S.owner.login(k1);
  S.doc = await login('+37499100001', { role: 'doctor', name: 'Doc One' });
  S.clinic = await login('+37499100002', { role: 'clinic', name: 'Clinic Alfa' });
  S.pat = await login('+37499100003');
  for (const k of ['doc', 'clinic']) ID[k] = (await S[k].get('/api/app/me')).json.id;
  await db.query(`UPDATE users SET display_name = 'Doc One' WHERE id = $1`, [ID.doc]);
  await db.query(`UPDATE users SET display_name = 'Clinic Alfa' WHERE id = $1`, [ID.clinic]);
});
after(async () => { await app.close(); await db.end(); });

const linked = async () => (await db.query('SELECT 1 FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [ID.clinic, ID.doc])).rowCount === 1;
const notes = async (c) => (await c.get('/api/app/notifications')).json.items.map((n) => n.kind);

test('врач указывает медцентр → медцентр принимает → модератор одобряет', async () => {
  assert.equal((await S.pat.get('/api/app/workplaces')).status, 403, 'пациенту раздел недоступен');
  const found = (await S.doc.get('/api/app/workplaces/search?q=Alfa')).json.items;
  assert.deepEqual(found.map((x) => x.id), [ID.clinic], 'врач ищет только медцентры');
  const r = await S.doc.post('/api/app/workplaces', { peerId: ID.clinic });
  assert.equal(r.status, 200);
  assert.equal((await S.doc.post('/api/app/workplaces', { peerId: ID.clinic })).json.error, 'already_requested');
  assert.ok((await notes(S.clinic)).includes('workplace_request'), 'медцентру уведомление');
  assert.equal((await S.doc.post(`/api/app/workplaces/${r.json.id}/accept`)).json.error, 'bad_state', 'сам себе подтвердить нельзя');
  const inc = (await S.clinic.get('/api/app/workplaces')).json.links;
  assert.equal(inc[0].mine, false); assert.equal(inc[0].peer.name, 'Dr One Doc');
  assert.equal((await S.clinic.post(`/api/app/workplaces/${r.json.id}/accept`)).json.status, 'moderation');
  assert.equal(await linked(), false, 'до проверки модератором связи нет');
  const list = (await S.owner.get('/api/panel/workplaces')).json;
  assert.equal(list.length, 1); assert.equal(list[0].initiated_by, 'doctor');
  assert.equal((await S.owner.post(`/api/panel/workplaces/${r.json.id}/approve`, {})).status, 200);
  assert.equal(await linked(), true);
  assert.ok((await notes(S.doc)).includes('workplace_approved'));
  assert.deepEqual((await S.doc.get('/api/app/workplaces')).json.current.map((x) => x.id), [ID.clinic]);
  assert.equal((await S.doc.post('/api/app/workplaces', { peerId: ID.clinic })).json.error, 'already_linked');
  // убрать может любая сторона
  assert.equal((await S.clinic.post('/api/app/workplaces/remove', { peerId: ID.doc })).status, 200);
  assert.equal(await linked(), false);
  assert.ok((await notes(S.doc)).includes('workplace_removed'));
});

test('медцентр приглашает врача → врач отклоняет; повторно → подтверждает → модератор отклоняет с причиной', async () => {
  const a = await S.clinic.post('/api/app/workplaces', { peerId: ID.doc });
  assert.ok((await notes(S.doc)).includes('workplace_invite'));
  assert.equal((await S.doc.post(`/api/app/workplaces/${a.json.id}/decline`)).json.status, 'declined');
  assert.ok((await notes(S.clinic)).includes('workplace_declined'));
  const b = await S.clinic.post('/api/app/workplaces', { peerId: ID.doc });
  assert.equal(b.status, 200, 'после отказа можно пригласить снова');
  await S.doc.post(`/api/app/workplaces/${b.json.id}/accept`);
  assert.equal((await S.owner.post(`/api/panel/workplaces/${b.json.id}/reject`, {})).status, 400, 'нужна причина');
  assert.equal((await S.owner.post(`/api/panel/workplaces/${b.json.id}/reject`, { reason: 'Не подтверждено медцентром по телефону' })).status, 200);
  assert.equal(await linked(), false);
  // отозвать своё предложение
  const c = await S.clinic.post('/api/app/workplaces', { peerId: ID.doc });
  assert.equal((await S.doc.post(`/api/app/workplaces/${c.json.id}/cancel`)).json.error, 'bad_state', 'отзывает только тот, кто предложил');
  assert.equal((await S.clinic.post(`/api/app/workplaces/${c.json.id}/cancel`)).status, 200);
});

test('страницу заполняет сам врач: изменения уходят на модерацию', async () => {
  const p0 = (await S.doc.get('/api/app/me/page')).json;
  assert.equal(p0.kind, 'doctor'); assert.equal(p0.pending, null);
  const page = { bio: 'Лечу кожу 10 лет', experienceYears: 10, address: 'Ереван, Абовяна 1', publicPhone: '+37410000000', hours: 'Пн–Пт 9:00–18:00', languages: ['Русский', 'Армянский'],
    services: [{ title: 'Консультации', items: [{ name: 'Первичный приём', price: 10000 }] }] };
  const r = await S.doc.post('/api/app/me/profile-change', { page });
  assert.equal(r.status, 200);
  const p1 = (await S.doc.get('/api/app/me/page')).json;
  assert.equal(p1.page.bio, '', 'до одобрения — прежнее'); assert.equal(p1.pending.bio, 'Лечу кожу 10 лет');
  const req = (await S.owner.get('/api/panel/profile-changes')).json.find((x) => x.user_id === ID.doc);
  assert.ok(req.page_now, 'модератор видит, что было');
  assert.equal((await S.owner.post(`/api/panel/profile-changes/${req.id}/approve`, {})).status, 200);
  const p2 = (await S.doc.get('/api/app/me/page')).json.page;
  assert.deepEqual([p2.bio, p2.experienceYears, p2.languages, p2.services[0].items[0].price], ['Лечу кожу 10 лет', 10, ['Русский', 'Армянский'], 10000]);
  assert.equal((await S.doc.post('/api/app/me/profile-change', { page })).json.error, 'nothing_to_change');
  assert.equal((await S.pat.post('/api/app/me/profile-change', { page: { bio: 'x' } })).json.error, 'pro_only');
});
