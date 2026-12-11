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

export async function buildApp(cfg, db, { logger = true } = {}) {
  const app = Fastify({ logger, trustProxy: cfg.trustProxy, bodyLimit: 256 * 1024 });
  app.decorate('cfg', cfg);
  app.decorate('db', db);

  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'none'"] } } });
  await app.register(cookie);
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });
  registerGuards(app);

  // Режим обслуживания закрывает приложение, но не панель владельца и не проверку состояния.
  app.addHook('onRequest', async (req) => {
    const u = req.url;
    if (u.startsWith('/api/app/') || u.startsWith('/api/public/profiles') || u.startsWith('/api/public/capsules')) {
      const m = (await db.query(`SELECT value FROM platform_settings WHERE key = 'maintenance'`)).rows[0]?.value;
      if (m?.enabled) throw new HttpError(503, 'maintenance', { message: m.message });
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.code, ...err.extra });
    if (err.validation) return reply.code(400).send({ error: 'bad_request', details: err.message });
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
  await app.register(publicRoutes, { prefix: '/api' });
  return app;
}
