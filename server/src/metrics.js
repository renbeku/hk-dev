// Счётчики запросов в памяти процесса: по минутам, последние 3 часа. После перезапуска обнуляются.
// Личных данных не содержат: только число запросов, ошибок и время ответа.
const KEEP_MIN = 180;

export function registerMetrics(app) {
  const buckets = new Map(); // начало минуты (мс) -> { n, e4, e5, e429, ms }
  const startedAt = Date.now();

  app.addHook('onResponse', async (req, reply) => {
    const t = Math.floor(Date.now() / 60000) * 60000;
    let b = buckets.get(t);
    if (!b) {
      b = { n: 0, e4: 0, e5: 0, e429: 0, ms: 0 };
      buckets.set(t, b);
      for (const k of buckets.keys()) if (k < t - KEEP_MIN * 60000) buckets.delete(k);
    }
    const s = reply.statusCode;
    b.n++; b.ms += reply.elapsedTime || 0;
    if (s === 429) b.e429++;
    else if (s >= 500) b.e5++;
    else if (s >= 400) b.e4++;
  });

  /** Сводка за последние `minutes` минут и ряд по минутам для графика. */
  const snapshot = (minutes = 60) => {
    const now = Math.floor(Date.now() / 60000) * 60000;
    const series = [];
    const sum = { n: 0, e4: 0, e5: 0, e429: 0, ms: 0 };
    for (let i = minutes - 1; i >= 0; i--) {
      const t = now - i * 60000, b = buckets.get(t) || { n: 0, e4: 0, e5: 0, e429: 0, ms: 0 };
      series.push({ t, n: b.n, e5: b.e5 });
      for (const k of Object.keys(sum)) sum[k] += b[k];
    }
    return { minutes, requests: sum.n, clientErrors: sum.e4, serverErrors: sum.e5, rateLimited: sum.e429, avgMs: sum.n ? Math.round(sum.ms / sum.n) : 0, series };
  };
  /** Ошибки сервера за последние N минут. */
  const recent5xx = (minutes) => {
    const now = Math.floor(Date.now() / 60000) * 60000;
    let e = 0, n = 0;
    for (let i = 0; i < minutes; i++) { const b = buckets.get(now - i * 60000); if (b) { e += b.e5; n += b.n; } }
    return { errors: e, requests: n };
  };

  app.decorate('metrics', { snapshot, recent5xx, startedAt });
}
