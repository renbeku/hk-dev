// HealKoin: выключено по умолчанию, приглашения, лимиты, начисление после проверки, неизменяемый журнал, исправления.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';
import { coinsTick, balanceOf, addCoins, gate, LEGAL_READY } from '../src/healkoin.js';
import { purgeUser } from '../src/purge.js';
import { tx } from '../src/lib.js';
import { hmac, sha256 } from '../src/crypto.js';

let app, db, cfg, owner, key, admin, A, code, n = 0;
const P = '/api/panel/healkoin';
const RULES = { enabled: true, inviter: 100, invitee: 50, holdHours: 72, perDay: 10, perMonth: 50 };
async function reg(ref, over = {}) {
  const c = new Client(app), login = `coin_user${++n}`;
  const r = await c.post('/api/app/auth/register', { login, password: 'Secret12', last: 'Coin', first: 'User', birth: '1990-01-01', sex: 'Мужской', city: 'Ереван', email: `${login}@example.com`, consent: { version: '2026-12-25', lang: 'ru' }, ...(ref ? { ref } : {}), ...over });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return { c, id: (await db.query('SELECT id FROM users WHERE login = $1', [login])).rows[0].id };
}
const inv = async (id) => (await db.query('SELECT * FROM healkoin_invites WHERE invitee_id = $1', [id])).rows[0];
const due = () => db.query(`UPDATE healkoin_invites SET due_at = now() - interval '1 minute' WHERE status = 'waiting'`);
const rules = async (over = {}) => { await owner.stepup(key); return owner.put(P, { ...RULES, ...over, reason: 'Проверка правил' }); };

before(async () => {
  process.env.HK_SMTP_URL = 'smtp://u:p@127.0.0.1:9'; ({ app, db, cfg } = await setup());   // без почты регистрации без пароля нет
  const token = tokenFrom(cli('owner-init', 'Gor')); key = new Authenticator();
  const c = new Client(app); await c.enroll(token, key); await c.enroll(token, new Authenticator());
  owner = new Client(app); await owner.login(key); await owner.stepup(key);
  const i = await owner.post('/api/panel/admins/invite', { name: 'Admin', permissions: ['accounts'] }), k = new Authenticator();
  admin = new Client(app); await admin.enroll(tokenFrom(i.json.inviteLink), k); await admin.login(k);
  A = await reg();
});
const legalText = readFileSync(new URL('../../legal.js', import.meta.url), 'utf8');
after(async () => { delete process.env.HK_SMTP_URL; await app.close(); await db.end(); });

test('выключено: приложение о монетах молчит, приглашения и начисления не записываются', async () => {
  assert.deepEqual((await A.c.get('/api/app/coins')).json, { on: false });
  assert.equal('coins' in (await A.c.get('/api/public/config')).json, false);
  await db.query(`INSERT INTO healkoin_codes(user_id, code) VALUES($1,'ABCD2345')`, [A.id]);
  const b = await reg('ABCD2345'); assert.equal(await inv(b.id), undefined);
  assert.equal(await coinsTick(app), 0);
  await owner.stepup(key);
  assert.equal((await owner.post(`${P}/users/${A.id}/adjust`, { opId: randomUUID(), amount: 5, reason: 'Проверка' })).json.error, 'coin_off');
  assert.equal((await db.query('SELECT count(*)::int n FROM healkoin_ledger')).rows[0].n, 0);
});

test('без правил о монетах в документах включить нельзя', async () => {
  assert.equal(LEGAL_READY, (legalText.match(/HealKoin/g) || []).length >= 3, 'LEGAL_READY должен совпадать с legal.js (ru, en, hy)');
  assert.equal((await rules()).json.error, 'coin_no_legal'); assert.equal((await owner.get(P)).json.legalReady, false);
  assert.equal((await rules({ enabled: false })).status, 200, 'правила можно готовить и до включения');
  assert.equal((await A.c.get('/api/public/config')).json.coins, undefined);
  gate.legal = true;
});

