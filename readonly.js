/* Режим чтения: новый аккаунт смотрит всё, но пишет, звонит, записывается и покупает только после того, как открыт.
   Почему закрыт, говорит сервер (/app/me, поле access), он же и запрещает: ответ 403 read_only. Здесь карточка «Что осталось» в «Ленте»,
   список шагов по нажатию на закрытую кнопку и анкета врача. Поля access нет: аккаунт открыт, ничего не показываем. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id), H = t => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const T = t => window.HK_T ? window.HK_T(t) : t, use = n => `<svg><use href="#i-${n}"/></svg>`;
  const line = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const OK = line('<path d="M5 12.500l4.500 4.500L19 7.500"/>'), MAIL = line('<rect x="3" y="5.500" width="18" height="13" rx="3"/><path d="M4 7.500l8 6 8-6"/>');
  const KEY = line('<circle cx="8" cy="15" r="4.200"/><path d="M11 12l8.500-8.500M16 7l3 3M13.500 9.500l2 2"/>');
  const say = t => { const el = $('toast'); if (!el) return; el.textContent = t; el.classList.add('show'); clearTimeout(say.t); say.t = setTimeout(() => el.classList.remove('show'), 2600); };
  // Список шагов открыт: он сам показывает, что шаг выполнен, а надпись закрыла бы кнопку.
  const done = t => { const s = $('sheet'); if (A && !(s && s.classList.contains('open'))) say(t); };
  const hap = k => { try { window.hkHaptic && window.hkHaptic(k); } catch (_) {} };
  let A = null, uid = null, hasKeys = null, busy = false, after = null, noKeySent = false;

  /* ---------- шаги ---------- */
  // Умеет ли это устройство ключ входа (Face ID, отпечаток, код телефона). Не умеет: шаг не нужен (решение владельца от 29.12.2026).
  async function keyCan() {
    if (hasKeys === null) hasKeys = !!(window.hkKeys && window.hkKeys.ok) && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
    return hasKeys;
  }
  const ROWS = {
    email: [MAIL, 'Почта подтверждена', 'Подтвердите почту', 'Пришлём 6 цифр на почту вашего аккаунта'],
    form: [use('idcard'), 'Анкета заполнена', 'Заполните анкету', 'ФИО, дата рождения, пол и город'],
    key: [KEY, 'Ключ создан', 'Создайте ключ', 'Вход по лицу или отпечатку'],
    photo: [use('camera'), 'Фото добавлено', 'Добавьте фото', 'Врач увидит, кто к нему придёт'],
  };
  const DO = { email: 'Получить код', form: 'Продолжить', key: 'Создать ключ', photo: 'Добавить фото' };
  const row = (st, icon, t, s, end = '', step = '') => { const g = step ? 'button' : 'div';
    return `<${g} class="rz-r ${st}"${step ? ` type="button" data-rz="${step}"` : ''}><span class="rz-i">${st === 'ok' ? OK : icon}</span><span class="rz-t"><b>${t}</b>${s ? `<small>${s}</small>` : ''}</span>${step ? '<svg class="row-chev"><use href="#i-chev"/></svg>' : end ? `<span class="rz-e">${end}</span>` : ''}</${g}>`; };
  const free = () => !!A.noKey || (hasKeys === false && !(A.steps || {}).key);   // ключ этому человеку не нужен
  const order = () => Object.keys(ROWS).filter(k => !(k === 'key' && free()));
  const left = () => order().filter(k => !A.steps[k]);
  const stepRows = () => {
    const need = left();
    return order().filter(k => A.steps[k]).map(k => row('ok', '', ROWS[k][1], '', 'Готово')).join('') + need.map(k => row('todo', ROWS[k][0], ROWS[k][2], ROWS[k][3], '', k)).join('')
      + (free() ? row('off', KEY, 'Ключ не нужен', 'Это устройство его не поддерживает. Входить будете по коду из письма') : '');
  };
  const bar = (n, all) => `<div class="rz-bar"><i style="width:${Math.round(n / all * 100)}%"></i></div>`;
  const NOW = 'Сейчас можно смотреть врачей, медцентры, цены и ленту. Записи, переписка, звонки, заказы и отзывы откроются сразу после последнего шага.';

  /* ---------- карточка в «Ленте» ---------- */
  function cardHTML() {
    const card = (t, c, p, rest = '') => `<div class="rz glass"><div class="rz-h"><b>${t}</b>${c ? `<small>${c}</small>` : ''}</div><p class="rz-p">${p}</p>${rest}</div>`;
    const go = (act, icon, t) => `<div class="set-group glass rz-go"><button class="set-row" type="button" data-rz="${act}"><span class="set-ico">${use(icon)}</span><b>${t}</b><svg class="row-chev"><use href="#i-chev"/></svg></button></div>`;
    const why = r => r ? `<div class="rz-why"><small>Причина</small><p data-no-i18n>${H(r)}</p></div>` : '';
    if (A.closed) return card('Доступ закрыт', '', 'HealKap закрыл доступ к записям, переписке, звонкам, заказам и отзывам. Смотреть всё можно, как раньше.', why(A.reason));
    if (A.review === 'rejected') return card('Анкету нужно исправить', '', 'Исправьте её и отправьте снова. Пока её не одобрят, можно только смотреть.', why(A.note)) + go('form2', 'edit', 'Исправить анкету');
    if (A.review) return card('Проверяем анкету', '', 'Сейчас можно смотреть ленту, врачей и медцентры. Записи, переписка и звонки откроются, когда анкету одобрят.',
      row('ok', '', 'Анкета отправлена', '', 'Готово') + row('now', use('shield'), 'Проверка HealKap', '', 'Идёт')) + go('form2', 'idcard', 'Посмотреть анкету')
      + '<p class="rz-note">О решении сообщим в уведомлениях. Если нужны исправления, напишем здесь же, какие.</p>';
    if (!A.steps) return '';
    const all = order(), n = all.length - left().length;
    return card('Что осталось', `Готово ${n} из ${all.length}`, NOW, bar(n, all.length) + stepRows()) + (free() ? '<p class="rz-note">Ключ можно создать позже на другом телефоне: «Настройки», «Пароль и безопасность».</p>' : '');
  }
  function paint() {
    let box = $('rzCard');
    if (!A) { if (box) box.remove(); return; }
    if (!box) { box = document.createElement('div'); box.id = 'rzCard'; const f = $('feed'); if (!f) return; f.before(box); }   // под капсулами, листается вместе с лентой
    const html = cardHTML(); if (box.dataset.src !== html) { box.dataset.src = html; box.innerHTML = html; }
    const sh = $('sheet'); if (sh && sh.classList.contains('open') && sh.dataset.kind === 'rz') sheet();
  }

  /* ---------- нажатие на закрытую кнопку ---------- */
  function sheet() {
    if (!A) return;
    if (!A.steps) {
      const [t, p] = A.closed ? ['Доступ закрыт', 'HealKap закрыл доступ к записям, переписке, звонкам, заказам и отзывам. Смотреть всё можно, как раньше.']
        : A.review === 'rejected' ? ['Анкету нужно исправить', 'Исправьте её и отправьте снова. Пока её не одобрят, можно только смотреть.']
        : ['Проверяем анкету', 'Сейчас можно смотреть ленту, врачей и медцентры. Записи, переписка и звонки откроются, когда анкету одобрят.'];
      const why = A.closed ? A.reason : A.note;
      return window.openSheet(t, `<p class="rz-p">${p}</p>${why ? `<div class="rz-why"><small>Причина</small><p data-no-i18n>${H(why)}</p></div>` : ''}<div class="sh-acts rz-acts">${A.review === 'rejected' ? '<button class="rz-btn" type="button" data-rz="form2">Исправить анкету</button>' : '<button class="rz-btn" type="button" data-rz="later">Понятно</button>'}</div>`, 'rz');
    }
    const need = left(); if (!need.length) return;
    window.openSheet(need.length === 1 ? 'Остался один шаг' : 'Что осталось', `<p class="rz-p">После последнего шага это действие сразу откроется. Начинать заново не придётся.</p>${stepRows()}<div class="sh-acts rz-acts"><button class="rz-btn" type="button" data-rz="${need[0]}">${DO[need[0]]}</button><button class="rz-link" type="button" data-rz="later">Позже</button></div>`, 'rz');
  }
  const closeSheet = () => { const s = $('sheet'); if (s && (s.dataset.kind || '').startsWith('rz') && s.classList.contains('open')) $('shClose').click(); };
  // Кнопки, с которых начинается закрытое действие. Остальные остановит сервер, и список шагов откроется по его ответу.
  const GATED = '[data-action="book"],[data-action="chat-profile"],[data-action="call-profile"],[data-action="call-audio"],[data-action="call-video"],[data-callback],[data-appt-act="again"],[data-appt-act="move"],[data-hk-like],[data-hk-cm-like],[data-cart-act="next"],[data-cart-act="confirm"],#shSend,#feedAdd';
  let tapped = 0;
  window.addEventListener('click', e => {
    tapped = Date.now(); if (!A || !e.target.closest) return;
    const b = e.target.closest(GATED); if (!b || b.disabled) return;
    e.preventDefault(); e.stopImmediatePropagation(); hap('light');
    // После последнего шага нажмём ту же кнопку сами. Кнопку в шторке не запоминаем: шторку сменит список шагов.
    after = b.closest('#sheet') ? null : { el: b, book: b.matches('[data-action="book"],[data-appt-act]'), screen: b.closest('.screen') };
    sheet();
  }, true);
  const net = window.fetch;
  window.fetch = async function (...a) {
    const r = await net.apply(this, a);
    if (r.status === 403 && r.url.startsWith(location.origin + '/api/app/') && !/\/(e2ee|ice)\b|\/typing$/.test(r.url)) {
      const mine = Date.now() - tapped < 15000;   // фоновые запросы список шагов не открывают
      r.clone().json().then(async j => { if (j.error !== 'read_only') return; await refresh(); if (mine && A) { after = null; sheet(); } }, () => {});
    }
    return r;
  };

  /* ---------- сами шаги ---------- */
  const refresh = () => window.hkRefreshMe ? window.hkRefreshMe() : Promise.resolve();
  const pick = document.createElement('input'); pick.type = 'file'; pick.accept = 'image/*'; pick.hidden = true; document.body.append(pick);
  pick.addEventListener('change', async () => {
    const files = [...pick.files]; pick.value = ''; if (!files.length) return;
    const [photo] = await window.hkCrop(files, { circle: true, size: 800, bad: () => say('Это не похоже на фото. Подойдёт JPG, PNG или WebP') });
    if (!photo) return;
    if (!await window.hkUploadAvatar(photo)) return say('Не удалось отправить фото. Проверьте интернет');
    hap('success'); await refresh(); done('Фото добавлено');
  });
  const RUN = {
    photo: () => pick.click(),
    async key() {
      const r = await window.hkKeys.add();
      if (r.status === 200 || r.status === 201 || r.have) { hap('success'); await refresh(); done('Ключ входа создан'); }
      else { hap('error'); say('Ключ не создан. Попробуйте ещё раз.'); }
    },
    async email() { if (await window.hkMailStep()) { await refresh(); done('Почта подтверждена'); } },
    form() { closeSheet(); window.show && window.show('personal'); },
    later() { after = null; closeSheet(); },
    form2() { closeSheet(); return doctorForm(); },
    resume() {
      const x = after; after = null; closeSheet(); if (!x) return;
      const on = x.el.isConnected && x.el.offsetParent !== null; if (on) x.el.click();
    },
  };
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-rz]'); if (!b || busy) return;
    busy = true; try { await RUN[b.dataset.rz](); } finally { busy = false; }
  });

  /* ---------- аккаунт открыли ---------- */
  function opened(was) {
    const x = after, can = x && x.el.isConnected && x.el.offsetParent !== null;
    if (!can) after = null;
    window.openSheet('', `<div class="rz-big"><i>${OK}</i><b>Аккаунт открыт</b><p>${was.steps ? 'Теперь можно записываться на приём, писать врачам и звонить им, заказывать товары и оставлять отзывы.' : 'Теперь доступны все функции.'}</p></div><div class="sh-acts rz-acts">${can ? `<button class="rz-btn" type="button" data-rz="resume">${x.book ? 'Продолжить запись' : 'Продолжить'}</button><button class="rz-link" type="button" data-rz="later">Закрыть</button>` : '<button class="rz-btn" type="button" data-rz="later">Понятно</button>'}</div>`, 'rzok');
    hap('success');
  }
  window.addEventListener('hk-access', async e => {
    const was = uid === e.detail.uid ? A : null; uid = e.detail.uid; A = e.detail.access || null;
    if (!A) { paint(); if (was) opened(was); return; }
    paint();
    if (!A.steps) return;
    await keyCan(); if (!A || !A.steps) return; paint();
    // Устройство не умеет ключ: сервер засчитывает шаг без него.
    if (!hasKeys && !A.steps.key && !noKeySent) {
      noKeySent = true;
      const r = await net('/api/app/me/no-key', { method: 'POST', credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } }).catch(() => null);
      if (r && r.ok) refresh(); else noKeySent = false;
    }
  });
  // Решение по анкете приходит, пока приложение свёрнуто: вернулся и видит его сразу.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && A) refresh(); });

  /* ---------- анкета врача: посмотреть или исправить, отдельной страницей ---------- */
  async function doctorForm() {
    const g = await net('/api/app/me/registration', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (!g) return say('Нет связи с сервером');
    const f = g.form || {}, w = String(f.name || '').trim().split(/\s+/), edit = g.status === 'rejected', kit = window.hkRegKit;
    const el = document.createElement('section'); el.className = 'au cf rz-page'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Анкета врача');
    const v = { last: w[0] || '', first: w[1] || '', mid: w.slice(2).join(' '), birth: f.birth || '', city: f.city || '', specialty: f.specialty || '', experience: f.experience == null ? '' : f.experience, license: f.license || '', about: f.about || '' };
    const specs = edit ? await kit.specs() : [], opt = (list, cur) => (list.some(x => x[0] === cur) || !cur ? list : [[cur, cur], ...list]).map(([a, b]) => `<option value="${H(a)}"${a === cur ? ' selected' : ''}>${H(b)}</option>`).join('');
    const inp = (k, t, x = '') => `<label class="pi-row"><span>${t}</span><input name="${k}" value="${H(v[k])}" ${x}></label>`;
    const ro = (t, x) => x === '' || x == null ? '' : `<div class="pi-row"><span>${t}</span><p class="rz-v" data-no-i18n>${H(x)}</p></div>`;
    const day = v.birth ? v.birth.split('-').reverse().join('.') : '';
    el.innerHTML = `<div class="au-step au-scroll on"><button class="au-back round glass" type="button" data-x aria-label="Назад"><svg><use href="#i-back"/></svg></button><div class="au-body"><h1>Анкета врача</h1>
      <p class="au-sub">${edit ? 'Исправьте её и отправьте снова. Пока её не одобрят, можно только смотреть.' : 'Анкета на проверке. Изменить её можно, если HealKap попросит исправления.'}</p>
      ${edit && g.note ? `<div class="rz-why"><small>Причина</small><p data-no-i18n>${H(g.note)}</p></div>` : ''}
      <form class="pi frost au-form" novalidate>${edit ? inp('last', 'Фамилия', 'maxlength="60" placeholder="Только латинские буквы"') + inp('first', 'Имя', 'maxlength="60" placeholder="Только латинские буквы"') + inp('mid', 'Отчество', 'maxlength="60" placeholder="Если есть, латиницей"')
        + inp('birth', 'Дата рождения', 'type="date"') + `<label class="pi-row"><span>Город</span><select name="city">${opt(kit.cities.map(c => [c, c]), v.city)}</select></label>`
        + (specs.length ? `<label class="pi-row"><span>Специальность</span><select name="specialty">${opt(specs, v.specialty)}</select></label>` : inp('specialty', 'Специальность', 'maxlength="80"'))
        + inp('experience', 'Стаж, лет', 'inputmode="numeric" maxlength="2" placeholder="Необязательно"') + inp('license', 'Номер лицензии', 'maxlength="80" placeholder="Если есть"')
        + `<label class="pi-row"><span>О себе</span><textarea name="about" rows="4" maxlength="1000" placeholder="Образование, опыт, услуги">${H(v.about)}</textarea></label>`
        : ro('Фамилия', v.last) + ro('Имя', v.first) + ro('Отчество', v.mid) + ro('Дата рождения', day) + ro('Город', v.city) + (v.specialty ? `<div class="pi-row"><span>Специальность</span><p class="rz-v">${H(v.specialty)}</p></div>` : '') + ro('Стаж, лет', v.experience) + ro('Номер лицензии', v.license) + ro('О себе', v.about)}</form>
      <p class="au-err" role="alert"></p>${edit ? '<button class="au-cta" type="button" data-send>Отправить снова</button>' : ''}</div></div>`;
    const err = t => { el.querySelector('.au-err').textContent = t; hap('error'); }, form = el.querySelector('form');
    const key = e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); end(); } };
    const end = () => { document.removeEventListener('keydown', key, true); el.classList.remove('open'); setTimeout(() => el.remove(), 350); };
    let sending = false;
    const send = async () => {
      if (sending) return; const b = {}; for (const k of Object.keys(v)) b[k] = form.elements[k].value.trim().replace(/\s+/g, k === 'about' ? '$&' : ' ');
      if (b.last.length < 2) return err('Укажите фамилию'); if (b.first.length < 2) return err('Укажите имя');
      if (['last', 'first', 'mid'].some(k => b[k] && !kit.name.test(b[k]))) return err('ФИО: только латинские буквы, без цифр и символов');
      if (!b.birth) return err('Укажите дату рождения'); if (!b.city) return err('Выберите город'); if (!b.specialty) return err('Укажите специальность');
      if (b.experience && !/^\d{1,2}$/.test(b.experience)) return err('Стаж: число лет');
      if (b.experience) b.experience = +b.experience; else delete b.experience;
      sending = true; const btn = el.querySelector('[data-send]'); btn.disabled = true;
      try {
        const r = await window.hkJson('POST', '/app/me/registration', b), j = await r.json().catch(() => ({}));
        if (r.ok || j.error === 'not_rejected') { end(); if (r.ok) { hap('success'); say('Анкета отправлена'); } await refresh(); return; }
        err(j.error === 'bad_birth_doctor' ? 'Врач может зарегистрироваться только с 18 лет' : r.status === 429 ? 'Слишком часто. Попробуйте позже' : 'Проверьте данные анкеты');
      } catch (_) { err('Нет связи с сервером'); } finally { sending = false; btn.disabled = false; }
    };
    el.addEventListener('click', e => { if (e.target.closest('[data-x]')) end(); else if (e.target.closest('[data-send]')) send(); });
    form.addEventListener('submit', e => { e.preventDefault(); send(); });
    ['touchstart', 'touchend'].forEach(t => el.addEventListener(t, e => e.stopPropagation(), { passive: true }));
    document.addEventListener('keydown', key, true);
    $('phone').appendChild(el); requestAnimationFrame(() => el.classList.add('open'));
  }
})();
