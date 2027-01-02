// Мониторинг сервера (только владелец): нагрузка, память, диск, база данных, поток запросов, резервные копии.
// Только чтение. Данных пользователей здесь нет.
import os from 'node:os';
import { statfs, readFile, readdir, stat, open } from 'node:fs/promises';
import path from 'node:path';
import { rollbackStatus } from './console.js';
import { mailEnabled, sendMail } from '../mail.js';
import { saveSentMail } from './owner-mail.js';
import { HttpError } from '../lib.js';

import { resourceMonitor, resourceName } from './monitor-resources.js';

const GB = 1024 ** 3;

async function memory() {
  const total = os.totalmem();
  let available = os.freemem();
  try { // в Linux «доступная» память точнее, чем «свободная»: кэш можно освободить
    const m = /MemAvailable:\s+(\d+) kB/.exec(await readFile('/proc/meminfo', 'utf8'));
    if (m) available = Number(m[1]) * 1024;
  } catch { /* не Linux */ }
  return { total, available, usedPct: Math.round((1 - available / total) * 1000) / 10 };
}

async function disk(p) {
  try {
    const s = await statfs(p);
    const total = s.blocks * s.bsize, free = s.bavail * s.bsize;
    return { path: p, total, free, usedPct: total ? Math.round((1 - free / total) * 1000) / 10 : 0 };
  } catch { return null; }
}

async function lastBackup(dir) {
  if (!dir) return null;
  try {
    let best = null;
    for (const f of await readdir(dir)) {
      if (!/^healkap-backup-.*\.tar\.gz(\.enc|\.gpg|\.age)?$/.test(f)) continue;
      const s = await stat(path.join(dir, f));
      if (!best || s.mtimeMs > best.at) best = { name: f, at: s.mtimeMs, size: s.size };
    }
    return best ? { ...best, at: new Date(best.at).toISOString(), ageHours: Math.round((Date.now() - best.at) / 360000) / 10 } : { name: null, at: null, ageHours: null };
  } catch { return { error: true }; }
}

async function readReceipt(dir, name, limit) {
  const file = await open(path.join(dir, name), 'r');
  try {
    const data = Buffer.alloc(limit + 1);
    const { bytesRead } = await file.read(data, 0, data.length, 0);
    if (bytesRead > limit) throw new Error('oversize_monitor_receipt');
    return data.toString('utf8', 0, bytesRead);
  } finally { await file.close(); }
}

const receiptDate = (value) => typeof value === 'string' && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : null;
const receiptNumber = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;

/** Итог последней отправки копии в S3 (пишет scripts/backup.sh). */
async function s3Status(dir) {
  if (!dir) return null;
  try {
    const s = JSON.parse(await readReceipt(dir, 's3-status.json', 4096));
    const at = receiptDate(s.at);
    let history = [];
    try {
      history = (await readReceipt(dir, 's3-history.jsonl', 16 * 1024)).split('\n').filter(Boolean).slice(-14)
        .flatMap((line) => {
          try {
            const o = JSON.parse(line), at = receiptDate(o.at);
            return at ? [{ ok: o.ok === true, verified: o.ok === true && o.verified === true, at,
              size: receiptNumber(o.size), sec: receiptNumber(o.sec) }] : [];
          } catch { return []; }
        });
    } catch { /* истории ещё нет */ }
    return { history, ok: s.ok === true, verified: s.ok === true && s.verified === true,
      size: receiptNumber(s.size), at, bucket: resourceName(s.bucket),
      name: typeof s.name === 'string' && /^healkap-backup-[A-Za-z0-9_.-]{1,140}\.tar\.gz(\.enc)?$/.test(s.name) ? s.name : null,
      ageHours: at ? Math.round((Date.now() - Date.parse(at)) / 360000) / 10 : null };
  } catch { return null; }
}

// A root-written read-back receipt is evidence of the last successful remote
// verification, not a new check of the bucket. Only opt-in remote mode uses it
// as a substitute for a local copy. An unverified old receipt is not enough.
export async function backupState(dir,remoteOnly=false){
  const local=await lastBackup(dir),s3=await s3Status(dir);
  const verified=remoteOnly&&s3?.verified&&Number.isFinite(Date.parse(s3.at))&&s3.size>0&&/^healkap-backup-[A-Za-z0-9_.-]+\.tar\.gz\.enc$/.test(s3.name||'');
  if(verified&&(!local?.name||Date.parse(s3.at)>=Date.parse(local.at)))return {name:s3.name,at:s3.at,size:s3.size,ageHours:s3.ageHours,storage:'s3',s3};
  return local?{...local,s3}:local;
}
// История нагрузки сервера за последний час (раз в минуту, в памяти службы) — для графика блока «Сервер».
const loadHistory = [];
async function sampleLoad() {
  const m = await memory().catch(() => null);
  loadHistory.push({ at: new Date().toISOString(), load: Math.round(os.loadavg()[0] * 100) / 100, mem: m ? m.usedPct : null });
  if (loadHistory.length > 60) loadHistory.shift();
}

