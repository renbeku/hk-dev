/* HealKap — вход по номеру телефона, регистрация, подтверждение email (сейчас — вход по логину и паролю на сервере) */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const LS = { get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (_) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} } };
  const DEMO_CODE = '123456', CODE_TTL = 300, RESEND = 60, MAX_TRIES = 5;
  /* Упрощённая регистрация, пока не подключена отправка SMS и писем: шаги «код из SMS» и «подтверждение email»
     пропускаются. Когда провайдеры будут подключены, поставьте true — шаги вернутся без других правок. */
  const SMS_CODE_ON = false, EMAIL_CONFIRM_ON = false;
  /* Способ входа: 'login' — логин и пароль (пока нет SMS), 'phone' — номер телефона (и код из SMS, если SMS_CODE_ON).
     Аккаунты с логином хранятся под ключом '@логин', с телефоном — под номером. Пароль хранится только как хеш PBKDF2. */
  const AUTH_MODE = 'login', BYLOGIN = AUTH_MODE === 'login', START = BYLOGIN ? 'login' : 'phone';
  const LOGIN_RE = /^[A-Za-z0-9_]{3,16}$/, PW_MIN = 8;
  // Пароль: от 8 символов, только латинские буквы и цифры, обязательно хотя бы одна цифра и одна заглавная буква.
  const PW_RULES = [['len', v => v.length >= PW_MIN], ['up', v => /[A-Z]/.test(v)], ['dig', v => /[0-9]/.test(v)]];
  const pwProblem = v => v.length < PW_MIN ? 'Пароль: не короче 8 символов' : /[^A-Za-z0-9]/.test(v) ? 'Пароль: только латинские буквы и цифры' : !/[A-Z]/.test(v) ? 'Пароль: нужна хотя бы одна заглавная латинская буква' : !/[0-9]/.test(v) ? 'Пароль: нужна хотя бы одна цифра' : '';
  /* Сервер: вход и регистрация по логину идут через API (аккаунты хранятся на сервере и видны в панели).
     На устройстве остаётся только копия профиля для показа. Пароль на устройстве не хранится. */
  const api = async (method, url, body) => {
    try {
      const r = await fetch('/api' + url, { method, credentials: 'same-origin', headers: { 'x-hk-csrf': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      let j = null; try { j = await r.json(); } catch (_) {}
      return { status: r.status, json: j || {} };
    } catch (_) { return { status: 0, json: {} }; }
  };
  const apiErr = (r) => r.status === 0 ? 'Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.'
    : r.json.error === 'login_locked' || r.status === 429 ? 'Слишком много попыток. Попробуйте через 15 минут.'
    : r.status === 503 ? (r.json.message || 'Сервис временно недоступен. Попробуйте позже.')
    : r.json.error === 'account_blocked' ? 'Аккаунт заблокирован. Обратитесь в поддержку.'
    : 'Не получилось. Попробуйте ещё раз.';
  // Профиль с сервера → локальная копия аккаунта (email и телефон сервер не возвращает: они у него зашифрованы).
  const fromMe = (me, extra = {}) => {
    const key = '@' + me.login, old = accts()[key] || {}, w = String(me.name || '').trim().split(/\s+/);
    return { ...old, ...extra, role: me.role || old.role || 'patient', phone: key, last: w[0] || '', first: w[1] || '', mid: w.slice(2).join(' '), birth: me.birth || old.birth || '', sex: me.sex || old.sex || '', country: 'Армения', city: me.city || old.city || '', emailOk: true, server: true, uid: me.id || old.uid || null, photo: me.photo || null, phoneMask: me.phoneMask || null, emailMask: me.emailMask || null };
  };
  // Своё фото — на сервер (только для входа через сервер). Возвращает адрес фото или null.
  window.hkUploadAvatar = async dataUrl => {
    const a = accts()[LS.get('hk_session')]; if (!a || !a.server) return null;
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const r = await fetch('/api/app/me/avatar', { method: 'POST', credentials: 'same-origin', headers: { 'x-hk-csrf': '1', 'content-type': 'application/octet-stream' }, body: blob });
      if (!r.ok) return null; const j = await r.json(); return j.pending ? 'pending' : j.url;
    } catch (_) { return null; }
  };
  window.hkSaveProfile = () => saveFromPatient();
  // Логин сменили (одобрена заявка или правка администрацией): копия профиля и сеанс переезжают под новый логин.
  const moveSession = a => {
    const cur = LS.get('hk_session'); if (!cur || cur === a.phone) return;
    const all = LS.get('hk_accts', {}); if (all[cur] && String(cur).startsWith('@')) { delete all[cur]; LS.set('hk_accts', all); LS.set('hk_session', a.phone); }
  };
  const telOf = a => String(a.phone).startsWith('@') ? (a.tel ? full(a.tel) : '') : full(a.phone);
  const CITIES = ['Ереван', 'Гюмри', 'Ванадзор', 'Вагаршапат', 'Абовян', 'Капан', 'Раздан', 'Армавир', 'Гавар', 'Артик', 'Чаренцаван', 'Севан', 'Масис', 'Арташат', 'Иджеван', 'Горис', 'Ашдарак', 'Дилижан', 'Джермук'];
  const NAME_RE = /^[A-Za-z]+(?:[ '\-][A-Za-z]+)*$/;
  const ageOk = dt => { const lim = new Date(); lim.setFullYear(lim.getFullYear() - 14); return dt <= lim; };
  window.hkName = { re: NAME_RE, ageOk };
  const accts = () => LS.get('hk_accts', {}); // демо-аккаунта больше нет: только зарегистрированные
  const saveAcct = a => { const all = LS.get('hk_accts', {}); all[a.phone] = a; LS.set('hk_accts', all); };
  const fmt = d => d.slice(0, 2) + (d.length > 2 ? ' ' + d.slice(2, 5) : '') + (d.length > 5 ? ' ' + d.slice(5, 8) : '');
  const full = d => '+374 ' + fmt(d);
  const emailKey = e => { e = e.trim().toLowerCase(); const [u, h] = e.split('@'); if (h === 'gmail.com' || h === 'googlemail.com') return u.split('+')[0].replace(/\./g, '') + '@gmail.com'; return u.split('+')[0] + '@' + h; };
  const emailTaken = (e, except) => Object.values(accts()).some(a => a.phone !== except && emailKey(a.email) === emailKey(e));
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const toast = t => { const el = $('toast'); if (!el) return; el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2400); };
  const lang = () => window.HK_LANG || 'ru';
  // Тактильный отклик (haptics.js): Taptic Engine на iPhone, вибрация на Android.
  const hap = k => { try { window.hkHaptic && window.hkHaptic(k); } catch (_) {} };
  const months = () => { const f = new Intl.DateTimeFormat(lang(), { month: 'long' }); return Array.from({ length: 12 }, (_, i) => { const s = f.format(new Date(2024, i, 15)); return s.charAt(0).toUpperCase() + s.slice(1); }); };

  /* ---------- применить аккаунт к приложению ---------- */
  function applyAcct(a) {
    // Роль аккаунта: врач и медцентр не записываются к врачам, у них нет избранных, есть свой график.
    const role = a.role || 'patient', pro = role === 'doctor' || role === 'clinic';
    window.HK_ROLE = role; window.HK_UID = a.uid || null; document.documentElement.classList.toggle('is-pro', pro); document.documentElement.dataset.role = role;
    window.dispatchEvent(new CustomEvent('hk-role', { detail: role }));
    const P = window.PATIENT; if (!P) return;
    P.name = [a.last, a.first, a.mid].filter(Boolean).join(' ');
    P.birth = a.birth; P.sex = a.sex; P.phone = telOf(a); P.email = a.email; P.city = a.city; P.photo = a.photo || null;
    P.login = String(a.phone || '').startsWith('@') ? String(a.phone).slice(1) : ''; P.phoneMask = a.phoneMask || ''; P.emailMask = a.emailMask || '';
    window.cabSync && window.cabSync();
  }
  function saveFromPatient() {
    const ph = LS.get('hk_session'); if (!ph) return;
    const a = accts()[ph]; if (!a) return; const P = window.PATIENT, w = P.name.trim().split(/\s+/);
    Object.assign(a, { last: w[0] || '', first: w[1] || '', mid: w.slice(2).join(' '), birth: P.birth, sex: P.sex, email: P.email, city: P.city, photo: P.photo && P.photo.startsWith('blob:') ? null : P.photo });
    if (String(a.phone).startsWith('@')) { const t = String(P.phone || '').replace(/\D/g, ''); a.tel = t.length >= 8 ? t.slice(-8) : ''; }
    saveAcct(a);
  }

  /* ---------- разметка ---------- */
  const layer = document.createElement('section');
  layer.className = 'au'; layer.id = 'auth'; layer.hidden = true;
  const LANGBTN = '<button class="au-lang glass" id="auLang" type="button" aria-label="Language"><svg><use href="#i-globe"/></svg><span id="auLangName" data-no-i18n></span></button>';
  layer.innerHTML = `
  <div class="au-step" data-step="login">
    ${BYLOGIN ? LANGBTN : ''}
    <div class="au-body">
      <img class="au-logo" src="assets/icons/login-logo.png" alt="HealKap">
      <h1>Вход в HealKap</h1>
      <p class="au-sub">Введите логин и пароль.</p>
      <form class="pi frost au-form" id="auLoginForm" novalidate>
        <label class="pi-row"><span>Логин</span><input name="login" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Ваш логин"></label>
        <label class="pi-row"><span>Пароль</span><input name="pw" type="password" autocomplete="current-password" placeholder="Пароль"></label>
      </form>
      <p class="au-err" id="auLoginErr" role="alert"></p>
      <button class="au-cta" id="auLoginGo">Войти</button>
      <button class="au-link" data-au="toReg">Нет аккаунта? Зарегистрироваться</button>
    </div>
    <div class="au-foot">
      <p class="au-fine">Продолжая, вы соглашаетесь с условиями использования и политикой конфиденциальности.</p>
      <p class="au-legal"><button type="button" data-legal="terms">Условия использования</button><button type="button" data-legal="privacy">Политика конфиденциальности</button></p>
    </div>
  </div>
  <div class="au-step" data-step="tfa">
    <div class="au-body">
      <h1>Подтвердите вход</h1>
      <p class="au-sub" id="auTfSub">Введите 6-значный код из приложения-аутентификатора</p>
      <div class="au-code" id="auTfCells">${'<i class="glass"></i>'.repeat(6)}<input id="auTf" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-label="Код из приложения-аутентификатора"></div>
      <form class="pi frost au-form" id="auTfBkForm" hidden novalidate><label class="pi-row"><span>Резервный код</span><input id="auTfBk" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="12" placeholder="xxxx-xxxx"></label></form>
      <p class="au-err" id="auTfErr" role="alert"></p>
      <button class="au-cta" id="auTfGo" hidden>Войти</button>
      <button class="au-link" id="auTfMode">Нет доступа к приложению? Резервный код</button>
      <button class="au-link" data-au="toLogin">Отмена</button>
    </div>
  </div>
  <div class="au-step" data-step="phone">
    ${BYLOGIN ? '' : LANGBTN}
    <div class="au-body">
      <img class="au-logo" src="assets/icons/login-logo.png" alt="HealKap">
      <h1>Вход в HealKap</h1>
      <p class="au-sub">${SMS_CODE_ON ? 'Введите номер телефона. Мы отправим код подтверждения в SMS.' : 'Введите номер телефона, чтобы войти или зарегистрироваться.'}</p>
      <label class="au-phone frost">
        <span class="au-cc">🇦🇲 +374</span>
        <input id="auPhone" type="tel" inputmode="numeric" autocomplete="tel-national" placeholder="77 123 456" aria-label="Номер телефона">
      </label>
      <p class="au-err" id="auPhoneErr" role="alert"></p>
      <button class="au-cta" id="auSend" disabled>${SMS_CODE_ON ? 'Получить код' : 'Продолжить'}</button>
    </div>
    <div class="au-foot">
      <p class="au-fine">Продолжая, вы соглашаетесь с условиями использования и политикой конфиденциальности.</p>
      <p class="au-legal"><button type="button" data-legal="terms">Условия использования</button><button type="button" data-legal="privacy">Политика конфиденциальности</button></p>
    </div>
  </div>
  <div class="au-step" data-step="code">
    <div class="au-body">
      <h1>Введите код</h1>
      <p class="au-sub">Код из 6 цифр отправлен на <b id="auTo"></b></p>
      <div class="au-code" id="auCells">${'<i class="glass"></i>'.repeat(6)}<input id="auCode" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-label="Код из SMS"></div>
      <p class="au-err" id="auCodeErr" role="alert"></p>
      <p class="au-timer" id="auTimer"></p>
      <button class="au-link" id="auResend" hidden>Отправить код ещё раз</button>
      <button class="au-link" data-au="toPhone">Изменить номер</button>
    </div>
  </div>
  <div class="au-step au-scroll" data-step="reg">
    <div class="au-body">
      <h1>Регистрация</h1>
      <p class="au-sub" id="auRegSub">${BYLOGIN ? 'Придумайте логин и пароль и расскажите немного о себе.' : `Расскажите немного о себе. Номер <b id="auRegPhone"></b>${SMS_CODE_ON ? ' подтверждён.' : ''}`}</p>
      ${BYLOGIN ? `<div class="au-seg au-role" role="radiogroup" aria-label="Тип аккаунта"><button type="button" data-role="patient" class="on">Пациент</button><button type="button" data-role="doctor">Врач</button><button type="button" data-role="clinic">Медцентр</button></div>` : ''}
      <form class="pi frost au-form" id="auForm" novalidate>
        ${BYLOGIN ? `<label class="pi-row pi-nick"><span>Логин</span><input name="login" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Латиница, цифры и _, от 3 до 16 символов" maxlength="16"><i class="au-nick" id="auNick" hidden></i><small class="au-nick-msg" id="auNickMsg" hidden>Этот логин уже занят</small></label>
        <label class="pi-row"><span>Пароль</span><input name="pw" type="password" autocomplete="new-password" placeholder="Латиница и цифры" maxlength="64"><span class="au-rules" id="auPwRules"><i data-r="len">8+ символов</i><i data-r="up">Заглавная буква</i><i data-r="dig">Цифра</i></span></label>
        <label class="pi-row"><span>Повторите пароль</span><input name="pw2" type="password" autocomplete="new-password" placeholder="Ещё раз" maxlength="64"></label>
        <label class="pi-row"><span>Номер телефона</span><input name="tel" type="tel" inputmode="numeric" autocomplete="tel-national" placeholder="XX XXX XXX"></label>
        <label class="pi-row" data-for="clinic"><span>Название медцентра</span><input name="clinicName" autocomplete="organization" placeholder="Как на вывеске"></label>` : ''}
        <label class="pi-row" data-for="patient doctor"><span>Фамилия</span><input name="last" autocomplete="family-name" placeholder="Только латинские буквы" required></label>
        <label class="pi-row" data-for="patient doctor"><span>Имя</span><input name="first" autocomplete="given-name" placeholder="Только латинские буквы" required></label>
        <label class="pi-row" data-for="patient doctor"><span>Отчество</span><input name="mid" autocomplete="additional-name" placeholder="Если есть, латиницей"></label>
        <div class="pi-row" data-for="patient doctor"><span>Дата рождения</span>
          <div class="au-dob"><select name="d" aria-label="День"><option value="">День</option></select><select name="m" aria-label="Месяц"><option value="">Месяц</option></select><select name="y" aria-label="Год"><option value="">Год</option></select></div></div>
        <div class="pi-row" data-for="patient"><span>Пол</span>
          <div class="au-seg"><button type="button" data-sex="Женский">Женский</button><button type="button" data-sex="Мужской">Мужской</button></div></div>
        <label class="pi-row"><span>Страна</span><select name="country"><option>Армения</option><option disabled>Другие страны скоро</option></select></label>
        <label class="pi-row"><span>Город</span><select name="city"><option value="">Выберите город</option>${CITIES.map(c => `<option value="${c}">${c}</option>`).join('')}</select></label>
        <label class="pi-row" data-for="clinic"><span>Адрес</span><input name="address" autocomplete="street-address" placeholder="Улица, дом"></label>
        <label class="pi-row" data-for="doctor"><span>Специальность</span><select name="specialty"><option value="">Выберите специальность</option></select><input name="specialtyText" placeholder="Например, терапевт" hidden></label>
        <label class="pi-row" data-for="doctor"><span>Стаж, лет</span><input name="experience" type="text" inputmode="numeric" maxlength="2" placeholder="Необязательно"></label>
        <label class="pi-row" data-for="clinic"><span>Контактное лицо</span><input name="contact" autocomplete="name" placeholder="Кто ответит на звонок"></label>
        <label class="pi-row" data-for="doctor clinic"><span>Номер лицензии</span><input name="license" autocapitalize="characters" placeholder="Если есть"></label>
        <label class="pi-row" data-for="doctor clinic"><span id="auAboutL">О себе</span><textarea name="about" rows="3" maxlength="1000" placeholder="Образование, опыт, услуги"></textarea></label>
        <label class="pi-row"><span>Email</span><input name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" placeholder="name@example.com"></label>
      </form>
      <p class="au-note" id="auProNote" hidden>Аккаунты врачей и медцентров проверяет модератор HealKap. Войти можно будет после одобрения заявки.</p>
      <div class="pi frost au-cap">
        <div class="au-cap-row"><img id="auCapImg" alt="Символы для проверки" width="220" height="76"><button type="button" class="au-cap-new" id="auCapNew" aria-label="Другая картинка"><svg viewBox="0 0 24 24"><path d="M20 11.5A8 8 0 1 0 17.6 17M20 5v6.5h-6.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
        <label class="pi-row"><span>Символы с картинки</span><input id="auCap" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="12" placeholder="Проверка, что вы не робот"></label>
      </div>
      <label class="au-agree"><input type="checkbox" id="auAgree"><i></i><span>Я согласен(на) на обработку персональных данных</span></label>
      <p class="au-err" id="auRegErr" role="alert"></p>
      <button class="au-cta" id="auReg">Зарегистрироваться</button>
      ${BYLOGIN ? '<button class="au-link" data-au="toLogin">Уже есть аккаунт? Войти</button>' : SMS_CODE_ON ? '' : '<button class="au-link" data-au="toPhone">Изменить номер</button>'}
    </div>
  </div>
  <div class="au-step" data-step="wait">
    <div class="au-body au-center">
      <span class="au-mail"><svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></g></svg></span>
      <h1>Заявка отправлена</h1>
      <p class="au-sub" id="auWaitSub"></p>
    </div>
    <div class="au-foot"><button class="au-cta" data-au="toLogin">Понятно</button></div>
  </div>
  <div class="au-step" data-step="mail">
    <div class="au-body au-center">
      <span class="au-mail" id="auMailIco"><svg><use href="#i-mail"/></svg></span>
      <h1 id="auMailTitle">Проверьте почту</h1>
      <p class="au-sub" id="auMailSub"></p>
      <a class="au-link" id="auOpenMail" href="mailto:">Открыть почту</a>
      <button class="au-link" id="auMailResend">Отправить письмо ещё раз</button>
    </div>
    <div class="au-foot"><button class="au-cta" id="auGo">Продолжить</button></div>
  </div>`;
  document.getElementById('phone').appendChild(layer);
  if (!document.getElementById('i-mail')) document.querySelector('svg defs, svg').insertAdjacentHTML('beforeend', '<symbol id="i-check" viewBox="0 0 24 24"><path d="M5 12.5l4.6 4.6L19 7.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></symbol><symbol id="i-mail" viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5.5" width="18" height="13" rx="3.2"/><path d="M4.5 8l7.5 5.5L19.5 8"/></g></symbol>');

  /* ---------- язык на экране входа (по умолчанию — язык системы телефона) ---------- */
  const LG = window.HK_LANGS || [['en', 'English', 'English']];
  const curL = LG.find(x => x[0] === (window.HK_LANG || 'en')) || LG[0];
  $('auLangName').textContent = curL[1];
  const lgBox = document.createElement('div'); lgBox.className = 'au-langs'; lgBox.hidden = true; lgBox.setAttribute('data-no-i18n', '');
  lgBox.innerHTML = '<div class="au-lg-card"><div class="tg-list">' + LG.map(([c, n, e]) => `<button class="tg-row" data-lg="${c}" type="button"><div><b>${n}</b>${e !== n ? `<small>${e}</small>` : ''}</div>${c === curL[0] ? '<svg class="tg-check" viewBox="0 0 24 24"><path d="M4.5 12.8l4.6 4.6L19.5 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' : ''}</button>`).join('') + '</div></div>';
  layer.appendChild(lgBox);
  $('auLang').addEventListener('click', () => { lgBox.hidden = false; });
  lgBox.addEventListener('click', e => {
    const b = e.target.closest('[data-lg]');
    if (!b) { lgBox.hidden = true; return; }
    if (b.dataset.lg !== curL[0]) { try { localStorage.setItem('hk_lang', b.dataset.lg); } catch (_) {} location.reload(); } else lgBox.hidden = true;
  });

  /* Кнопка «показать пароль» у каждого поля пароля. */
  const EYE = '<svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/><path class="eye-off" d="M4 4l16 16"/></g></svg>';
  layer.querySelectorAll('input[type=password]').forEach(inp => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'au-eye'; b.innerHTML = EYE; b.setAttribute('aria-label', 'Показать пароль');
    b.addEventListener('click', e => { e.preventDefault(); const show = inp.type === 'password'; inp.type = show ? 'text' : 'password'; b.classList.toggle('on', show); b.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль'); inp.focus({ preventScroll: true }); });
    inp.classList.add('has-eye'); inp.insertAdjacentElement('afterend', b); inp.parentElement.classList.add('pi-pw');
  });
  const steps = {}; layer.querySelectorAll('.au-step').forEach(s => steps[s.dataset.step] = s);
  let cur = 'phone';
  function go(n) { cur = n; Object.entries(steps).forEach(([k, el]) => el.classList.toggle('on', k === n)); const f = { phone: 'auPhone', code: 'auCode' }[n]; if (n === 'login') setTimeout(() => $('auLoginForm').elements.login.focus({ preventScroll: true }), 360); if (f) setTimeout(() => $(f).focus({ preventScroll: true }), 350); }

  /* ---------- шаг 1: телефон ---------- */
  let phone = '';
  const ph = $('auPhone');
  ph.addEventListener('input', () => {
    let d = ph.value.replace(/\D/g, ''); if (d.startsWith('374') && d.length > 8) d = d.slice(3); d = d.replace(/^0+/, '').slice(0, 8);
    ph.value = fmt(d); phone = d; $('auSend').disabled = d.length !== 8; $('auPhoneErr').textContent = '';
  });
  $('auSend').addEventListener('click', () => { if (phone.length === 8) sendCode(); });
  ph.addEventListener('keydown', e => { if (e.key === 'Enter' && phone.length === 8) sendCode(); });

  /* ---------- шаг 2: код ---------- */
  let sentAt = 0, tries = 0, tick = null, locked = false;
  function sendCode() {
    if (!SMS_CODE_ON) { const a = accts()[phone]; if (a) login(a); else openReg(); return; } // без кода из SMS: сразу вход или регистрация
    sentAt = Date.now(); tries = 0; locked = false; $('auTo').textContent = full(phone);
    $('auCode').value = ''; paint(); $('auCodeErr').textContent = ''; go('code'); startTimer();
  }
  function startTimer() {
    clearInterval(tick); $('auResend').hidden = true; $('auTimer').hidden = false;
    const upd = () => { const left = RESEND - Math.floor((Date.now() - sentAt) / 1000); if (left <= 0) { clearInterval(tick); $('auTimer').hidden = true; $('auResend').hidden = false; } else $('auTimer').textContent = 'Отправить ещё раз можно через 0:' + String(left).padStart(2, '0'); };
    upd(); tick = setInterval(upd, 500);
  }
  function paint() {
    const v = $('auCode').value, cs = $('auCells').children;
    for (let i = 0; i < 6; i++) { cs[i].textContent = v[i] || ''; cs[i].classList.toggle('act', i === Math.min(v.length, 5) && !locked); cs[i].classList.toggle('full', !!v[i]); }
  }
  $('auCode').addEventListener('input', e => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); paint(); $('auCodeErr').textContent = '';
    if (e.target.value.length === 6) setTimeout(check, 120);
  });
  function check() {
    if (locked) return;
    const v = $('auCode').value;
    if (Date.now() - sentAt > CODE_TTL * 1000) { $('auCodeErr').textContent = 'Код устарел. Запросите новый.'; return; }
    if (v === DEMO_CODE) { clearInterval(tick); const a = accts()[phone]; if (a) login(a); else openReg(); return; }
    tries++; hap('error'); $('auCells').classList.remove('shake'); void $('auCells').offsetWidth; $('auCells').classList.add('shake');
    $('auCode').value = ''; paint();
    if (tries >= MAX_TRIES) { locked = true; $('auCodeErr').textContent = 'Слишком много попыток. Запросите новый код.'; $('auResend').hidden = false; $('auTimer').hidden = true; clearInterval(tick); }
    else $('auCodeErr').textContent = 'Неверный код. Осталось попыток: ' + (MAX_TRIES - tries);
  }
  $('auResend').addEventListener('click', () => { sendCode(); toast('Код отправлен повторно'); });
  let sw0 = null;
  layer.addEventListener('touchstart', e => { e.stopPropagation(); const t = e.touches[0]; sw0 = t.clientX - layer.getBoundingClientRect().left < 44 ? { x: t.clientX, y: t.clientY } : null; }, { passive: true });
  layer.addEventListener('touchend', e => { if (!sw0) return; const t = e.changedTouches[0]; const dx = t.clientX - sw0.x, dy = Math.abs(t.clientY - sw0.y); sw0 = null; if (dx > 70 && dy < 60 && (cur === 'code' || cur === 'reg')) { clearInterval(tick); go(START); } }, { passive: true });
  layer.addEventListener('click', e => {
    const b = e.target.closest('[data-au]'); if (!b) return;
    if (b.dataset.au === 'toPhone') { clearInterval(tick); go('phone'); }
    else if (b.dataset.au === 'toReg') openReg();
    else if (b.dataset.au === 'toLogin') go('login');
  });

  /* ---------- вход по логину и паролю ---------- */
  const LF = $('auLoginForm');
  LF.elements.login.addEventListener('input', e => { const c = e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, '').slice(0, 20); if (c !== e.target.value) e.target.value = c; $('auLoginErr').textContent = ''; });
  LF.elements.pw.addEventListener('input', () => { $('auLoginErr').textContent = ''; });
  let loginBusy = false;
  async function doLogin() {
    if (loginBusy) return;
    if (window.hkPushAsk) window.hkPushAsk(); // уведомления включены по умолчанию: разрешение — прямо в момент нажатия
    const lg = LF.elements.login.value.trim(), pw = LF.elements.pw.value;
    if (!lg || !pw) { $('auLoginErr').textContent = 'Введите логин и пароль'; return; }
    loginBusy = true; $('auLoginGo').disabled = true;
    try {
      const r = await api('POST', '/app/auth/login', { login: lg, password: pw });
      if (r.status === 200 && r.json.twofa) { hap('select'); LF.elements.pw.value = ''; openTfa(r.json.ticket); return; }
      const ok = r.status === 200 && r.json.me; hap(ok ? 'success' : 'error');
      if (ok) { const a = fromMe(r.json.me); saveAcct(a); LF.reset(); login(a); }
      else if (r.status === 401) { $('auLoginErr').textContent = 'Неверный логин или пароль'; LF.elements.pw.value = ''; LF.elements.pw.focus(); }
      else if (r.json.error === 'pending_review') $('auLoginErr').textContent = 'Заявка ещё на проверке у модератора HealKap. Войти можно будет после одобрения.';
      else if (r.json.error === 'registration_rejected') $('auLoginErr').textContent = 'Заявка на регистрацию отклонена' + (r.json.note ? ': ' + r.json.note : '.');
      else $('auLoginErr').textContent = apiErr(r);
    } finally { loginBusy = false; $('auLoginGo').disabled = false; }
  }
  $('auLoginGo').addEventListener('click', doLogin);

  /* ---------- второй шаг: код из приложения-аутентификатора или резервный код ---------- */
  let tfTicket = null, tfBk = false, tfBusy = false;
  function tfPaint() {
    const v = $('auTf').value, cs = $('auTfCells').children;
    for (let i = 0; i < 6; i++) { cs[i].textContent = v[i] || ''; cs[i].classList.toggle('act', i === Math.min(v.length, 5)); cs[i].classList.toggle('full', !!v[i]); }
  }
  function tfMode(bk) {
    tfBk = bk; $('auTfCells').hidden = bk; $('auTfBkForm').hidden = !bk; $('auTfGo').hidden = !bk; $('auTfErr').textContent = '';
    $('auTfSub').textContent = bk ? 'Введите один из резервных кодов, которые вы сохранили при включении защиты. Каждый код срабатывает один раз.' : 'Введите 6-значный код из приложения-аутентификатора';
    $('auTfMode').textContent = bk ? 'Ввести код из приложения' : 'Нет доступа к приложению? Резервный код';
    setTimeout(() => (bk ? $('auTfBk') : $('auTf')).focus({ preventScroll: true }), 300);
  }
  function openTfa(ticket) { tfTicket = ticket; $('auTf').value = ''; $('auTfBk').value = ''; tfPaint(); tfMode(false); go('tfa'); }
  async function tfSend(code) {
    if (tfBusy || !tfTicket) return; tfBusy = true; $('auTfGo').disabled = true;
    try {
      const r = await api('POST', '/app/auth/login/2fa', { ticket: tfTicket, code });
      if (r.status === 200 && r.json.me) {
        hap('success'); tfTicket = null; const a = fromMe(r.json.me); saveAcct(a); LF.reset(); login(a);
        if (r.json.backupLeft != null && typeof toast === 'function') setTimeout(() => toast(r.json.backupLeft ? `Резервных кодов осталось: ${r.json.backupLeft}` : 'Резервные коды закончились. Создайте новые в «Пароль и безопасность»'), 600);
        return;
      }
      hap('error'); $('auTfCells').classList.remove('shake'); void $('auTfCells').offsetWidth; $('auTfCells').classList.add('shake');
      if (r.json.error === 'ticket_expired') { $('auTfErr').textContent = 'Время или попытки вышли. Войдите заново.'; setTimeout(() => go('login'), 1600); }
      else if (r.json.error === 'bad_code') $('auTfErr').textContent = 'Код не подходит' + (r.json.left ? ` · попыток осталось: ${r.json.left}` : '');
      else $('auTfErr').textContent = apiErr(r);
      $('auTf').value = ''; tfPaint();
    } finally { tfBusy = false; $('auTfGo').disabled = false; }
  }
  $('auTf').addEventListener('input', e => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); tfPaint(); $('auTfErr').textContent = '';
    if (e.target.value.length === 6) setTimeout(() => tfSend(e.target.value), 120);
  });
  $('auTfMode').addEventListener('click', () => tfMode(!tfBk));
  $('auTfGo').addEventListener('click', () => { const v = $('auTfBk').value.trim(); if (v.replace(/[^a-z0-9]/gi, '').length !== 8) { $('auTfErr').textContent = 'Резервный код состоит из 8 символов, например k7m2-x9pq'; return; } tfSend(v); });
  $('auTfBkForm').addEventListener('submit', e => { e.preventDefault(); $('auTfGo').click(); });
  LF.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doLogin(); } });

  /* ---------- шаг 3: регистрация ---------- */
  const F = $('auForm'); let sex = '';
  ['last', 'first', 'mid'].forEach(k => F.elements[k].addEventListener('input', e => { const c = e.target.value.replace(/[^A-Za-z '\-]/g, ''); if (c !== e.target.value) e.target.value = c; }));
  (function fillDob() {
    const d = F.elements.d, m = F.elements.m, y = F.elements.y;
    for (let i = 1; i <= 31; i++) d.insertAdjacentHTML('beforeend', `<option value="${i}">${i}</option>`);
    months().forEach((n, i) => m.insertAdjacentHTML('beforeend', `<option value="${i + 1}">${n}</option>`));
    for (let i = new Date().getFullYear() - 14; i >= 1920; i--) y.insertAdjacentHTML('beforeend', `<option>${i}</option>`);
  })();
  F.querySelectorAll('[data-sex]').forEach(b => b.addEventListener('click', () => { sex = b.dataset.sex; F.querySelectorAll('[data-sex]').forEach(x => x.classList.toggle('on', x === b)); }));
  /* Тип аккаунта: пациент входит сразу, врач и медцентр — после проверки модератором. */
  let role = 'patient', specsLoaded = false;
  async function loadSpecs() {
    if (specsLoaded) return; specsLoaded = true;
    const r = await api('GET', '/public/catalog'), L = lang(), list = (r.json.specialties || []).map(x => (x.names && (x.names[L] || x.names.ru || Object.values(x.names)[0])) || x.slug).filter(Boolean);
    const sel = F.elements.specialty, txt = F.elements.specialtyText;
    if (!list.length) { sel.hidden = true; txt.hidden = false; return; }
    list.forEach(n => { const o = document.createElement('option'); o.value = o.textContent = n; sel.append(o); });
  }
  function setRole(r) {
    role = r;
    layer.querySelectorAll('[data-role]').forEach(b => b.classList.toggle('on', b.dataset.role === r));
    F.querySelectorAll('[data-for]').forEach(el => { el.hidden = !el.dataset.for.split(' ').includes(r); });
    if (F.elements.tel) F.elements.tel.placeholder = r === 'patient' ? 'Необязательно' : 'Для связи с модератором';
    $('auAboutL').textContent = r === 'clinic' ? 'О медцентре' : 'О себе';
    $('auProNote').hidden = r === 'patient';
    $('auReg').textContent = r === 'patient' ? 'Зарегистрироваться' : 'Отправить заявку';
    $('auRegErr').textContent = '';
    if (r === 'doctor') loadSpecs();
  }
  layer.querySelectorAll('[data-role]').forEach(b => b.addEventListener('click', () => setRole(b.dataset.role)));
  setRole('patient');
  // Капча: каждая картинка действует на одну попытку, поэтому после любой отправки берётся новая.
  let capId = null;
  async function newCaptcha() {
    capId = null; $('auCap').value = ''; $('auCapImg').removeAttribute('src');
    const r = await api('GET', '/app/auth/captcha');
    if (r.status === 200 && r.json.id) { capId = r.json.id; $('auCapImg').src = r.json.image; }
  }
  $('auCapNew').addEventListener('click', newCaptcha);
  $('auCap').addEventListener('input', e => { const c = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); if (c !== e.target.value) e.target.value = c; });
  function openReg() { if ($('auRegPhone')) $('auRegPhone').textContent = full(phone); $('auRegErr').textContent = ''; steps.reg.scrollTop = 0; newCaptcha(); go('reg'); }
  function regErr(t, el) { $('auRegErr').textContent = t; if (t) hap('error'); if (el) el.focus && el.focus(); }
  F.elements.login && F.elements.login.addEventListener('input', e => { const c = e.target.value.replace(/[^A-Za-z0-9_]/g, '').slice(0, 16); if (c !== e.target.value) e.target.value = c; checkNick(); });
  /* Свободен ли логин: зелёная галочка — свободен, красный знак — занят. Проверка через 0,4 с после последней буквы. */
  const NICK_OK = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M7.5 12.3l3 3 6-6.3" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const NICK_BAD = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M8.6 8.6l6.8 6.8M15.4 8.6l-6.8 6.8" fill="none" stroke="#fff" stroke-width="2.3" stroke-linecap="round"/></svg>';
  let nickT = 0, nickSeq = 0, nickTaken = false;
  function nickState(st) {
    const i = $('auNick'); if (!i) return;
    nickTaken = st === 'taken';
    i.hidden = !st; i.className = 'au-nick ' + (st || ''); i.innerHTML = st === 'free' ? NICK_OK : st === 'taken' ? NICK_BAD : '';
    i.setAttribute('aria-label', st === 'free' ? 'Логин свободен' : st === 'taken' ? 'Логин занят' : '');
    $('auNickMsg').hidden = !nickTaken;
    F.elements.login.classList.toggle('has-eye', !!st);
  }
  function checkNick() {
    clearTimeout(nickT); const seq = ++nickSeq, lg = F.elements.login.value;
    nickState(null);
    if (!LOGIN_RE.test(lg)) return;
    nickT = setTimeout(async () => {
      const r = await api('GET', '/app/auth/login-available?login=' + encodeURIComponent(lg));
      if (seq !== nickSeq || r.status !== 200) return;   // пока ждали ответа, логин уже изменили
      nickState(r.json.available ? 'free' : 'taken'); $('auNickMsg').textContent = r.json.reason === 'reserved' ? 'Это служебное слово, выберите другой логин' : 'Этот логин уже занят';
    }, 400);
  }
  // Пароль: лишние символы не вводятся, подсказки под полем загораются по мере выполнения правил.
  if (F.elements.pw) {
    ['pw', 'pw2'].forEach(k => F.elements[k].addEventListener('input', e => { const c = e.target.value.replace(/[^A-Za-z0-9]/g, ''); if (c !== e.target.value) { e.target.value = c; regErr('В пароле можно только латинские буквы и цифры'); } }));
    const paintRules = () => { const v = F.elements.pw.value; PW_RULES.forEach(([k, ok]) => $('auPwRules').querySelector(`[data-r=${k}]`).classList.toggle('ok', ok(v))); };
    F.elements.pw.addEventListener('input', paintRules); paintRules();
  }
  let regBusy = false;
  $('auReg').addEventListener('click', async () => {
    if (regBusy) return;
    const v = k => F.elements[k].value.trim();
    let tel = '';
    if (BYLOGIN) {
      if (!LOGIN_RE.test(v('login'))) return regErr('Логин: от 3 до 16 символов: латинские буквы, цифры и _', F.elements.login);
      if (nickTaken) return regErr('Этот логин уже занят', F.elements.login);
      if (pwProblem(F.elements.pw.value)) return regErr(pwProblem(F.elements.pw.value), F.elements.pw);
      if (F.elements.pw.value !== F.elements.pw2.value) return regErr('Пароли не совпадают', F.elements.pw2);
      tel = v('tel').replace(/\D/g, ''); if (tel.startsWith('374') && tel.length > 8) tel = tel.slice(3); tel = tel.replace(/^0+/, '');
      if (!tel) return regErr('Укажите номер телефона', F.elements.tel);
      if (tel.length !== 8) return regErr('Проверьте номер телефона', F.elements.tel);
      phone = '@' + v('login');
    }
    if (role === 'clinic') {
      if (v('clinicName').length < 2) return regErr('Укажите название медцентра', F.elements.clinicName);
      if (/[<>{}\[\]\\]/.test(v('clinicName'))) return regErr('Название: без символов < > { } [ ] \\', F.elements.clinicName);
    } else {
      if (v('last').length < 2) return regErr('Укажите фамилию', F.elements.last);
      if (v('first').length < 2) return regErr('Укажите имя', F.elements.first);
      for (const k of ['last', 'first', 'mid']) if (v(k) && !NAME_RE.test(v(k))) return regErr('ФИО: только латинские буквы, без цифр и символов', F.elements[k]);
    }
    const d = +v('d'), m = +v('m'), y = +v('y');
    const dt = new Date(y, m - 1, d);
    if (role === 'patient') {
      if (!d || !m || !y || dt.getDate() !== d || dt.getMonth() !== m - 1 || dt > new Date()) return regErr('Проверьте дату рождения');
      if (!ageOk(dt)) return regErr('Регистрация доступна с 14 лет');
      if (!sex) return regErr('Выберите пол');
    }
    if (role === 'doctor') {
      // Врач регистрируется только с 18 лет. Дату рождения потом изменить нельзя.
      if (!d || !m || !y || dt.getDate() !== d || dt.getMonth() !== m - 1 || dt > new Date()) return regErr('Укажите дату рождения');
      const lim = new Date(); lim.setFullYear(lim.getFullYear() - 18);
      if (dt > lim) return regErr('Врач может зарегистрироваться только с 18 лет');
    }
    const spec = F.elements.specialty.hidden ? v('specialtyText') : v('specialty'), exp = v('experience');
    if (role === 'doctor') {
      if (!spec) return regErr('Укажите специальность', F.elements.specialty.hidden ? F.elements.specialtyText : F.elements.specialty);
      if (exp && !/^\d{1,2}$/.test(exp)) return regErr('Стаж: число лет', F.elements.experience);
    }
    if (role === 'clinic' && v('address').length < 3) return regErr('Укажите адрес медцентра', F.elements.address);
    if (!v('city')) return regErr('Выберите город', F.elements.city);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v('email'))) return regErr('Укажите корректный email', F.elements.email);
    if (!BYLOGIN && emailTaken(v('email'), phone)) return regErr('Этот email уже зарегистрирован. Войдите по номеру телефона, привязанному к нему.', F.elements.email);
    if (!BYLOGIN && accts()[phone]) return regErr('На этот номер уже зарегистрирован аккаунт');
    if (!$('auAgree').checked) return regErr('Нужно согласие на обработку персональных данных');
    if (BYLOGIN && !$('auCap').value.trim()) return regErr('Введите символы с картинки', $('auCap'));
    const a = { phone, last: v('last'), first: v('first'), mid: v('mid'), birth: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, sex, country: 'Армения', city: v('city'), email: v('email'), emailOk: false, token: Math.random().toString(36).slice(2) + Date.now().toString(36), photo: null };
    if (BYLOGIN) {
      if (window.hkPushAsk) window.hkPushAsk(); // новому аккаунту уведомления и виброотклик включены сразу
      try { localStorage.setItem('hk_haptics', '1'); } catch (_) {}
      regBusy = true; $('auReg').disabled = true; let r;
      const body = { role, login: v('login'), password: F.elements.pw.value, city: a.city, email: a.email, phone: tel ? '+374' + tel : '', captchaId: capId || undefined, captchaAnswer: $('auCap').value.trim() || undefined };
      if (role === 'patient') Object.assign(body, { last: a.last, first: a.first, mid: a.mid, birth: a.birth, sex });
      else if (role === 'doctor') Object.assign(body, { last: a.last, first: a.first, mid: a.mid, birth: a.birth, specialty: spec, ...(exp ? { experience: +exp } : {}), license: v('license'), about: v('about') });
      else Object.assign(body, { clinicName: v('clinicName'), address: v('address'), contact: v('contact'), license: v('license'), about: v('about') });
      try { r = await api('POST', '/app/auth/register', body); }
      finally { regBusy = false; $('auReg').disabled = false; }
      if (r.status === 200 && r.json.pending) {
        F.elements.pw.value = F.elements.pw2.value = ''; newCaptcha();
        $('auWaitSub').textContent = (role === 'clinic' ? 'Заявка медцентра' : 'Заявка врача') + ' передана модератору HealKap. После проверки вы сможете войти с логином «' + body.login + '» и своим паролем. Модератор может позвонить по указанному номеру.';
        hap('success'); go('wait'); return;
      }
      if (r.status !== 200 || !r.json.me) {
        const e = r.json.error;
        newCaptcha();
        if (e === 'captcha_failed' || e === 'captcha_required') return regErr('Неверные символы с картинки. Введите символы с новой картинки', $('auCap'));
        if (e === 'login_reserved') { nickState('taken'); return regErr('Это служебное слово, выберите другой логин', F.elements.login); }
        if (e === 'login_taken') { nickState('taken'); return regErr('Этот логин уже занят', F.elements.login); }
        if (e === 'email_taken') return regErr('Этот email уже зарегистрирован', F.elements.email);
        if (e === 'phone_taken') return regErr('Этот номер телефона уже зарегистрирован', F.elements.tel);
        if (e === 'bad_birth') return regErr('Проверьте дату рождения');
        if (e === 'bad_birth_doctor') return regErr('Врач может зарегистрироваться только с 18 лет');
        if (e === 'registration_disabled') return regErr('Регистрация временно закрыта');
        if (r.status === 400) return regErr('Проверьте данные анкеты');
        return regErr(apiErr(r));
      }
      F.elements.pw.value = F.elements.pw2.value = '';
      hap('success'); const s2 = fromMe(r.json.me, { email: a.email, tel }); saveAcct(s2); pending = s2; login(s2, true); toast('Добро пожаловать в HealKap'); return;
    }
    if (!EMAIL_CONFIRM_ON) { a.emailOk = true; delete a.token; saveAcct(a); pending = a; login(a, true); toast('Добро пожаловать в HealKap'); return; } // без письма: email считается подтверждённым
    saveAcct(a); pending = a; showMail(a);
  });

  /* ---------- шаг 4: подтверждение email ---------- */
  let pending = null, mailAt = 0, mailTick = null;
  function showMail(a) {
    $('auMailTitle').textContent = a.emailOk ? 'Email подтверждён' : 'Проверьте почту';
    $('auMailSub').innerHTML = a.emailOk ? 'Адрес <b>' + esc(a.email) + '</b> подтверждён. Можно пользоваться HealKap.' : 'Мы отправили ссылку для подтверждения на <b>' + esc(a.email) + '</b>. Перейдите по ней, и адрес подтвердится автоматически.';
    $('auOpenMail').hidden = $('auMailResend').hidden = a.emailOk;
    $('auMailIco').classList.toggle('ok', !!a.emailOk);
    $('auMailIco').innerHTML = a.emailOk ? '<svg><use href="#i-check"/></svg>' : '<svg><use href="#i-mail"/></svg>';
    $('auGo').textContent = a.emailOk ? 'Начать' : 'Продолжить';
    $('auOpenMail').href = 'mailto:' + a.email;
    if (!a.emailOk && !mailAt) mailAt = Date.now(), resendTimer();
    go('mail');
  }
  function resendTimer() {
    clearInterval(mailTick); const b = $('auMailResend'); b.disabled = true;
    const upd = () => { const left = RESEND - Math.floor((Date.now() - mailAt) / 1000); if (left <= 0) { clearInterval(mailTick); b.disabled = false; b.textContent = 'Отправить письмо ещё раз'; } else b.textContent = 'Отправить ещё раз через 0:' + String(left).padStart(2, '0'); };
    upd(); mailTick = setInterval(upd, 500);
  }
  $('auMailResend').addEventListener('click', () => { mailAt = Date.now(); resendTimer(); toast('Письмо отправлено повторно'); });
  function confirmEmail(token) {
    const all = accts(); const a = Object.values(all).find(x => x.token && x.token === token); if (!a) return false;
    a.emailOk = true; delete a.token; saveAcct(a); if (pending && pending.phone === a.phone) pending = a; return a;
  }
  $('auGo').addEventListener('click', () => { if (pending) login(accts()[pending.phone] || pending, true); });


  /* ---------- Face ID (WebAuthn, платформенный аутентификатор) ---------- */
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const rnd = n => crypto.getRandomValues(new Uint8Array(n));
  const FID = { supported: !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext) };
  FID.enabled = () => { const f = LS.get('hk_fid'); return !!(f && f.id && accts()[f.phone]); };
  FID.disable = () => { try { localStorage.removeItem('hk_fid'); } catch (_) {} syncFace(); };
  FID.enable = async () => {
    const ph = LS.get('hk_session'); if (!FID.supported || !ph) return false;
    try {
      const ok = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); if (!ok) { FID.supported = false; return false; }
      const c = await navigator.credentials.create({ publicKey: { challenge: rnd(32), rp: { name: 'HealKap', id: location.hostname }, user: { id: new TextEncoder().encode(ph), name: String(ph).startsWith('@') ? String(ph).slice(1) : '+374' + ph, displayName: 'HealKap' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'preferred' }, timeout: 60000 } });
      LS.set('hk_fid', { phone: ph, id: b64(c.rawId) }); syncFace(); return true;
    } catch (_) { return false; }
  };
  FID.verify = async () => {
    const f = LS.get('hk_fid'); if (!f) return null;
    try {
      await navigator.credentials.get({ publicKey: { challenge: rnd(32), rpId: location.hostname, allowCredentials: [{ type: 'public-key', id: unb64(f.id), transports: ['internal'] }], userVerification: 'required', timeout: 60000 } });
      return accts()[f.phone] || null;
    } catch (_) { return null; }
  };
  window.hkFace = FID;
  function syncFace() {}

  /* ---------- блокировка при запуске: Face ID и код-пароль (6 цифр) ---------- */
  const sha = async str => { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)); return b64(b); };
  const lk = document.createElement('section'); lk.className = 'au lk'; lk.id = 'lockScr'; lk.hidden = true;
  lk.innerHTML = `<div class="lk-body">
    <img class="lk-logo" src="assets/icons/login-logo.png" alt="HealKap">
    <h1 id="lkTitle">Введите код-пароль</h1>
    <p class="au-sub" id="lkSub"></p>
    <div class="lk-dots" id="lkDots"><i></i><i></i><i></i><i></i><i></i><i></i></div>
    <p class="au-err" id="lkErr" role="alert"></p>
    <div class="lk-pad" id="lkPad">${[1,2,3,4,5,6,7,8,9].map(n => `<button type="button" class="lk-key glass" data-k="${n}">${n}</button>`).join('')}
      <button type="button" class="lk-key lk-fid" id="lkFace" aria-label="Face ID"><svg viewBox="0 0 24 24"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 10v1.5M15 10v1.5M12 10v3.5h-1M9 16c1.7 1.3 4.3 1.3 6 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      <button type="button" class="lk-key glass" data-k="0">0</button>
      <button type="button" class="lk-key lk-del" id="lkDel" aria-label="Удалить"><svg viewBox="0 0 24 24"><path d="M9 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-6-6 6-6zM12 10l4 4M16 10l-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    </div>
    <button class="au-link" id="lkForgot" type="button">Забыли код?</button>
    <button class="au-link" id="lkCancel" type="button" hidden>Отмена</button>
  </div>`;
  document.getElementById('phone').appendChild(lk);
  const LOCK = { mode: 'unlock', val: '', first: '', tries: 0, until: 0, done: null, hiddenAt: 0 };
  LOCK.has = () => !!LS.get('hk_lock');
  LOCK.on = () => !!(LS.get('hk_session') && (LOCK.has() || FID.enabled()));
  const dots = () => lk.querySelectorAll('#lkDots i').forEach((d, i) => d.classList.toggle('on', i < LOCK.val.length));
  const setTxt = (t, sub) => { $('lkTitle').textContent = t; $('lkSub').textContent = sub || ''; $('lkErr').textContent = ''; };
  LOCK.hide = () => { lk.classList.remove('open'); setTimeout(() => { lk.hidden = true; }, 300); };
  LOCK.show = (mode, done) => {
    LOCK.mode = mode; LOCK.val = ''; LOCK.first = ''; LOCK.done = done || null; dots();
    const unl = mode === 'unlock', ask = mode === 'confirm';
    setTxt(unl || ask ? 'Введите код-пароль' : 'Придумайте код-пароль', unl || ask ? '' : '6 цифр. Он будет запрашиваться при запуске приложения.');
    $('lkForgot').hidden = !unl; $('lkCancel').hidden = unl;
    $('lkFace').style.visibility = unl && FID.enabled() ? 'visible' : 'hidden';
    lk.hidden = false; requestAnimationFrame(() => lk.classList.add('open'));
    if (unl && FID.enabled() && FID.supported) setTimeout(tryFace, 450);
  };
  async function tryFace() { if (lk.hidden || LOCK.mode !== 'unlock') return; const a = await FID.verify(); if (a) LOCK.hide(); }
  const bad = async t => { $('lkErr').textContent = t; const d = $('lkDots'); d.classList.remove('shake'); void d.offsetWidth; d.classList.add('shake'); LOCK.val = ''; dots(); };
  async function submit() {
    const v = LOCK.val;
    if (LOCK.mode === 'unlock' || LOCK.mode === 'confirm') {
      if (Date.now() < LOCK.until) return bad('Слишком много попыток. Подождите ' + Math.ceil((LOCK.until - Date.now()) / 1000) + ' с');
      const o = LS.get('hk_lock'); const ok = o && (await sha(o.salt + v)) === o.hash;
      if (ok) { LOCK.tries = 0; const d = LOCK.done; LOCK.hide(); d && d(); return; }
      if (++LOCK.tries >= 5) { LOCK.tries = 0; LOCK.until = Date.now() + 30000; return bad('Слишком много попыток. Подождите 30 с'); }
      return bad('Неверный код-пароль');
    }
    if (LOCK.mode === 'set1') { LOCK.first = v; LOCK.val = ''; LOCK.mode = 'set2'; dots(); setTxt('Повторите код-пароль', ''); return; }
    if (LOCK.mode === 'set2') {
      if (v !== LOCK.first) { LOCK.mode = 'set1'; LOCK.first = ''; setTxt('Придумайте код-пароль', ''); return bad('Коды не совпали. Попробуйте ещё раз'); }
      const salt = b64(rnd(12)); LS.set('hk_lock', { salt, hash: await sha(salt + v) });
      const d = LOCK.done; LOCK.hide(); d && d();
    }
  }
  lk.addEventListener('click', e => {
    const k = e.target.closest('[data-k]');
    if (k && LOCK.val.length < 6) { LOCK.val += k.dataset.k; dots(); if (LOCK.val.length === 6) setTimeout(submit, 120); return; }
    if (e.target.closest('#lkDel')) { LOCK.val = LOCK.val.slice(0, -1); dots(); }
    if (e.target.closest('#lkFace') && LOCK.mode === 'unlock') tryFace();
    if (e.target.closest('#lkForgot') && confirm('Выйти из аккаунта? Войти можно будет заново по номеру телефона.')) window.hkLogout();
    if (e.target.closest('#lkCancel')) { LOCK.hide(); LOCK.done = null; window.dispatchEvent(new Event('hk-lock-cancel')); }
  });
  lk.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
  lk.addEventListener('touchend', e => e.stopPropagation(), { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) LOCK.hiddenAt = Date.now();
    else if (LOCK.hiddenAt && Date.now() - LOCK.hiddenAt > 60000 && LOCK.on() && lk.hidden && layer.hidden) LOCK.show('unlock');
  });
  window.hkLock = { has: LOCK.has, set: done => LOCK.show('set1', done), remove: done => LOCK.show('confirm', () => { try { localStorage.removeItem('hk_lock'); } catch (_) {} FID.disable(); done && done(); }) };

  /* ---------- вход / выход ---------- */
  function login(a, fresh) {
    LS.set('hk_session', a.phone); if (window.HK_AUTO_EN && !localStorage.getItem('hk_lang')) { location.reload(); return; } applyAcct(a); mailAt = 0;
    layer.classList.remove('open'); setTimeout(() => { layer.hidden = true; }, 350);
    if (window.show) show('feed');
    if (window.loadHK) window.loadHK(); // сообщения и посты от HealKap для этого аккаунта
    if (window.loadDirectory) window.loadDirectory(true); // врачи и медцентры для поиска
    if (window.hkPushSync) window.hkPushSync(); // уведомления уже разрешены — привязать устройство к этому аккаунту
    if (!a.emailOk && EMAIL_CONFIRM_ON) setTimeout(() => toast('Подтвердите email: письмо со ссылкой отправлено'), 500);
    else if (!fresh) setTimeout(() => toast('С возвращением, ' + (a.first || '')), 500);
  }
  function open() {
    layer.hidden = false; $('auPhone').value = ''; phone = ''; $('auSend').disabled = true; pending = null; mailAt = 0;
    LF.reset(); $('auLoginErr').textContent = '';
    go(START); requestAnimationFrame(() => layer.classList.add('open'));
  }
  window.hkLogout = () => { const cur0 = accts()[LS.get('hk_session')]; if (cur0 && cur0.server) (window.hkPushOff ? window.hkPushOff() : Promise.resolve()).finally(() => api('POST', '/app/auth/logout')); /* сначала отвязать уведомления этого устройства, пока вход ещё действует */ saveFromPatient(); try { ['hk_session', 'hk_fid', 'hk_lock'].forEach(k => localStorage.removeItem(k)); } catch (_) {} LOCK.hide(); open(); };
  document.addEventListener('submit', e => { if (e.target.id === 'piForm') setTimeout(saveFromPatient, 0); });

  /* ---------- ссылка подтверждения из письма ---------- */
  const q = new URLSearchParams(location.search), tok = q.get('verify');
  if (tok) { const a = confirmEmail(tok); history.replaceState(null, '', location.pathname); if (a) { LS.set('hk_session', a.phone); setTimeout(() => toast('Email подтверждён'), 600); } }

  /* ---------- старт ---------- */
  const sess = LS.get('hk_session'), a0 = sess && accts()[sess];
  if (a0) { applyAcct(a0); if (LOCK.on()) LOCK.show('unlock'); } else { LS.set('hk_session', null); open(); }
  // Аккаунт с сервера: проверяем сеанс. Сеанс закрыт (выход на другом устройстве, блокировка) — на экран входа;
  // нет связи — работаем с сохранённой копией. Заодно обновляем профиль данными сервера.
  if (a0 && a0.server) api('GET', '/app/me').then((r) => {
    if (r.status === 401 || r.status === 403) { try { ['hk_session', 'hk_fid', 'hk_lock'].forEach(k => localStorage.removeItem(k)); } catch (_) {} LOCK.hide(); open(); }
    else if (r.status === 200 && r.json.login) {
      const a = fromMe(r.json); moveSession(a); saveAcct(a); applyAcct(a);
    }
  });
  // Прежний демо-аккаунт по логину без сервера (создан до подключения) — войти заново через сервер.
  else if (a0 && BYLOGIN && String(sess).startsWith('@')) { try { localStorage.removeItem('hk_session'); } catch (_) {} open(); }
  // Данные с сервера заново (после одобрения изменений модератором или правки администрацией): имя, город, фото.
  window.hkRefreshMe = async () => {
    const s = LS.get('hk_session'), a1 = s && accts()[s]; if (!a1 || !a1.server) return;
    const r = await api('GET', '/app/me');
    if (r.status === 200 && r.json.login) { const a = fromMe(r.json); moveSession(a); saveAcct(a); applyAcct(a); }
  };
})();
