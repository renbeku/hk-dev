// Проверка переводов кабинета: node check-lang.mjs (нужен npm ci)
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import dict from '../clinic/dict.mjs';
import { CYR, markup } from '../clinic/i18n.mjs';

const ui = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'clinic');
// Каждый русский текст кабинета переводится и есть в dict.mjs на обоих языках; забытых и лишних строк нет.
const known = new Map(dict.map((r) => [r[0], r])), used = new Set();
assert.equal(known.size, dict.length, 'dict.mjs: строка повторяется');
const holes = (t) => (t.match(/\{\d+\}/g) || []).sort().join();
for (const [ru, en, hy] of dict) for (const t of [en, hy]) assert.ok(t?.trim() && holes(t) === holes(ru) && !CYR.test(t) && !/[—–]/.test(t), `dict.mjs: проверьте перевод «${ru}»`);
for (const f of readdirSync(ui, { recursive: true }).filter((f) => f.endsWith('.mjs') && !/(dict|i18n|kinds)\.mjs$/.test(f))) {
  const where = 'clinic/' + f, key = (k) => { assert.ok(known.has(k), `${where}: нет перевода «${k}»`); used.add(k); return ''; };
  const text = (q) => q.quasis.reduce((s, p, i) => s + (i ? `{${i}}` : '') + p.value.cooked, '');
  const walk = (n, up) => {
    if (typeof n?.type !== 'string') return;
    const inTr = (up?.type === 'CallExpression' && up.callee.name === 'tr') || up?.tag?.name === 'tr';
    if (n.type === 'Literal' && CYR.test(n.raw) && !n.regex) { assert.ok(inTr, `${where}: строка без tr(): «${n.value}»`); key(n.value); }
    if (n.type === 'TemplateLiteral') {
      const s = text(n);
      if (inTr) key(s); else assert.ok(!CYR.test(up?.tag?.name === 'html' ? markup(s, key) : s), `${where}: текст не переводится: «${s}»`);
    }
    for (const v of Object.values(n)) Array.isArray(v) ? v.forEach((x) => walk(x, n)) : v && typeof v === 'object' && walk(v, n);
  };
  walk(parse(readFileSync(path.join(ui, f), 'utf8').replace(/\r/g, ''), { ecmaVersion: 'latest', sourceType: 'module' }));
}
assert.deepEqual([...known.keys()].filter((k) => !used.has(k)), [], 'dict.mjs: лишние строки');
console.log(`Переводов: ${known.size}, забытых нет`);