/** Снимок состояния сервера с предупреждениями. Нужен и странице «Мониторинг», и фоновой проверке для push. */
export async function monitorSnapshot(app) {
  const { db, cfg } = app;
  {
    const t0 = process.hrtime.bigint();
    let dbInfo;
    try {
      const r = await db.query(`SELECT pg_database_size(current_database())::bigint AS size,
          (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS conns,
          current_setting('max_connections')::int AS max_conns,
          (SELECT count(*)::int FROM sessions WHERE revoked_at IS NULL AND expires_at > now() AND kind = 'panel') AS panel_sessions,
          (SELECT count(*)::int FROM sessions WHERE revoked_at IS NULL AND expires_at > now() AND kind = 'app') AS app_sessions,
          (SELECT count(*)::int FROM audit_log WHERE ts > now() - interval '1 hour' AND result <> 'ok' AND action IN ('panel.login','app.login','panel.stepup')) AS failed_logins_1h,
          (SELECT count(*)::int FROM audit_log WHERE ts > now() - interval '15 minutes' AND result <> 'ok' AND action IN ('panel.login','app.login','panel.stepup')) AS failed_logins_15m,
          (SELECT count(*)::int FROM audit_log WHERE ts > now() - interval '1 hour' AND (action IN ('access.denied','clinical.access_denied') OR result = 'denied')) AS denied_1h`);
      const x = r.rows[0];
      dbInfo = { ok: true, latencyMs: Math.round(Number(process.hrtime.bigint() - t0) / 1e5) / 10, sizeBytes: Number(x.size), connections: x.conns, maxConnections: x.max_conns,
        pool: { total: db.totalCount, idle: db.idleCount, waiting: db.waitingCount }, _x: x };
    } catch { dbInfo = { ok: false }; }

    const x = dbInfo._x || {}; delete dbInfo._x;
    const mem = await memory(), dsk = await disk(cfg.diskPath), backup = await backupState(cfg.backupDir,cfg.backupRemoteOnly);
    const load = os.loadavg(), cpus = os.cpus().length || 1;
    const traffic = app.metrics.snapshot(60), last5 = app.metrics.recent5xx(5);
    const pm = process.memoryUsage();
    const settings = Object.fromEntries((await db.query(`SELECT key, value FROM platform_settings WHERE key IN ('maintenance','platform')`).catch(() => ({ rows: [] }))).rows.map((r) => [r.key, r.value]));

    // Предупреждения: уровни warn (внимание) и crit (срочно).
    const alerts = [];
    const add = (level, code, text) => alerts.push({ level, code, text });
    if (!dbInfo.ok) add('crit', 'db_down', 'База данных не отвечает.');
    else {
      if (dbInfo.latencyMs > 300) add('warn', 'db_slow', `База отвечает медленно: ${dbInfo.latencyMs} мс.`);
      if (dbInfo.connections / dbInfo.maxConnections > 0.8) add('warn', 'db_conns', `Занято ${dbInfo.connections} из ${dbInfo.maxConnections} подключений к базе.`);
    }
    if (dsk) {
      if (dsk.usedPct >= 95) add('crit', 'disk_full', `Диск заполнен на ${dsk.usedPct}%.`);
      else if (dsk.usedPct >= 85) add('warn', 'disk_high', `Диск заполнен на ${dsk.usedPct}%.`);
    }
    if (mem.usedPct >= 95) add('crit', 'mem_high', `Память занята на ${mem.usedPct}%.`);
    else if (mem.usedPct >= 90) add('warn', 'mem_high', `Память занята на ${mem.usedPct}%.`);
    if (load[0] > cpus * 1.5) add('warn', 'load_high', `Высокая нагрузка процессора: ${load[0].toFixed(2)} при ядрах: ${cpus}.`);
    if (last5.errors >= 5 && last5.errors / Math.max(1, last5.requests) >= 0.05) add('crit', 'errors_5xx', `Ошибки сервера за 5 минут: ${last5.errors} из ${last5.requests} запросов.`);
    if ((x.failed_logins_15m || 0) >= 10) add('warn', 'login_attack', `Неудачных попыток входа за 15 минут: ${x.failed_logins_15m}. Откройте «Журнал безопасности».`);
    if (cfg.backupDir) {
      if (backup?.error) add('warn', 'backup_unreadable', 'Папка резервных копий недоступна для чтения.');
      else if (!backup?.name) add('crit', 'backup_none', 'В папке резервных копий нет ни одной копии.');
      else if (backup.ageHours > 36) add('warn', 'backup_old', `Последней резервной копии ${Math.round(backup.ageHours)} ч.`);
      if(cfg.backupRemoteOnly&&!backup?.s3?.verified)add('warn','backup_s3_unverified','Копия в S3 не подтверждена контрольной суммой; локальная копия сохранена, если доступна.');
      if (backup?.s3 && !backup.s3.ok) add('warn', 'backup_s3_failed', 'Не удалось подтвердить резервную копию в S3.');
      else if (backup?.s3 && backup.s3.ageHours > 36) add('warn', 'backup_s3_old', `В S3 копия не отправлялась ${Math.round(backup.s3.ageHours)} ч.`);
    } else add('info', 'backup_unknown', 'Папка резервных копий не задана, свежесть копий не проверяется.');
    if (settings.platform?.enabled === false) add('info', 'platform_off', 'Платформа отключена для пользователей.');
    else if (settings.maintenance?.enabled) add('info', 'maintenance_on', 'Включён режим обслуживания.');
    if (!cfg.fileKey) add('warn', 'file_key_missing', 'Не задан ключ шифрования файлов (HK_FILE_KEY): документы к отзывам хранятся открыто.');
    if (cfg.testSmsCode) add('crit', 'test_sms', 'Включён тестовый SMS код. В боевом режиме он должен быть пустым.');

    const rank = { crit: 0, warn: 1, info: 2 };
    alerts.sort((a, b) => rank[a.level] - rank[b.level]);
    const status = alerts.some((a) => a.level === 'crit') ? 'crit' : alerts.some((a) => a.level === 'warn') ? 'warn' : 'ok';

    return {
      status, alerts, checkedAt: new Date().toISOString(),
      mail: { on: mailEnabled(cfg), from: cfg.mailFrom || `HealKap <no-reply@${cfg.domain}>` },
      server: { uptimeSec: Math.round(process.uptime()), hostUptimeSec: Math.round(os.uptime()), node: process.version, cpus, load: load.map((v) => Math.round(v * 100) / 100),
        memory: mem, process: { rss: pm.rss, heapUsed: pm.heapUsed }, disk: dsk, history: loadHistory },
      db: dbInfo,
      traffic,
      activity: { panelSessions: x.panel_sessions ?? null, appSessions: x.app_sessions ?? null, failedLogins1h: x.failed_logins_1h ?? null, denied1h: x.denied_1h ?? null },
      backup,
      rollback: await rollbackStatus(app).catch(() => ({ state: null })),
      limits: { gb: GB },
    };
  }
}

