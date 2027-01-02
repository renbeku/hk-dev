import os from 'node:os';
import { STORAGE_CLASSES } from '../object-storage.js';

const REFRESH_MS = 8000;
const RECENT_BACKUP_HOURS = 36;
const RESOURCE_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,62}$/u;
export const resourceName = (name) => typeof name === 'string' && RESOURCE_NAME.test(name) ? name : null;

const pgStats = `SELECT current_database() AS name, pg_database_size(current_database()) AS size,
  numbackends AS connections, xact_commit + xact_rollback AS transactions, stats_reset
  FROM pg_stat_database WHERE datname = current_database()`;

export function resourceMonitor(app, { memory, disk, s3Status, refreshMs = REFRESH_MS, dbTimeoutMs = 2500 }) {
  const { cfg, db } = app;
  const dbLabel = resourceName(cfg.monitorDbLabel);
  const serverName = resourceName(cfg.monitorServerLabel) || resourceName(os.hostname());
  let cache, collecting, pendingDb, previousDb, previousCpu, databaseName;

  async function postgres() {
    if (!pendingDb) {
      const start = performance.now();
      pendingDb = Promise.resolve().then(() => db.query({ text: pgStats, query_timeout: dbTimeoutMs }))
        .then(({ rows: [row] }) => {
          const now = performance.now(), transactions = BigInt(row.transactions);
          const reset = row.stats_reset?.toISOString() ?? null;
          const rate = previousDb && previousDb.reset === reset && transactions >= previousDb.transactions
            ? Number(transactions - previousDb.transactions) * 1000 / (now - previousDb.at) : null;
          previousDb = { transactions, reset, at: now };
          databaseName = resourceName(row.name);
          return { state: 'active', name: databaseName, label: dbLabel, at: new Date().toISOString(),
            latencyMs: Math.round((now - start) * 10) / 10, sizeBytes: Number(row.size), connections: row.connections,
            transactionsPerSecond: rate === null ? null : Math.round(rate * 10) / 10 };
        }).catch(() => null).finally(() => { pendingDb = null; });
    }
    let timer;
    try {
      const result = await Promise.race([pendingDb, new Promise((resolve) => { timer = setTimeout(resolve, dbTimeoutMs, null); })]);
      if (result) return result;
      previousDb = null;
      return { state: 'unavailable', name: databaseName ?? null, label: dbLabel };
    } finally { clearTimeout(timer); }
  }

  async function server() {
    const cpus = os.cpus();
    let idle = 0, total = 0;
    for (const { times } of cpus) {
      idle += times.idle;
      total += times.user + times.nice + times.sys + times.idle + times.irq;
    }
    const cpuPct = previousCpu?.count === cpus.length && total > previousCpu.total && idle >= previousCpu.idle
      ? Math.round(100 * (1 - (idle - previousCpu.idle) / (total - previousCpu.total))) : null;
    previousCpu = { count: cpus.length, idle, total };
    const [mem, usage] = await Promise.all([memory().catch(() => null), disk(cfg.diskPath)]);
    return { name: serverName, state: 'active', at: new Date().toISOString(),
      load: Math.round(os.loadavg()[0] * 100) / 100, cpuPct, memoryPct: mem?.usedPct ?? null, diskPct: usage?.usedPct ?? null };
  }

  async function backup() {
    const receipt = await s3Status(cfg.backupDir);
    const state = !cfg.backupDir ? 'disabled' : !receipt ? 'stale' : !receipt.ok ? 'unavailable' :
      receipt.verified && receipt.ageHours != null && receipt.ageHours <= RECENT_BACKUP_HOURS ? 'active' : 'stale';
    return { class: 'backup', name: receipt?.bucket ?? null, state, at: receipt?.at ?? null,
      sizeBytes: receipt?.ok ? receipt.size : null, verified: receipt?.verified === true, remoteOnly: cfg.backupRemoteOnly,
      history: receipt?.history ?? [] };
  }

  async function collect() {
    const [vps, database, archives] = await Promise.all([server(), postgres(), backup()]);
    const storage = STORAGE_CLASSES.filter((cls) => cls !== 'backup' && (cls !== 'reports' || app.objectStorage.policy(cls).mode !== 'legacy')).map((cls) => {
      const policy = app.objectStorage.policy(cls);
      const metrics = app.objectStorage.metrics?.(cls) ?? null;
      return { class: cls, name: policy.bucket ?? null,
        state: policy.mode === 'legacy' ? 'disabled' : !metrics?.recent ? 'stale' : metrics.unavailable ? 'unavailable' : 'active',
        metrics };
    });
    return { sampledAt: new Date().toISOString(), vps, database, storage: [archives, ...storage] };
  }

  return async () => {
    if (cache && performance.now() < cache.until) return cache.sample;
    collecting ??= collect().then((sample) => {
      cache = { sample, until: performance.now() + refreshMs };
      return sample;
    }).finally(() => { collecting = null; });
    return collecting;
  };
}
