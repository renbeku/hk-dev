// Файлы Excel (.xlsx) без сторонних библиотек: это ZIP с XML внутри. Одна таблица, первая строка: заголовки.
// Файл читается на компьютере сотрудника, на сервер уходят уже проверенные строки.
const enc = new TextEncoder(), dec = new TextDecoder();
const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const xml = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const plain = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, h, d, n) => (h || d ? String.fromCodePoint(Math.min(parseInt(h || d, h ? 16 : 10), 0x10ffff)) : { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[n] ?? all));
const col = (i) => (i > 25 ? col(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = 'http://schemas.openxmlformats.org/';

function zip(files) {
  const out = [], dir = []; let at = 0;
  const u = (size, ...pairs) => { const b = new Uint8Array(size), v = new DataView(b.buffer); for (const [o, n, x] of pairs) n === 2 ? v.setUint16(o, x, true) : v.setUint32(o, x, true); return b; };
  for (const [name, text] of files) {
    const n = enc.encode(name), data = enc.encode(text), c = crc(data);
    // Без сжатия: так проще, а каталог всё равно весит немного. 0x21: 1 января 1980 года.
    const local = u(30, [0, 4, 0x04034b50], [4, 2, 20], [12, 2, 0x21], [14, 4, c], [18, 4, data.length], [22, 4, data.length], [26, 2, n.length]);
    dir.push(u(46, [0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [14, 2, 0x21], [16, 4, c], [20, 4, data.length], [24, 4, data.length], [28, 2, n.length], [42, 4, at]), n);
    out.push(local, n, data); at += 30 + n.length + data.length;
  }
  const size = dir.reduce((s, b) => s + b.length, 0);
  return new Blob([...out, ...dir, u(22, [0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, size], [16, 4, at])], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/** rows: массив строк, число остаётся числом, остальное пишется текстом (формулой текст стать не может). widths: ширина столбцов. */
export function writeXlsx(rows, { sheet = 'Sheet1', widths = [] } = {}) {
  const cell = (v, r, c) => (v === '' || v == null ? '' : typeof v === 'number' ? `<c r="${col(c)}${r + 1}"><v>${v}</v></c>` : `<c r="${col(c)}${r + 1}" t="inlineStr"${r ? '' : ' s="1"'}><is><t xml:space="preserve">${xml(v)}</t></is></c>`);
  const cols = widths.length ? `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  return zip([
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${NS}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="${NS}package/2006/relationships"><Relationship Id="rId1" Type="${NS}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${NS}spreadsheetml/2006/main" xmlns:r="${NS}officeDocument/2006/relationships"><sheets><sheet name="${xml(sheet.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${NS}package/2006/relationships"><Relationship Id="rId1" Type="${NS}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${NS}officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${HEAD}<styleSheet xmlns="${NS}spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`],
    ['xl/worksheets/sheet1.xml', `${HEAD}<worksheet xmlns="${NS}spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i, c)).join('')}</row>`).join('')}</sheetData></worksheet>`],
  ]);
}

const MAX = 30 * 1024 * 1024;   // сколько текста разворачиваем: защита от файла, который раздувается
async function unzip(buf) {
  const v = new DataView(buf), b = new Uint8Array(buf), files = new Map();
  let e = b.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not_xlsx');
  let at = v.getUint32(e + 16, true);
  for (let i = v.getUint16(e + 10, true); i > 0; i--) {
    if (v.getUint32(at, true) !== 0x02014b50) throw new Error('not_xlsx');
    const n = v.getUint16(at + 28, true);
    files.set(dec.decode(b.subarray(at + 46, at + 46 + n)), { how: v.getUint16(at + 10, true), size: v.getUint32(at + 20, true), at: v.getUint32(at + 42, true) });
    at += 46 + n + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  let left = MAX;
  return async (name) => {
    const f = files.get(name); if (!f) return null;
    const from = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), raw = b.subarray(from, from + f.size);
    if (f.how !== 0 && f.how !== 8) throw new Error('not_xlsx');
    const r = (f.how ? new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')) : new Blob([raw]).stream()).getReader(), out = [];
    for (;;) { const { done, value } = await r.read(); if (done) break; if ((left -= value.length) < 0) { r.cancel(); throw new Error('too_big'); } out.push(value); }
    return new Blob(out).text();
  };
}
const texts = (s) => [...s.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => plain(m[1])).join('');
const attr = (s, n) => new RegExp(`(?:^|\\s)${n}="([^"]*)"`).exec(s)?.[1];

/** Первый лист файла: массив строк, пустые ячейки ''. Числа остаются числами. */
export async function readXlsx(buf) {
  let part; try { part = await unzip(buf); } catch (e) { throw e.message === 'too_big' ? e : new Error('not_xlsx'); }
  const book = await part('xl/workbook.xml'), rels = await part('xl/_rels/workbook.xml.rels'); if (!book) throw new Error('not_xlsx');
  const id = attr(/<(?:\w+:)?sheet\s([^>]*)>/.exec(book)?.[1] || '', '\\w+:id');
  const link = [...(rels || '').matchAll(/<(?:\w+:)?Relationship\s([^>]*)>/g)].map((m) => m[1]).find((r) => attr(r, 'Id') === id);
  const target = link ? attr(link, 'Target') : 'worksheets/sheet1.xml';
  const sheet = await part(target.startsWith('/') ? target.slice(1) : 'xl/' + target); if (sheet == null) throw new Error('not_xlsx');
  const shared = [...((await part('xl/sharedStrings.xml')) || '').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map((m) => texts(m[1])), rows = [];
  let next = 0;
  for (const [, ra, inner] of sheet.matchAll(/<(?:\w+:)?row(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const n = +(attr(ra || '', 'r') || next + 1) - 1, row = []; next = n + 1;
    if (n > 20000) throw new Error('too_big');
    for (const [, ca, body = ''] of (inner || '').matchAll(/<(?:\w+:)?c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = attr(ca || '', 'r'), i = ref ? [...ref.replace(/\d/g, '')].reduce((s, ch) => s * 26 + ch.charCodeAt(0) - 64, 0) - 1 : row.length; if (i > 200) continue;
      const t = attr(ca || '', 't'), val = plain(/<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1] ?? '');
      row[i] = t === 's' ? shared[+val] ?? '' : t === 'inlineStr' ? texts(body) : !t || t === 'n' ? (val === '' ? '' : +val) : t === 'b' ? (val === '1' ? 1 : 0) : t === 'e' ? '' : val;
    }
    rows[n] = Array.from(row, (x) => x ?? '');
  }
  return Array.from(rows, (r) => r || []);
}
