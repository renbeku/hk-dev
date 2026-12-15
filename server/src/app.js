import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { registerGuards } from './guards.js';
import { HttpError } from './lib.js';
import panelAuth from './routes/panel-auth.js';
import admins from './routes/admins.js';
import moderation from './routes/moderation.js';
import billing from './routes/billing.js';
import platform from './routes/platform.js';
import misc from './routes/misc.js';
import ops from './routes/ops.js';
import hkMessages from './routes/hk-messages.js';
import publicRoutes from './routes/public.js';
import profilePages from './routes/profiles.js';
import panelAvatar from './routes/panel-avatar.js';
import monitor from './routes/monitor.js';
import securityLog from './routes/security-log.js';
import catalog from './routes/catalog.js';
import { registerMetrics } from './metrics.js';
import hkCalls from './routes/hk-calls.js';
import hkSocial from './routes/hk-social.js';
import chats from './routes/chats.js';
import chatCalls from './routes/chat-calls.js';
import appAvatar from './routes/app-avatar.js';
import consoleRoutes from './routes/console.js';
import { purgeExpired } from './purge.js';

export async function buildApp(cfg, db, { logger = true } = {}) {
  const app = Fastify({ logger, trustProxy: cfg.trustProxy, bodyLimit: 256 * 1024 });
  app.decorate('cfg', cfg);
  app.decorate('db', db);

  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'none'"] } } });
  await app.register(cookie);
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  registerMetrics(app);
  registerGuards(app);

  // Отключение платформы закрывает приложение и публичные страницы (кроме настроек и фонов, чтобы показать сообщение).
  // Режим обслуживания закрывает приложение, но не панель владельца и не проверку состояния.
  const PUBLIC_OPEN = ['/api/public/config', '/api/public/background/'];
  app.addHook('onRequest', async (req) => {
    const u = req.url;
    const isApp = u.startsWith('/api/app/');
    const isPublic = u.startsWith('/api/public/');
    if (!isApp && !isPublic) return;
    const st = Object.fromEntries((await db.query(`SELECT key, value FROM platform_settings WHERE key IN ('platform','maintenance')`)).rows.map((r) => [r.key, r.value]));
    if (st.platform?.enabled === false && !PUBLIC_OPEN.some((p) => u.startsWith(p))) throw new HttpError(503, 'platform_disabled', { message: st.platform.message });
    if ((isApp || u.startsWith('/api/public/profiles') || u.startsWith('/api/public/capsules')) && st.maintenance?.enabled) throw new HttpError(503, 'maintenance', { message: st.maintenance.message });
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.code, ...err.extra });
    if (err.validation) return reply.code(400).send({ error: 'bad_request', details: err.message });
    // Неверный формат значения для базы (например, не UUID в адресе) — ошибка запроса, а не сервера.
    if (err.code === '22P02' || err.code === '22007' || err.code === '22008') return reply.code(400).send({ error: 'bad_request' });
    // Повтор уникального значения, не пойманный маршрутом (одновременные запросы) — конфликт, а не сбой сервера.
    if (err.code === '23505') return reply.code(409).send({ error: 'conflict' });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: err.code || 'error' });
    req.log.error(err);
    return reply.code(500).send({ error: 'internal' });
  });
  app.setNotFoundHandler((req, reply) => reply.code(404).send({ error: 'not_found' }));

  await app.register(panelAuth, { prefix: '/api/panel' });
  await app.register(moderation, { prefix: '/api/panel' });
  await app.register(misc, { prefix: '/api/panel' });
  await app.register(ops, { prefix: '/api/panel' });
  await app.register(admins, { prefix: '/api/panel/admins' });
  await app.register(billing, { prefix: '/api/panel/billing' });
  await app.register(platform, { prefix: '/api/panel/settings' });
  await app.register(hkMessages, { prefix: '/api' });
  await app.register(profilePages, { prefix: '/api' });
  await app.register(panelAvatar, { prefix: '/api/panel' });
  await app.register(monitor, { prefix: '/api' });
  await app.register(securityLog, { prefix: '/api' });
  await app.register(catalog, { prefix: '/api' });
  await app.register(publicRoutes, { prefix: '/api' });
  await app.register(hkCalls, { prefix: '/api' });
  await app.register(consoleRoutes, { prefix: '/api' });
  await app.register(hkSocial, { prefix: '/api' });
  await app.register(chats, { prefix: '/api' });
  await app.register(chatCalls, { prefix: '/api' });
  await app.register(appAvatar, { prefix: '/api' });

  // Раз в час стираем аккаунты, у которых прошло 30 дней после удаления (и один раз вскоре после запуска).
  if (cfg.purgeJob !== false) {
    const run = () => purgeExpired(app).catch((e) => app.log.error({ err: e.message }, 'purge job'));
    let first, timer;
    app.addHook('onReady', async () => { first = setTimeout(run, 60e3); timer = setInterval(run, 3600e3); first.unref(); timer.unref(); });
    app.addHook('onClose', async () => { clearTimeout(first); clearInterval(timer); });
  }
  return app;
}
