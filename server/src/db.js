import pg from 'pg';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

export function makePool(url) {
  const pool = new pg.Pool({ connectionString: url, max: 8 });
  // pg removes a broken idle connection before emitting error. Without this
  // listener a PostgreSQL restart terminates the whole Node process.
  // Log only the error class/code, never connection details or query values.
  pool.on('error', (err) => console.error('PostgreSQL idle connection ended:', err.code || err.name || 'error'));
  return pool;
}

/** Применяет миграции от роли-владельца и выдаёт приложению ограниченные права. */
export async function migrate({ migrateUrl, appRole }) {
  if (!/^[a-z_][a-z0-9_]*$/.test(appRole)) throw new Error('Недопустимое имя роли БД');
  const pool = makePool(migrateUrl);
  try {
    await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations(name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
    const done = new Set((await pool.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name));
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        await c.query(readFileSync(path.join(dir, f), 'utf8'));
        await c.query('INSERT INTO schema_migrations(name) VALUES($1)', [f]);
        await c.query('COMMIT');
        console.log('migration applied:', f);
      } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
    }
    await pool.query(`
      GRANT USAGE ON SCHEMA public TO ${appRole};
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${appRole};
      REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM ${appRole};
      REVOKE UPDATE, DELETE, TRUNCATE ON clinic_audit FROM ${appRole};
      REVOKE UPDATE, DELETE, TRUNCATE ON clinic_rates, clinic_pay FROM ${appRole};
      REVOKE UPDATE, DELETE, TRUNCATE ON settings_history FROM ${appRole};
      REVOKE UPDATE, DELETE, TRUNCATE ON hk_posts FROM ${appRole};
      REVOKE UPDATE, DELETE, TRUNCATE ON hk_post_media FROM ${appRole};
      REVOKE UPDATE, DELETE, TRUNCATE ON healkoin_ledger FROM ${appRole};
      REVOKE ALL ON schema_migrations FROM ${appRole};
      GRANT EXECUTE ON FUNCTION hk_delete_post(uuid) TO ${appRole};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${appRole};`);
  } finally { await pool.end(); }
}
