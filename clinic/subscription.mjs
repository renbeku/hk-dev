// Подписка медцентра в «Настройках» владельца: что входит, цены за срок по числу филиалов и пробный период. Оплата пока не подключена.
import { confirmDialog, draw, get, html, icon, money, post, tag, toast } from './core.mjs';
import { PLAN } from './perms.mjs';
import { dateText, has, tr } from './i18n.mjs';

const TERM = { 1: tr('1 месяц'), 3: tr('3 месяца'), 6: tr('6 месяцев'), 12: tr('1 год') };
const SIZE = { 1: tr('1 филиал'), 2: tr('2 филиала'), 3: tr('3 филиала и больше') };
const WHY = { trial_used: tr('Пробный период уже использован.'), trial_off: tr('Пробный период сейчас недоступен.'), account_inactive: tr('Пробный период откроется, когда HealKap подтвердит медцентр.') };
const BADGE = { free: 'free.png?v=4', light: 'standard.png?v=3', pro: 'pro.png?v=3' };
/** Галочка подписки: та же картинка, что у имени в приложении. Рядом всегда есть название, поэтому для чтения вслух она пустая. */
export const badge = (id) => (BADGE[id] ? html`<img class="badge" src="/assets/badges/${BADGE[id]}" alt="">` : '');
const day = (d) => dateText(new Date(d), { day: 'numeric', month: 'long' });

function features(f) {
  const goods = f['marketplace.publish'] === true ? +f['marketplace.items'] || 0 : 0;
  return [f.booking === true && has('booking') && tr('Запись на приём'), f['chat.reply'] === true && tr('Переписка с пациентами'), f['feed.publish'] === true && tr('Посты в ленте'),
    goods > 0 && tr`Товары в HealMarket: до ${goods}`, f['capsule.priority'] === true && tr('Приоритет в бегущей строке')].filter(Boolean).map((t) => html`<li>${icon('ok')}<span>${t}</span></li>`);
}

/** Что станет с ценой, если открыть ещё один филиал: строка для окна «Новый филиал». Пусто, если цены не заданы или не меняются. */
export function newBranchNote(s) {
  if (!s.plans.some((p) => p.tiers?.length)) return '';
  if (s.plan === 'free') return tr('На Free один филиал. Пока оплата не подключена, новый откроется и без подписки.');
  const next = Math.min(s.branches + 1, 3), tiers = s.plans.find((p) => p.id === s.plan)?.tiers || [], months = tiers[0]?.months;
  const at = (n) => tiers.find((x) => x.months === months && x.branches === n)?.amount, was = at(s.tier), now = at(next);
  if (was === undefined || now === undefined || was === now) return '';
  return tr`Цена подписки «${PLAN[s.plan]}» изменится: было ${money(was, s.currency)}, станет ${money(now, s.currency)} за срок «${TERM[months]}». Пока оплата не подключена, филиал откроется сразу.`;
}

