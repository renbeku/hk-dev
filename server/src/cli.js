#!/usr/bin/env node
// Команды администрирования сервера. Требуют доступа к серверу и его окружению.
import { loadConfig } from './config.js';
import { makePool, migrate } from './db.js';
import { generateEncKeyPair, sha256, newToken } from './crypto.js';
import { audit, revokeUserSessions, tx } from './lib.js';
import { genVapidKeys } from './push.js';
import { createInterface } from 'node:readline/promises';
import { COUNT_RU, countDemo, createDemo, deleteDemo, listDemo } from './demo.js';
import { writeFileSync } from 'node:fs';
import { initKeys, trustKeys, listKeys } from './console-keys.js';

const [cmd, ...args] = process.argv.slice(2);

// Ключи для push-уведомлений приложения (VAPID). Установщик добавляет их в файл настроек, если их там ещё нет.
if (cmd === 'gen-vapid') {
  const v = genVapidKeys();
  console.log(`HK_VAPID_PUBLIC_KEY=${v.publicKey}\nHK_VAPID_PRIVATE_KEY=${v.privateKey}`);
  process.exit(0);
}
if (cmd === 'gen-keys') {
  const k = generateEncKeyPair();
  console.log(`HK_ENC_PUBLIC_KEY=${k.publicKey}\nHK_ENC_PRIVATE_KEY=${k.privateKey}\nHK_HMAC_KEY=${newToken(32)}`);
  process.exit(0);
}

const cfg = loadConfig();
if (cmd === 'migrate') {
  await migrate({ migrateUrl: cfg.migrateDatabaseUrl, appRole: cfg.appDbRole });
  process.exit(0);
}
const db = makePool(cfg.databaseUrl);
const link = (t) => `${cfg.origin}/${cfg.panelPath}/#enroll=${t}`;
const cli = { role: 'superadmin', id: null };
const ask = async (q) => { const rl = createInterface({ input: process.stdin, output: process.stdout }); try { return /^\s*(да|yes|y)\s*$/i.test(await rl.question(q)); } finally { rl.close(); } };
const demoText = (n) => Object.entries(COUNT_RU).map(([k, v]) => `${v}: ${n[k]}`).join('\n');
/** Список демо данных в файл (по умолчанию /root/healkap-demo-list.csv). */
const demoFile = async () => { const f = args[0] || '/root/healkap-demo-list.csv'; writeFileSync(f, await listDemo(db, cfg.origin), { mode: 0o600 }); console.log(`Полный список: ${f}`); };

