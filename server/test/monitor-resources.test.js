import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { setup, Client, Authenticator, cli, tokenFrom } from './helpers.js';
import { buildApp } from '../src/app.js';
import { digest, makeObjectStorage, makeS3ObjectClient, objectStorageConfig } from '../src/object-storage.js';
import { resourceMonitor } from '../src/routes/monitor-resources.js';

const classes = ['feed', 'messenger', 'market', 'medical', 'profiles', 'system', 'organizations'];
const bucket = (cls) => 'fixture-' + cls;
const id = '87de68e3-7db8-4ac8-bcab-fa0388d75d23';
const payload = Buffer.from('synthetic object');
const sha = digest(payload);

test('owner resource API uses real PostgreSQL and passive isolated S3 measurements', async (t) => {
  const { app: original, db, cfg } = await setup();
  await original.close();
  const dir = await mkdtemp(join(tmpdir(), 'hk-monitor-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = {};
  for (const cls of classes) for (const [key, value] of Object.entries({
    MODE: 'prefer', ENDPOINT: 'https://fixture.invalid', REGION: 'local', BUCKET: bucket(cls),
    ACCESS_KEY: 'fixture-access-' + cls, SECRET_KEY: 'fixture-private-' + cls,
  })) env['HK_OBJECT_' + cls.toUpperCase() + '_' + key] = value;
  let requests = 0;
  const storage = makeObjectStorage(objectStorageConfig(env), {
    clientFactory: (policy) => makeS3ObjectClient(policy, {
      fetchImpl: async () => {
        requests++;
        if (policy.bucket === bucket('market')) throw new Error('unpublished private detail');
        if (policy.bucket === bucket('messenger')) return new Response(null, { status: 404 });
        return new Response(payload);
      },
    }),
  });
  await storage.client('feed').readVerified(id, payload.length, sha);
  await assert.rejects(storage.client('market').readVerified(id, payload.length, sha));
  await assert.rejects(storage.client('messenger').readVerified(id, payload.length, sha));
  const at = new Date().toISOString(), history = { ok: true, verified: true, size: 456, sec: 3, at };
  await writeFile(join(dir, 's3-status.json'), JSON.stringify({ ...history, bucket: bucket('backup'),
    name: 'healkap-backup-fixture.tar.gz.enc', error: 'unpublished private detail' }));
  await writeFile(join(dir, 's3-history.jsonl'), JSON.stringify({ ...history, url: 'unpublished private detail' }));
  const app = await buildApp({ ...cfg, backupDir: dir, backupRemoteOnly: true, monitorDbLabel: 'DB fixture' }, db,
    { logger: false, objectStorage: storage });
  t.after(async () => { await app.close(); await db.end(); });
  const path = '/api/panel/monitor/resources', owner = new Client(app), key = new Authenticator();
  assert.equal((await owner.get(path)).status, 401);
  const token = tokenFrom(cli('owner-init', 'Synthetic Owner'));
  assert.equal((await owner.enroll(token, key)).status, 200);
  assert.equal((await owner.enroll(token, new Authenticator())).status, 200);
  assert.equal((await owner.login(key)).status, 200);
  assert.equal((await owner.stepup(key)).status, 200);
  const invite = await owner.post('/api/panel/admins/invite', { name: 'Synthetic Admin', permissions: ['records'] });
  const admin = new Client(app), adminKey = new Authenticator();
  assert.equal((await admin.enroll(tokenFrom(invite.json.inviteLink), adminKey)).status, 200);
  assert.equal((await admin.login(adminKey)).status, 200);
  assert.equal((await admin.get(path)).status, 403);
  const patient = new Client(app);
  assert.equal((await patient.post('/api/app/auth/sms/verify', { phone: '+37499000271', code: '123456', role: 'patient', name: 'Synthetic Patient' })).status, 200);
  assert.equal((await patient.get(path)).status, 401);

  const responses = await Promise.all(Array.from({ length: 5 }, () => owner.get(path)));
  const [first] = responses;
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.equal(response.headers['cache-control'], 'no-store');
    assert.deepEqual(response.json, first.json);
  }
  const data = first.json;
  assert.equal(data.database.state, 'active');
  assert.equal(data.database.name, 'hk_test');
  assert.equal(data.database.label, 'DB fixture');
  assert.ok(data.database.latencyMs >= 0 && data.database.sizeBytes > 0 && data.database.connections > 0);
  assert.equal(data.database.transactionsPerSecond, null);
  assert.ok(data.vps.load >= 0);
  assert.deepEqual(data.storage.map((x) => x.name), ['backup', ...classes].map(bucket));
  const [backup, feed, chat, market, medical] = data.storage;
  assert.equal(backup.state, 'active');
  assert.deepEqual(backup.history, [history]);
  assert.equal(backup.remoteOnly, true);
  assert.equal(feed.metrics.verifiedBytes, payload.length);
  assert.equal(feed.metrics.requests, 1);
  assert.equal(chat.state, 'active');
  assert.equal(chat.metrics.errors, 1);
  assert.equal(market.state, 'unavailable');
  assert.equal(market.metrics.errors, 1);
  assert.equal(market.metrics.avgMs, null, 'a transport error returned no headers');
  assert.equal(medical.state, 'stale');
  assert.equal(medical.metrics, null);
  assert.equal(requests, 3);
  assert.doesNotMatch(JSON.stringify(data), /fixture-(access|private)|@|https?:|unpublished private detail|\/objects\//);
  const detailed = await owner.get('/api/panel/monitor');
  assert.equal(detailed.status, 200);
  assert.equal(detailed.json.backup.s3.verified, true);
});

test('bounded collection deduplicates pending PG work and keeps the other cards available', async () => {
  let calls = 0, resume;
  const stats = (transactions) => ({ rows: [{ name: 'fixture', size: '120', connections: 1, transactions, stats_reset: null }] });
  const db = { query: () => {
    calls++;
    if (calls === 1) return new Promise((resolve) => { resume = resolve; });
    return Promise.resolve(stats(calls === 2 ? '10' : '50'));
  } };
  const read = resourceMonitor({ db, cfg: {}, objectStorage: makeObjectStorage() }, {
    memory: async () => null, disk: async () => null, s3Status: async () => null, refreshMs: 0, dbTimeoutMs: 20,
  });
  const [first, same] = await Promise.all([read(), read()]);
  assert.equal(first, same);
  assert.equal(first.database.state, 'unavailable');
  assert.equal(first.vps.state, 'active');
  assert.equal(first.storage[0].state, 'disabled');
  assert.equal(first.storage[1].state, 'disabled');
  await read();
  assert.equal(calls, 1);
  resume(stats('100'));
  await delay(10);
  const restored = await read();
  assert.equal(restored.database.state, 'active');
  assert.equal(restored.database.transactionsPerSecond, null, 'a counter decrease starts a new baseline');
  await delay(10);
  assert.ok((await read()).database.transactionsPerSecond > 0);
});

test('S3 observations expire, conditional PUT retries count as requests without an error', async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(performance, 'now');
  let clock = 0;
  Object.defineProperty(performance, 'now', { value: () => clock, configurable: true });
  t.after(() => descriptor ? Object.defineProperty(performance, 'now', descriptor) : delete performance.now);
  const storage = makeS3ObjectClient({ endpoint: 'https://fixture.invalid', bucket: 'fixture',
    region: 'local', accessKey: 'synthetic', secretKey: 'synthetic' }, {
    fetchImpl: async (_url, { method }) => { clock += 2; return method === 'PUT' ? new Response(null, { status: 412 }) : new Response(payload); },
  });
  assert.equal(storage.metrics(), null);
  await storage.putVerified(id, payload, sha);
  assert.equal(storage.metrics().requests, 2);
  assert.equal(storage.metrics().errors, 0);
  assert.equal(storage.metrics().avgMs, 2);
  clock += 60_000;
  assert.equal(storage.metrics().recent, false);
  assert.equal(storage.metrics().avgMs, null);
});
