// Отзыв о приёме вне платформы: с подтверждающими документами, на модерации; документы видит только супер админ.
import test, { before, after, mock } from 'node:test';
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

test('дата приёма сверяется с днём врача, а не с UTC', async () => {
  // 21:30 UTC: в Ереване уже следующий день.
  const utc = day(0), local = day(1);
  const pat = await login('+37499200009'), up = await pat.upload('/api/app/reviews/docs?name=n.pdf', PDF);
  mock.timers.enable({ apis: ['Date'], now: new Date(utc + 'T21:30:00Z') });
  try {
    const send = (visitDate) => pat.post('/api/app/reviews', { profileId: ID.doc, rating: 5, body: 'Очень внимательный врач, всё объяснил.', visitDate, docIds: [up.json.id] });
    assert.equal((await send(day(2))).json.error, 'bad_visit_date', 'завтрашний день не принимается');
    const r = await send(local);
    assert.equal(r.status, 200, 'сегодня по Еревану принимается');
    await db.query('DELETE FROM reviews WHERE id = $1', [r.json.id]);
  } finally { mock.timers.reset(); }
});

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
  assert.deepEqual(file.raw, PDF, 'модератор получает исходный файл');
  // В базе — шифротекст ключом HK_FILE_KEY: ни содержимого, ни имени в открытом виде.
  const row0 = (await db.query('SELECT name, data, enc FROM review_docs WHERE id = $1', [docs[0].id])).rows[0];
  assert.equal(row0.enc, 1); assert.ok(!row0.data.includes(Buffer.from('%PDF'))); assert.ok(!row0.name.includes('Консультативный'));
  assert.equal((await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'review.doc_view'`)).rows[0].n, 1, 'просмотр документа в журнале');
  assert.equal((await S.mod.post(`/api/panel/reviews/${r.json.id}/publish`, {})).status, 200);
  const pub = (await S.pat.get(`/api/public/profiles/${ID.doc}/reviews`)).json;
  assert.equal(pub.length, 1); assert.equal(pub[0].kind, 'visit');
  assert.equal(JSON.stringify(pub).includes('pdf'), false);
});

test('документы, загруженные до шифрования, шифруются при запуске сервера', async () => {
  const { encryptOldReviewDocs } = await import('../src/routes/reviews.js');
  const id = (await db.query(`INSERT INTO review_docs(owner_id, name, mime, size, data) VALUES($1,'old.pdf','application/pdf',$2,$3) RETURNING id`, [ID.doc, PDF.length, PDF])).rows[0].id;
  assert.equal(await encryptOldReviewDocs(db, app.cfg.fileKey), 1);
  assert.equal(await encryptOldReviewDocs(db, app.cfg.fileKey), 0, 'повторно не шифрует');
  const row = (await db.query('SELECT name, data, enc FROM review_docs WHERE id = $1', [id])).rows[0];
  assert.equal(row.enc, 1); assert.ok(!row.data.includes(Buffer.from('%PDF'))); assert.ok(row.name.startsWith('fk1.'));
  const { openBuf, openStr } = await import('../src/filekey.js');
  assert.deepEqual(openBuf(app.cfg.fileKey, row.data, 'review_doc|' + id), PDF);
  assert.equal(openStr(app.cfg.fileKey, row.name, 'review_doc_name|' + id), 'old.pdf');
  assert.throws(() => openBuf(app.cfg.fileKey, row.data, 'review_doc|00000000-0000-0000-0000-000000000000'), 'шифротекст привязан к своей строке');
});

test('документы к отзывам стираются через 24 месяца после отправки', async () => {
  const { purgeOldReviewDocs } = await import('../src/routes/reviews.js');
  const ins = (age) => db.query(`INSERT INTO review_docs(owner_id, name, mime, size, data, created_at) VALUES($1,'x.pdf','application/pdf',$2,$3, now() - $4::interval) RETURNING id`, [ID.doc, PDF.length, PDF, age]).then((r) => r.rows[0].id);
  const old = await ins('24 months 1 day'), fresh = await ins('23 months');
  assert.ok(await purgeOldReviewDocs(db) >= 1);
  assert.equal((await db.query('SELECT count(*)::int n FROM review_docs WHERE id = $1', [old])).rows[0].n, 0, 'старый стёрт');
  assert.equal((await db.query('SELECT count(*)::int n FROM review_docs WHERE id = $1', [fresh])).rows[0].n, 1, 'свежий остался');
  assert.equal((await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'review.docs_purge_auto'`)).rows[0].n, 1);
  assert.equal(await purgeOldReviewDocs(db), 0);
});
