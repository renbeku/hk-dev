// Режим чтения: новый аккаунт читает всё, но не пишет, не звонит, не записывается и не покупает, пока не открыт (users.is_open).
// Пациент открывается сам, как только выполнен последний шаг: почта, ключ, анкета, фото. Врача открывает проверка HealKap (routes/moderation.js).
// HealKap может закрыть доступ и вернуть его. Выключатель в панели («Настройки»), по умолчанию выключен: тогда новые аккаунты открыты сразу.
import { audit, HttpError } from './lib.js';
import { notify } from './notify.js';

const list = (s) => new Set(s.trim().split('\n').flatMap((l) => { const [m, ...urls] = l.trim().split(/\s+/); return urls.map((u) => `${m} /app/${u}`); }));

/** Что можно закрытому аккаунту, кроме просмотра: своё (вход, данные, фото, ключи), отмена и отказ, жалоба. Остальное закрыто. */
export const ALLOWED = list(`
  POST auth/logout me/lang me/password me/2fa/setup me/2fa/enable me/2fa/backup me/2fa/disable me/sessions/:id/revoke me/sessions/revoke-others
  POST me/confirm/options me/confirm/code me/confirm me/passkeys/options me/passkeys me/no-key me/avatar me/avatar/delete me/registration
  DELETE me/passkeys/:id me/diplomas/:id me/documents/:id me/clinic-access/:id me/results/:id me/result-access/:id
  POST labs/:id/slots
  POST me/profile-change me/profile-change/cancel me/diplomas me/documents me/deletion-request complaints
  PUT me/documents/:id me/result-access/:id me/greetings/:id me/calls-policy me/dm-policy chats/:id/calls push/prefs
  POST push/subscribe push/unsubscribe notifications/read notifications/delete hk/inbox/:id/read hk/posts/views demo776/goods/:id/view chats/delivered chats/:id/read
  POST blocks chats/:id/decline chats/:id/messages/:mid/listened chats/:id/messages/:mid/seal calls/:id/end hk/call/:id/answer hk/call/:id/end
  DELETE blocks/:id
  POST appointments/:id/cancel appointments/:id/ask-move/cancel orders/:id/cancel sales/:id/status market/saved subscription/trial/end
  POST posts/:id/delete hk/comments/:id/delete market/products/:id/delete market/products/:id/draft/cancel
  POST workplaces/:id/decline workplaces/:id/cancel workplaces/remove
  PUT e2ee/key e2ee/backup e2ee/link/:id/part/:seq e2ee/devices/:id/prekeys e2ee/history
  POST e2ee/rotate e2ee/link e2ee/link/:id e2ee/unread e2ee/devices
  DELETE e2ee/link/:id e2ee/devices/:id`);
/** Только для открытых. Новый адрес на запись без решения закрыт и так, но test/read-only.test.js попросит внести его в один из списков. */
export const OPEN_ONLY = list(`
  POST chats chats/:id/accept chats/:id/messages chats/:id/messages/:mid/forward chats/:id/messages/:mid/heart chats/:id/media chats/:id/typing chats/:id/calls calls/:id/answer
  POST appointments appointments/:id/move appointments/:id/ask-move schedule/days/:day/reset schedule/blocks labs/:id/appointments
  PUT schedule/rules schedule/days/:day posts/:id market/products/:id
  POST posts posts/photos hk/posts/:id/like hk/posts/:id/comments hk/comments/:id/like reviews reviews/docs
  POST orders market/photos market/products market/products/:id/hide market/products/:id/stock
  POST workplaces workplaces/:id/accept verification-request subscription/trial
  POST e2ee/devices/:id/claim`);

/** Закрытому аккаунту можно смотреть и то, что в ALLOWED. Вызывает appAuth для каждого адреса приложения. */
export async function readOnlyGuard(app, req) {
  const url = req.routeOptions.url.replace(/^\/api/, '');
  if (['GET', 'HEAD'].includes(req.method)) {
    // Доступ к серверу звонков закрытому нужен только для звонка от HealKap.
    if (url !== '/app/ice' || (await app.db.query(`SELECT 1 FROM hk_calls WHERE user_id = $1 AND status <> 'ended' LIMIT 1`, [req.auth.user.id])).rowCount) return;
  } else if (ALLOWED.has(`${req.method} ${url}`)) return;
  throw new HttpError(403, 'read_only');
}

