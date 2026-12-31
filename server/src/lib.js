import { sha256, newToken, hmac } from './crypto.js';
import { mailIfNewDevice } from './mail-notify.js';

export const ADMIN_PERMISSIONS = ['moderate', 'complaints', 'support', 'verify_review', 'accounts', 'records', 'licenses', 'stats'];

/** «В сети»: приложение обращалось к серверу в последние 75 секунд (открытое приложение опрашивает сервер чаще). */
export const ONLINE = (u) => `(${u}.last_seen_at IS NOT NULL AND ${u}.last_seen_at > now() - interval '75 seconds')`;

export class HttpError extends Error {
  constructor(status, code, extra = {}) { super(code); this.status = status; this.code = code; this.extra = extra; }
}

/** Запись в журнал. Принимает пул или клиент транзакции. */
export async function audit(q, { req, actor, action, targetType, targetId, before, after, reason, result = 'ok' }) {
  const a = actor || req?.auth?.user || null;
  await q.query(
    `INSERT INTO audit_log(actor_id, actor_role, action, target_type, target_id, before, after, reason, result, ip, prev_hash, hash)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'','')`,
    [a?.id ?? null, a?.role ?? null, action, targetType ?? null, targetId ?? null,
      before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after),
      reason ?? null, result, req?.ip ?? null]);
}

/** id ключа из ответа браузера. Чужие знаки (например, нулевой) база не принимает, поэтому такой ключ просто не найдётся. */
export const keyId = (response) => (/^[\w-]{1,1500}$/.test(response?.id) ? response.id : '');

