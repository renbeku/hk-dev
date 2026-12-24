// Подписка в настройках врача и медцентра: какая сейчас, что входит в каждую, сроки с ценами и пробный период.
// Оплаты здесь нет: пока платёжный сервис не подключён, платную подписку на срок назначает супер админ в панели.
import { audit, tx, HttpError } from '../lib.js';
import { notify } from '../notify.js';

/** Названия подписок для людей: те же, что в приложении и панели. */
export const PLAN_RU = { free: 'Зелёная', light: 'Серебро', pro: 'Золото', premium: 'Платина' };
// Возможности, которые сервер действительно проверяет. Остальные человеку не показываем: обещать то, что не работает, нельзя.
const SHOWN = ['booking', 'chat.reply', 'feed.publish', 'marketplace.publish', 'marketplace.items', 'capsule.priority'];
const TZ = () => process.env.HK_TZ || 'Asia/Yerevan';
const dayRu = (d) => new Date(d).toLocaleDateString('ru-RU', { timeZone: TZ(), day: '2-digit', month: '2-digit', year: 'numeric' });

export const selfSettings = async (q) => ({ trialOn: false, trialDays: 3, currency: null, ...(await q.query(`SELECT value FROM platform_settings WHERE key = 'self_subscription'`)).rows[0]?.value });

/** Действующая запись о подписке, ближайшая отложенная и пробный период. */
async function stateOf(q, userId) {
  const cur = (await q.query('SELECT plan_id, source, effective_at FROM subscriptions WHERE user_id = $1 AND effective_at <= now() ORDER BY effective_at DESC LIMIT 1', [userId])).rows[0];
  const next = (await q.query('SELECT plan_id, source, effective_at FROM subscriptions WHERE user_id = $1 AND effective_at > now() ORDER BY effective_at LIMIT 1', [userId])).rows[0] || null;
  const trial = (await q.query('SELECT started_at, ends_at FROM subscription_trials WHERE user_id = $1', [userId])).rows[0] || null;
  return { plan: cur?.plan_id || 'free', source: cur?.source || null, since: cur?.effective_at || null, next, trial, active: cur?.source === 'trial' };
}

/** Супер админ сменил тариф: окончание пробного периода больше не должно вернуть «Зелёную» поверх его решения. */
export const dropTrialEnd = (q, userId, from) => q.query(`DELETE FROM subscriptions WHERE user_id = $1 AND source = 'trial_end' AND effective_at > now() AND effective_at >= $2`, [userId, from]);

