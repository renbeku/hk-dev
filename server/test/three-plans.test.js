// Миграция 086: «Платины» больше нет, её аккаунты переходят на Pro, ничего не теряя, кроме возможностей сверх Pro.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { setup, Client, ENV } from './helpers.js';
import { trialsTick } from '../src/routes/subscription.js';

let app, db, own; const U = {};
const sql = readFileSync(new URL('../migrations/086_three_plans.sql', import.meta.url), 'utf8');
const migrate = async () => { const c = await own.connect(); try { await c.query('BEGIN'); await c.query(sql); await c.query('COMMIT'); } finally { c.release(); } };
const one = async (q, a) => (await own.query(q, a)).rows[0];
const plan = async (n, at = 'now()') => (await one(`SELECT plan_id FROM subscriptions WHERE user_id = $1 AND effective_at <= ${at} ORDER BY effective_at DESC LIMIT 1`, [U[n].id]))?.plan_id;

before(async () => {
  ({ app, db } = await setup()); own = new pg.Pool({ connectionString: ENV.HK_MIGRATE_DATABASE_URL });
  let i = 0;
  for (const n of ['платина', 'проба', 'потом', 'серебро', 'раньше']) {
    const c = new Client(app); await c.post('/api/app/auth/sms/verify', { phone: `+3749982000${++i}`, code: '123456', role: 'doctor', name: n });
    const u = await one('SELECT id FROM users WHERE display_name LIKE $1', ['%' + n]); U[n] = { c, id: u.id };
    await own.query(`UPDATE users SET status = 'active' WHERE id = $1`, [u.id]);
  }
  // База, какой она была до миграции
  await own.query(`INSERT INTO plans VALUES ('premium', 'Premium', 3);
    INSERT INTO plan_features(plan_id, feature_key, value) SELECT 'premium', feature_key, CASE feature_key WHEN 'marketplace.items' THEN '1000' WHEN 'staff.seats' THEN '100' ELSE value END FROM plan_features WHERE plan_id = 'pro';
    INSERT INTO plan_prices VALUES ('pro', 1, 20), ('premium', 1, 30);`);
  const sub = (n, p, at, source = 'panel') => own.query(`INSERT INTO subscriptions(user_id, plan_id, effective_at, source) VALUES($1, $2, now() + $3::interval, $4)`, [U[n].id, p, at, source]);
  await sub('платина', 'premium', '-10 days');
  await sub('проба', 'premium', '-1 day', 'trial'); await sub('проба', 'free', '2 days', 'trial_end');
  await own.query(`INSERT INTO subscription_trials(user_id, started_at, ends_at) VALUES($1, now() - interval '1 day', now() + interval '2 days')`, [U['проба'].id]);
  await sub('потом', 'light', '-5 days'); await sub('потом', 'premium', '5 days');
  await sub('серебро', 'light', '-5 days');
  await sub('раньше', 'premium', '-9 days'); await sub('раньше', 'free', '-1 day');
  await own.query(`INSERT INTO account_feature_overrides(user_id, feature_key, value) VALUES($1, 'chat.reply', 'false')`, [U['платина'].id]);
  await own.query(`INSERT INTO products(seller_id, title, category, price, status, published_at) SELECT $1, 'Товар ' || g, 'Приборы', 100, 'published', now() FROM generate_series(1, 120) g`, [U['платина'].id]);
  await own.query(`INSERT INTO notifications(user_id, kind, title, body) VALUES($1, 'plan_changed', 'Тариф изменён', 'Ваш тариф: «Золото».'), ($1, 'comment_reply', 'Ответ', 'Купил «Серебро»')`, [U['серебро'].id]);
  await own.query(`INSERT INTO audit_log(action, target_type, target_id, after, prev_hash, hash) VALUES('subscription.change', 'user', $1, '{"plan":"premium"}', '', '')`, [U['раньше'].id]);
  U.audit = (await own.query('SELECT * FROM audit_log ORDER BY id')).rows;
  await migrate();
});
after(async () => { await own.end(); await app.close(); await db.end(); });

test('аккаунты «Платины» на Pro: действующие, пробные и запланированные, сроки прежние', async () => {
  assert.equal((await one(`SELECT count(*)::int n FROM plans WHERE id = 'premium'`)).n, 0);
  assert.deepEqual([await plan('платина'), await plan('проба'), await plan('потом'), await plan('серебро'), await plan('раньше')], ['pro', 'pro', 'light', 'light', 'free']);
  assert.equal(await plan('потом', `now() + interval '6 days'`), 'pro');
  const v = (await U['проба'].c.get('/api/app/subscription')).json;
  assert.equal(v.plan, 'pro'); assert.equal(v.trial.active, true); assert.equal(v.next.plan, 'free'); assert.ok(Math.abs(new Date(v.next.at) - new Date(v.trial.endsAt)) < 1000);
  await own.query(`UPDATE subscriptions SET effective_at = effective_at - interval '3 days' WHERE user_id = $1`, [U['проба'].id]);
  await own.query(`UPDATE subscription_trials SET ends_at = ends_at - interval '3 days' WHERE user_id = $1`, [U['проба'].id]); await trialsTick(app);
  assert.equal(await plan('проба'), 'free');
  assert.equal((await U['проба'].c.get('/api/app/notifications')).json.items[0].body, 'Теперь у вас «Free». Ваши данные сохранены.');
});

test('товары не удаляются, действует лимит Pro; личные исключения и цены Pro прежние', async () => {
  const m = (await U['платина'].c.get('/api/app/market/my')).json;
  assert.equal(m.limit, 100); assert.equal((await one('SELECT count(*)::int n FROM products WHERE seller_id = $1', [U['платина'].id])).n, 120);
  assert.equal((await one('SELECT value FROM account_feature_overrides WHERE user_id = $1', [U['платина'].id])).value, false);
  assert.deepEqual((await own.query('SELECT plan_id, months, amount::float8 AS amount FROM plan_prices')).rows, [{ plan_id: 'pro', months: 1, amount: 20 }]);
});

test('журнал: прежние записи не изменены, перевод записан; уведомления с новыми названиями', async () => {
  const now = (await own.query('SELECT * FROM audit_log ORDER BY id')).rows;
  assert.deepEqual(now.slice(0, U.audit.length), U.audit);
  const add = now.slice(U.audit.length);
  assert.equal(add.find((r) => r.action === 'plan.features').before['marketplace.items'], 1000);
  assert.deepEqual(add.find((r) => r.action === 'plan.self').before.prices, [{ plan: 'premium', months: 1, amount: 30 }]);
  assert.deepEqual(add.filter((r) => r.action === 'subscription.change').map((r) => r.target_id).sort(), [U['платина'].id, U['проба'].id].sort());
  const body = async (n) => (await own.query(`SELECT body FROM notifications WHERE user_id = $1 ORDER BY created_at, kind DESC`, [U[n].id])).rows.map((r) => r.body);
  assert.deepEqual(await body('платина'), ['Ваш тариф: «Pro».']); assert.deepEqual(await body('серебро'), ['Ваш тариф: «Pro».', 'Купил «Серебро»']); assert.deepEqual(await body('раньше'), []);
  assert.equal((await U['серебро'].c.post('/api/app/subscription/trial', { plan: 'premium' })).json.error, 'unknown_plan');
});
