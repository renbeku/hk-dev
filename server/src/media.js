// Отдача файлов из базы. Видео и звук — по частям (Range, ответ 206): Safari на iPhone без этого видео не играет,
// а плеер на каждый кусок шлёт отдельный запрос. Поэтому из базы читается только нужный кусок (substring),
// а не весь файл до 25 МБ на каждый запрос. Столбец data хранится без сжатия (STORAGE EXTERNAL, миграция 056),
// так PostgreSQL читает с диска только нужные страницы.
const TABLES = new Set(['chat_media', 'hk_media']);

// null — Range нет или он не про байты; 'bad' — за пределами файла; иначе {start, end}.
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start, end;
  if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  return start <= end && start < size ? { start, end } : 'bad';
}

/** m — строка с size (octet_length(data)) и mime, без самих данных; id — её id в table. Заголовки ответа ставит вызывающий. */
export async function sendStored(db, req, reply, table, id, m) {
  if (!TABLES.has(table)) throw new Error('bad table');
  const size = Number(m.size);
  if (req.method === 'GET' && /^(video|audio)\//i.test(m.mime || '')) {
    reply.header('Accept-Ranges', 'bytes');
    const r = parseRange(req.headers.range, size);
    if (r === 'bad') return reply.code(416).header('Content-Range', `bytes */${size}`).send(Buffer.alloc(0));
    if (r) {
      const part = (await db.query(`SELECT substring(data FROM $2 FOR $3) AS d FROM ${table} WHERE id = $1`, [id, r.start + 1, r.end - r.start + 1])).rows[0]?.d;
      return reply.code(206).header('Content-Range', `bytes ${r.start}-${r.end}/${size}`).send(part || Buffer.alloc(0));
    }
  }
  return reply.send((await db.query(`SELECT data FROM ${table} WHERE id = $1`, [id])).rows[0]?.data || Buffer.alloc(0));
}
