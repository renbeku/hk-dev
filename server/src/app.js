import demo776 from './demo776.js';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { registerGuards, APP_COOKIE } from './guards.js';
import { registerClinicAudit } from './clinic.js';
import { sha256 } from './crypto.js';
import { rateKey } from './rate-key.js';
import { HttpError } from './lib.js';
import panelAuth from './routes/panel-auth.js';
import admins from './routes/admins.js';
import staff from './routes/staff.js';
import moderation from './routes/moderation.js';
import billing from './routes/billing.js';
import platform from './routes/platform.js';
import currency from './routes/currency.js';
import healkoin, { appHealkoin } from './routes/healkoin.js';
import { coinsTick } from './healkoin.js';
import misc from './routes/misc.js';
import ops from './routes/ops.js';
import hkMessages, { purgeUnusedHkMedia } from './routes/hk-messages.js';
import publicRoutes from './routes/public.js';
import profilePages from './routes/profiles.js';
import panelAvatar from './routes/panel-avatar.js';
import monitor from './routes/monitor.js';
import securityLog from './routes/security-log.js';
import catalog from './routes/catalog.js';
import { registerMetrics } from './metrics.js';
import hkCalls from './routes/hk-calls.js';
import hkSocial from './routes/hk-social.js';
import chats, { purgeUnsentMedia } from './routes/chats.js';
import e2ee, { purgeLinks } from './routes/e2ee.js';
import myDocs from './routes/my-docs.js';
import diplomas from './routes/diplomas.js';
import chatCalls from './routes/chat-calls.js';
import appAvatar from './routes/app-avatar.js';
import consoleRoutes from './routes/console.js';
import schedule from './routes/schedule.js';
import clinicConsents from './routes/clinic-consents.js';
import profileChanges from './routes/profile-changes.js';
import notifications, { panelPushTick } from './routes/notifications.js';
import { opsAlertsTick, opsAuditTick, heartbeat, bootReport } from './ops-push.js';
import market from './routes/market.js';
import posts from './routes/posts.js';
import subscription, { trialsTick } from './routes/subscription.js';
import reviews from './routes/reviews.js';
import workplaces from './routes/workplaces.js';
import clinicRoutes from './routes/clinic.js';
import clinicBranches from './routes/clinic-branches.js';
import clinicBranchHours from './routes/clinic-branch-hours.js';
import clinicDoctorHours from './routes/clinic-doctor-hours.js';
import clinicPeople from './routes/clinic-people.js';
import clinicPay from './routes/clinic-pay.js';
import clinicStats from './routes/clinic-stats.js';
import clinicStatsGoods from './routes/clinic-stats-goods.js';
import { hoursTick } from './clinic-hours.js';
import { scheduleTick } from './schedule-notice.js';
import clinicDepartments from './routes/clinic-departments.js';
import clinicAppts from './routes/clinic-appts.js';
import clinicRooms from './routes/clinic-rooms.js';
import clinicServices, { pricePlansTick } from './routes/clinic-services.js';
import clinicPhotos from './routes/clinic-photos.js';
import clinicGreetings from './routes/clinic-greetings.js';
import clinicResults from './routes/clinic-results.js';
import myResults from './routes/my-results.js';
import { purgeResults } from './lab-results.js';
import clinicChat, { purgeCrewFiles } from './routes/clinic-chat.js';
import clinicWaits, { waitsTick } from './routes/clinic-waits.js';
import panelClinics from './routes/panel-clinics.js';
import ownerNotes from './routes/owner-notes.js';
import ownerMail from './routes/owner-mail.js';
import { purgeExpired } from './purge.js';
import { apptCareTick } from './appt-care.js';
import { remindTick } from './mail-notify.js';
import { purgeOldReviewDocs } from './routes/reviews.js';

