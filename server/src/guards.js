import { sha256 } from './crypto.js';
import { audit, HttpError, ADMIN_PERMISSIONS } from './lib.js';
import { CLINIC_COOKIE, clinicGuard } from './clinic.js';
import { readOnlyGuard } from './read-only.js';

export const PANEL_COOKIE = 'hk_panel';
export const APP_COOKIE = 'hk_app';

/** Адрес входа и роль должны совпадать: /garant — владелец, /master — админы. Заголовок X-HK-Entry ставит только nginx. */
export function checkEntry(cfg, req, role = null) {
  if (!cfg.entryEnforce) return true;
  const e = req.headers['x-hk-entry'];
  if (role == null) return e === 'owner' || e === 'admin';
  return e === (role === 'superadmin' ? 'owner' : 'admin');
}

/** Загружает сеанс по cookie. Возвращает { user, session, perms } или null. */
async function loadAuth(app, req, cookieName, kind) {
  const token = req.cookies?.[cookieName];
  if (!token) return null;
  const { rows } = await app.db.query(
    `SELECT s.id sid, s.stepup_until, s.expires_at, u.id, u.role, u.status, u.display_name, u.is_open,
            coalesce(a.permissions, '{}') perms, coalesce(a.head, false) AS head, a.deleted_at
       FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN admin_profiles a ON a.user_id = u.id
      WHERE s.token_hash = $1 AND s.kind = $2 AND s.revoked_at IS NULL AND s.expires_at > now() AND NOT u.demo`,
    [sha256(token), kind]);
  const r = rows[0];
  // Врач на проверке и отклонённый врач входят в приложение и читают (режим чтения, read-only.js). В панель и в кабинет медцентра так не войти.
  const reading = kind === 'app' && r?.role === 'doctor' && ['pending', 'rejected'].includes(r.status);
  if (!r || (r.status !== 'active' && !reading) || r.deleted_at) return null;
  app.db.query('UPDATE sessions SET last_seen_at = now() WHERE id = $1', [r.sid]).catch(() => {});
  // Главный админ — руководитель персонала: у него все права обычного админа.
  const head = r.role === 'admin' && r.head;
  return { user: { id: r.id, role: r.role, display_name: r.display_name, open: r.is_open }, session: { id: r.sid, stepup_until: r.stepup_until }, perms: head ? [...ADMIN_PERMISSIONS] : r.perms, head };
}

export function registerGuards(app) {
  const { cfg } = app;

  // Все адреса приложения на запись: у каждого должно быть решение для режима чтения (test/read-only.test.js).
  const writes = new Set();
  app.decorate('appWrites', writes);
  // Сначала проверка прав, потом проверка тела запроса: чужой запрос получает 401/403, а не подсказки о формате.
  app.addHook('onRoute', (opts) => {
    for (const m of [].concat(opts.method)) if (!['GET', 'HEAD', 'OPTIONS'].includes(m) && opts.url.startsWith('/api/app/')) writes.add(`${m} ${opts.url.slice(4)}`);
    if (opts.preHandler) { opts.preValidation = [].concat(opts.preValidation || [], opts.preHandler); delete opts.preHandler; }
  });

  app.decorate('panel', (opts = {}) => async (req) => {
    // Защита от подделки запросов: нестандартный заголовок + проверка Origin.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      if (req.headers['x-hk-csrf'] !== '1') throw new HttpError(403, 'csrf');
      const o = req.headers.origin;
      if (o && o !== cfg.origin) throw new HttpError(403, 'csrf');
    }
    const auth = await loadAuth(app, req, PANEL_COOKIE, 'panel');
    if (!auth) throw new HttpError(401, 'unauthorized');
    req.auth = auth;
    const { user } = auth;
    const deny = async (code, status = 403, extra = {}) => {
      await audit(app.db, { req, action: 'access.denied', targetType: 'route', targetId: `${req.method} ${req.routeOptions?.url || req.url}`, reason: code, result: 'denied' });
      throw new HttpError(status, code, extra);
    };
    if (!['admin', 'superadmin'].includes(user.role)) return deny('forbidden');
    if (!checkEntry(cfg, req, user.role)) return deny('wrong_entry');
    // Платформа отключена владельцем: обычные админы не работают, владелец остаётся.
    if (user.role === 'admin') {
      const p = (await app.db.query(`SELECT value FROM platform_settings WHERE key = 'platform'`)).rows[0]?.value;
      if (p?.enabled === false) throw new HttpError(503, 'platform_disabled', { message: p.message });
    }
    if (opts.owner && user.role !== 'superadmin') return deny('owner_only');
    // staff — управление персоналом: супер админ или главный админ.
    if (opts.staff && user.role !== 'superadmin' && !auth.head) return deny('staff_only');
    if (opts.perm && user.role !== 'superadmin' && !auth.perms.includes(opts.perm)) return deny('missing_permission');
    if (opts.stepup && !(auth.session.stepup_until && new Date(auth.session.stepup_until) > new Date())) {
      throw new HttpError(403, 'stepup_required');
    }
    // fresh: подтверждение ключом только что (последние 60 с) и одноразовое — следующее такое действие снова спросит Face ID.
    if (opts.fresh) {
      const confirmedAt = auth.session.stepup_until ? new Date(auth.session.stepup_until).getTime() - cfg.stepUpMinutes * 60e3 : 0;
      if (Date.now() - confirmedAt > 60e3) throw new HttpError(403, 'stepup_required');
      await app.db.query('UPDATE sessions SET stepup_until = NULL WHERE id = $1', [auth.session.id]);
    }
    if (opts.noCooldown) {
      const { rows } = await app.db.query('SELECT global_lock_until FROM owner_state WHERE global_lock_until > now() LIMIT 1');
      if (rows[0]) throw new HttpError(423, 'cooldown', { until: rows[0].global_lock_until });
    }
  });

  const seen = new Map();   // пользователь -> когда последний раз записали last_seen_at
  app.decorate('appAuth', () => async (req) => {
    if (!['GET', 'HEAD'].includes(req.method)) {
      if (req.headers['x-hk-csrf'] !== '1') throw new HttpError(403, 'csrf');
    }
    if (req.cookies?.[CLINIC_COOKIE]) await clinicGuard(app, req);   // сотрудник в кабинете медцентра: свои права
    else req.auth = await loadAuth(app, req, APP_COOKIE, 'app');
    const { auth } = req;
    if (!auth) throw new HttpError(401, 'unauthorized');
    if (auth.session.locked) return;
    if (auth.user.open === false) await readOnlyGuard(app, req);
    // «В сети»: отмечаем не чаще раза в 20 секунд на пользователя, не задерживая ответ.
    const id = auth.user.id, now = Date.now();
    if (now - (seen.get(id) || 0) > 20000) {
      seen.set(id, now); if (seen.size > 50000) seen.clear();
      app.db.query('UPDATE users SET last_seen_at = now() WHERE id = $1', [id]).catch(() => {});
    }
  });
}

export function requireConfirm(body, reason = true) {
  if (body?.confirm !== true) throw new HttpError(400, 'confirm_required');
  if (reason && (typeof body.reason !== 'string' || body.reason.trim().length < 3)) throw new HttpError(400, 'reason_required');
  return body.reason?.trim().slice(0, 1000);
}