/** changed: подписка могла смениться, обновить её в остальных местах страницы; при неудаче отклоняется, и попытка повторится. */
export async function subscriptionCard(el, alive, changed) {
  let s, months = 1, timer = 0, seq = 0, bad = false;
  const load = async () => { const my = ++seq, r = await get('/app/subscription'); if (!alive() || my !== seq) return; s = r; bad = false; show(); };
  // Обновление без ошибки на экране: после обрыва связи повторится само.
  const reload = async () => { const my = seq + 1; try { await Promise.all([load(), changed()]); } catch { if (my === seq) { bad = true; wait(); } } };
  /** Срок подписки известен: в этот момент карточка обновляется сама, пока «Настройки» открыты. */
  function wait() {
    clearTimeout(timer); if (!alive()) return;
    const left = s.next ? new Date(s.next.at) - Date.now() : null;
    if (bad || left !== null) timer = setTimeout(() => { if (alive()) reload(); }, bad || left <= 0 ? 15000 : Math.min(left + 1000, 864e5));
  }
  const online = () => { if (!alive()) return removeEventListener('online', online); if (bad) reload(); };
  addEventListener('online', online);
  // Сервер уже всё сделал: показываем это сразу, даже если следующая загрузка не пройдёт из-за связи.
  const done = (plan, at) => { seq++; Object.assign(s, { plan, next: at && { plan: 'free', at }, trial: { ...s.trial, active: !!at, endsAt: at, can: false, reason: 'trial_used' } }); if (alive()) show(); reload(); };
  function show() {
    wait();
    const t = s.trial, terms = [...new Set(s.plans.flatMap((p) => p.prices.map((x) => x.months)))].sort((a, b) => a - b);
    if (terms.length && !terms.includes(months)) months = terms[0];
    const state = t.active ? tr`Пробный период до ${day(t.endsAt)}` : s.plan === 'free' ? tr('Бесплатно, без ограничения срока') : s.next ? tr`Действует до ${day(s.next.at)}` : tr('Подписку назначил HealKap');
    const note = html`${t.can ? tr`Пробный период, дней: ${t.days}. Даётся один раз, карта не нужна. Потом вернётся «Free», данные сохранятся.` : tr('Оплата пока не подключена. Когда она появится, подписку можно будет продлить здесь.')}${!t.can && !t.active && s.plan === 'free' && WHY[t.reason] ? ' ' + WHY[t.reason] : ''}`;
    draw(el, html`<h2>Подписка</h2><div class="plan-now">${badge(s.plan)}<div><b>${PLAN[s.plan]}</b><small>${state}</small></div></div>
      <p class="muted small">${note}</p>
      ${terms.length > 1 && html`<div class="chips terms">${terms.map((m) => html`<button type="button" class="chip ${m === months ? 'on' : ''}" data-m="${m}" aria-pressed="${m === months}">${TERM[m]}</button>`)}</div>`}
      ${s.tier && terms.length > 0 && html`<p class="muted small tier-note">${tr`Одна подписка действует на весь медцентр, цена зависит от числа филиалов. Сейчас открыто: ${s.branches}. Пока оплата не подключена, их число ничем не ограничено.`}</p>`}
      <ul class="plans">${s.plans.map((p) => {
        const price = p.prices.find((x) => x.months === months), tiers = (p.tiers || []).filter((x) => x.months === months);
        const btn = p.id === s.plan ? (t.active ? html`<button class="btn danger" data-end>Завершить пробный период</button>` : '')
          : p.id !== 'free' && (t.active || t.can) ? html`<button class="btn primary" data-plan="${p.id}">${t.active ? tr('Перейти') : tr('Попробовать бесплатно')}</button>` : '';
        return html`<li class="${p.id === s.plan ? 'on' : ''}"><div class="plan-head">${badge(p.id)}<b>${PLAN[p.id]}</b>${p.id === s.plan && tag(tr('Сейчас'), 'green')}</div>
          ${price && html`<p class="plan-price"><b>${money(price.amount, s.currency)}</b> <small>${TERM[months]}</small></p>`}${!price && p.id === 'free' && terms.length > 0 && html`<p class="plan-price"><b>${tr('Бесплатно')}</b></p>`}
          ${tiers.length > 0 && html`<dl class="plan-tiers">${tiers.map((x) => html`<div class="${x.branches === s.tier ? 'on' : ''}"><dt>${SIZE[x.branches]}</dt><dd>${money(x.amount, s.currency)}</dd></div>`)}</dl>`}<ul class="plan-list">${features(p.features)}</ul>${btn}</li>`;
      })}</ul>`);
  }
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.m) { months = +d.m; show(); }
    if (d.plan) {
      const name = PLAN[d.plan], on = s.trial.active;
      confirmDialog(on ? tr`Перейти на «${name}»?` : tr`Начать пробный период: «${name}»?`, on ? tr('Срок пробного периода не изменится.') : tr`Пробный период, дней: ${s.trial.days}. Даётся один раз, карта не нужна. Потом вернётся «Free», данные сохранятся.`, on ? tr('Перейти') : tr('Начать'),
        async () => { const { endsAt } = await post('/app/subscription/trial', { plan: d.plan }); toast(on ? tr('Подписка изменена') : tr('Пробный период начался')); done(d.plan, endsAt); }, { danger: false });
    }
    if ('end' in d) confirmDialog(tr('Завершить пробный период?'), tr('Вернётся «Free». Начать пробный период ещё раз нельзя.'), tr('Завершить'), async () => { await post('/app/subscription/trial/end'); toast(tr('Пробный период завершён')); done('free', null); });
  };
  await load();
}
