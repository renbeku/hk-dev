import { generateKeyPairSync, createHash, randomBytes, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { migrate, makePool } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { generateEncKeyPair, hmac } from '../src/crypto.js';
import { captchaHash } from '../src/captcha.js';

export const ORIGIN = 'https://healk.site';
export const RP = 'healk.site';
const enc = generateEncKeyPair();
export const ENV = {
  HK_DOMAIN: 'healk.site',
  HK_DATABASE_URL: 'postgres://hk_app:hk_app@localhost/hk_test',
  HK_MIGRATE_DATABASE_URL: 'postgres://hk:hk_test@localhost/hk_test',
  HK_APP_DB_ROLE: 'hk_app',
  HK_ENC_PUBLIC_KEY: enc.publicKey,
  HK_ENC_PRIVATE_KEY: enc.privateKey,
  HK_HMAC_KEY: 'test-hmac-key-0123456789abcdef',
  HK_FILE_KEY: Buffer.alloc(32, 7).toString('base64'),
  HK_TEST_SMS_CODE: '123456',
  HK_RECOVERY_DELAY_HOURS: '0',
  HK_COOLDOWN_HOURS: '24',
  HK_RATE_LOGIN_MAX: '100000',
};
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const cli = (...args) => execFileSync('node', ['src/cli.js', ...args], { cwd: root, env: { ...process.env, ...ENV }, encoding: 'utf8' });

export async function setup() {
  const owner = new pg.Pool({ connectionString: ENV.HK_MIGRATE_DATABASE_URL });
  await owner.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await owner.end();
  await migrate({ migrateUrl: ENV.HK_MIGRATE_DATABASE_URL, appRole: 'hk_app' });
  const { loadConfig } = await import('../src/config.js');
  Object.assign(process.env, ENV);
  process.env.HK_PANEL_PUSH_JOB = '0'; // в тестах проверку заявок для push панели вызывают явно
  process.env.HK_OPS_PUSH_JOB = '0'; // и push владельцу о сервере тоже
  const cfg = loadConfig();
  const db = makePool(cfg.databaseUrl);
  const app = await buildApp(cfg, db, { logger: false });
  return { app, db, cfg };
}

// ---- Программный «ключ доступа» (WebAuthn, ES256, attestation none) ----
const b64u = (b) => Buffer.from(b).toString('base64url');
const cbor = (v) => {
  const head = (major, n) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  const e = Object.entries(v instanceof Map ? Object.fromEntries(v) : v);
  return Buffer.concat([head(5, e.length), ...e.flatMap(([k, x]) => [cbor(/^-?\d+$/.test(k) ? Number(k) : k), cbor(x)])]);
};
const sha = (b) => createHash('sha256').update(b).digest();

export class Authenticator {
  constructor() {
    const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.priv = privateKey; this.jwk = publicKey.export({ format: 'jwk' });
    this.credId = randomBytes(16); this.counter = 0;
  }
  create(options) {
    const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: options.challenge, origin: ORIGIN, crossOrigin: false }));
    const cose = cbor({ 1: 2, 3: -7, '-1': 1, '-2': Buffer.from(this.jwk.x, 'base64url'), '-3': Buffer.from(this.jwk.y, 'base64url') });
    const authData = Buffer.concat([sha(RP), Buffer.from([0x45]), Buffer.alloc(4), Buffer.alloc(16), Buffer.from([0, this.credId.length]), this.credId, cose]);
    const att = cbor({ fmt: 'none', attStmt: {}, authData });
    return { id: b64u(this.credId), rawId: b64u(this.credId), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64u(clientData), attestationObject: b64u(att), transports: ['internal'] } };
  }
  get(options, origin = ORIGIN) {
    const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin, crossOrigin: false }));
    const c = Buffer.alloc(4); c.writeUInt32BE(++this.counter);
    const authData = Buffer.concat([sha(RP), Buffer.from([0x05]), c]);
    const signature = sign('sha256', Buffer.concat([authData, sha(clientData)]), this.priv);
    return { id: b64u(this.credId), rawId: b64u(this.credId), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64u(clientData), authenticatorData: b64u(authData), signature: b64u(signature) } };
  }
}

// ---- HTTP-клиент с хранилищем cookie ----
// Капча для тестов: берём настоящую, но записываем в базу известный ответ.
export async function solveCaptcha(app, answer = 'TEST') {
  const r = await app.inject({ method: 'GET', url: '/api/app/auth/captcha' });
  const id = r.json().id;
  await app.db.query('UPDATE captchas SET answer_hash = $2 WHERE id = $1', [id, captchaHash(ENV.HK_HMAC_KEY, id, answer)]);
  return { captchaId: id, captchaAnswer: answer };
}