export async function tx(pool, fn) {
  const c = await pool.connect(), later = [];
  waiting.set(c, later);
  let result, command;
  try {
    await c.query('BEGIN');
    result = await fn(c);
    command = (await c.query('COMMIT')).command;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { waiting.delete(c); c.release(); }
  // После перехваченной SQL-ошибки PostgreSQL может ответить на COMMIT командой ROLLBACK.
  if (command !== 'COMMIT') throw new Error(`Unexpected transaction result: ${command}`);
  later.forEach((f) => setImmediate(f));
  return result;
}
const waiting = new WeakMap();   // соединение с открытой транзакцией -> что сделать после её сохранения
/** Сделать после сохранения (push, письмо): операция отменилась, значит ничего не уходит. q: соединение из tx или пул, вне транзакции сразу. */
export function afterCommit(q, fn) { const later = waiting.get(q); if (later) later.push(fn); else setImmediate(fn); }
/** Забыть всё, что ждёт сохранения (вместе с ROLLBACK TO SAVEPOINT). */
export const forgetLater = (q) => { const later = waiting.get(q); if (later) later.length = 0; };

export async function createSession(pool, cfg, req, userId, kind) {
  // Режим обслуживания: войти в приложение могут только аккаунты из списка «Доступ во время обслуживания».
  if (kind === 'app') {
    const m = (await pool.query(`SELECT value FROM platform_settings WHERE key = 'maintenance'`)).rows[0]?.value;
    if (m?.enabled && !(m.allow || []).includes(userId)) throw new HttpError(503, 'maintenance', { message: m.message || '' });
  }
  if (kind === 'app' && req.server) await mailIfNewDevice(req.server, req, userId).catch(() => {});   // до записи сеанса: сравниваем с прежними
  const token = newToken();
  const ttl = kind === 'panel' ? cfg.panelSessionHours * 3600e3 : cfg.appSessionDays * 86400e3;
  const { rows } = await pool.query(
    `INSERT INTO sessions(user_id, kind, token_hash, expires_at, ip, user_agent)
     VALUES($1,$2,$3,$4,$5,$6) RETURNING id, expires_at`,
    [userId, kind, sha256(token), new Date(Date.now() + ttl), req.ip, String(req.headers['user-agent'] || '').slice(0, 200)]);
  return { token, id: rows[0].id, expires: rows[0].expires_at };
}

export async function revokeUserSessions(q, userId, kind = null) {
  await q.query(
    `UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL AND ($2::text IS NULL OR kind = $2)`,
    [userId, kind]);
}

export function validateReason(reason, min = 3) {
  if (typeof reason !== 'string' || reason.trim().length < min) throw new HttpError(400, 'reason_required');
  return reason.trim().slice(0, 1000);
}

// Имена записаны латиницей, а искать их можно русскими и армянскими буквами. Та же таблица LAT в app.js, сверяет test/names.test.js.
const LAT = { а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'y',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'kh',ц:'ts',ч:'ch',ш:'sh',щ:'shch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya',
  ա:'a',բ:'b',գ:'g',դ:'d',ե:'e',զ:'z',է:'e',ը:'y',թ:'t',ժ:'zh',ի:'i',լ:'l',խ:'kh',ծ:'ts',կ:'k',հ:'h',ձ:'dz',ղ:'gh',ճ:'ch',մ:'m',յ:'y',ն:'n',շ:'sh',ո:'o',չ:'ch',պ:'p',ջ:'j',ռ:'r',ս:'s',վ:'v',տ:'t',ր:'r',ց:'ts',ւ:'v',փ:'p',ք:'k',և:'ev',օ:'o',ֆ:'f' };
const latin = (w) => w.toLowerCase().replace(/ու/g, 'u').replace(/[а-яёա-և]/g, (c) => LAT[c] ?? c);
const TITLES = /^(dr|doctor|doktor|др|доктор|врач|բժիշկ|դոկտոր)$/i;
/** Слова имени для поиска: в любом порядке, без «Dr», с латинским написанием. Каждое слово даёт шаблоны ILIKE через «|». Пустой запрос: null. */
export function nameWords(rawQ) {
  const all = String(rawQ ?? '').trim().slice(0, 80).split(/[\s.,|]+/).filter(Boolean).slice(0, 8);
  const words = all.filter((w) => !TITLES.test(w)), list = words.length ? words : all;
  return list.length ? list.map((w) => [...new Set([w, latin(w)])].filter(Boolean).map((x) => `%${x.replace(/[\\%_]/g, (c) => '\\' + c)}%`).join('|')) : null;
}
/** SQL: в имени (col) есть все слова из параметра nameWords (вида «$1»). */
export const nameHas = (col, param) => `(SELECT bool_and(${col} ILIKE ANY(string_to_array(w, '|'))) FROM unnest(${param}::text[]) w)`;

/**
 * Единый поиск человека по ФИО (слова в любом порядке), ID (целиком или началом), телефону или почте.
 * Телефон и почта хранятся только как HMAC, поэтому ищутся по точному совпадению (телефон — с «+» и кодом страны).
 * Возвращает SQL-условие (для пустого запроса — всегда истинное) и 4 параметра, номера которых начинаются с `from`.
 */
export function personSearch(hmacKey, rawQ, alias = 'u', from = 1) {
  const q = String(rawQ ?? '').trim().slice(0, 80);
  const esc = q.replace(/[\\%_]/g, (c) => '\\' + c);
  const phone = /^\+?\d{8,15}$/.test(q) ? hmac(hmacKey, q.startsWith('+') ? q : '+' + q) : null;
  const email = /^[^@\s]+@[^@\s]+$/.test(q) ? hmac(hmacKey, 'email:' + q.toLowerCase()) : null;
  const n = (i) => `$${from + i}`;
  return {
    sql: `(${n(0)}::text[] IS NULL OR ${nameHas(`${alias}.display_name`, n(0))} OR ${alias}.id::text ILIKE ${n(1)} || '%' ESCAPE '\\' OR ${alias}.phone_hash = ${n(2)} OR ${alias}.email_hash = ${n(3)})`,
    args: [nameWords(q), q ? esc : null, phone, email],
  };
}

/** Коды стран для телефона: [ISO, код, цифр в номере без кода: от, до]. Та же таблица в phonecc.js (приложение и панель);
 *  тест test/phone.test.js проверяет, что они совпадают. */
export const PHONE_CC = [
  ['AM', '374', 8, 8], ['RU', '7', 10, 10], ['KZ', '7', 10, 10], ['GE', '995', 9, 9], ['BY', '375', 9, 9], ['UA', '380', 9, 9],
  ['AZ', '994', 9, 9], ['UZ', '998', 9, 9], ['KG', '996', 9, 9], ['TJ', '992', 9, 9], ['TM', '993', 8, 8], ['MD', '373', 8, 8],
  ['US', '1', 10, 10], ['CA', '1', 10, 10], ['GB', '44', 10, 10], ['DE', '49', 7, 12], ['FR', '33', 9, 9], ['IT', '39', 8, 11],
  ['ES', '34', 9, 9], ['PT', '351', 9, 9], ['NL', '31', 9, 9], ['BE', '32', 8, 9], ['CH', '41', 9, 9], ['AT', '43', 7, 12],
  ['PL', '48', 9, 9], ['CZ', '420', 9, 9], ['GR', '30', 10, 10], ['CY', '357', 8, 8], ['BG', '359', 8, 9], ['RO', '40', 9, 9],
  ['RS', '381', 8, 9], ['AL', '355', 8, 9], ['LV', '371', 8, 8], ['LT', '370', 8, 8], ['EE', '372', 7, 8], ['SE', '46', 7, 9],
  ['NO', '47', 8, 8], ['FI', '358', 6, 10], ['DK', '45', 8, 8], ['IE', '353', 7, 9], ['TR', '90', 10, 10], ['IR', '98', 10, 10],
  ['IL', '972', 8, 9], ['LB', '961', 7, 8], ['SY', '963', 9, 9], ['IQ', '964', 10, 10], ['AE', '971', 8, 9], ['SA', '966', 9, 9],
  ['EG', '20', 10, 10], ['IN', '91', 10, 10], ['CN', '86', 11, 11], ['AR', '54', 10, 11], ['BR', '55', 10, 11], ['AU', '61', 9, 9],
  ['ZA', '27', 9, 9],
];
/** Шаблон номера для схем запросов: «+», код страны из таблицы и номер нужной длины (+37477123456). */
export const PHONE_PATTERN = '^\\+(?:' + [...new Map(PHONE_CC.map(([, cc, a, b]) => [`${cc}|${a}|${b}`, [cc, a, b]])).values()]
  .map(([cc, a, b]) => `${cc}\\d{${a}${a === b ? '' : ',' + b}}`).join('|') + ')$';
/** Код страны номера (самый длинный подходящий из таблицы). */
export function phoneCC(phone) {
  const d = String(phone || '').replace(/\D/g, ''); let best = null;
  for (const r of PHONE_CC) if (d.startsWith(r[1]) && (!best || r[1].length > best[1].length)) best = r;
  return best ? best[1] : null;
}
/** Маска телефона как у Apple: +374 99 *** *09 (видны код страны, две первые и две последние цифры). */
export function maskPhone(phone) {
  const d = String(phone || '').replace(/\D/g, ''); if (d.length < 8) return null;
  const cc = phoneCC(d) || '374', n = d.startsWith(cc) ? d.slice(cc.length) : d.slice(-8);
  return `+${cc} ${n.slice(0, 2)} *** *${n.slice(-2)}`;
}
/** Маска почты как у Apple: a***m@example.com (первая и последняя буква имени, домен целиком). */
export function maskEmail(email) {
  const e = String(email || '').trim().toLowerCase(), at = e.lastIndexOf('@'); if (at < 1) return null;
  const u = e.slice(0, at), dom = e.slice(at + 1);
  return (u.length <= 2 ? u[0] + '*' : u[0] + '***' + u[u.length - 1]) + '@' + dom;
}

/** На одну почту один аккаунт каждой роли: пациент, врач, медцентр. Занята той же ролью: ошибка. Замок держится до конца транзакции. */
export async function claimEmail(q, emailHash, role, userId = null) {
  await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['email:' + emailHash]);
  if ((await q.query('SELECT 1 FROM users WHERE email_hash = $1 AND role = $2 AND ($3::uuid IS NULL OR id <> $3)', [emailHash, role, userId])).rowCount) throw new HttpError(409, 'email_taken');
}
