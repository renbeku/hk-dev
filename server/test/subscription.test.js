// Подписка в настройках: пробный период один раз, переход и досрочный конец, решение супер админа главнее, цены в панели, права.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, ENV, Authenticator, cli, tokenFrom } from './helpers.js';
import { hmac } from '../src/crypto.js';
import { trialsTick } from '../src/routes/subscription.js';

let app, db;
const U = {}, S = {};
const view = async (n) => (await U[n].c.get('/api/app/subscription')).json;
const start = (n, plan) => U[n].c.post('/api/app/subscription/trial', { plan });
const canPost = async (n) => (await U[n].c.get('/api/app/posts/my')).json.can;
const notes = async (n) => (await db.query('SELECT title, body FROM notifications WHERE user_id = $1 ORDER BY created_at', [U[n].id])).rows;
/** Пробный период начался days дней назад: сдвигаем его и записи о тарифе. */
const shift = async (n, days) => {
  await db.query('UPDATE subscription_trials SET started_at = started_at - make_interval(secs => $2 * 86400.0), ends_at = ends_at - make_interval(secs => $2 * 86400.0) WHERE user_id = $1', [U[n].id, days]);
  await db.query('UPDATE subscriptions SET effective_at = effective_at - make_interval(secs => $2 * 86400.0) WHERE user_id = $1', [U[n].id, days]);
};
/**
 * Запрос first начал транзакцию раньше, а до замка дошёл после того, как закончился then. Так бывает при нажатиях в одну секунду.
 * first останавливаем сразу после его BEGIN, поэтому порядок здесь всегда один и тот же.
 */
async function overtaken(first, then) {
  const real = db.connect; let begun, go;
  const started = new Promise((r) => { begun = r; }), wait = new Promise((r) => { go = r; });
  db.connect = function (...a) {
    if (a.length) return real.apply(this, a);
    db.connect = real;
    return real.call(this).then((c) => {
      const query = c.query;
      c.query = async (...x) => { c.query = query; const r = await c.query(...x); begun(); await wait; return r; };
      return c;
    });
  };
  const slow = first();
  try { await started; await then(); } finally { db.connect = real; go(); }
  return slow;
}
before(async () => {
  ({ app, db } = await setup());
  const people = [['пациент', '+37499820001'], ['врач', '+37499820002', 'doctor'], ['второй', '+37499820003', 'doctor'], ['третий', '+37499820004', 'doctor'], ['центр', '+37499820005', 'clinic'],
    ...['а', 'б', 'в', 'г', 'д'].map((n, i) => [n, `+3749982001${i}`, 'doctor'])];
  for (const [name, phone, role] of people) {
    const c = new Client(app);
    assert.equal((await c.post('/api/app/auth/sms/verify', { phone, code: '123456', role })).status, 200);
    U[name] = { c, id: (await db.query('SELECT id FROM users WHERE phone_hash = $1', [hmac(ENV.HK_HMAC_KEY, phone)])).rows[0].id };
  }
  const token = tokenFrom(cli('owner-init', 'Gor')), k1 = new Authenticator(), c = new Client(app);
  await c.enroll(token, k1); await c.enroll(token, new Authenticator());
  S.owner = new Client(app); await S.owner.login(k1); await S.owner.stepup(k1);
  const inv = await S.owner.post('/api/panel/admins/invite', { name: 'Admin', permissions: ['accounts'] }), k = new Authenticator();
  S.admin = new Client(app); await S.admin.enroll(tokenFrom(inv.json.inviteLink), k); await S.admin.login(k);
});
after(async () => { await app.close(); await db.end(); });

test('пациенту подписка недоступна, врач на «Free» видит планы и может начать пробный период', async () => {
  assert.equal((await U['пациент'].c.get('/api/app/subscription')).status, 403);
  assert.equal((await start('пациент', 'pro')).status, 403);
  const v = await view('врач');
  assert.equal(v.plan, 'free'); assert.deepEqual(v.trial, { active: false, endsAt: null, days: 3, can: true, reason: null });
  assert.deepEqual(v.plans.map((p) => p.id), ['free', 'light', 'pro']);
  assert.equal(v.currency, null); assert.ok(v.plans.every((p) => !p.prices.length));
  assert.ok(!('stats' in v.plans[1].features), 'неработающую возможность не обещаем');
});

