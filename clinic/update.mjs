// Новая версия программы для Windows: плашка над кабинетом и блок «О программе» в настройках. В браузере только ссылка на программу.
import { $, confirmDialog, draw, html } from './core.mjs';
import { tr } from './i18n.mjs';

const app = window.hkDesktop?.update ? window.hkDesktop : null, LATER = 'hk_clinic_upd_later', TOLD = 'hk_clinic_upd_told', DAY = 864e5;
const SETUP = 'https://github.com/renbeku/hk-dev/releases/latest/download/HealKap-Setup.exe';
let s = null, card = null;
const bar = document.createElement('div'); bar.id = 'upd'; bar.setAttribute('role', 'status');

/** «Позже» прячет плашку этой версии на сутки. Начатое скачивание видно всегда. */
const later = () => { const [v, at] = (localStorage.getItem(LATER) || '').split(' '); return v === s.next && Date.now() - at < DAY; };
const failed = { check: tr('Не получилось проверить. Проверьте интернет и попробуйте ещё раз.'), download: tr('Не получилось скачать. Проверьте интернет и попробуйте ещё раз.'), install: tr('Не получилось установить. Попробуйте ещё раз.') };
const text = () => ({ available: tr`Вышла версия ${s.next}`, loading: tr`Скачиваем версию ${s.next}: ${s.percent}%`, ready: tr`Версия ${s.next} скачана`, installing: tr('Устанавливаем, программа откроется снова') })[s.status];
const button = () => ({ available: html`<button class="btn small primary" data-upd="download">Обновить</button>`, ready: html`<button class="btn small primary" data-upd="install">Перезапустить и обновить</button>` })[s.status];

function show() {
  if (!s) return;
  const line = text(), hide = !line || (s.status === 'available' && !s.error && later());
  draw(bar, !hide && html`<div class="ask-key"><span><b>${line}</b>${s.error && html` ${failed[s.error]}`}</span>${s.status === 'available' && html`<button class="btn small" data-upd="later">Позже</button>`}${button()}</div>`);
  if (card?.isConnected) drawCard();
  if (s.status === 'available' && localStorage.getItem(TOLD) !== s.next) { localStorage.setItem(TOLD, s.next); window.hkDesktop.notify(tr('Обновление HealKap'), line, 'settings'); }
}
function press(e) {
  const act = e.target.closest('[data-upd]')?.dataset.upd; if (!act) return;
  if (act === 'later') { localStorage.setItem(LATER, `${s.next} ${Date.now()}`); return show(); }
  if (act === 'install') return confirmDialog(tr('Перезапустить программу?'), tr('Она закроется и откроется снова меньше чем через минуту. Сначала сохраните то, что начали заполнять.'), tr('Перезапустить'), () => app.update('install'), { danger: false });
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
}
