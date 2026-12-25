// Регистрация пациента с 16 лет и согласие на обработку персональных данных на сервере.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setup, Client } from './helpers.js';
import { purgeUser } from '../src/purge.js';
import { tx } from '../src/lib.js';

let app, db;
before(async () => { ({ app, db } = await setup()); });
after(async () => { await app.close(); await db.end(); });

let n = 0;
const reg = (over = {}) => new Client(app).post('/api/app/auth/register', { login: `cons_${++n}`, password: 'Secret12', last: 'Con', first: 'Sent', birth: '1990-01-01', sex: 'Мужской', city: 'Ереван', email: `cons${n}@example.com`, ...over });
const born = (years, days = 0) => { const d = new Date(); d.setUTCFullYear(d.getUTCFullYear() - years); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

test('пациент регистрируется с 16 лет: в день рождения можно, накануне нельзя', async () => {
  assert.equal((await reg({ birth: born(16) })).status, 200);
  assert.equal((await reg({ birth: born(16, 1) })).json.error, 'bad_birth');
  assert.equal((await reg({ birth: born(14) })).json.error, 'bad_birth');
});

test('без согласия аккаунта нет; редакция не может быть из будущего', async () => {
  assert.equal((await reg({ login: 'no_cons', consent: undefined })).json.error, 'consent_required');
  assert.equal((await reg({ login: 'no_cons', consent: { version: '2999-01-01', lang: 'ru' } })).json.error, 'consent_required');
  assert.equal((await reg({ login: 'no_cons', consent: { version: '2026-12-25', lang: 'xx' } })).status, 400);
  assert.equal((await db.query(`SELECT 1 FROM users WHERE login = 'no_cons'`)).rowCount, 0);
});

test('согласие пациента и врача сохраняется, после стирания аккаунта остаётся отметка в журнале', async () => {
  assert.equal((await reg({ login: 'cons_pat', consent: { version: '2026-12-25', lang: 'hy' } })).status, 200);
  assert.equal((await reg({ login: 'cons_doc', role: 'doctor', sex: undefined, specialty: 'Терапевт' })).json.pending, true);
  const rows = (await db.query(`SELECT u.id, u.login, c.version::text, c.lang, c.accepted_at > now() - interval '1 minute' AS fresh FROM user_consents c JOIN users u ON u.id = c.user_id WHERE u.login IN ('cons_pat','cons_doc') ORDER BY u.login`)).rows;
  assert.deepEqual(rows.map(({ id, ...r }) => r), [{ login: 'cons_doc', version: '2026-12-25', lang: 'ru', fresh: true }, { login: 'cons_pat', version: '2026-12-25', lang: 'hy', fresh: true }]);
  const id = rows[1].id;
  await tx(db, (q) => purgeUser(q, id));
  assert.equal((await db.query('SELECT 1 FROM user_consents WHERE user_id = $1', [id])).rowCount, 0);
  const log = (await db.query(`SELECT after FROM audit_log WHERE action = 'app.register' AND target_id = $1`, [id])).rows[0].after;
  assert.deepEqual([log.consent, log.consentLang], ['2026-12-25', 'hy']);
});

test('редакция документов совпадает с датой, которую видит человек', () => {
  const s = fs.readFileSync(new URL('../../legal.js', import.meta.url), 'utf8');
  const [y, m, d] = s.match(/const VERSION = '(\d{4})-(\d\d)-(\d\d)'/).slice(1).map(Number);
  const months = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(' ');
  assert.ok(s.includes(`ru: 'Редакция от ${d} ${months[m - 1]} ${y} года'`), 'VERSION и DATE в legal.js меняются вместе');
});
