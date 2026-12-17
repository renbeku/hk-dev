// Отзыв о приёме вне платформы: с подтверждающими документами, на модерации; документы видит только супер админ.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';

let app, db;
const S = {}, ID = {};
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const login = async (phone, extra = {}) => {
  const c = new Client(app);
  assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', ...extra })).status, 200);
  return c;
};
const day = (d) => new Date(Date.now() + d * 864e5).toISOString().slice(0, 10);
before(async () => {
  ({ app, db } = await setup());
  const token = tokenFrom(cli('owner-init', 'Gor'));
  const k1 = new Authenticator();
  const c = new Client(app); await c.enroll(token, k1); await c.enroll(token, new Authenticator());
  S.owner = new Client(app); await S.owner.login(k1);
  const inv = await S.owner.post('/api/panel/admins/invite', { name: 'Admin mod', permissions: ['moderate'] });
  const k = new Authenticator(); S.mod = new Client(app);
  await S.mod.enroll(tokenFrom(inv.json.inviteLink), k); await S.mod.login(k);
  S.doc = await login('+37499200001', { role: 'doctor', name: 'Doc Off' });
  S.pat = await login('+37499200002');
  ID.doc = (await S.doc.get('/api/app/me')).json.id;
});
after(async () => { await app.close(); await db.end(); });

test('отзыв вне платформы: нужны документ и дата приёма; документы видят только модератор и супер админ', async () => {
  assert.equal((await S.pat.upload('/api/app/reviews/docs?name=x.html', Buffer.from('<html><script>alert(1)</script></html>'))).json.error, 'bad_doc');
  const up = await S.pat.upload('/api/app/reviews/docs?name=Консультативный лист.pdf', PDF);
  assert.equal(up.status, 200); assert.equal(up.json.pdf, true);
  const base = { profileId: ID.doc, rating: 5, body: 'Очень внимательный врач, всё объяснил.', visitDate: day(-10) };
  assert.equal((await S.pat.post('/api/app/reviews', base)).json.error, 'docs_required');
  assert.equal((await S.pat.post('/api/app/reviews', { ...base, docIds: [up.json.id], visitDate: day(2) })).json.error, 'bad_visit_date');
  const other = await S.doc.upload('/api/app/reviews/docs?name=a.pdf', PDF);
  assert.equal((await S.pat.post('/api/app/reviews', { ...base, docIds: [other.json.id] })).json.error, 'bad_docs', 'чужой документ приложить нельзя');
  const r = await S.pat.post('/api/app/reviews', { ...base, docIds: [up.json.id] });
  assert.equal(r.status, 200); assert.equal(r.json.status, 'pending');
  const up2 = await S.pat.upload('/api/app/reviews/docs?name=b.pdf', PDF);
  assert.equal((await S.pat.post('/api/app/reviews', { ...base, docIds: [up2.json.id] })).json.error, 'already_reviewed');

  // Модератор видит отзыв и документы; врач (и любой пользователь приложения) документы не видит.
  const row = (await S.mod.get('/api/panel/reviews?status=pending')).json.find((x) => x.id === r.json.id);
  assert.equal(row.offline, true); assert.equal(row.doc_count, 1);
  assert.equal((await S.mod.get(`/api/panel/reviews/${r.json.id}/docs`)).json.length, 1);
  assert.equal((await S.doc.get(`/api/panel/reviews/docs/${up.json.id}`)).status, 401);
  // Публично документов нет, пока отзыв не опубликован — и самого отзыва тоже.
  assert.equal((await S.pat.get(`/api/public/profiles/${ID.doc}/reviews`)).json.length, 0);

  const docs = (await S.mod.get(`/api/panel/reviews/${r.json.id}/docs`)).json;
  assert.equal(docs.length, 1); assert.equal(docs[0].name, 'Консультативный лист.pdf');
  const file = await S.mod.get(`/api/panel/reviews/docs/${docs[0].id}`);
  assert.equal(file.status, 200);
  assert.equal((await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'review.doc_view'`)).rows[0].n, 1, 'просмотр документа в журнале');
  assert.equal((await S.mod.post(`/api/panel/reviews/${r.json.id}/publish`, {})).status, 200);
  const pub = (await S.pat.get(`/api/public/profiles/${ID.doc}/reviews`)).json;
  assert.equal(pub.length, 1); assert.equal(pub[0].kind, 'visit');
  assert.equal(JSON.stringify(pub).includes('pdf'), false);
});
