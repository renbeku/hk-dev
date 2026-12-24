// Вид кабинета на этом компьютере: тема, свёрнутое меню, язык.
import { LANG, LANGS, setLang } from './i18n.mjs';
import { html } from './core.mjs';

export const theme = () => localStorage.getItem('hk_clinic_theme') || 'dark';
const light = matchMedia('(prefers-color-scheme: light)');
function paint() { const t = theme(); const now = document.documentElement.dataset.theme = t === 'auto' ? (light.matches ? 'light' : 'dark') : t; document.querySelector('meta[name=theme-color]').content = now === 'light' ? '#EEF2F8' : '#000000'; frame(); }
// Полоса окна программы: тема, а под открытым окном страницы затемнена вместе с ней.
function frame() { window.hkDesktop?.look(document.documentElement.dataset.theme, !!document.querySelector('dialog[open]')); }
if (window.hkDesktop) document.addEventListener('toggle', (e) => { if (e.target.matches('dialog')) frame(); }, true);
export function setTheme(t) { localStorage.setItem('hk_clinic_theme', t); paint(); }
light.addEventListener('change', paint);
paint();

export const slim = () => localStorage.getItem('hk_clinic_slim') === '1';
export const setSlim = (on) => localStorage.setItem('hk_clinic_slim', on ? '1' : '0');

const chip = (attr, k, label, on) => html`<button type="button" class="chip ${on ? 'on' : ''}" ${attr}="${k}" aria-pressed="${on}">${label}</button>`;
/** Блок «Вид кабинета» для настроек. */
export const lookCard = () => html`<h2>Вид кабинета</h2><div class="look"><div><span class="muted">Тема</span><div class="chips">${chip('data-theme-set', 'dark', html`Тёмная`, theme() === 'dark')}${chip('data-theme-set', 'light', html`Светлая`, theme() === 'light')}${chip('data-theme-set', 'auto', html`Как на компьютере`, theme() === 'auto')}</div></div>
  <div><span class="muted">Язык</span><div class="chips">${Object.entries(LANGS).map(([k, t]) => chip('data-lang', k, t, LANG === k))}</div></div></div>`;
/** Выбор языка на экране входа. */
export const langLine = () => html`<div class="langs">${Object.entries(LANGS).map(([k, t]) => html`<button type="button" class="${LANG === k ? 'on' : ''}" data-lang="${k}" lang="${k}">${t}</button>`)}</div>`;
addEventListener('click', (e) => {
  const l = e.target.closest?.('[data-lang]'), t = e.target.closest?.('[data-theme-set]');
  if (l && l.dataset.lang !== LANG) setLang(l.dataset.lang);
  if (t) { setTheme(t.dataset.themeSet); for (const b of t.parentNode.children) { b.classList.toggle('on', b === t); b.setAttribute('aria-pressed', b === t); } }
});
