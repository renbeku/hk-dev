// Форма фото (ширина к высоте) для ленты: приложение занимает место под фото до загрузки, и лента не прыгает.
// Размер читается из начала файла один раз и остаётся в памяти службы: снимок под своим номером не меняется.
const HEAD = 128 * 1024, KEEP = 5000;
const seen = new Map();

/** Поворот из EXIF: 5–8 значит, что снимок лежит на боку. */
function onSide(b, from, to) {
  if (b.toString('latin1', from, from + 4) !== 'Exif') return false;
  const t = from + 6, le = b.toString('latin1', t, t + 2) === 'II', u16 = (o) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o)), u32 = (o) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
  const d = t + u32(t + 4), n = u16(d);
  for (let i = 0, o = d + 2; i < n && o + 12 <= to; i++, o += 12) if (u16(o) === 0x0112) return u16(o + 8) >= 5;
  return false;
}
function size(b) {
  if (b[0] === 0x89) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString('latin1', 0, 4) === 'GIF8') return [b.readUInt16LE(6), b.readUInt16LE(8)];
  if (b.toString('latin1', 8, 12) === 'WEBP') {
    const k = b.toString('latin1', 12, 16);
    if (k === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
    if (k === 'VP8L') { const n = b.readUInt32LE(21); return [(n & 0x3fff) + 1, ((n >>> 14) & 0x3fff) + 1]; }
    return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  }
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let side = false;
  for (let o = 2; o + 9 < b.length;) {
    if (b[o] !== 0xff) return null;
    const m = b[o + 1]; if (m === 0xff) { o++; continue; }
    const len = b.readUInt16BE(o + 2);
    if (m === 0xe1) side ||= onSide(b, o + 4, o + 2 + len);
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) { const s = [b.readUInt16BE(o + 7), b.readUInt16BE(o + 5)]; return side ? s.reverse() : s; }
    o += 2 + len;
  }
  return null;
}
/** Ширина к высоте или null, если размер не прочитать. */
export function ratioOf(b) {
  try { const s = size(b); return s && s[0] > 0 && s[1] > 0 ? Math.round((s[0] / s[1]) * 1000) / 1000 : null; } catch { return null; }
}
/** Дописывает ratio к фото постов: rows[].media[] = { id, kind, … }. */
export async function withRatio(db, rows) {
  const pics = rows.flatMap((r) => r.media).filter((m) => m.kind === 'image'), need = [...new Set(pics.map((m) => m.id).filter((id) => !seen.has(id)))];
  const got = new Map(need.length ? (await db.query('SELECT id,aspect_ratio, substring(data FROM 1 FOR $2) AS d FROM hk_media WHERE id = ANY($1::uuid[])', [need, HEAD])).rows.map((r) => [r.id,r.aspect_ratio??ratioOf(r.d)]) : []);
  for (const m of pics) m.ratio = seen.get(m.id) ?? got.get(m.id) ?? null;
  if (seen.size + got.size > KEEP) seen.clear();
  for (const [id, r] of got) seen.set(id, r);
  return rows;
}