export default async function (app) {
  sampleLoad();
  const timer = setInterval(sampleLoad, 60_000); timer.unref();
  app.addHook('onClose', async () => clearInterval(timer));
  const resources = resourceMonitor(app, { memory, disk, s3Status });
  app.get('/panel/monitor/resources', { preHandler: app.panel({ owner: true }) }, async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return resources();
  });
  app.get('/panel/monitor', { preHandler: app.panel({ owner: true }) }, async () => monitorSnapshot(app));
  // Тестовое письмо: проверить, что почта настроена и письма доходят. Ошибку SMTP показываем владельцу как есть (без пароля).
  app.post('/panel/monitor/mail-test', { preHandler: app.panel({ owner: true }), config: { rateLimit: { max: 5, timeWindow: '10 minutes' } },
    schema: { body: { type: 'object', required: ['to'], additionalProperties: false, properties: { to: { type: 'string', format: 'email', maxLength: 120 } } } } }, async (req) => {
    if (!mailEnabled(app.cfg)) throw new HttpError(503, 'mail_off');
    const m = { to: req.body.to.trim(), subject: 'HealKap: тестовое письмо', text: `Здравствуйте!\n\nЭто тестовое письмо из панели HealKap. Если вы его видите, почта подключена и письма доходят.\n\nHealKap · https://${app.cfg.domain}/\n` };
    try { await sendMail(app.cfg, m); }
    catch (e) { throw new HttpError(502, 'mail_failed', { message: String(e.message).replace(/\/\/[^@\s]*@/g, '//***@').slice(0, 200) }); }
    return { ok: true, saved: await saveSentMail(app, req, m) };
  });
  // Отчёт по нажатию на счётчик: последние ошибки запросов за час (без данных пользователей).
  app.get('/panel/monitor/errors', { preHandler: app.panel({ owner: true }) }, async () => ({ items: app.metrics.recentErrors(60).slice(0, 50) }));
}
