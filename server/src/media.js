// Отдача файлов из базы. Видео и звук — по частям (Range, ответ 206): Safari на iPhone без этого видео не играет,
// а плеер на каждый кусок шлёт отдельный запрос. Поэтому из базы читается только нужный кусок (substring),
// а не весь файл до 25 МБ на каждый запрос. Столбец data хранится без сжатия (STORAGE EXTERNAL, миграция 056),
// так PostgreSQL читает с диска только нужные страницы.
// Плееры часто просят «с начала и до конца» (bytes=0-), поэтому большой ответ читается из базы и уходит в сеть
// частями по PART: в памяти службы одна часть, а не весь файл. Размер и содержимое ответа от этого не меняются.
import { Readable } from 'node:stream';

const TABLES = new Set(['chat_media', 'hk_media', 'clinic_chat_files']);
export const PART = 1024 * 1024;

// null — Range нет или он не про байты; 'bad' — за пределами файла; иначе {start, end}.
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start, end;
  if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  return start <= end && start < size ? { start, end } : 'bad';
}

const readPart = async (db, table, id, from, len) => (await db.query(`SELECT substring(data FROM $2 FOR $3) AS d FROM ${table} WHERE id = $1`, [id, from + 1, len])).rows[0]?.d;

// Байты start..end включительно. Маленький ответ — одним куском, большой — потоком.
async function sendBytes(db, req, reply, table, id, start, end, partReader) {
  const total = end - start + 1;
  const part = partReader || ((from,len) => readPart(db,table,id,from,len));
  // HEAD: пустой поток, а не send() — иначе Fastify подставит Content-Length: 0.
  if (req.method === 'HEAD') return reply.header('Content-Length', String(total)).send(Readable.from([]));
  if (total <= PART) return reply.send((total > 0 && await part(start,total)) || Buffer.alloc(0));
  async function* parts() {
    for (let at = start; at <= end; at += PART) {
      const len = Math.min(PART, end - at + 1), d = await part(at,len);
      if (d?.length !== len) throw new Error('media part missing');   // файл удалили во время отдачи: обрываем ответ
      yield d;
    }
  }
  return reply.header('Content-Length', String(total)).send(Readable.from(parts(), { objectMode: false }));
}

/** m — строка с size (octet_length(data)) и mime, без самих данных; id — её id в table. Заголовки ответа ставит вызывающий. */
export async function sendStored(db, req, reply, table, id, m, partReader) {
  if (!TABLES.has(table)) throw new Error('bad table');
  const size = Number(m.size);
  if (req.method === 'GET' && /^(video|audio)\//i.test(m.mime || '')) {
    reply.header('Accept-Ranges', 'bytes');
    const r = parseRange(req.headers.range, size);
    if (r === 'bad') return reply.code(416).header('Content-Range', `bytes */${size}`).send(Buffer.alloc(0));
    if (r) {
      reply.code(206).header('Content-Range', `bytes ${r.start}-${r.end}/${size}`);
      return sendBytes(db, req, reply, table, id, r.start, r.end, partReader);
    }
  }
  return sendBytes(db, req, reply, table, id, 0, size - 1, partReader);
}