try {
  if (cmd === 'owner-init') {
    // Создание аккаунта владельца при первоначальной настройке. Другого способа получить роль нет.
    const name = args[0] || 'Owner';
    let u = (await db.query(`SELECT id FROM users WHERE role = 'superadmin'`)).rows[0];
    if (u) {
      // Пока настройка не завершена (статус invited, меньше двух ключей), можно выдать новую ссылку.
      const st = (await db.query('SELECT status FROM users WHERE id=$1', [u.id])).rows[0].status;
      if (st !== 'invited') { console.error('Владелец уже настроен. Для потери ключей используйте recovery-start.'); process.exit(1); }
    } else {
      u = (await db.query(`INSERT INTO users(role, status, display_name) VALUES('superadmin','invited',$1) RETURNING id`, [name])).rows[0];
      await db.query('INSERT INTO owner_state(user_id) VALUES($1)', [u.id]);
    }
    const t = newToken();
    await db.query(`INSERT INTO enrollment_tokens(token_hash, user_id, purpose, expires_at) VALUES($1,$2,'owner_setup', now() + make_interval(mins => $3))`, [sha256(t), u.id, cfg.enrollMinutes]);
    await audit(db, { actor: cli, action: 'owner.init', targetType: 'user', targetId: u.id });
    console.log(`Ссылка настройки владельца (действует ${cfg.enrollMinutes} мин, нужно добавить основной и резервный ключ):\n${link(t)}\nКогда добавите ключи, разрешите им консоль сервера: healkap-console trust`);
  } else if (cmd === 'recovery-start') {
    const code = (args[0] || '').trim().toUpperCase();
    const owner = (await db.query(`SELECT id FROM users WHERE role = 'superadmin'`)).rows[0];
    const rc = owner && (await db.query('UPDATE recovery_codes SET used_at = now() WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL RETURNING id', [owner.id, sha256(code)])).rows[0];
    if (!rc) { await audit(db, { actor: cli, action: 'recovery.start', reason: 'bad_code', result: 'failed' }); console.error('Код не подходит.'); process.exit(1); }
    const r = await db.query(`INSERT INTO recovery_requests(user_id, eligible_at) VALUES($1, now() + make_interval(hours => $2)) RETURNING id, eligible_at`, [owner.id, cfg.recoveryDelayHours]);
    await audit(db, { actor: cli, action: 'recovery.start', targetType: 'recovery_request', targetId: r.rows[0].id, after: { eligible_at: r.rows[0].eligible_at } });
    console.log(`Заявка создана. Новые ключи можно будет добавить после ${r.rows[0].eligible_at.toISOString()}. Владелец может отменить заявку из панели.`);
  } else if (cmd === 'recovery-complete') {
    const r = (await db.query(`SELECT * FROM recovery_requests WHERE status = 'pending' ORDER BY created_at LIMIT 1`)).rows[0];
    if (!r) { console.error('Нет активной заявки.'); process.exit(1); }
    if (new Date(r.eligible_at) > new Date()) { console.error(`Рано. Доступно после ${new Date(r.eligible_at).toISOString()}`); process.exit(1); }
    // Всё в одной транзакции на одном соединении: либо старые ключи отозваны и выдана ссылка, либо ничего не изменилось.
    const t = await tx(db, async (q) => {
      // Заявку закрываем первой: повторный одновременный запуск её уже не найдёт.
      const done = await q.query(`UPDATE recovery_requests SET status = 'completed' WHERE id = $1 AND status = 'pending'`, [r.id]);
      if (!done.rowCount) throw new Error('Заявка уже обработана или отменена.');
      await q.query('UPDATE webauthn_credentials SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [r.user_id]);
      await revokeUserSessions(q, r.user_id);
      const t = newToken();
      await q.query(`INSERT INTO enrollment_tokens(token_hash, user_id, purpose, expires_at) VALUES($1,$2,'recovery', now() + make_interval(mins => $3))`, [sha256(t), r.user_id, cfg.enrollMinutes]);
      await audit(q, { actor: cli, action: 'recovery.complete', targetType: 'user', targetId: r.user_id, reason: 'old keys and sessions revoked' });
      return t;
    });
    console.log(`Старые ключи и сеансы отозваны. Ссылка для двух новых ключей (${cfg.enrollMinutes} мин):\n${link(t)}\nКогда добавите ключи, разрешите им консоль сервера: healkap-console trust`);
  } else if (cmd === 'console-keys' && args[0] === 'init') {
    await initKeys(db, cfg);   // вызывает install.sh
  } else if (cmd === 'console-keys' && args[0] === 'trust') {
    const ok = await trustKeys(db, cfg, ask);
    if (!ok) process.exitCode = 1;
  } else if (cmd === 'console-keys' && args[0] === 'list') {
    listKeys();
  } else if (cmd === 'demo-create') {
    const n = await createDemo(db, { actor: cli });
    console.log(n ? `Демо данные созданы.\n${demoText(n)}` : 'Демо данные уже есть, ничего не добавлено.');
    await demoFile();
  } else if (cmd === 'demo-list') {
    console.log(demoText(await countDemo(db)));
    await demoFile();
  } else if (cmd === 'demo-delete') {
    const now = await countDemo(db);
    if (!now.clinics && !now.doctors && !now.patients) console.log('Демо данных нет.');
    else {
      console.log(`Будут стёрты только демо данные:\n${demoText(now)}`);
      if (await ask('Стереть без возможности вернуть? Напишите «да»: ')) { await deleteDemo(db, { actor: cli }); console.log('Демо данные стёрты. Настоящие аккаунты не изменены.'); }
      else console.log('Отменено, ничего не стёрто.');
    }
  } else {
    console.log('Команды: gen-keys | gen-vapid | migrate | owner-init [имя] | recovery-start <код> | recovery-complete | console-keys trust|list | demo-create | demo-list | demo-delete');
  }
} finally { await db.end(); }
