// Миграция 104: прежняя общая цена остаётся у врача и у медцентра с любым числом филиалов.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { setup, ENV } from './helpers.js';

let app, db, own;
before(async () => { ({ app, db } = await setup()); own = new pg.Pool({ connectionString: ENV.HK_MIGRATE_DATABASE_URL }); });
after(async () => { await own.end(); await app.close(); await db.end(); });

test('после обновления все видят прежние цены', async () => {
  const c = await own.connect();
  try {
    await c.query('BEGIN');
    await c.query('ALTER TABLE plan_prices DROP COLUMN branches');
    await c.query('DELETE FROM plan_prices');
    await c.query('ALTER TABLE plan_prices DROP CONSTRAINT IF EXISTS plan_prices_pkey, ADD PRIMARY KEY (plan_id, months)');
    await c.query(`INSERT INTO plan_prices(plan_id, months, amount) VALUES('pro', 1, 20), ('light', 12, 99.5)`);
    await c.query(readFileSync(new URL('../migrations/104_branch_prices.sql', import.meta.url), 'utf8'));
    const rows = (await c.query('SELECT plan_id, months, amount::float8 AS amount, array_agg(branches::int ORDER BY branches) AS n FROM plan_prices GROUP BY 1, 2, 3 ORDER BY 1')).rows;
    assert.deepEqual(rows, [{ plan_id: 'light', months: 12, amount: 99.5, n: [0, 1, 2, 3] }, { plan_id: 'pro', months: 1, amount: 20, n: [0, 1, 2, 3] }]);
  } finally { await c.query('ROLLBACK'); c.release(); }
});
