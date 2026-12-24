// Push панели на языке панели. Словарь один: admin/i18n-panel.js, тот же, что переводит саму панель, поэтому слова в push и на экране
// совпадают. Файл лежит в репозитории рядом с сервером; если его не прочитать, push уходит по-русски, как раньше.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const FILE = new URL('../../admin/i18n-panel.js', import.meta.url);
const ready = new Map([['ru', (s) => s]]);

/** Переводчик на язык панели: строка → строка. Чего нет в словаре, остаётся по-русски. */
export function panelTr(lang) {
  if (!ready.has(lang)) {
    const window = {};
    try {
      vm.runInNewContext(readFileSync(FILE, 'utf8'), { window, document: { documentElement: {} }, localStorage: { getItem: () => lang } }, { timeout: 5000 });
    } catch (e) { console.error('Словарь панели не прочитан, push по-русски:', e.message); }
    ready.set(lang, window.hkTr || ready.get('ru'));
  }
  return ready.get(lang);
}