test('правила меняет только супер админ, с ключом и причиной', async () => {
  for (const m of ['get', 'put']) assert.equal((await admin[m](P, m === 'put' ? { ...RULES, reason: 'Проверка' } : undefined)).json.error, 'owner_only');
  assert.equal((await A.c.get(P)).status, 401);
  assert.equal((await rules({ perDay: 60 })).json.error, 'coin_limits');
  assert.equal((await owner.put(P, { ...RULES, reason: '' })).json.error, 'reason_required');
  assert.equal((await rules({ inviter: -1 })).status, 400);
  assert.equal((await rules()).status, 200);
  assert.equal((await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'settings.healkoin'`)).rows[0].n, 2);
  assert.equal((await A.c.get('/api/public/config')).json.coins, true);
  const r = (await A.c.get('/api/app/coins')).json; code = r.code;
  assert.equal(r.on, true); assert.equal(r.balance, 0); assert.equal(code, 'ABCD2345');
  assert.equal((await new Client(app).get('/api/app/coins')).status, 401);
});

test('приглашение: монеты обоим после срока, один раз', async () => {
  const b = await reg(code.toLowerCase());
  const i = await inv(b.id); assert.equal(i.status, 'waiting'); assert.equal(Math.round((i.due_at - i.created_at) / 36e5), 72);
  assert.equal(await coinsTick(app), 0, 'срок не вышел');
  await rules({ inviter: 500 });   // новые правила прежнее приглашение не меняют
  await due(); await Promise.all([coinsTick(app), coinsTick(app)]); await coinsTick(app);
  assert.equal(await balanceOf(db, A.id), 100); assert.equal(await balanceOf(db, b.id), 50);
  const v = (await A.c.get('/api/app/coins')).json; assert.equal(v.invites.paid, 1); assert.equal(v.history[0].kind, 'inviter');
  assert.equal(JSON.stringify(v).includes('Coin'), false, 'имени приглашённого пригласивший не видит');
  assert.equal((await db.query(`SELECT count(*)::int n FROM notifications WHERE kind IN ('coin_invite','coin_welcome')`)).rows[0].n, 2);
  assert.equal((await reg('ZZZZZZZZ')).id.length, 36, 'неверный код регистрации не мешает');
  await rules();
});

test('врач на проверке ждёт одобрения, удалённый аккаунт монет не даёт, владелец отклоняет', async () => {
  const d = await reg(code, { role: 'doctor', specialty: 'Терапевт', sex: undefined }), x = await reg(code), y = await reg(code), was = await balanceOf(db, A.id);
  assert.equal((await owner.get(P)).json.waiting, 3);
  const id = (await inv(y.id)).id; await owner.stepup(key);
  assert.equal((await owner.post(`${P}/invites/${id}/reject`, { reason: 'Повторный аккаунт' })).status, 200);
  assert.equal((await owner.post(`${P}/invites/${id}/reject`, { reason: 'Повторный аккаунт' })).json.error, 'coin_invite_decided');
  await db.query(`UPDATE users SET status = 'deleted' WHERE id = $1`, [x.id]);
  await due(); await coinsTick(app);
  assert.equal((await inv(d.id)).status, 'waiting'); assert.equal((await inv(x.id)).status, 'rejected'); assert.equal(await balanceOf(db, A.id), was);
  await db.query(`UPDATE users SET status = 'active' WHERE id = $1`, [d.id]); await db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [A.id]);
  await coinsTick(app); assert.equal((await inv(d.id)).status, 'waiting', 'пригласивший заблокирован');
  await db.query(`UPDATE users SET status = 'active' WHERE id = $1`, [A.id]);
  await rules({ enabled: false }); await coinsTick(app); assert.equal((await inv(d.id)).status, 'waiting', 'функция выключена');
  // 72 часа считаются от открытия аккаунта: врача только что одобрили, монет ещё нет.
  await db.query(`UPDATE healkoin_invites SET created_at = now() - interval '5 days', due_at = now() - interval '2 days' WHERE invitee_id = $1`, [d.id]);
  await db.query('UPDATE users SET opened_at = now() WHERE id = $1', [d.id]);
  await rules(); await coinsTick(app); assert.equal((await inv(d.id)).status, 'waiting', 'аккаунт открыт меньше 72 часов');
  await db.query(`UPDATE users SET opened_at = now() - interval '4 days' WHERE id = $1`, [d.id]); await coinsTick(app);
  assert.equal(await balanceOf(db, A.id), was + 100); assert.equal(await balanceOf(db, d.id), 50);
});

test('лимит приглашений: регистрация проходит, монет нет', async () => {
  const L = await reg(); const c = (await L.c.get('/api/app/coins')).json.code;
  await rules({ perDay: 1, perMonth: 2 });
  const a = await reg(c), b = await reg(c); assert.equal((await inv(a.id)).status, 'waiting'); assert.equal((await inv(b.id)).status, 'over_limit');
  await db.query(`UPDATE healkoin_invites SET created_at = now() - interval '2 days' WHERE inviter_id = $1`, [L.id]);
  const d = await reg(c); assert.equal((await inv(d.id)).status, 'waiting');
  await db.query(`UPDATE healkoin_invites SET created_at = now() - interval '2 days' WHERE inviter_id = $1`, [L.id]);
  assert.equal((await inv((await reg(c)).id)).status, 'over_limit', 'лимит за 30 дней');
  await rules();
});

test('приглашение работает при регистрации по коду из письма; сам себя с той же почтой не пригласишь', async () => {
  const L = await reg(), c = (await L.c.get('/api/app/coins')).json.code;
  const ticket = async (email, role) => {
    const signup = randomUUID();
    await db.query(`INSERT INTO email_codes(token_hash, target, ip_hash, email_hash, role, signup_hash, expires_at) VALUES($1,'t','i',$2,$3,$4, now() + interval '1 hour')`, [signup, hmac(cfg.hmacKey, 'email:' + email), role, sha256(signup)]);
    return { email, signup, role, password: undefined };
  };
  const a = await reg(c, await ticket('bycode@example.com', 'patient')); assert.equal((await inv(a.id)).status, 'waiting');
  const own = (await db.query('SELECT login FROM users WHERE id = $1', [L.id])).rows[0].login;
  const d = await reg(c, { ...await ticket(`${own}@example.com`, 'doctor'), sex: undefined, specialty: 'Терапевт' }); assert.equal(await inv(d.id), undefined);
});

test('исправление: запись с причиной, без повторов и без минуса; журнал не изменить', async () => {
  const was = await balanceOf(db, A.id), opId = randomUUID(), url = `${P}/users/${A.id}/adjust`;
  await owner.stepup(key);
  for (let i = 0; i < 2; i++) assert.equal((await owner.post(url, { opId, amount: -30, reason: 'Ошибка начисления' })).json.balance, was - 30);
  assert.equal((await db.query(`SELECT count(*)::int n FROM audit_log WHERE action = 'coin.adjust'`)).rows[0].n, 1);
  assert.equal((await owner.post(url, { opId: randomUUID(), amount: -10000, reason: 'Проверка' })).json.error, 'coin_low_balance');
  assert.equal((await owner.post(url, { opId: randomUUID(), amount: 0, reason: 'Проверка' })).status, 400);
  assert.equal((await admin.post(url, { opId: randomUUID(), amount: 5, reason: 'Проверка' })).json.error, 'owner_only');
  // два списания одновременно: проходит только одно
  const bal = await balanceOf(db, A.id), two = await Promise.allSettled([1, 2].map((i) => tx(db, (q) => addCoins(q, { op: 'test:' + i, userId: A.id, amount: -bal, kind: 'adjust', reason: 'Проверка', actorId: A.id }))));
  assert.deepEqual(two.map((x) => x.status).sort(), ['fulfilled', 'rejected']); assert.equal(await balanceOf(db, A.id), 0);
  for (const s of ['UPDATE healkoin_ledger SET amount = 1', 'DELETE FROM healkoin_ledger', 'TRUNCATE healkoin_ledger']) await assert.rejects(db.query(s));
  const { default: pg } = await import('pg'), { ENV } = await import('./helpers.js'), root = new pg.Pool({ connectionString: ENV.HK_MIGRATE_DATABASE_URL });
  for (const s of ['UPDATE healkoin_ledger SET amount = 1', 'DELETE FROM healkoin_ledger', 'TRUNCATE healkoin_ledger']) await assert.rejects(root.query(s), /append-only/);
  await root.end();
  const u = (await owner.get(P + '/users?q=Coin')).json; assert.ok(u.length > 3 && 'balance' in u[0]);
});

test('аккаунт стёрт: операции остаются без имени', async () => {
  const b = await reg(code); await due(); await coinsTick(app); assert.equal(await balanceOf(db, b.id), 50);
  await tx(db, (q) => purgeUser(q, b.id));
  assert.equal(await balanceOf(db, b.id), 50); assert.equal(await inv(b.id), undefined);
  assert.ok((await owner.get(P)).json.history.some((x) => x.name === null));
});
