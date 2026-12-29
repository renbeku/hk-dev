/* HealPay: страница обо всём, что касается HealKoin. Кнопка в настройках есть у всех.
   Функция выключена в панели: только рассказ о монетах. Включена: ещё баланс, приглашение и история (пациент и врач). */
(() => {
  const $ = id => document.getElementById(id), body = $('cnBody');
  if (!body) return;
  const say = t => (window.toast ? window.toast(t) : alert(t));
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const day = d => new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  const WHY = { inviter: 'За приглашение', invitee: 'За регистрацию по приглашению', adjust: 'Исправление HealKap' };
  let S = null, live = false, uid = null, seq = 0;
  const here = () => $('screen-coins').classList.contains('active');

  const card = (title, ...text) => `<article class="review sb-card glass"><div class="sb-head"><b>${title}</b></div>${text.map(t => `<p class="cn-text">${t}</p>`).join('')}</article>`;
  const row = () => { $('cntCoin').textContent = S ? S.balance : ''; };
  /** Рассказ о монетах. on: функция включена. */
  function about(on) {
    const clinic = window.HK_ROLE === 'clinic';
    return (on ? '' : card('HealKoin ещё не запущен', 'Монеты пока не начисляются.', ...(clinic ? [] : ['Когда всё заработает, здесь появятся баланс, приглашения и история.'])))
      + card('Что такое HealKoin', 'Это бонусные монеты HealKap. Их нельзя купить, передать другому или вывести деньгами.')
      + (S ? '' : card('Как получить монеты', clinic ? 'Монеты получают пациенты и врачи. Медцентрам они пока не начисляются.' : 'Пригласите человека по личной ссылке. После проверки монеты получите и вы, и он.'))
      + card('На что потратить', 'Пока не на что: варианты ещё обсуждаются.');
  }
  function render() {
    row(); if (!S) { body.innerHTML = about(live); return; }
    const r = S.rules, n = S.invites;
    body.innerHTML = `<div class="mp-head glass"><div><small>Ваш баланс</small><b class="cn-sum" data-no-i18n>${S.balance}</b></div></div>
      <article class="review sb-card glass"><div class="sb-head"><b>Пригласите друзей</b></div>
        <p class="cn-text">Вам ${r.inviter} HealKoin, другу ${r.invitee}. Монеты придут через ${r.holdHours} ч после его регистрации, если HealKap не отклонит приглашение.</p>
        ${n.waiting || n.paid ? `<p class="cn-text"><span>Проверяется: ${n.waiting}</span><br><span>Начислено: ${n.paid}</span></p>` : ''}
        <div class="appt-acts"><button class="appt-btn glass blue" type="button" id="cnShare">Поделиться ссылкой</button></div></article>
      <p class="sb-note">Не больше ${r.perDay} приглашений в сутки и ${r.perMonth} за 30 дней. Монеты не сгорают. Их нельзя купить, передать другому или вывести деньгами.</p>
      ${about(true)}
      <h4 class="tg-h set-h">История</h4>
      ${S.history.length ? `<div class="sb-hist glass">${S.history.map(x => `<div><span class="cn-why"><b>${WHY[x.kind] || ''}</b>${x.reason ? `<small data-no-i18n>${esc(x.reason)}</small>` : ''}<small>${day(x.at)}</small></span><b class="cn-n${x.amount > 0 ? ' up' : ''}" data-no-i18n>${x.amount > 0 ? '+' : '−'}${Math.abs(x.amount)}</b></div>`).join('')}</div>`
        : '<div class="empty glass"><b>Монет пока нет</b><small>Здесь появятся начисления</small></div>'}`;
  }
  async function load() {
    const my = ++seq, me = window.HK_UID;
    if (uid !== me) { S = null; uid = me; row(); body.innerHTML = ''; }
    if (!me) return;
    try {
      const get = async p => { const r = await fetch(p, { credentials: 'same-origin' }), j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
      // У медцентра кошелька нет, поэтому о запуске узнаём из общих настроек.
      const clinic = window.HK_ROLE === 'clinic', j = await get(clinic ? '/api/public/config' : '/api/app/coins');
      if (my !== seq || window.HK_UID !== me) return;
      live = !!(clinic ? j.coins : j.on); S = j.on && !clinic ? j : null; render();
    } catch (_) {
      if (my === seq && here() && !S) body.innerHTML = '<div class="empty glass"><b>Не удалось загрузить данные</b><small>Нет связи с сервером</small></div>';
    }
  }
  body.addEventListener('click', e => {
    if (!e.target.closest('#cnShare') || !S) return;
    const url = `${location.origin}/?ref=${S.code}`;
    if (navigator.share) navigator.share({ title: 'HealKap', url }).catch(() => {});
    else if (navigator.clipboard) navigator.clipboard.writeText(url).then(() => say('Ссылка скопирована'), () => say('Не удалось скопировать ссылку'));
  });
  addEventListener('screen', e => { if (e.detail === 'coins' || e.detail === 'settings') load(); });
  addEventListener('hk-role', load);
  if (window.HK_UID) load();
})();
