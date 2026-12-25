// Подписка медцентра в «Настройках» владельца: что входит, цены за срок и пробный период. Оплата пока не подключена.
import { confirmDialog, draw, get, html, money, post, tag, toast } from './core.mjs';
import { PLAN } from './perms.mjs';
import { dateText, tr } from './i18n.mjs';

const TERM = { 1: tr('1 месяц'), 3: tr('3 месяца'), 6: tr('6 месяцев'), 12: tr('1 год') };
const WHY = { trial_used: tr('Пробный период уже использован.'), trial_off: tr('Пробный период сейчас недоступен.'), account_inactive: tr('Пробный период откроется, когда HealKap подтвердит медцентр.') };
const day = (d) => dateText(new Date(d), { day: 'numeric', month: 'long' });

function features(f) {
  const goods = f['marketplace.publish'] === true ? +f['marketplace.items'] || 0 : 0;
  return [f.booking === true && tr('Запись на приём'), f['chat.reply'] === true && tr('Переписка с пациентами'), f['feed.publish'] === true && tr('Посты в ленте'),
    goods > 0 && tr`Товары в маркетплейсе: до ${goods}`, f['capsule.priority'] === true && tr('Приоритет в бегущей строке')].filter(Boolean).map((t, i) => (i ? t[0].toLowerCase() + t.slice(1) : t)).join(', ');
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
    draw(el, html`<h2>Подписка</h2><p><b>${PLAN[s.plan]}</b>. ${state}</p>
      ${terms.length > 1 && html`<div class="chips">${terms.map((m) => html`<button type="button" class="chip ${m === months ? 'on' : ''}" data-m="${m}" aria-pressed="${m === months}">${TERM[m]}</button>`)}</div>`}
      <ul class="rows">${s.plans.map((p) => {
        const price = p.prices.find((x) => x.months === months);
        const btn = p.id === s.plan ? (t.active ? html`<button class="btn small danger" data-end>Завершить пробный период</button>` : tag(tr('Сейчас'), 'green'))
          : p.id !== 'free' && (t.active || t.can) ? html`<button class="btn small primary" data-plan="${p.id}">${t.active ? tr('Перейти') : tr('Попробовать бесплатно')}</button>` : '';
        return html`<li><div><b>${PLAN[p.id]}${price && html`, ${money(price.amount, s.currency)}, ${TERM[months]}`}</b><small>${features(p.features)}</small></div>${btn}</li>`;
      })}</ul>
      <p class="muted small">${t.can ? tr`Пробный период, дней: ${t.days}. Даётся один раз, карта не нужна. Потом вернётся «Зелёная», данные сохранятся.` : tr('Оплата пока не подключена. Когда она появится, подписку можно будет продлить здесь.')}${!t.can && !t.active && s.plan === 'free' && WHY[t.reason] ? ' ' + WHY[t.reason] : ''}</p>`);
  }
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.m) { months = +d.m; show(); }
    if (d.plan) {
      const name = PLAN[d.plan], on = s.trial.active;
      confirmDialog(on ? tr`Перейти на «${name}»?` : tr`Начать пробный период: «${name}»?`, on ? tr('Срок пробного периода не изменится.') : tr`Пробный период, дней: ${s.trial.days}. Даётся один раз, карта не нужна. Потом вернётся «Зелёная», данные сохранятся.`, on ? tr('Перейти') : tr('Начать'),
        async () => { const { endsAt } = await post('/app/subscription/trial', { plan: d.plan }); toast(on ? tr('Подписка изменена') : tr('Пробный период начался')); done(d.plan, endsAt); }, { danger: false });
    }
    if ('end' in d) confirmDialog(tr('Завершить пробный период?'), tr('Вернётся «Зелёная». Начать пробный период ещё раз нельзя.'), tr('Завершить'), async () => { await post('/app/subscription/trial/end'); toast(tr('Пробный период завершён')); done('free', null); });
  };
  await load();
}
