// Новая версия программы для Windows: плашка над кабинетом и блок «О программе» в настройках. В браузере только ссылка на программу.
import { $, confirmDialog, dialog, draw, html, icon, toast } from './core.mjs';
import { tr } from './i18n.mjs';

const app = window.hkDesktop?.update ? window.hkDesktop : null, LATER = 'hk_clinic_upd_later', TOLD = 'hk_clinic_upd_told', LAST = 'hk_clinic_version', HOUR = 36e5;
const SETUP = 'https://github.com/renbeku/hk-dev/releases/latest/download/HealKap-Setup.exe';
let s = null, card = null;
const bar = document.createElement('div'); bar.id = 'upd'; bar.setAttribute('role', 'status');

/** Окно с новой версией после «Позже» вернётся: завтра, а если версия уже скачана, через час. Яркая полоса вверху видна всё время. */
const later = () => { const [v, st, at] = (localStorage.getItem(LATER) || '').split(' '); return v === s.next && st === s.status && Date.now() - at < (st === 'ready' ? HOUR : 24 * HOUR); };
const failed = { check: tr('Не получилось проверить. Проверьте интернет и попробуйте ещё раз.'), download: tr('Не получилось скачать. Проверьте интернет и попробуйте ещё раз.'), install: tr('Не получилось установить. Попробуйте ещё раз.') };
const text = () => ({ available: tr`Вышла версия ${s.next}`, loading: tr`Скачиваем версию ${s.next}: ${s.percent}%`, ready: tr`Версия ${s.next} скачана`, installing: tr('Устанавливаем, программа откроется снова') })[s.status];
const button = () => ({ available: html`<button class="btn small primary" data-upd="download">Обновить</button>`, ready: html`<button class="btn small primary" data-upd="install">Перезапустить и обновить</button>` })[s.status];

function show() {
  if (!s) return;
  const line = text();
  draw(bar, line && html`<div class="ask-key">${icon('load')}<span><b>${line}</b>${s.error && html` ${failed[s.error]}`}</span>${button()}</div>`);
  if (card?.isConnected) drawCard();
  if (s.status === 'available' && localStorage.getItem(TOLD) !== s.next) { localStorage.setItem(TOLD, s.next); window.hkDesktop.notify(tr('Обновление HealKap'), line, 'settings'); }
  pop();
}
/** Окно посреди экрана. Не мешаем тому, кто печатает, и не показываем поверх другого окна, на входе и на закрытом экране: дождёмся удобной минуты. */
function pop() {
  if (!s || !$('#nav') || document.querySelector('dialog[open]') || document.activeElement?.closest('input, textarea, select, [contenteditable]')) return;
  const was = localStorage.getItem(LAST); localStorage.setItem(LAST, s.version);
  if (was && was !== s.version) toast(tr`Программа обновлена до версии ${s.version}`);
  if (!['available', 'ready'].includes(s.status) || s.error || later()) return;
  const ready = s.status === 'ready', put = () => localStorage.setItem(LATER, `${s.next} ${ready ? 'ready' : 'available'} ${Date.now()}`);
  put();
  dialog(ready ? tr('Обновление скачано') : tr('Вышло обновление HealKap'), html`<div class="upd-pop">${icon('load')}<b>${text()}</b><p class="muted">${ready ? tr('Программа закроется и сама откроется снова меньше чем через минуту. Код пароль вводить не нужно. Сначала сохраните то, что начали заполнять.') : tr('Нажмите «Обновить»: программа скачает новую версию, а вы можете работать дальше.')}</p></div>
    <div class="actions"><button type="button" class="btn" data-k="close">Позже</button><button type="button" class="btn primary" data-k="go">${ready ? tr('Перезапустить и обновить') : tr('Обновить')}</button></div>`, {
    onClick: (_b, close) => { close(); app.update(ready ? 'install' : 'download'); } });
}
function press(e) {
  const act = e.target.closest('[data-upd]')?.dataset.upd; if (!act) return;
  if (act === 'install') return confirmDialog(tr('Перезапустить программу?'), tr('Программа закроется и сама откроется снова меньше чем через минуту. Код пароль вводить не нужно. Сначала сохраните то, что начали заполнять.'), tr('Перезапустить'), () => app.update('install'), { danger: false });
  app.update(act);
}
bar.onclick = press;

function drawCard() {
  const note = s.error ? failed[s.error] : text() || { checking: tr('Проверяем…'), latest: tr('У вас последняя версия') }[s.status];
  draw(card, html`<h2>О программе</h2><dl><dt>Версия</dt><dd>${s.version}</dd></dl>${note && html`<p class="${s.error ? 'error' : 'muted'}">${note}</p>`}${button() || (['idle', 'latest'].includes(s.status) && html`<button class="btn" data-upd="check">Проверить обновления</button>`)}`);
}
/** Блок в настройках. */
export function programCard(el) {
  if (app && s) { card = el; el.onclick = press; return drawCard(); }
  if (window.hkDesktop || !/Windows/.test(navigator.userAgent)) return el.remove();
  draw(el, html`<h2>Программа для компьютера</h2><p class="muted">Тот же кабинет в отдельном окне, с уведомлениями Windows. Если программа уже стоит, новую версию ставьте поверх.</p><a class="btn" href="${SETUP}" rel="noopener">Скачать для Windows</a>`);
}

if (app) {
  // Плашка нужна и на входе, и на закрытом экране: иначе ошибку входа нельзя было бы исправить обновлением.
  const root = $('#root'), place = () => { const asks = $('#asks'); if (asks) { if (asks.previousSibling !== bar) asks.before(bar); } else if (bar.parentNode !== document.body) document.body.append(bar); };
  new MutationObserver(place).observe(root, { childList: true }); place();
  app.onUpdate((x) => { s = x; show(); });
  app.update('state').then((x) => { s = x; show(); });
  setInterval(pop, 5000);
}
