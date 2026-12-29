// Первый экран не ездит вбок: огоньки на сердце шире экрана, пока едут по линии, поэтому слой линии обязан их обрезать.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const file of ['src/responsive.css', 'responsive.css']) {
  test(`${file}: вспышка на сердце не расширяет первый экран`, () => {
    const css = readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
    const rules = [...css.matchAll(/\.hb-line\{([^}]*)\}/g)].map((m) => m[1]).join(';');
    assert.match(rules, /(^|;)overflow:hidden(;|$)/);
  });
}
