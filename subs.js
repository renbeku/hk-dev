/* Подписка врача и медцентра: какая сейчас, что входит в каждую, цены за срок и пробный период.
   Оплаты здесь нет: пока платёжный сервис не подключён, кнопка есть только у пробного периода. */
(() => {
  const $ = id => document.getElementById(id);
  if (!$('sbBody')) return;
  const say = t => (window.toast ? window.toast(t) : alert(t));
  const isPro = () => window.HK_ROLE === 'doctor' || window.HK_ROLE === 'clinic';
  const NAME = { free: 'Зелёная', light: 'Серебро', pro: 'Золото', premium: 'Платина' };
  const BADGE = { free: 'free', light: 'standard', pro: 'pro', premium: 'premium' };
  const TERM = { 1: '1 месяц', 3: '3 месяца', 6: '6 месяцев', 12: '1 год' };
  const WHY = { trial_used: 'Пробный период уже использован', has_plan: 'Подписку назначил HealKap', account_inactive: 'Сначала HealKap проверит ваш аккаунт' };
  const day = d => new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  let S = null, months = 1, arm = '', busy = false, seq = 0, timer = 0, missed = false;   // missed: была неудача, остальным местам тоже могло не хватить связи

  const api = async (method, url, data) => {
    const r = await fetch('/api/app/subscription' + url, { method, credentials: 'same-origin', headers: { 'x-hk-csrf': '1', ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'http_' + r.status), { code: j.error });
    return j;
  };
  const errText = e => WHY[e.code] || (e.code === 'trial_off' ? 'Пробный период сейчас недоступен' : 'Нет связи с сервером');

  async function load() {
    if (!isPro()) { seq++; clearTimeout(timer); retry.good(); return; }
    const uid = window.HK_UID, my = ++seq;
    if (S && S.uid !== uid) { S = null; $('sbBody').innerHTML = ''; $('cntSub').textContent = ''; }
    try { const r = await api('GET', ''); if (my !== seq || window.HK_UID !== uid) return; const was = S; S = Object.assign(r, { uid }); if (was && (was.plan !== S.plan || missed)) changed(); missed = false; }
    catch (e) { if (my !== seq) return; missed = true; if (e.code !== 'not_pro') retry.bad(); if (S) render(); else $('sbBody').innerHTML = `<div class="empty glass"><b>Не удалось загрузить подписку</b><small>${errText(e)}</small></div>`; return; }
    retry.good(); render(); wait();
  }
  const retry = window.hkRetry(load);
  // От подписки зависят посты, товары и значок у имени: они обновляются сразу по этому событию (posts.js, seller.js, app.js).
  const changed = () => dispatchEvent(new Event('hk-plan'));
  /** Подписка сменится в известный момент (конец пробного периода, отложенная запись): перечитываем её тогда же. */
  function wait() {
    clearTimeout(timer);
    const at = S && [S.trial.endsAt, S.next && S.next.at].filter(Boolean).map(x => new Date(x).getTime()).sort((a, b) => a - b)[0];
    if (!at) return;
    // Часы телефона могут спешить: если срок по ним вышел, а сервер ещё не сменил подписку, повторяем раз в 15 секунд.
    const left = at - Date.now();
    timer = setTimeout(load, left > 0 ? Math.min(left + 1000, 864e5) : 15000);
  }

  function feats(f) {
    const goods = f['marketplace.publish'] === true ? +f['marketplace.items'] || 0 : 0;
    return [
      [f.booking === true, 'Запись на приём'], [f['chat.reply'] === true, 'Переписка с пациентами'], [f['feed.publish'] === true, 'Посты в ленте'],
      [goods > 0, `Товары в маркетплейсе: до ${goods}`], [f['capsule.priority'] === true, 'Приоритет в бегущей строке'],
    ].filter(x => x[0]).map(x => `<li>${icon('check1')}<span>${x[1]}</span></li>`).join('');
  }
  function button(p) {
    const t = S.trial, on = arm === p.id;
    if (p.id === S.plan) return t.active ? `<button class="appt-btn glass danger" data-sb="end">${on ? 'Точно завершить?' : 'Завершить пробный период'}</button>` : '';
    if (p.id === 'free') return '';
    if (t.active) return `<button class="appt-btn glass blue" data-sb="${p.id}">${on ? 'Точно перейти?' : 'Перейти'}</button>`;
    return t.can ? `<button class="appt-btn glass blue" data-sb="${p.id}">${on ? 'Точно начать?' : 'Попробовать бесплатно'}</button>` : '';
  }
  function render() {
    $('cntSub').textContent = NAME[S.plan] || '';
    const t = S.trial, terms = [...new Set(S.plans.flatMap(p => p.prices.map(x => x.months)))].sort((a, b) => a - b);
    if (terms.length && !terms.includes(months)) months = terms[0];
    const state = t.active ? `Пробный период до ${day(t.endsAt)}` : S.plan === 'free' ? 'Бесплатно, без ограничения срока' : S.next ? `Действует до ${day(S.next.at)}` : 'Подписку назначил HealKap';
    const cards = S.plans.map(p => {
      const price = p.prices.find(x => x.months === months), act = button(p);
      return `<article class="review sb-card glass${p.id === S.plan ? ' on' : ''}">
        <div class="sb-head"><svg class="sb-ico" aria-hidden="true"><use href="#i-verified-${BADGE[p.id] || 'free'}"/></svg><b>${NAME[p.id] || ''}</b>${p.id === S.plan ? '<span class="appt-st ok">Сейчас</span>' : ''}</div>
        ${price ? `<p class="sb-price"><b data-no-i18n>${rub(price.amount, S.currency)}</b> <small>${TERM[months]}</small></p>` : ''}
        <ul class="sb-list">${feats(p.features)}</ul>${act ? `<div class="appt-acts">${act}</div>` : ''}</article>`;
    }).join('');
    const past = S.history.length > 1 ? `<h4 class="tg-h set-h">История подписки</h4><div class="sb-hist glass">${S.history.map(x => `<div><b>${NAME[x.plan] || ''}</b><small>${x.source === 'trial' ? '<span>Пробный период</span> ' : ''}<span>${day(x.at)}</span></small></div>`).join('')}</div>` : '';
    $('sbBody').innerHTML = `<div class="mp-head glass"><div><small>Ваша подписка</small><b>${NAME[S.plan] || ''}</b><small>${state}</small></div></div>
      ${terms.length > 1 ? `<nav class="seg glass" id="sbSeg" aria-label="Срок подписки">${terms.map(m => `<button class="seg-btn${m === months ? ' on' : ''}" type="button" data-sb-m="${m}">${TERM[m]}</button>`).join('')}</nav>` : ''}
      ${t.can ? `<p class="sb-note"><span>Пробный период, дней: ${t.days}</span>. <span>Даётся один раз, карта не нужна. Потом вернётся «Зелёная», ваши данные сохранятся.</span></p>`
      : `<p class="sb-note">${WHY[t.reason] && !t.active && S.plan === 'free' ? `<span>${WHY[t.reason]}</span>. ` : ''}<span>Оплата пока не подключена. Когда она появится, подписку можно будет продлить здесь.</span></p>`}
      ${cards}${past}`;
    if (window.segSync && $('sbSeg')) window.segSync($('sbSeg'), '.seg-btn');
  }

  $('sbBody').addEventListener('click', async e => {
    const m = e.target.closest('[data-sb-m]'), b = e.target.closest('[data-sb]');
    if (m) { months = +m.dataset.sbM; arm = ''; return render(); }
    if (!b || busy) return;
    const k = b.dataset.sb, id = k === 'end' ? S.plan : k;
    if (arm !== id) { arm = id; return render(); }   // второе нажатие подтверждает
    busy = true; b.disabled = true;
    try {
      const was = S.trial.active;
      const r = await (k === 'end' ? api('POST', '/trial/end') : api('POST', '/trial', { plan: k }));
      try { window.hkHaptic && window.hkHaptic('ok'); } catch (_) {}
      // Сервер уже всё сделал: показываем это сразу, даже если следующая загрузка не пройдёт из-за связи.
      const at = k === 'end' ? null : r.endsAt; seq++;
      Object.assign(S, { plan: at ? k : 'free', next: at && { plan: 'free', at }, trial: { ...S.trial, active: !!at, endsAt: at, can: false, reason: 'trial_used' } });
      arm = ''; render(); wait(); changed();
      say(k === 'end' ? 'Пробный период завершён' : was ? 'Подписка изменена' : 'Пробный период начался');
    } catch (err) { say(errText(err)); }
    busy = false; arm = ''; await load();
  });
  addEventListener('screen', e => { if (e.detail === 'subscription' || e.detail === 'settings') { arm = ''; load(); } });
  // Пока приложение свёрнуто, телефон останавливает таймеры.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S && S.next && new Date(S.next.at) <= Date.now()) load(); });
  addEventListener('hk-role', load);
})();
