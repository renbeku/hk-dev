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
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { await app.close(); await db.end(); process.exit(0); });