export default async function (app) {
  const { db } = app;
  const auth = (extra = {}) => ({ ...extra, preHandler: app.appAuth() });

  /** Почему нельзя выбрать подписку: null, если можно. */
  async function blocked(q, id) {
    const u = (await q.query('SELECT u.role, u.status, c.status AS clinic FROM users u LEFT JOIN clinics c ON c.user_id = u.id WHERE u.id = $1', [id])).rows[0];
    if (!u || !['doctor', 'clinic'].includes(u.role)) throw new HttpError(403, 'not_pro');
    return u.status !== 'active' || (u.clinic && u.clinic !== 'active') ? 'account_inactive' : null;
  }
  /** Почему нельзя начать пробный период: null, если можно. */
  const trialBlock = (s, set, inactive) => inactive || (!set.trialOn ? 'trial_off' : s.trial ? 'trial_used' : s.plan !== 'free' || s.next ? 'has_plan' : null);

  app.get('/app/subscription', auth(), async (req) => {
    const id = req.auth.user.id, inactive = await blocked(db, id), s = await stateOf(db, id), set = await selfSettings(db);
    const off = (await db.query(`SELECT value FROM platform_settings WHERE key = 'disabled_features'`)).rows[0]?.value || [];
    const plans = (await db.query('SELECT id FROM plans ORDER BY rank')).rows;
    const values = (await db.query('SELECT plan_id, feature_key, value FROM plan_features WHERE feature_key = ANY($1)', [SHOWN.filter((k) => !off.includes(k))])).rows;
    const prices = set.currency ? (await db.query('SELECT plan_id, months, amount::float8 AS amount FROM plan_prices ORDER BY months')).rows : [];
    const history = (await db.query('SELECT plan_id AS plan, source, effective_at AS at FROM subscriptions WHERE user_id = $1 AND effective_at <= now() ORDER BY effective_at DESC LIMIT 20', [id])).rows;
    const why = trialBlock(s, set, inactive);
    return {
      plan: s.plan, source: s.source, since: s.since, next: s.next && { plan: s.next.plan_id, at: s.next.effective_at },
      trial: { active: s.active, endsAt: s.active ? s.trial?.ends_at || null : null, days: set.trialDays, can: !why, reason: why },
      currency: set.currency,
      plans: plans.map((p) => ({ id: p.id, prices: prices.filter((x) => x.plan_id === p.id).map(({ months, amount }) => ({ months, amount })), features: Object.fromEntries(values.filter((v) => v.plan_id === p.id).map((v) => [v.feature_key, v.value])) })),
      history,
    };
  });

  const lock = (q, id) => q.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`subscription:${id}`]);
  const put = (q, id, plan, source, at = null) => q.query('INSERT INTO subscriptions(user_id, plan_id, effective_at, created_by, source) VALUES($1, $2, coalesce($3, now()), $1, $4)', [id, plan, at, source]);
  const limit = { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } };

  // Начать пробный период или, пока он идёт, перейти на другую подписку. Срок при переходе не продлевается.
  app.post('/app/subscription/trial', auth({ ...limit, schema: { body: { type: 'object', additionalProperties: false, required: ['plan'], properties: { plan: { type: 'string', maxLength: 20 } } } } }), (req) => tx(db, async (q) => {
    const id = req.auth.user.id, { plan } = req.body;
    await lock(q, id);
    const inactive = await blocked(q, id), s = await stateOf(q, id), set = await selfSettings(q);
    if (!(await q.query('SELECT 1 FROM plans WHERE id = $1 AND rank > 0', [plan])).rows[0]) throw new HttpError(400, 'unknown_plan');
    if (s.active && !inactive) {
      if (s.plan === plan) return { ok: true, endsAt: s.trial.ends_at };
      await put(q, id, plan, 'trial');
      await audit(q, { req, action: 'subscription.trial_plan', targetType: 'user', targetId: id, before: { plan: s.plan }, after: { plan } });
      return { ok: true, endsAt: s.trial.ends_at };
    }
    const why = trialBlock(s, set, inactive);
    if (why) throw new HttpError(why === 'account_inactive' ? 403 : 409, why);
    const ends = (await q.query('INSERT INTO subscription_trials(user_id, ends_at) VALUES($1, now() + make_interval(days => $2)) RETURNING ends_at', [id, set.trialDays])).rows[0].ends_at;
    await put(q, id, plan, 'trial');
    await put(q, id, 'free', 'trial_end', ends);
    await audit(q, { req, action: 'subscription.trial', targetType: 'user', targetId: id, before: { plan: s.plan }, after: { plan, until: ends } });
    return { ok: true, endsAt: ends };
  }));

  app.post('/app/subscription/trial/end', auth(limit), (req) => tx(db, async (q) => {
    const id = req.auth.user.id;
    await lock(q, id); await blocked(q, id);
    const s = await stateOf(q, id);
    if (!s.active) throw new HttpError(409, 'no_trial');
    await dropTrialEnd(q, id, new Date(0));
    await put(q, id, 'free', 'trial_end');
    await q.query('UPDATE subscription_trials SET ends_at = now(), closed_at = now() WHERE user_id = $1', [id]);
    await audit(q, { req, action: 'subscription.trial_end', targetType: 'user', targetId: id, before: { plan: s.plan }, after: { plan: 'free' } });
    return { ok: true };
  }));
}

/** Напоминание за сутки до конца пробного периода и сообщение о его окончании. Сам тариф меняет отложенная запись, а не эта задача. */
export async function trialsTick(app) {
  const { db } = app;
  const due = (await db.query(`SELECT user_id FROM subscription_trials WHERE closed_at IS NULL AND (ends_at <= now() OR (reminded_at IS NULL AND ends_at <= now() + interval '1 day' AND started_at < now() - interval '12 hours')) LIMIT 200`)).rows;
  for (const { user_id: id } of due) {
    await tx(db, async (q) => {
      const t = (await q.query('SELECT ends_at, ends_at <= now() AS over, closed_at, reminded_at FROM subscription_trials WHERE user_id = $1 FOR UPDATE', [id])).rows[0];
      if (!t || t.closed_at || (!t.over && t.reminded_at)) return;
      const s = await stateOf(q, id);
      await q.query(`UPDATE subscription_trials SET ${t.over ? 'closed_at' : 'reminded_at'} = now() WHERE user_id = $1`, [id]);
      // Если супер админ уже назначил другую подписку, о пробном периоде не пишем.
      if (t.over ? s.source !== 'trial_end' : !s.active) return;
      await notify(q, app, id, t.over
        ? { kind: 'plan_changed', title: 'Пробный период закончился', body: 'Теперь у вас «Зелёная». Ваши данные сохранены.', open: 'subscription' }
        : { kind: 'plan_changed', title: 'Пробный период скоро закончится', body: `«${PLAN_RU[s.plan] || s.plan}» действует до ${dayRu(t.ends_at)}.`, open: 'subscription' });
    });
  }
  return due.length;
}
