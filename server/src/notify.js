// Уведомления системы для человека: запись в «Уведомления» (колокольчик в приложении) и push на телефон.
// Вызывается внутри транзакции действия: если действие откатилось, уведомления нет. Push и письмо уходят только после сохранения (afterCommit в lib.js) и не задерживают ответ.
import { afterCommit } from './lib.js';
import { pushToUsers } from './push.js';
import { mailForKind, mailLater } from './mail-notify.js';
import { localize } from './lang.js';
import { MAIL } from './mail-texts.js';

/** Вид уведомления для настроек человека: null — обязательное (записи на приём, заказы, аккаунт и безопасность). */
export function prefOf(kind) {
  if (/^(appt_|result_|order_|account_|schedule_)/.test(kind) || ['plan_changed', 'twofa_reset', 'system'].includes(kind)) return null;
  if (kind === 'comment_reply' || kind === 'post_comment') return 'comments';
  if (kind === 'post_like') return 'likes';
  if (kind.startsWith('review_')) return 'reviews';
  if (kind === 'clinic_greeting') return 'greetings';
  return 'moderation';
}

/**
 * n: { kind, title, body?, open?, actor?, who?, product?, post?, push? }. Тексты по-русски, перевод в lang.js: новый текст добавить туда.
 * actor и who: от кого событие и имя, с которого начинается body; product и post: чья картинка справа в строке.
 * push: что показать на экране телефона вместо заголовка и текста, если их лучше видеть только в приложении.
 */
export async function notify(q, app, userId, n) {
  if (!userId) return;
  await notifyMany(q, app, [userId], n);
  // Записи, отзывы, решения модерации и безопасность — ещё и письмом на почту (если она известна и почта настроена).
  if (app && app.cfg && mailForKind(n.kind)) mailLater(q, app, userId, (lang) => MAIL[lang].notice(localize({ ...n, body: n.body || '' }, lang)));
}
/** Одно и то же нескольким людям сразу, без писем. */
export async function notifyMany(q, app, userIds, n) {
  await q.query('INSERT INTO notifications(user_id, kind, title, body, open, actor_id, who, product_id, post_id) SELECT x,$2,$3,$4,$5,$6,$7,$8,$9 FROM unnest($1::uuid[]) x',
    [userIds, n.kind, String(n.title).slice(0, 200), String(n.body || '').slice(0, 1000), n.open || null, n.actor || null, n.who ? String(n.who).slice(0, 200) : null, n.product || null, n.post || null]);
  const seen = n.push ? { ...n, title: n.push, body: '' } : n;
  if (app && app.cfg) afterCommit(q, () => pushToUsers(app, userIds, (lang) => { const t = localize(seen, lang); return { title: t.title, body: t.body || '', tag: 'n-' + n.kind, open: n.open || 'notifications', kind: 'system', group: 'system' }; }, { pref: prefOf(n.kind) }).catch(() => {}));
}
