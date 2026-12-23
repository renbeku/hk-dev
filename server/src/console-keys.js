// Доверенные ключи консоли сервера: /etc/healkap/console-keys.json (600, только root).
// Служба healkap-console открывает root-консоль только по подписи ключа из этого файла. Базе она не верит:
// писать в базу может процесс API, и при его взломе туда можно подложить чужой ключ.
// Файл заполняется один раз при установке или обновлении (init); новые ключи добавляет только root (healkap-console trust).
import { readFileSync, writeFileSync, renameSync, chmodSync } from 'node:fs';

export const keysFile = () => process.env.HK_CONSOLE_KEYS || '/etc/healkap/console-keys.json';

export function readKeys(file = keysFile()) {
  let raw;
  try { raw = readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const { keys } = JSON.parse(raw);   // повреждённый файл — ошибка: молча доверять ключам из базы заново нельзя
  if (!Array.isArray(keys)) throw new Error(`Файл ${file} повреждён`);
  return keys;
}

function save(cfg, keys, file = keysFile()) {
  const part = file + '.part';
  writeFileSync(part, JSON.stringify({ origin: cfg.origin, rpId: cfg.rpId, keys }, null, 2) + '\n', { mode: 0o600 });
  chmodSync(part, 0o600); renameSync(part, file);
}

async function ownerKeys(db) {
  const { rows } = await db.query(
    `SELECT c.credential_id AS id, c.public_key AS "publicKey", c.label, c.created_at FROM webauthn_credentials c JOIN users u ON u.id = c.user_id
      WHERE u.role = 'superadmin' AND c.revoked_at IS NULL ORDER BY c.created_at`);
  return rows;
}
const same = (a, b) => a.id === b.id && a.publicKey === b.publicKey;
const pick = (k) => ({ id: k.id, publicKey: k.publicKey, label: k.label });
// Название ключа приходит из базы: управляющие символы терминала не печатаем.
const show = (k) => `«${String(k.label || 'без названия').replace(/[^\p{L}\p{N}\p{P}\p{Zs}]/gu, '').slice(0, 60)}»${k.created_at ? `, добавлен ${new Date(k.created_at).toISOString().slice(0, 16).replace('T', ' ')} UTC` : ''}, ${String(k.id).replace(/[^\w-]/g, '').slice(0, 12)}…`;

/** Установка и обновление: пустой список заполняется ключами владельца, непустой не меняется (обновляются только адреса). */
export async function initKeys(db, cfg, log = console.log) {
  const have = readKeys(), now = await ownerKeys(db);
  if (!have.length) {
    save(cfg, now.map(pick));
    if (now.length) { log('Консоль сервера открывают только эти ключи владельца (проверьте, что все они ваши):'); now.forEach((k) => log('  ' + show(k))); }
    else log('Ключей владельца пока нет. После настройки владельца выполните: healkap-console trust');
    return;
  }
  save(cfg, have);
  const fresh = now.filter((k) => !have.some((h) => same(h, k)));
  if (fresh.length) { log('Эти ключи владельца ещё не открывают консоль (разрешить: healkap-console trust):'); fresh.forEach((k) => log('  ' + show(k))); }
}

/** Разрешить консоль всем действующим ключам владельца, отозванные убрать. confirm(текст) спрашивает root. */
export async function trustKeys(db, cfg, confirm, log = console.log) {
  const have = readKeys(), now = await ownerKeys(db);
  if (!now.length) { log('У владельца нет действующих ключей. Сначала: healkap-ctl owner-init "Имя"'); return false; }
  const fresh = now.filter((k) => !have.some((h) => same(h, k))), gone = have.filter((h) => !now.some((k) => same(h, k)));
  if (!fresh.length && !gone.length) { save(cfg, have); log('Все ключи владельца уже разрешены.'); return true; }
  if (fresh.length) { log('Новые ключи, которые смогут открывать консоль сервера (root):'); fresh.forEach((k) => log('  ' + show(k))); }
  if (gone.length) { log('Отозванные ключи, доступ к консоли пропадёт:'); gone.forEach((k) => log('  ' + show(k))); }
  if (!(await confirm('Все новые ключи ваши? Введите «да»: '))) { log('Ничего не изменено.'); return false; }
  save(cfg, now.map(pick)); log('Готово.');
  return true;
}

export function listKeys(log = console.log) {
  const have = readKeys();
  if (!have.length) log('Разрешённых ключей нет: консоль не откроется. Добавить: healkap-console trust');
  have.forEach((k) => log(show(k)));
}