test('пробный период: включается сразу, при переходе срок прежний, второй раз не даётся', async () => {
  assert.equal((await start('врач', 'free')).status, 400); assert.equal((await start('врач', 'premium')).status, 400);
  assert.equal(await canPost('врач'), false);
  const r = await start('врач', 'light');
  assert.equal(r.status, 200); assert.equal(await canPost('врач'), true);
  const left = new Date(r.json.endsAt) - Date.now(); assert.ok(left > 2.9 * 864e5 && left <= 3 * 864e5);
  const to = await start('врач', 'pro');
  assert.equal(to.json.endsAt, r.json.endsAt);
  const v = await view('врач');
  assert.equal(v.plan, 'pro'); assert.equal(v.trial.active, true); assert.equal(v.next.plan, 'free'); assert.equal(v.next.at, r.json.endsAt);

  await shift('врач', 2.5); await trialsTick(app); await trialsTick(app);
  assert.equal((await notes('врач')).filter((n) => n.title === 'Пробный период скоро закончится').length, 1);
  await shift('врач', 1);
  assert.equal(await canPost('врач'), false, 'права закрываются сами, без фоновой задачи');
  await trialsTick(app); await trialsTick(app);
  assert.equal((await notes('врач')).filter((n) => n.title === 'Пробный период закончился').length, 1);
  assert.equal((await view('врач')).trial.reason, 'trial_used');
  assert.deepEqual([(await start('врач', 'pro')).status, (await start('врач', 'pro')).json.error], [409, 'trial_used']);
});

test('одновременные нажатия дают один пробный период, закончить его можно раньше', async () => {
  const rs = await Promise.all([start('второй', 'light'), start('второй', 'pro'), start('второй', 'light')]);
  assert.ok(rs.every((r) => r.status === 200));
  assert.equal((await db.query(`SELECT count(*)::int n FROM subscriptions WHERE user_id = $1 AND source = 'trial_end'`, [U['второй'].id])).rows[0].n, 1);
  assert.equal((await U['второй'].c.post('/api/app/subscription/trial/end')).status, 200);
  const v = await view('второй');
  assert.equal(v.plan, 'free'); assert.equal(v.next, null); assert.equal(v.trial.can, false);
  assert.equal((await U['второй'].c.post('/api/app/subscription/trial/end')).status, 409);
});

test('запрос, который начался раньше, а выполнился позже, не ломает подписку', async () => {
  const ok = (r) => assert.equal(r.status, 200, JSON.stringify(r.json)), end = (n) => U[n].c.post('/api/app/subscription/trial/end');
  const give = (n, planId) => S.owner.post('/api/panel/billing/subscriptions', { userId: U[n].id, planId, reason: 'оплачено' });

  ok(await overtaken(() => start('а', 'pro'), async () => ok(await start('а', 'light'))));
  assert.equal((await view('а')).plan, 'pro', 'второе нажатие это переход, а не отказ');
  ok(await overtaken(() => start('а', 'light'), async () => ok(await start('а', 'pro'))));
  assert.equal((await view('а')).plan, 'light', 'действует последнее выполненное');

  ok(await start('б', 'light'));
  ok(await overtaken(() => end('б'), async () => ok(await start('б', 'pro'))));
  await shift('б', 10);
  assert.equal((await view('б')).plan, 'free', 'бесплатный «Pro» не остаётся навсегда');

  ok(await overtaken(() => end('в'), async () => ok(await start('в', 'light'))));
  assert.equal((await view('в')).plan, 'free');

  ok(await overtaken(() => give('г', 'pro'), async () => ok(await start('г', 'light'))));
  assert.equal((await view('г')).plan, 'pro', 'решение супер админа главнее');
  await shift('г', 4);
  assert.equal((await view('г')).plan, 'pro');

  assert.equal((await overtaken(() => start('д', 'light'), async () => ok(await give('д', 'pro')))).json.error, 'has_plan');
  assert.equal((await view('д')).plan, 'pro');
});

test('прошедшая дата в панели значит «сейчас», будущая включается в срок', async () => {
  const give = (effectiveAt, planId = 'pro') => S.owner.post('/api/panel/billing/subscriptions', { userId: U['а'].id, planId, effectiveAt, reason: 'оплачено' });
  assert.equal((await view('а')).trial.active, true);
  const r = await give(new Date(Date.now() - 60e3).toISOString());
  assert.equal(r.status, 200); assert.ok(Math.abs(new Date(r.json.effectiveAt) - Date.now()) < 5000);
  let v = await view('а');
  assert.equal(v.plan, 'pro'); assert.equal(v.trial.active, false);
  assert.equal((await start('а', 'light')).status, 409);
  await give(new Date(Date.now() + 2 * 864e5).toISOString(), 'free');
  v = await view('а'); assert.equal(v.plan, 'pro'); assert.equal(v.next.plan, 'free');
  await shift('а', 3); assert.equal((await view('а')).plan, 'free');
});

test('подписку, назначенную супер админом, конец пробного периода не отменяет', async () => {
  assert.equal((await start('третий', 'light')).status, 200);
  const acc = (await S.owner.get('/api/panel/billing/accounts')).json.find((a) => a.user_id === U['третий'].id);
  assert.ok(acc.trial_until);
  assert.equal((await S.owner.post('/api/panel/billing/subscriptions', { userId: U['третий'].id, planId: 'pro', reason: 'оплачено' })).status, 200);
  await shift('третий', 4); const before = (await notes('третий')).length; await trialsTick(app);
  const v = await view('третий');
  assert.equal(v.plan, 'pro'); assert.equal(v.trial.active, false); assert.equal((await notes('третий')).length, before);
  assert.equal((await start('третий', 'pro')).status, 409);
});

