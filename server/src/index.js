import { loadConfig } from './config.js';
import { makePool, migrate } from './db.js';
import { buildApp } from './app.js';

const cfg = loadConfig();
if (process.argv.includes('--migrate') && cfg.migrateDatabaseUrl) {
  await migrate({ migrateUrl: cfg.migrateDatabaseUrl, appRole: cfg.appDbRole });
}
const db = makePool(cfg.databaseUrl);
const app = await buildApp(cfg, db);
await app.listen({ port: cfg.port, host: cfg.host });
// Остановка: не дольше 10 с (запасной выход, если что-то зависнет); штатная остановка отмечается в onClose.
let stopping = false;
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => {
  if (stopping) return; stopping = true;
  setTimeout(() => process.exit(0), 10000).unref();
  try { await app.close(); await db.end(); } finally { process.exit(0); }
});
