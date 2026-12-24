// Push панели на языке панели: каждый текст, который сервер присылает владельцу и админам, есть в словаре admin/i18n-panel.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { panelTr } from '../src/panel-lang.js';
import { ACTION_RU } from '../src/action-ru.js';

const src = (f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
const CYR = /[А-Яа-яЁё]/;
/** Русские строки '…' и `…` из куска кода; вместо ${…} стоит 7. */
const strings = (s) => [...s.matchAll(/'((?:[^'\\\n]|\\.)*)'|`([^`]*)`/g)].map((m) => (m[1] ?? m[2]).replace(/\$\{[^}]*\}/g, '7')).filter((x) => CYR.test(x));
const part = (f, from, to) => { const s = src(f), a = s.indexOf(from), b = s.indexOf(to, a); assert.ok(a >= 0 && b > a, `${f}: ${from}`); return s.slice(a, b).replace(/^\s*\/\/.*$/gm, ''); };

test('у каждого push панели есть перевод', () => {
  const texts = {
    действия: Object.values(ACTION_RU),
    сервер: strings(part('ops-push.js', 'const OK_RU', '// ---- Изменения в панели')).concat(['Неудачная попытка', 'Система'], strings(part('ops-push.js', 'if (mine.length', '// ---- Пульс')), strings(part('ops-push.js', 'const msg =', 'return msg('))),
    мониторинг: strings(part('routes/monitor.js', "add('crit', 'db_down'", 'alerts.sort')),
    заявки: strings(part('routes/notifications.js', 'export async function inboxItems', 'return items')).concat(strings(part('routes/notifications.js', 'const NEW_RU', '};')), strings(part('routes/notifications.js', "panelTr(lang)('Проверка", 'tag:'))),
  };
  assert.ok(texts.сервер.length > 25 && texts.мониторинг.length > 15 && texts.заявки.length > 25, JSON.stringify(Object.entries(texts).map(([k, v]) => [k, v.length])));
  const miss = Object.entries(texts).flatMap(([k, v]) => v.filter((s) => ['en', 'hy'].some((l) => CYR.test(panelTr(l)(s)))).map((s) => `${k}: ${s}`));
  assert.deepEqual([...new Set(miss)], [], 'добавьте в admin/i18n-panel.js: K и оба перевода');
});

test('переводчик панели: число, русский без изменений', () => {
  assert.equal(panelTr('ru')('Новая жалоба'), 'Новая жалоба');
  assert.equal(panelTr('en')('Изменений в панели: 5'), 'Changes in the panel: 5');
});
