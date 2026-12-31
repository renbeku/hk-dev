// Push и письма уходят только после сохранения операции; напоминание о приёме отмечается после отправки.
import { afterCommit, forgetLater, tx } from '../src/lib.js';
import { notify, notifyMany } from '../src/notify.js';
import { remindTick } from '../src/mail-notify.js';
import { sealServer } from '../src/crypto.js';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { setup } from './helpers.js';

let app, db, smtp, down = false, onData = null;
const mails = [];
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
before(async () => {
  smtp = net.createServer((s) => {
    let data = false, buf = '', to = '';
    s.on('error', () => {});
    if (down) { s.end('421 busy\r\n'); return; }
    s.write('220 test\r\n');
    s.on('data', async (d) => {
      buf += d.toString();
      for (let i; (i = buf.indexOf('\r\n')) >= 0;) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (line === '.') { data = false; if (onData) await onData(); mails.push(to); s.write('250 ok\r\n'); } continue; }
        if (/^EHLO/i.test(line)) s.write('250-test\r\n250 AUTH PLAIN\r\n');
        else if (/^AUTH/i.test(line)) s.write('235 ok\r\n');
        else if (/^RCPT/i.test(line)) { to = /<(.+)>/.exec(line)[1]; s.write('250 ok\r\n'); }
        else if (/^DATA/i.test(line)) { data = true; s.write('354 go\r\n'); }
        else if (/^QUIT/i.test(line)) s.end('221 bye\r\n');
        else s.write('250 ok\r\n');
      }
    });
  });
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  process.env.HK_SMTP_URL = `smtp://u:p@127.0.0.1:${smtp.address().port}`;
  ({ app, db } = await setup());
});
after(async () => { delete process.env.HK_SMTP_URL; smtp.close(); await app.close(); await db.end(); });
const user = async (role, email) => {
  const id = (await db.query(`INSERT INTO users(role, status, display_name) VALUES($1,'active','Имя Фамилия') RETURNING id`, [role])).rows[0].id;
  if (email) await db.query('UPDATE users SET email_owner_enc = $2 WHERE id = $1', [id, sealServer(email, app.cfg.hmacKey, 'users.email')]);
  return id;
};

test('после сохранения: порядок, отмена, сломанная транзакция, вне транзакции', async () => {
  const log = [], add = (x) => () => log.push(x);
  await tx(db, async (q) => { afterCommit(q, add('a')); afterCommit(q, add('b')); await q.query('SELECT 1'); await wait(20); assert.deepEqual(log, [], 'до сохранения ничего не уходит'); });
  await wait(); assert.deepEqual(log, ['a', 'b']);
  const stop = new Error('стоп');
  await assert.rejects(tx(db, async (q) => { afterCommit(q, add('нет')); throw stop; }), (e) => e === stop);
  const id = await user('patient');
  const rename = (q, name) => q.query('UPDATE users SET display_name = $2 WHERE id = $1', [id, name]);
  assert.equal(await tx(db, async (q) => { await rename(q, 'Первый'); return 'saved'; }), 'saved');
  await assert.rejects(tx(db, async (q) => {
    afterCommit(q, add('нет'));
    await rename(q, 'Второй');
    await q.query('SELECT 1/0').catch(() => {});
    return 'saved';
  }), /ROLLBACK/);
  assert.equal((await db.query('SELECT display_name FROM users WHERE id = $1', [id])).rows[0].display_name, 'Первый');
  await tx(db, async (q) => { afterCommit(q, add('нет')); forgetLater(q); afterCommit(q, add('c')); });
  await wait(); assert.deepEqual(log, ['a', 'b', 'c'], 'и соединение не хранит чужую очередь');
  afterCommit(db, add('d')); await wait(); assert.deepEqual(log, ['a', 'b', 'c', 'd']);
});

test('уведомление: пока операция не сохранена, письма и push нет; после отмены тоже', async () => {
  const id = await user('patient', 'p1@example.com'), n = { kind: 'appt_moved', title: 'Запись перенесена', body: 'x' };
  // Push узнаём по запросу подписок.
  const asked = [], real = db.query.bind(db); app.db.query = (...a) => { if (/push_subscriptions/.test(a[0]?.text || a[0])) asked.push(1); return real(...a); };
  try {
    await tx(db, async (q) => { await notify(q, app, id, n); await wait(150); assert.deepEqual([mails.length, asked.length], [0, 0]); });
    for (let i = 0; i < 40 && !mails.length; i++) await wait();
    assert.deepEqual(mails, ['p1@example.com']); const pushed = asked.length;
    await assert.rejects(tx(db, async (q) => { await notify(q, app, id, n); await notifyMany(q, app, [id], n); await wait(20); throw new Error('стоп'); }));
    await wait(200); assert.deepEqual([mails.length, asked.length], [1, pushed]);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1', [id])).rows[0].n, 1);
  } finally { delete app.db.query; mails.length = 0; }
});

test('напоминание: сбой почты повторяется, дублей нет, перенос и отмена учитываются, без почты не повторяется', async () => {
  const doctor = await user('doctor'), p = await user('patient', 'r1@example.com');
  const appt = async (patient, at = '10 hours') => (await db.query(`INSERT INTO appointments(doctor_id, patient_id, starts_at, minutes, service, kind, status) VALUES($1,$2,now() + $3::interval,30,'Консультация','online','confirmed') RETURNING id`, [doctor, patient, at])).rows[0].id;
  const row = async (id) => (await db.query('SELECT reminded_at IS NOT NULL AS done, remind_tries AS tries, remind_next_at > now() AS later FROM appointments WHERE id = $1', [id])).rows[0];
  const due = (id) => db.query('UPDATE appointments SET remind_next_at = now() WHERE id = $1', [id]);
  const a = await appt(p);
  down = true; assert.equal(await remindTick(app), 0); assert.deepEqual(await row(a), { done: false, tries: 1, later: true });
  down = false; assert.equal(await remindTick(app), 0, 'пауза ещё не прошла');
  // До приёма меньше двух часов: начатое напоминание всё равно дойдёт.
  await db.query(`UPDATE appointments SET starts_at = now() + interval '1 hour' WHERE id = $1`, [a]); await due(a);
  assert.deepEqual((await Promise.all([remindTick(app), remindTick(app)])).sort(), [0, 1], 'два запуска сразу: письмо одно');
  assert.equal(await remindTick(app), 0); assert.deepEqual(mails, ['r1@example.com']); assert.equal((await row(a)).done, true);
  // Приём начался или отменён: не напоминаем.
  const late = await appt(p, '10 hours'), off = await appt(p, '11 hours');
  down = true; await remindTick(app); down = false;
  await db.query(`UPDATE appointments SET starts_at = now() - interval '1 minute' WHERE id = $1`, [late]); await db.query(`UPDATE appointments SET status = 'cancelled' WHERE id = $1`, [off]); await due(late); await due(off);
  assert.equal(await remindTick(app), 0);
  // Без почты: один раз и готово.
  const none = await appt(await user('patient')); assert.equal(await remindTick(app), 0); assert.deepEqual(await row(none), { done: true, tries: 1, later: true });
  // Перенесли, пока письмо уходило: о новом времени напомним ещё раз.
  mails.length = 0; const mv = await appt(p, '12 hours');
  onData = () => db.query(`UPDATE appointments SET starts_at = now() + interval '13 hours', remind_tries = 0, remind_next_at = NULL WHERE id = $1`, [mv]).then(() => { onData = null; });
  assert.equal(await remindTick(app), 2); assert.equal(mails.length, 2); assert.equal((await row(mv)).done, true);
});