export class Client {
  constructor(app) { this.app = app; this.jar = {}; }
  async req(method, url, body, ctype, extra = {}) {
    const res = await this.app.inject({
      method, url, payload: body, ...(this.ip ? { remoteAddress: this.ip } : {}),
      headers: { ...extra, ...(ctype ? { 'content-type': ctype } : {}), 'x-hk-csrf': '1', origin: ORIGIN, ...(this.ua ? { 'user-agent': this.ua } : {}), cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const c of res.cookies) { if (c.value) this.jar[c.name] = c.value; else delete this.jar[c.name]; }
    let json = null; try { json = res.json(); } catch {}
    return { status: res.statusCode, json, headers: res.headers, raw: res.rawPayload };
  }
  get(u) { return this.req('GET', u); }
  upload(u, buf) { return this.req('POST', u, buf, 'application/octet-stream'); }
  // Согласие при регистрации добавляется само; без него: consent: undefined.
  // Регистрация в тестах: капча решается сама (ответ подменяется в базе), если тест не передал свою или noCaptcha.
  // Врач и медцентр через тестовый SMS-вход сразу не создаются (сервер разрешает только пациента), поэтому
  // тестовый клиент заводит пациента и переводит его в нужную роль, как будто заявка уже одобрена.
  async post(u, b = {}) {
    if (/\/api\/app\/auth\/(register|sms\/verify)$/.test(u) && b && typeof b === 'object') {
      if (b.noCaptcha) { const { noCaptcha, ...rest } = b; b = rest; } else if (!('captchaId' in b)) b = { ...b, ...(await solveCaptcha(this.app)) };
      if (u.endsWith('/register') && !('consent' in b)) b = { ...b, consent: { version: '2026-12-25', lang: 'ru' } };
      if (u.endsWith('/sms/verify') && ['doctor', 'clinic'].includes(b.role)) {
        const { role, specialty, ...rest } = b;
        const r = await this.req('POST', u, { ...rest, role: 'patient' });
        if (r.status === 200) {
          const id = (await this.app.db.query(`UPDATE users SET role = $2 WHERE phone_hash = $1 RETURNING id`, [hmac(ENV.HK_HMAC_KEY, b.phone), role])).rows[0].id;
          await this.app.db.query('INSERT INTO profiles(user_id, kind, specialty) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [id, role, specialty || '']);
        }
        return r;
      }
    }
    return this.req('POST', u, b);
  }
  put(u, b) { return this.req('PUT', u, b); }
  patch(u, b) { return this.req('PATCH', u, b); }

  async enroll(token, key) {
    const o = await this.post('/api/panel/enroll/options', { token });
    if (o.status !== 200) return o;
    return this.post('/api/panel/enroll/verify', { token, challengeId: o.json.challengeId, response: key.create(o.json.options) });
  }
  async login(key) {
    const o = await this.post('/api/panel/auth/login/options');
    return this.post('/api/panel/auth/login/verify', { challengeId: o.json.challengeId, response: key.get(o.json.options) });
  }
  async stepup(key) {
    const o = await this.post('/api/panel/auth/stepup/options');
    return this.post('/api/panel/auth/stepup/verify', { challengeId: o.json.challengeId, response: key.get(o.json.options) });
  }
}
export const tokenFrom = (out) => /#enroll=(\S+)/.exec(out)[1];
/** Медцентр открыт круглосуточно и без перерыва во всех филиалах: для тестов, где часы работы ни при чём. */
export const openAlways = (db, ...clinics) => Promise.all(clinics.map(async (id) => {
  const week = JSON.stringify(Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [['00:00', '24:00']]])));
  await db.query('INSERT INTO doctor_schedules(user_id, rules) VALUES($1,$2) ON CONFLICT (user_id) DO UPDATE SET rules = EXCLUDED.rules', [id, JSON.stringify({ slot: 30, week: JSON.parse(week), breaks: [], horizon: 30, notice: 2, maxPerDay: 0 })]);
  await db.query('INSERT INTO clinic_branch_hours(branch_id, clinic_id, week) SELECT id, clinic_id, $2 FROM clinic_branches WHERE clinic_id = $1 AND NOT main ON CONFLICT (branch_id) DO UPDATE SET week = EXCLUDED.week, breaks = EXCLUDED.breaks', [id, week]);
}));

/** Решение по заявке в панели, как это делает проверяющий: открыть список, взять версию увиденного и прислать её с решением. */
export async function decide(c, kind, id, act, body = {}) {
  const list = (await c.get(`/api/panel/${kind}${act === 'unblock' ? '?status=blocked' : ''}`)).json;
  return c.post(`/api/panel/${kind}/${id}/${act}`, { version: (list.items || list).find((x) => x.id === id)?.version, ...body });
}