/** Одна цена врачу и медцентру при любом числе филиалов. */
const all = (months, amount, plan = 'pro') => [0, 1, 2, 3].map((branches) => ({ plan, months, branches, amount }));

test('медцентр на проверке пробный период не начинает; цены и пробный период меняет только супер админ', async () => {
  const body = { trialOn: true, trialDays: 5, currency: 'AMD', prices: [...all(1, 9900), ...all(12, 99000)], reason: 'первые цены' };
  assert.equal((await S.admin.put('/api/panel/billing/self', body)).status, 403);
  assert.equal((await S.owner.put('/api/panel/billing/self', { ...body, prices: all(1, 9.99) })).json.error, 'bad_value', 'у драма сотых нет');
  assert.equal((await S.owner.put('/api/panel/billing/self', { ...body, currency: null })).json.error, 'currency_required');
  assert.equal((await S.owner.put('/api/panel/billing/self', { ...body, prices: all(1, 5, 'free') })).status, 400);
  assert.equal((await S.owner.put('/api/panel/billing/self', body)).status, 200);
  const v = await view('центр');
  assert.equal(v.currency, 'AMD'); assert.equal(v.trial.days, 5);
  assert.deepEqual(v.plans.find((p) => p.id === 'pro').prices, [{ months: 1, amount: 9900 }, { months: 12, amount: 99000 }]);
  assert.equal((await S.owner.put('/api/panel/billing/self', { ...body, currency: 'USD', prices: all(1, 9.99) })).status, 200);
  assert.deepEqual((await view('центр')).plans.find((p) => p.id === 'pro').prices, [{ months: 1, amount: 9.99 }]);
  assert.equal((await S.owner.get('/api/panel/billing/plans')).json.prices[0].amount, 9.99);
  assert.equal((await S.owner.put('/api/panel/billing/self', { ...body, trialOn: false, prices: [] })).status, 200);
  assert.equal((await start('центр', 'pro')).json.error, 'trial_off');
  assert.equal((await S.owner.put('/api/panel/billing/self', { ...body, prices: [] })).status, 200);
  await db.query(`INSERT INTO clinics(user_id, legal_name, status) VALUES($1, 'ООО Центр', 'review')`, [U['центр'].id]);
  assert.deepEqual([(await start('центр', 'pro')).status, (await view('центр')).trial.reason], [403, 'account_inactive']);
  await db.query(`UPDATE clinics SET status = 'active' WHERE user_id = $1`, [U['центр'].id]);
  assert.equal((await start('центр', 'pro')).status, 200);
});

test('цена медцентра зависит от числа открытых филиалов, у врача своя; филиалы ничего не ограничивает', async () => {
  const set = (prices) => S.owner.put('/api/panel/billing/self', { trialOn: true, trialDays: 3, currency: 'USD', prices, reason: 'цены по филиалам' });
  const row = (branches, amount, months = 1) => ({ plan: 'pro', months, branches, amount });
  const good = [row(0, 5), row(1, 10), row(2, 18), row(3, 25)];
  assert.equal((await set(good.slice(0, 3))).json.error, 'branch_prices', 'без цены за 3 и больше нельзя');
  assert.equal((await set([row(1, 10), row(2, 9), row(3, 25)])).json.error, 'branch_prices', 'два филиала не дешевле одного');
  assert.equal((await set([{ plan: 'pro', months: 1, amount: 10 }])).status, 400, 'открытая старая панель не сотрёт цены медцентров');
  assert.equal((await set([...good, row(2, 20)])).status, 400);
  assert.equal((await set([...good, row(0, 50, 12)])).status, 200, 'цену только врачу задать можно');

  const pro = (v) => v.plans.find((p) => p.id === 'pro'), id = U['центр'].id;
  const add = (n) => db.query(`INSERT INTO clinic_branches(clinic_id, name, timezone) VALUES($1, $2, 'Asia/Yerevan')`, [id, n]);
  const doc = await view('врач');
  assert.deepEqual(pro(doc).prices, [{ months: 1, amount: 5 }, { months: 12, amount: 50 }]);
  assert.ok(!('tiers' in pro(doc)) && !('branches' in doc), 'врачу цены медцентров не показываем');

  let v = await view('центр');
  assert.deepEqual([v.branches, v.tier, pro(v).prices], [1, 1, [{ months: 1, amount: 10 }]]);
  assert.deepEqual(pro(v).tiers, [10, 18, 25].map((amount, i) => ({ months: 1, branches: i + 1, amount })));
  await add('Север'); v = await view('центр'); assert.deepEqual([v.branches, v.tier, pro(v).prices[0].amount], [2, 2, 18]);
  await add('Юг'); await add('Запад'); v = await view('центр'); assert.deepEqual([v.branches, v.tier, pro(v).prices[0].amount], [4, 3, 25], 'дальше цена не растёт');
  await db.query(`UPDATE clinic_branches SET archived_at = now() WHERE clinic_id = $1 AND NOT main`, [id]);
  assert.equal((await view('центр')).tier, 1, 'закрытые филиалы не считаются');
});
