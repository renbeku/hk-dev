// Тарифы, возможности и подписки. Тариф никогда не меняет отметку «Проверено HealKap».
import { audit, tx, HttpError, validateReason, personSearch } from '../lib.js';
import { notify } from '../notify.js';
import { CURRENCIES, platformCurrency, roundTo } from '../currency.js';
import { PLAN_RU, dropTrialEnd, lockSubscription, selfSettings } from './subscription.js';

const uuid = { type: 'string', format: 'uuid' };

/** Действующие возможности аккаунта: тариф + личные переопределения. Защищённые всегда включены. */
export async function entitlements(q, userId, at = new Date()) {
  const sub = await q.query('SELECT plan_id FROM subscriptions WHERE user_id = $1 AND effective_at <= $2 ORDER BY effective_at DESC LIMIT 1', [userId, at]);
  const plan = sub.rows[0]?.plan_id || 'free';
  const f = await q.query(
    `SELECT f.key, f.protected, f.value_type,
            CASE WHEN f.protected AND f.value_type = 'bool' THEN 'true'::jsonb ELSE coalesce(o.value, pf.value) END AS value
       FROM features f
       LEFT JOIN plan_features pf ON pf.feature_key = f.key AND pf.plan_id = $1
       LEFT JOIN account_feature_overrides o ON o.feature_key = f.key AND o.user_id = $2 AND (o.until IS NULL OR o.until > $3)`,
    [plan, userId, at]);
  const dis = (await q.query(`SELECT value FROM platform_settings WHERE key = 'disabled_features'`)).rows[0]?.value || [];
  return { plan, features: Object.fromEntries(f.rows.map((r) => [r.key, r.value])), disabledByPlatform: dis };
}

function validateFeatureValue(feat, value) {
  if (feat.protected) throw new HttpError(400, 'feature_protected', { key: feat.key });
  if (feat.value_type === 'bool' && typeof value !== 'boolean') throw new HttpError(400, 'bad_value', { key: feat.key });
  if (feat.value_type === 'int' && !(Number.isInteger(value) && value >= 0 && value <= 100000)) throw new HttpError(400, 'bad_value', { key: feat.key });
}

