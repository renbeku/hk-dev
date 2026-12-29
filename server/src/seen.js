// Одобряется только то, что видел проверяющий. Панель получает вместе с заявкой её версию и присылает обратно с решением.
// Если автор успел что-то поменять, версия другая: сервер отвечает content_changed, заявку смотрят заново.
import { HttpError } from './lib.js';

const hash = (x) => `left(encode(sha256(convert_to(${x}, 'UTF8')), 'hex'), 32)`;
/** Версия содержимого, выражение SQL. Время отправки входит в неё, поэтому возврат к прежнему содержимому тоже новая версия. */
export const SEEN = {
  // Снятие с продажи самим продавцом содержимого не меняет.
  products: (p) => hash(`(to_jsonb(${p}) - '{hidden,updated_at}'::text[])::text || coalesce((SELECT string_agg(f.id::text || f.live, ',' ORDER BY f.pos, f.id) FROM product_photos f WHERE f.product_id = ${p}.id), '')`),
  user_posts: (p) => hash(`to_jsonb(${p})::text || coalesce((SELECT string_agg(f.id::text, ',' ORDER BY f.pos, f.id) FROM user_post_photos f WHERE f.post_id = ${p}.id), '')`),
  registration_requests: (r) => hash(`to_jsonb(${r})::text`),
  profile_change_requests: (r) => hash(`(to_jsonb(${r}) - 'photo')::text || coalesce(encode(sha256(${r}.photo), 'hex'), '')`),
};
/** Поле версии в теле решения. Прежняя открытая панель его не пришлёт, тогда ответ тот же: посмотреть заново. */
export const versionField = { type: 'string', maxLength: 64 };
/** Сверить версию. Строка уже должна быть заблокирована в этой транзакции (FOR UPDATE), а запрос отдельный: иначе фото читались бы из прежнего снимка базы. */
export async function checkSeen(q, table, id, version) {
  const now = (await q.query(`SELECT ${SEEN[table]('x')} AS v FROM ${table} x WHERE x.id = $1`, [id])).rows[0]?.v;
  if (!version || version !== now) throw new HttpError(409, 'content_changed');
}
