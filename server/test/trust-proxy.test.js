// Кому API верит в X-Forwarded-For: по умолчанию только своему nginx на этой машине.
import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { ENV } from './helpers.js';
import { loadConfig } from '../src/config.js';

const ipFor = async (value, remoteAddress) => {
  Object.assign(process.env, ENV);
  if (value === undefined) delete process.env.HK_TRUST_PROXY; else process.env.HK_TRUST_PROXY = value;
  const app = Fastify({ trustProxy: loadConfig().trustProxy });
  delete process.env.HK_TRUST_PROXY;
  app.get('/ip', async (req) => req.ip);
  const r = await app.inject({ url: '/ip', remoteAddress, headers: { 'x-forwarded-for': '9.9.9.9' } });
  await app.close();
  return r.body;
};

test('X-Forwarded-For принимается только от своего nginx', async () => {
  assert.equal(await ipFor(undefined, '127.0.0.1'), '9.9.9.9', 'nginx на этой машине');
  assert.equal(await ipFor(undefined, '203.0.113.5'), '203.0.113.5', 'посторонний не подставит чужой IP');
  assert.equal(await ipFor('0', '127.0.0.1'), '127.0.0.1', 'HK_TRUST_PROXY=0 — никому');
});
