// Stable cursor for histories ordered newest first, including identical/microsecond timestamps.
import { HttpError } from './lib.js';
import { validDay } from './zone.js';
export const historyQuery = { type: 'object', properties: {
  paged: { type: 'boolean' }, limit: { type: 'integer', minimum: 1, maximum: 100 },
  cursor: { type: 'string', maxLength: 80 },
} };
export const historyStamp = (p) => `to_char(${p}.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
export function historyPage(query, defaultLimit = 50) {
  const limit = query.limit || defaultLimit;
  if (!query.cursor) return { limit, at: null, id: null };
  const [at, id, ...extra] = query.cursor.split('|');
  if (extra.length || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3,6}Z$/.test(at) ||
      !validDay(at.slice(0, 10)) || Number(at.slice(0,4)) < 1 || !Number.isFinite(Date.parse(at)) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || ''))
    throw new HttpError(400, 'bad_request');
  return { limit, at, id };
}
export function historyResult(rows, limit) {
  const more = rows.length > limit, items = rows.slice(0, limit), last = items.at(-1);
  return { items: items.map(({ history_at, ...r }) => r), next: more ? `${last.history_at}|${last.id}` : null };
}
