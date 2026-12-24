// Почта в заявках (регистрация врача или медцентра, изменение данных): в базе лежит только шифр ключом сервера.
// Значение хранится в data.email в формате sealServer («s1.…»); AAD привязывает его к аккаунту, переставить в чужую заявку нельзя.
import { sealServer, openServer } from './crypto.js';

const aad = (userId) => 'request.email|' + userId;

/** data заявки для записи в базу: почта зашифрована, остальное без изменений. */
export const sealRequest = (cfg, userId, data) => (data?.email ? { ...data, email: sealServer(data.email, cfg.hmacKey, aad(userId)) } : data);

/** Почта из заявки: шифр открывается, запись до шифрования (в ней есть «@») возвращается как есть. Не открылась: null. */
export const requestEmail = (cfg, userId, value) => (!value ? null : value.includes('@') ? value : openServer(value, cfg.hmacKey, aad(userId)));

/** data заявки для показа человеку или модератору. */
export const openRequest = (cfg, userId, data) => (data?.email ? { ...data, email: requestEmail(cfg, userId, data.email) } : data);

/** Зашифровать почту в заявках, поданных до шифрования. Возвращает, сколько заявок изменено. */
export async function encryptOldRequestEmails(db, cfg) {
  let n = 0;
  for (const [table, id] of [['registration_requests', 'user_id'], ['profile_change_requests', 'id']]) {
    const rows = (await db.query(`SELECT ${id} AS id, user_id, data->>'email' AS email FROM ${table} WHERE data->>'email' LIKE '%@%'`)).rows;
    for (const r of rows) {
      // Условие на прежнее значение: если заявку успели изменить, новую почту не затираем.
      n += (await db.query(`UPDATE ${table} SET data = jsonb_set(data, '{email}', to_jsonb($2::text)) WHERE ${id} = $1 AND data->>'email' = $3`,
        [r.id, sealRequest(cfg, r.user_id, { email: r.email }).email, r.email])).rowCount;
    }
  }
  return n;
}
