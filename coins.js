/* HealKoin: баланс, история и ссылка приглашения (пациент и врач).
   Строка в настройках появляется, только если функция включена в панели: иначе о монетах в приложении нет ни слова. */
(() => {
  const $ = id => document.getElementById(id), body = $('cnBody');
  if (!body) return;
  const say = t => (window.toast ? window.toast(t) : alert(t));
  const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const day = d => new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  const WHY = { inviter: 'За приглашение', invitee: 'За регистрацию по приглашению', adjust: 'Исправление HealKap' };
  let S = null, uid = null, seq = 0;
  const here = () => $('screen-coins').classList.contains('active');

  function row() {
    let b = $('coinRow');
    if (!S) { b && b.remove(); body.innerHTML = ''; return; }
    if (!b) {
      const next = document.querySelector('#screen-settings [data-cab="orders"]'); if (!next) return;
      next.insertAdjacentHTML('afterend', '<button class="set-row" id="coinRow" data-action="cab" data-cab="coins"><span class="set-ico"><svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M9.5 8.5v7M14.5 8.5v7M9.5 12h5"/></g></svg></span><b data-no-i18n>HealKoin</b><small id="cntCoin" data-no-i18n></small><svg class="row-chev"><use href="#i-chev"/></svg></button>');
    }
    $('cntCoin').textContent = S.balance;
  }
  function render() {
    row(); if (!S) return;
    const r = S.rules, n = S.invites;
    body.innerHTML = `<div class="mp-head glass"><div><small>Ваш баланс</small><b class="cn-sum" data-no-i18n>${S.balance}</b></div></div>
      <article class="review sb-card glass"><div class="sb-head"><b>Пригласите друзей</b></div>
        <p class="cn-text">Вам ${r.inviter} HealKoin, другу ${r.invitee}. Монеты придут через ${r.holdHours} ч после его регистрации, если HealKap не отклонит приглашение.</p>
        ${n.waiting || n.paid ? `<p class="cn-text"><span>Проверяется: ${n.waiting}</span><br><span>Начислено: ${n.paid}</span></p>` : ''}
        <div class="appt-acts"><button class="appt-btn glass blue" type="button" id="cnShare">Поделиться ссылкой</button></div></article>
      <p class="sb-note">Не больше ${r.perDay} приглашений в сутки и ${r.perMonth} за 30 дней. Монеты не сгорают. Их нельзя купить, передать другому или вывести деньгами.</p>
      <h4 class="tg-h set-h">История</h4>
      ${S.history.length ? `<div class="sb-hist glass">${S.history.map(x => `<div><span class="cn-why"><b>${WHY[x.kind] || ''}</b>${x.reason ? `<small data-no-i18n>${esc(x.reason)}</small>` : ''}<small>${day(x.at)}</small></span><b class="cn-n${x.amount > 0 ? ' up' : ''}" data-no-i18n>${x.amount > 0 ? '+' : '−'}${Math.abs(x.amount)}</b></div>`).join('')}</div>`
        : '<div class="empty glass"><b>Монет пока нет</b><small>Здесь появятся начисления</small></div>'}`;
  }
  async function load() {
    const my = ++seq, me = window.HK_UID;
    if (uid !== me) { S = null; uid = me; row(); }
    if (!me || window.HK_ROLE === 'clinic') { S = null; row(); return; }
    try {
      const r = await fetch('/api/app/coins', { credentials: 'same-origin' }), j = await r.json();
      if (my !== seq || window.HK_UID !== me) return;
      if (!r.ok) throw new Error(j.error);
      S = j.on ? j : null; render();
      if (!S && here()) document.querySelector('#screen-coins [data-action="back"]').click();   // функцию выключили, пока страница открыта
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
