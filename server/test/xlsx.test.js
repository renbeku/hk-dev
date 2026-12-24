// Файлы Excel кабинета: запись и чтение без библиотек, сжатые файлы самого Excel, чужие файлы.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { readXlsx, writeXlsx } from '../../clinic/xlsx.mjs';

test('записанное читается обратно без потерь', async () => {
  const rows = [['Категория', 'Цена'], ['УЗИ & «сердце» <b>', 1500.5], ['=1+1', ''], ['ծառայություն', 0]];
  const blob = writeXlsx(rows, { sheet: 'Услуги/цены', widths: [20, 10] });
  assert.deepEqual(await readXlsx(await blob.arrayBuffer()), [rows[0], rows[1], ['=1+1'], rows[3]]);
});

/** Файл, как его пишет сам Excel: сжатие, общие строки, пропуски ячеек. */
function excel(files) {
  const out = [], dir = []; let at = 0;
  for (const [name, text] of files) {
    const n = Buffer.from(name), raw = Buffer.from(text), d = deflateRawSync(raw), l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    out.push(l, n, d); dir.push(c, n); at += 30 + n.length + d.length;
  }
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(at, 16);
  const b = Buffer.concat([...out, ...dir, end]); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
}
const book = (sheet, shared = '') => [['xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet name="Лист1" sheetId="1" r:id="rId3"/></sheets></workbook>'],
  ['xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId3" Type="t" Target="worksheets/list.xml"/></Relationships>'], ['xl/sharedStrings.xml', shared], ['xl/worksheets/list.xml', sheet]];

test('файл самого Excel: сжатие, общие строки, пропуски, формула', async () => {
  const rows = await readXlsx(excel(book('<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="3"><c r="A3" s="2"/><c r="B3"><f>1+1</f><v>2</v></c><c r="AA3" t="str"><v>край</v></c></row></sheetData></worksheet>',
    '<sst><si><t>Название</t></si><si><r><t xml:space="preserve">Цена </t></r><r><t>&amp; скидка</t></r><rPh><t>нет</t></rPh></si></sst>')));
  assert.deepEqual(rows[0], ['Название', '', 'Цена & скидка']); assert.deepEqual(rows[1], []); assert.equal(rows[2][1], 2); assert.equal(rows[2][26], 'край');
});

test('не Excel и слишком большой файл', async () => {
  await assert.rejects(readXlsx(new TextEncoder().encode('Категория;Цена').buffer), /not_xlsx/);
  await assert.rejects(readXlsx(new ArrayBuffer(0)), /not_xlsx/);
  await assert.rejects(readXlsx(excel(book(' '.repeat(31 * 1024 * 1024)))), /too_big/);
});