export async function buildApp(cfg, db, { logger = true } = {}) {
  // forceCloseConnections: при остановке закрываем и «вечные» соединения (поток консоли сервера). Иначе остановка
  // ждёт их до тайм-аута systemd, процесс убивают, и после обновления приходит ложное «Сбой: сервер падал».
  // Панель консоли переподключается сама и дочитывает вывод.
  const app = Fastify({ logger, trustProxy: cfg.trustProxy, bodyLimit: 256 * 1024, forceCloseConnections: true,
    // Кабинет сотрудников ходит через /clinic/api/: его cookie привязана к этому адресу и не смешивается с сеансом приложения.
    rewriteUrl: (req) => (/^\/clinic\/api\/(app|public)\//.test(req.url) ? req.url.slice('/clinic'.length) : req.url) });
  app.decorate('cfg', cfg);
  app.decorate('db', db);

  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'none'"] } } });
  await app.register(cookie);
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute', keyGenerator: rateKey(db) });
  registerMetrics(app);
  registerGuards(app);
  registerClinicAudit(app);

  // Отключение платформы закрывает приложение и публичные страницы (кроме настроек и фонов, чтобы показать сообщение).
  // Режим обслуживания закрывает приложение, но не панель владельца и не проверку состояния.
  const PUBLIC_OPEN = ['/api/public/config', '/api/public/background/'];
  // Настройки «платформа выключена / обслуживание» нужны каждому запросу приложения: держим их в памяти 3 секунды,
  // а после любого изменения через панель (POST/PUT/PATCH/DELETE) перечитываем сразу.
  let gate = null;
  const gateSettings = async () => {
    if (gate && gate.until > Date.now()) return gate.value;
    const value = Object.fromEntries((await db.query(`SELECT key, value FROM platform_settings WHERE key IN ('platform','maintenance')`)).rows.map((r) => [r.key, r.value]));
    gate = { value, until: Date.now() + 3000 };
    return value;
  };
  app.addHook('onSend', async (req, _reply, payload) => { if (req.method !== 'GET' && req.method !== 'HEAD' && req.url.startsWith('/api/panel/')) gate = null; return payload; });
  app.addHook('onRequest', async (req) => {
    const u = req.url;
    const isApp = u.startsWith('/api/app/');
    const isPublic = u.startsWith('/api/public/');
    if (!isApp && !isPublic) return;
    const st = await gateSettings();
    if (st.platform?.enabled === false && !PUBLIC_OPEN.some((p) => u.startsWith(p))) throw new HttpError(503, 'platform_disabled', { message: st.platform.message });
    if ((isApp || u.startsWith('/api/public/profiles') || u.startsWith('/api/public/capsules')) && st.maintenance?.enabled) {
      // Вход паролем, кодом из письма и ключом (и выход) открыт: сам вход пропускает только аккаунты из списка доступа (createSession).
      if (/^\/api\/app\/auth\/(login(\/2fa)?|code\/(request|verify)|passkey(\/options)?|logout|captcha|sms\/verify)(\?|$)/.test(u)) return;
      // Аккаунты из списка «Доступ во время обслуживания» пользуются платформой как обычно.
      const allow = st.maintenance.allow || [], tok = req.cookies?.[APP_COOKIE];
      if (allow.length && tok) {
        const s = (await db.query(`SELECT user_id FROM sessions WHERE token_hash = $1 AND kind = 'app' AND revoked_at IS NULL AND expires_at > now()`, [sha256(tok)])).rows[0];
        if (s && allow.includes(s.user_id)) return;
      }
      throw new HttpError(503, 'maintenance', { message: st.maintenance.message });
    }
  });

  // Видео и звук отдаются по частям (заголовок Range, ответ 206): без этого Safari на iPhone не воспроизводит видео.
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.method !== 'GET' || reply.statusCode !== 200 || !Buffer.isBuffer(payload)) return payload;
    if (!/^(video|audio)\//i.test(String(reply.getHeader('content-type') || ''))) return payload;
    reply.header('Accept-Ranges', 'bytes');
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
    if (!m || (m[1] === '' && m[2] === '')) return payload;
    const size = payload.length;
    let start, end;
    if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; }
    else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
    if (!(start <= end) || start >= size) { reply.code(416).header('Content-Range', `bytes */${size}`); return Buffer.alloc(0); }
    reply.code(206).header('Content-Range', `bytes ${start}-${end}/${size}`);
    return payload.subarray(start, end + 1);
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

  await app.register(demo776);
  await app.register(panelAuth, { prefix: '/api/panel' });
  await app.register(moderation, { prefix: '/api/panel' });
  await app.register(misc, { prefix: '/api/panel' });
  await app.register(ops, { prefix: '/api/panel' });
  await app.register(admins, { prefix: '/api/panel/admins' });
  await app.register(staff, { prefix: '/api/panel/staff' });
  await app.register(billing, { prefix: '/api/panel/billing' });
  await app.register(platform, { prefix: '/api/panel/settings' });
  await app.register(currency, { prefix: '/api/panel/settings' });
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
  await app.register(e2ee, { prefix: '/api' });
  await app.register(myDocs, { prefix: '/api' });
  await app.register(myResults, { prefix: '/api' });
  await app.register(diplomas, { prefix: '/api' });
  await app.register(chatCalls, { prefix: '/api' });
  await app.register(appAvatar, { prefix: '/api' });
  await app.register(schedule, { prefix: '/api' });
  await app.register(clinicConsents, { prefix: '/api' });
  await app.register(profileChanges, { prefix: '/api' });
  await app.register(notifications, { prefix: '/api' });
  await app.register(market, { prefix: '/api' });
  await app.register(posts, { prefix: '/api' });
  await app.register(subscription, { prefix: '/api' });
  await app.register(reviews, { prefix: '/api' });
  await app.register(workplaces, { prefix: '/api' });
  await app.register(clinicRoutes, { prefix: '/api/app/clinic' });
  await app.register(clinicDoctorHours, { prefix: '/api/app/clinic' });
  await app.register(clinicPeople, { prefix: '/api/app/clinic' });
  await app.register(clinicPay, { prefix: '/api/app/clinic' });
  await app.register(clinicStats, { prefix: '/api/app/clinic' });
  await app.register(clinicStatsGoods, { prefix: '/api/app/clinic' });
  await app.register(clinicBranchHours, { prefix: '/api/app/clinic' });
  await app.register(clinicBranches, { prefix: '/api/app/clinic' });
  await app.register(clinicDepartments, { prefix: '/api/app/clinic' });
  await app.register(clinicAppts, { prefix: '/api/app/clinic' });
  await app.register(clinicRooms, { prefix: '/api/app/clinic' });
  await app.register(clinicServices, { prefix: '/api/app/clinic' });
  await app.register(clinicWaits, { prefix: '/api/app/clinic' });
  await app.register(clinicGreetings, { prefix: '/api/app/clinic' });
  await app.register(clinicPhotos, { prefix: '/api/app/clinic' });
  await app.register(clinicChat, { prefix: '/api/app/clinic' });
  await app.register(clinicResults, { prefix: '/api/app/clinic' });
  await app.register(panelClinics, { prefix: '/api/panel/clinics' });
  await app.register(ownerNotes, { prefix: '/api/panel' });
  await app.register(ownerMail, { prefix: '/api/panel' });
  await app.register(healkoin, { prefix: '/api/panel/healkoin' });
  await app.register(appHealkoin, { prefix: '/api' });

  // Раз в час стираем аккаунты, у которых прошло 30 дней после удаления, документы к отзывам старше 24 месяцев неиспользованные вложения HealKap и неотправленные файлы переписки (и один раз вскоре после запуска).
  if (cfg.purgeJob !== false) {
    const run = async () => {
      await app.db.query(`DELETE FROM email_codes WHERE created_at < now() - interval '1 day'`).catch((e) => app.log.error({ err: e.message }, 'email codes'));
      await app.db.query('DELETE FROM webauthn_challenges WHERE expires_at < now()').catch((e) => app.log.error({ err: e.message }, 'webauthn challenges'));
      await purgeExpired(app).catch((e) => app.log.error({ err: e.message }, 'purge job'));
      await purgeOldReviewDocs(app.db).catch((e) => app.log.error({ err: e.message }, 'review docs purge'));
      await purgeUnusedHkMedia(app.db).catch((e) => app.log.error({ err: e.message }, 'hk media purge'));
      await purgeUnsentMedia(app.db).catch((e) => app.log.error({ err: e.message }, 'chat media purge'));
      await purgeCrewFiles(app.db).catch((e) => app.log.error({ err: e.message }, 'staff chat files purge'));
      await purgeResults(app.db).catch((e) => app.log.error({ err: e.message }, 'lab results purge'));
      await purgeLinks(app.db).catch((e) => app.log.error({ err: e.message }, 'e2ee links purge'));
    };
    let first, timer;
    app.addHook('onReady', async () => { first = setTimeout(run, 60e3); timer = setInterval(run, 3600e3); first.unref(); timer.unref(); });
    app.addHook('onClose', async () => { clearTimeout(first); clearInterval(timer); });
  }
  // Отложенные цены медцентров: раз в 10 минут проверяем, не наступил ли их день.
  if (cfg.pricePlanJob !== false) {
    let timer;
    const run = () => pricePlansTick(app).catch((e) => app.log.error({ err: e.message }, 'price plans'));
    app.addHook('onReady', async () => { timer = setInterval(run, 600e3); timer.unref(); });
    app.addHook('onClose', async () => clearInterval(timer));
  }
  // Пробный период подписки: раз в 10 минут напоминаем о скором конце и сообщаем об окончании.
  if (cfg.trialsJob !== false) {
    let timer;
    const run = () => trialsTick(app).catch((e) => app.log.error({ err: e.message }, 'trials'));
    app.addHook('onReady', async () => { timer = setInterval(run, 600e3); timer.unref(); });
    app.addHook('onClose', async () => clearInterval(timer));
  }
  // HealKoin: раз в 10 минут начисляем монеты за приглашения, у которых вышел срок проверки (если функция включена).
  if (cfg.coinsJob !== false) {
    let timer;
    const run = () => coinsTick(app).catch((e) => app.log.error({ err: e.message }, 'healkoin'));
    app.addHook('onReady', async () => { timer = setInterval(run, 600e3); timer.unref(); });
    app.addHook('onClose', async () => clearInterval(timer));
  }
  // Записи к удалённым аккаунтам и к заблокированным врачам: раз в 10 минут.
  if (cfg.apptCareJob !== false) {
    let first, timer;
    const run = () => apptCareTick(app).catch((e) => app.log.error({ err: e.message }, 'appointment care'));
    app.addHook('onReady', async () => { first = setTimeout(run, 60e3); timer = setInterval(run, 600e3); first.unref(); timer.unref(); });
    app.addHook('onClose', async () => { clearTimeout(first); clearInterval(timer); });
  }
  // Лист ожидания медцентров: раз в минуту ищем свободное время.
  if (cfg.waitsJob !== false) {
    let timer, busy = false;
    const run = async () => { if (busy) return; busy = true; try { await waitsTick(app); } catch (e) { app.log.error({ err: e.message }, 'waits'); } finally { busy = false; } };
    app.addHook('onReady', async () => { timer = setInterval(run, 60e3); timer.unref(); });
    app.addHook('onClose', async () => clearInterval(timer));
  }
  // Обычные часы врачей продлеваются вперёд: раз в 5 минут.
  if (cfg.doctorHoursJob !== false) {
    let first, timer, busy = false;
    const run = async () => { if (busy) return; busy = true; try { await hoursTick(app); } catch (e) { app.log.error({ err: e.message }, 'doctor hours'); } finally { busy = false; } };
    app.addHook('onReady', async () => { first = setTimeout(run, 60e3); timer = setInterval(run, 300e3); first.unref(); timer.unref(); });
    app.addHook('onClose', async () => { clearTimeout(first); clearInterval(timer); });
  }
  // Врачу о новом графике: проверяем раз в минуту.
  if (cfg.scheduleNoticeJob !== false) {
    let timer;
    app.addHook('onReady', async () => { timer = setInterval(() => scheduleTick(app).catch((e) => app.log.error({ err: e.message }, 'schedule notice')), 60e3); timer.unref(); });
    app.addHook('onClose', async () => clearInterval(timer));
  }
  // Напоминания пациентам о записи за сутки — письмом (раз в 10 минут, только если почта настроена).
  if (cfg.remindJob !== false && cfg.smtpUrl) {
    let timer;
    const run = () => remindTick(app).catch((e) => app.log.warn({ err: e.message }, 'remind job'));
    app.addHook('onReady', async () => { timer = setInterval(run, 600e3); timer.unref(); });
    app.addHook('onClose', async () => clearInterval(timer));
  }
  // Push панели: раз в 20 секунд проверяем, не появилось ли нового в «Уведомлениях» у админов с подпиской.
  if (cfg.panelPushJob !== false) {
    let busy = false, timer;
    const run = async () => { if (busy) return; busy = true; try { await panelPushTick(app); } catch (e) { app.log.warn({ err: e.message }, 'panel push'); } finally { busy = false; } };
    app.addHook('onReady', async () => { timer = setInterval(run, 20e3); timer.unref(); });
    app.addHook('onClose', async () => { clearInterval(timer); });
  }
  // Push владельцу о сервере (даже при закрытой панели): раз в минуту — сбои и нагрузка, раз в 20 секунд — изменения
  // других админов и тревоги безопасности; при запуске — сообщение о перезапуске или простое после падения.
  if (cfg.opsPushJob !== false) {
    let busy = false, aBusy = false, t1, t2, t3, t0;
    const alerts = async () => { if (busy) return; busy = true; try { await opsAlertsTick(app); } catch (e) { app.log.warn({ err: e.message }, 'ops push'); } finally { busy = false; } };
    const changes = async () => { if (aBusy) return; aBusy = true; try { await opsAuditTick(app); } catch (e) { app.log.warn({ err: e.message }, 'audit push'); } finally { aBusy = false; } };
    const beat = () => heartbeat(app.db).catch(() => {});
    app.addHook('onReady', async () => {
      t0 = setTimeout(() => { bootReport(app).catch((e) => app.log.warn({ err: e.message }, 'boot push')); alerts(); }, 15e3);
      t1 = setInterval(alerts, 60e3); t2 = setInterval(changes, 20e3); t3 = setInterval(beat, 60e3);
      changes(); for (const t of [t0, t1, t2, t3]) t.unref();
    });
    // Штатная остановка: отмечаем, чтобы после запуска не писать «сервер падал».
    app.addHook('onClose', async () => { for (const t of [t0, t1, t2, t3]) { clearTimeout(t); clearInterval(t); } await heartbeat(app.db, true).catch(() => {}); });
  }
  return app;
}