export const readOnlyOn = async (q) => (await q.query(`SELECT value->>'enabled' = 'true' AS on FROM platform_settings WHERE key = 'read_only'`)).rows[0]?.on === true;

/** SQL: какие шаги пациента выполнены. Фото засчитано, пока есть одобренное или ждущее проверки: отклонённое или отозванное шаг снимает. */
export const STEPS = (u) => `jsonb_build_object(
  'email', ${u}.email_verified_at IS NOT NULL,
  'key', ${u}.no_key_at IS NOT NULL OR EXISTS (SELECT 1 FROM app_credentials kc WHERE kc.user_id = ${u}.id AND kc.revoked_at IS NULL),
  'form', coalesce(${u}.display_name, '') <> '' AND ${u}.birth IS NOT NULL AND ${u}.sex IS NOT NULL AND coalesce(${u}.city, '') <> '',
  'photo', EXISTS (SELECT 1 FROM user_avatars ka WHERE ka.user_id = ${u}.id) OR EXISTS (SELECT 1 FROM profile_change_requests kr WHERE kr.user_id = ${u}.id AND kr.status = 'pending' AND kr.photo IS NOT NULL))`;
/** SQL: почему аккаунт закрыт, для самого человека. NULL: открыт. */
export const ACCESS = (u) => `CASE WHEN NOT ${u}.is_open THEN jsonb_strip_nulls(jsonb_build_object(
  'closed', ${u}.closed_at IS NOT NULL, 'reason', ${u}.closed_reason, 'noKey', CASE WHEN ${u}.no_key_at IS NOT NULL THEN true END,
  'review', CASE WHEN ${u}.role = 'doctor' AND ${u}.status IN ('pending','rejected') THEN ${u}.status END,
  'note', CASE WHEN ${u}.status = 'rejected' THEN (SELECT rq.note FROM registration_requests rq WHERE rq.user_id = ${u}.id) END,
  'steps', CASE WHEN ${u}.role = 'patient' AND ${u}.opened_at IS NULL THEN ${STEPS(u)} END)) END`;

/** Открыть пациента, если выполнены все шаги. Вызывать в той же транзакции, что и шаг: замок на строке аккаунта не даёт двум последним шагам разойтись. */
export async function tryOpen(q, app, userId, req = null) {
  if (!(await q.query(`SELECT 1 FROM users WHERE id = $1 AND opened_at IS NULL AND role = 'patient' AND status = 'active' FOR UPDATE`, [userId])).rowCount) return false;
  // Отдельный запрос: он видит то, что сохранил другой шаг, пока мы ждали замок.
  const u = (await q.query(`SELECT closed_at, ${STEPS('users')} AS steps FROM users WHERE id = $1`, [userId])).rows[0];
  if (u.closed_at || !Object.values(u.steps).every(Boolean)) return false;
  await q.query('UPDATE users SET opened_at = now() WHERE id = $1', [userId]);
  await audit(q, { req, ...(req?.auth ? {} : { actor: { id: userId, role: 'patient' } }), action: 'account.open', targetType: 'user', targetId: userId, after: { by: 'steps' } });
  await notify(q, app, userId, { kind: 'account_open', title: 'Аккаунт открыт', body: 'Теперь вы можете писать, звонить и записываться на приём.' });
  return true;
}
/** Почта подтверждена кодом из письма. mailHash: на какую почту он пришёл. */
export async function emailVerified(q, app, userId, mailHash, req = null) {
  await q.query('UPDATE users SET email_verified_at = now() WHERE id = $1 AND email_hash = $2 AND email_verified_at IS NULL', [userId, mailHash]);
  await tryOpen(q, app, userId, req);
}
/** Ошибка, если собеседник закрыт: ему нельзя написать, позвонить и записать его. Пустые номера пропускаются. */
export async function openPeer(q, id, code = 'peer_unavailable', status = 409) {
  if ((await q.query('SELECT 1 FROM users WHERE id = $1 AND NOT is_open', [id ?? null])).rowCount) throw new HttpError(status, code);
}