export default async function (app) {
  const { db } = app;
  const owner = (o = {}) => app.panel({ owner: true, ...o });

  app.get('/plans', { preHandler: owner() }, async () => {
    const plans = (await db.query('SELECT * FROM plans ORDER BY rank')).rows;
    const features = (await db.query('SELECT * FROM features ORDER BY key')).rows;
    const pf = (await db.query('SELECT * FROM plan_features')).rows;
    return { plans, features, values: pf, self: await selfSettings(db), platformCurrency: await platformCurrency(db), prices: (await db.query('SELECT plan_id, months, branches, amount::float8 AS amount FROM plan_prices ORDER BY plan_id, branches, months')).rows };
  });

  // Изменение возможностей тарифа — глобальное изменение: повторная проверка, причина, запрет в период «охлаждения».
  app.put('/plans/:id/features', {
    preHandler: owner({ stepup: true, noCooldown: true }),
    schema: { body: { type: 'object', required: ['features', 'reason'], properties: { features: { type: 'object', maxProperties: 50 }, reason: { type: 'string' } } } },
  }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const plan = await q.query('SELECT id FROM plans WHERE id = $1', [req.params.id]);
      if (!plan.rows[0]) throw new HttpError(404, 'not_found');
      const feats = Object.fromEntries((await q.query('SELECT * FROM features')).rows.map((f) => [f.key, f]));
      const before = {}, after = {};
      for (const [k, v] of Object.entries(req.body.features)) {
        if (!feats[k]) throw new HttpError(400, 'unknown_feature', { key: k });
        validateFeatureValue(feats[k], v);
        const cur = await q.query('SELECT value FROM plan_features WHERE plan_id=$1 AND feature_key=$2', [req.params.id, k]);
        before[k] = cur.rows[0]?.value ?? null; after[k] = v;
        await q.query(`INSERT INTO plan_features(plan_id, feature_key, value) VALUES($1,$2,$3) ON CONFLICT (plan_id, feature_key) DO UPDATE SET value = EXCLUDED.value`, [req.params.id, k, JSON.stringify(v)]);
      }
      await audit(q, { req, action: 'plan.features', targetType: 'plan', targetId: req.params.id, before, after, reason });
      return { ok: true };
    });
  });

  // Выбор подписки в приложении: пробный период, валюта и цены за срок. Список цен заменяется целиком.
  // branches: 0 цена врача; 1, 2 и 3 цена медцентра по числу филиалов, где 3 это «три и больше».
  app.put('/self', {
    preHandler: owner({ stepup: true, noCooldown: true }),
    schema: { body: { type: 'object', additionalProperties: false, required: ['trialOn', 'trialDays', 'currency', 'prices', 'reason'], properties: {
      trialOn: { type: 'boolean' }, trialDays: { type: 'integer', minimum: 1, maximum: 60 }, currency: { enum: [...CURRENCIES, null] }, reason: { type: 'string' },
      prices: { type: 'array', maxItems: 100, items: { type: 'object', additionalProperties: false, required: ['plan', 'months', 'branches', 'amount'], properties: { plan: { type: 'string', maxLength: 20 }, months: { enum: [1, 3, 6, 12] }, branches: { enum: [0, 1, 2, 3] }, amount: { type: 'number', exclusiveMinimum: 0, maximum: 100000000 } } } } } } },
  }, async (req) => {
    const { trialOn, trialDays, currency, prices } = req.body, reason = validateReason(req.body.reason);
    if (prices.length && !currency) throw new HttpError(400, 'currency_required');
    if (prices.some((p) => p.amount !== roundTo(p.amount, currency))) throw new HttpError(400, 'bad_value');
    const at = new Map(prices.map((p) => [`${p.plan}|${p.months}|${p.branches}`, p.amount]));
    if (at.size !== prices.length) throw new HttpError(400, 'bad_value');
    // Медцентру нужны все три цены на срок, и с числом филиалов цена не падает: иначе второй филиал остался бы без цены или стоил дешевле одного.
    for (const p of prices.filter((x) => x.branches)) {
      const [a, b, c] = [1, 2, 3].map((n) => at.get(`${p.plan}|${p.months}|${n}`));
      if (!(a <= b && b <= c)) throw new HttpError(400, 'branch_prices');
    }
    return tx(db, async (q) => {
      const paid = new Set((await q.query('SELECT id FROM plans WHERE rank > 0')).rows.map((r) => r.id));
      if (prices.some((p) => !paid.has(p.plan))) throw new HttpError(400, 'unknown_plan');
      const list = async () => (await q.query('SELECT plan_id AS plan, months, branches, amount::float8 AS amount FROM plan_prices ORDER BY plan_id, branches, months')).rows;
      const before = { ...await selfSettings(q), prices: await list() }, value = { trialOn, trialDays, currency };
      await q.query('DELETE FROM plan_prices');
      for (const p of prices) await q.query('INSERT INTO plan_prices(plan_id, months, branches, amount) VALUES($1,$2,$3,$4)', [p.plan, p.months, p.branches, p.amount]);
      await q.query(`INSERT INTO platform_settings(key, value, updated_by, updated_at) VALUES('self_subscription', $1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`, [JSON.stringify(value), req.auth.user.id]);
      await audit(q, { req, action: 'plan.self', targetType: 'plan', before, after: { ...value, prices: await list() }, reason });
      return { ok: true };
    });
  });

  app.get('/accounts', { preHandler: owner() }, async (req) => {
    const ps = personSearch(app.cfg.hmacKey, req.query.q, 'u', 1);
    return (await db.query(
      `SELECT p.user_id, p.kind, u.display_name, p.verified,
              coalesce((SELECT plan_id FROM subscriptions s WHERE s.user_id = p.user_id AND s.effective_at <= now() ORDER BY effective_at DESC LIMIT 1), 'free') AS plan,
              (SELECT t.ends_at FROM subscription_trials t WHERE t.user_id = p.user_id AND t.ends_at > now()
                 AND (SELECT s.source FROM subscriptions s WHERE s.user_id = p.user_id AND s.effective_at <= now() ORDER BY s.effective_at DESC LIMIT 1) = 'trial') AS trial_until
         FROM profiles p JOIN users u ON u.id = p.user_id
        WHERE (${ps.sql} OR ($2::text IS NOT NULL AND p.nick ILIKE ltrim($2, '@') || '%' ESCAPE '\\'))
          AND u.status <> 'deleted' ORDER BY u.demo, u.display_name LIMIT 100`, ps.args)).rows;
  });

  app.get('/accounts/:id/entitlements', { preHandler: owner(), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => entitlements(db, req.params.id));

  const subBody = { type: 'object', required: ['userId', 'planId'], properties: { userId: uuid, planId: { type: 'string', maxLength: 20 }, effectiveAt: { type: 'string', format: 'date-time' }, reason: { type: 'string' } } };
  async function diff(userId, planId, effectiveAt) {
    const profile = await db.query('SELECT verified FROM profiles WHERE user_id = $1', [userId]);
    if (!profile.rows[0]) throw new HttpError(404, 'not_found');
    const newPlan = await db.query('SELECT id FROM plans WHERE id = $1', [planId]);
    if (!newPlan.rows[0]) throw new HttpError(400, 'unknown_plan');
    // Прошедшая дата значит «сейчас»: запись задним числом оказалась бы старше действующей и ничего бы не изменила.
    const at = new Date(Math.max(Date.now(), effectiveAt ? new Date(effectiveAt) : 0));
    const cur = await entitlements(db, userId, at);
    const next = await db.query(
      `SELECT f.key, f.title, CASE WHEN f.protected AND f.value_type='bool' THEN 'true'::jsonb ELSE coalesce(o.value, pf.value) END AS value
         FROM features f LEFT JOIN plan_features pf ON pf.feature_key=f.key AND pf.plan_id=$1
         LEFT JOIN account_feature_overrides o ON o.feature_key=f.key AND o.user_id=$2 AND (o.until IS NULL OR o.until > $3)`, [planId, userId, at]);
    const titles = Object.fromEntries((await db.query('SELECT key, title FROM features')).rows.map((r) => [r.key, r.title]));
    const changes = next.rows.filter((r) => JSON.stringify(r.value) !== JSON.stringify(cur.features[r.key])).map((r) => ({ key: r.key, title: titles[r.key], from: cur.features[r.key], to: r.value }));
    return { currentPlan: cur.plan, newPlan: planId, effectiveAt: at.toISOString(), changes, verified: profile.rows[0].verified, verifiedUnchanged: true };
  }
  app.post('/subscriptions/preview', { preHandler: owner(), schema: { body: subBody } }, (req) => diff(req.body.userId, req.body.planId, req.body.effectiveAt));
  app.post('/subscriptions', { preHandler: owner(), schema: { body: subBody } }, async (req) => {
    const reason = validateReason(req.body.reason);
    const d = await diff(req.body.userId, req.body.planId, req.body.effectiveAt);
    await tx(db, async (q) => {
      // Врач в эту же секунду может нажать «Начать пробный период»: ждём его и встаём позже, решение супер админа главнее.
      const at = await lockSubscription(q, req.body.userId), later = req.body.effectiveAt && new Date(req.body.effectiveAt) > new Date(at);
      const from = later ? d.effectiveAt : at;
      if (!later) d.effectiveAt = new Date(at).toISOString();
      await dropTrialEnd(q, req.body.userId, from, at);
      await q.query('INSERT INTO subscriptions(user_id, plan_id, effective_at, created_by) VALUES($1,$2,$3,$4)', [req.body.userId, req.body.planId, from, req.auth.user.id]);
      await audit(q, { req, action: 'subscription.change', targetType: 'user', targetId: req.body.userId, before: { plan: d.currentPlan }, after: { plan: d.newPlan, effectiveAt: d.effectiveAt }, reason });
      const pn = PLAN_RU[d.newPlan] || (await q.query('SELECT name FROM plans WHERE id = $1', [d.newPlan])).rows[0]?.name || d.newPlan, when = new Date(d.effectiveAt);
      await notify(q, app, req.body.userId, { kind: 'plan_changed', title: 'Тариф изменён', body: `Ваш тариф: «${pn}»` + (when > new Date(Date.now() + 60e3) ? ` с ${when.toLocaleDateString('ru-RU', { timeZone: process.env.HK_TZ || 'Asia/Yerevan' })}.` : '.') });
    });
    return d;
  });

  // Личное переопределение возможности (например, подарочный доступ к маркетплейсу).
  app.post('/accounts/:id/overrides', {
    preHandler: owner(),
    schema: { params: { type: 'object', properties: { id: uuid } }, body: { type: 'object', required: ['feature', 'reason'], properties: { feature: { type: 'string' }, value: {}, until: { type: ['string', 'null'], format: 'date-time' }, reason: { type: 'string' }, clear: { type: 'boolean' } } } },
  }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const feat = (await q.query('SELECT * FROM features WHERE key = $1', [req.body.feature])).rows[0];
      if (!feat) throw new HttpError(400, 'unknown_feature');
      if (!req.body.clear) validateFeatureValue(feat, req.body.value); // при снятии значение не нужно
      const before = (await q.query('SELECT value, until FROM account_feature_overrides WHERE user_id=$1 AND feature_key=$2', [req.params.id, feat.key])).rows[0] || null;
      if (req.body.clear) await q.query('DELETE FROM account_feature_overrides WHERE user_id=$1 AND feature_key=$2', [req.params.id, feat.key]);
      else await q.query(`INSERT INTO account_feature_overrides(user_id, feature_key, value, until) VALUES($1,$2,$3,$4) ON CONFLICT (user_id, feature_key) DO UPDATE SET value=EXCLUDED.value, until=EXCLUDED.until`, [req.params.id, feat.key, JSON.stringify(req.body.value), req.body.until || null]);
      await audit(q, { req, action: 'account.override', targetType: 'user', targetId: req.params.id, before, after: req.body.clear ? null : { feature: feat.key, value: req.body.value, until: req.body.until || null }, reason });
      return { ok: true };
    });
  });
}
