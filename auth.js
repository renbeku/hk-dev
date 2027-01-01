/* HealKap — вход по логину и паролю, второй шаг (2FA), регистрация, Face ID и код пароль. Аккаунты — на сервере. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const LS = { get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (_) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} } };
  /* Копия профиля на устройстве хранится под ключом '@логин' (hk_accts, hk_session): без пароля, почты, телефона и даты рождения. */
  const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9_]{2,15}$/, PW_MIN = 8;
  // Коды стран для телефона (phonecc.js): названия стран — на языке интерфейса, Армения первой и по умолчанию.
  const PH = window.HK_PHONE;
  // Пароль: от 8 символов, латинские буквы, цифры и знаки (без пробела), обязательно хотя бы одна цифра и одна заглавная буква.
  const PW_RULES = [['len', v => v.length >= PW_MIN], ['up', v => /[A-Z]/.test(v)], ['dig', v => /[0-9]/.test(v)]];
  const pwProblem = v => v.length < PW_MIN ? 'Пароль: не короче 8 символов' : /[^!-~]/.test(v) ? 'Пароль: только латинские буквы, цифры и знаки, без пробелов' : !/[A-Z]/.test(v) ? 'Пароль: нужна хотя бы одна заглавная латинская буква' : !/[0-9]/.test(v) ? 'Пароль: нужна хотя бы одна цифра' : '';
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
    : r.json.error === 'login_locked' ? 'Слишком много неверных кодов. Попробуйте через 15 минут.'
    : r.status === 429 ? 'Слишком много попыток. Подождите минуту и попробуйте снова.'
    : r.status === 503 ? (r.json.message || 'Сервис временно недоступен. Попробуйте позже.')
    : r.json.error === 'account_blocked' ? 'Аккаунт заблокирован. Обратитесь в поддержку.'
    : 'Не получилось. Попробуйте ещё раз.';
  // Профиль с сервера → локальная копия аккаунта (email и телефон сервер не возвращает: они у него зашифрованы).
  const fromMe = (me, extra = {}) => {
    const key = '@' + me.login, old = accts()[key] || {}, w = String(me.name || '').trim().split(/\s+/);
    return { ...old, ...extra, role: me.role || old.role || 'patient', phone: key, last: w[0] || '', first: w[1] || '', mid: w.slice(2).join(' '), birth: me.birth || old.birth || '', sex: me.sex || old.sex || '', country: 'Армения', city: me.city || old.city || '', emailOk: true, server: true, uid: me.id || old.uid || null, photo: me.photo || null, access: me.access || null, phoneMask: me.phoneMask || null, emailMask: me.emailMask || null };
  };
  // Своё фото — на сервер (только для входа через сервер). blob — файл фото: запрос к адресу data: запрещён правилами сайта (CSP connect-src). Возвращает 'pending' (ушло на проверку), адрес фото или null.
  window.hkUploadAvatar = async blob => {
    const a = accts()[LS.get('hk_session')]; if (!blob || !a || !a.server) return null;
    try {
      const r = await fetch('/api/app/me/avatar', { method: 'POST', credentials: 'same-origin', headers: { 'x-hk-csrf': '1', 'content-type': 'application/octet-stream' }, body: blob });
      if (!r.ok) return null; const j = await r.json(); return j.pending ? 'pending' : j.url;
    } catch (_) { return null; }
  };
  // Логин сменили (одобрена заявка или правка администрацией): копия профиля и сеанс переезжают под новый логин.
  const moveSession = a => {
    const cur = LS.get('hk_session'); if (!cur || cur === a.phone) return;
    const all = LS.get('hk_accts', {}); if (all[cur] && String(cur).startsWith('@')) { delete all[cur]; LS.set('hk_accts', all); LS.set('hk_session', own = a.phone); }
  };
  const telOf = a => String(a.phone).startsWith('@') ? (a.tel ? full(a.tel) : '') : full(a.phone);
  const CITIES = ['Yerevan', 'Gyumri', 'Vanadzor', 'Vagharshapat', 'Abovyan', 'Kapan', 'Hrazdan', 'Armavir', 'Gavar', 'Artik', 'Charentsavan', 'Sevan', 'Masis', 'Artashat', 'Ijevan', 'Goris', 'Ashtarak', 'Dilijan', 'Jermuk'];   // латиницей, как в clinic/words-dict.mjs
  const NAME_RE = /^[A-Za-z]+(?:[ '\-][A-Za-z]+)*$/;
  const ageOk = dt => { const lim = new Date(); lim.setFullYear(lim.getFullYear() - 16); return dt <= lim; };
  // Личные данные (почта, телефон, дата рождения) на устройство не пишем: они только в памяти до перезапуска,
  // дату рождения сервер отдаёт в /app/me, почту и телефон показываем маской. В hk_accts — имя, город, роль, фото.
  const PRIV = ['email', 'tel', 'birth', 'access'], MEM = {};
  const accts = () => { const all = LS.get('hk_accts', {}); for (const k in MEM) if (all[k]) Object.assign(all[k], MEM[k]); return all; };
  const saveAcct = a => {
    const all = LS.get('hk_accts', {}), pub = { ...a }, m = MEM[a.phone] = { ...(MEM[a.phone] || {}) };
    PRIV.forEach(k => { if (k in pub) { m[k] = pub[k]; delete pub[k]; } });
    all[a.phone] = pub; LS.set('hk_accts', all);
  };
  // Копии, сохранённые прежними версиями: без личных данных; аккаунты, созданные на устройстве без сервера, — удаляем.
  { const all = LS.get('hk_accts', {}); let dirty = false;
    for (const k in all) { if (!all[k] || !all[k].server) { delete all[k]; dirty = true; continue; } PRIV.forEach(f => { if (f in all[k]) { delete all[k][f]; dirty = true; } }); }
    if (dirty) LS.set('hk_accts', all); }
  const fmt = d => d.slice(0, 2) + (d.length > 2 ? ' ' + d.slice(2, 5) : '') + (d.length > 5 ? ' ' + d.slice(5, 8) : '');
  // Номер: старые копии хранили 8 цифр без кода (Армения), новые — международный вид «+код номер».
  const full = d => String(d).startsWith('+') ? PH.pretty(d) : '+374 ' + fmt(d);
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
    if ('access' in a) window.dispatchEvent(new CustomEvent('hk-access', { detail: { uid: a.uid || null, access: a.access } }));   // режим чтения (readonly.js)
  }
  function saveFromPatient() {
    const ph = LS.get('hk_session'); if (!ph) return;
    const a = accts()[ph]; if (!a) return; const P = window.PATIENT, w = P.name.trim().split(/\s+/);
    Object.assign(a, { last: w[0] || '', first: w[1] || '', mid: w.slice(2).join(' '), birth: P.birth, sex: P.sex, email: P.email, city: P.city, photo: P.photo && P.photo.startsWith('blob:') ? null : P.photo });
    if (String(a.phone).startsWith('@')) { const t = String(P.phone || '').replace(/\D/g, ''); a.tel = t.length >= 8 ? (String(P.phone).trim().startsWith('+') ? '+' + t : t.slice(-8)) : ''; }
    saveAcct(a);
  }

  /* ---------- разметка ---------- */
  const layer = document.createElement('section');
  layer.className = 'au'; layer.id = 'auth'; layer.hidden = true;
  const LANGBTN = '<button class="au-lang glass" data-lang type="button" aria-label="Language"><svg><use href="#i-globe"/></svg><span class="au-lang-n" data-no-i18n></span></button>';
  const BACK = '<button class="au-back round glass" type="button" data-au="home" aria-label="Назад"><svg><use href="#i-back"/></svg></button>';
  const ic = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const FACE = '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9 9v1.500M15 9v1.500M12 9v3.500h-1M9 15.200c1.800 1.500 4.200 1.500 6 0"/>';
  // Первый экран: пациент или врач. Дальше адрес /me или /dr, по нему открывается вход и регистрация для этой роли.
  const TILES = [
    ['patient', 'Пациент', 'Записаться к врачу', '<circle cx="12" cy="8" r="3.8"/><path d="M4.8 20c.6-3.9 3.500-6 7.200-6s6.600 2.100 7.200 6"/>'],
    ['doctor', 'Врач', 'Принимать пациентов', '<path d="M6 3.500H4.800v5a4.700 4.700 0 0 0 9.400 0v-5H13"/><path d="M9.500 13.200v2.300a4.700 4.700 0 0 0 9.400 0v-2"/><circle cx="18.900" cy="11.300" r="2.200"/>'],
  ];
  layer.innerHTML = `
  <div class="au-step wl" data-step="welcome">
    <div class="wl-top">
      <img class="wl-logo" src="assets/icons/logo.svg" alt="HealKap">
      ${LANGBTN}
      <button class="wl-more glass" type="button" id="wlMore" aria-label="Меню" aria-haspopup="true" aria-expanded="false" aria-controls="wlMenu"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/></svg></button>
      <div class="wl-menu" id="wlMenu" hidden>
        <a href="/clinic/">${ic('<path d="M5 20.500V6.500A2 2 0 0 1 7 4.500h10a2 2 0 0 1 2 2v14M3 20.500h18"/><path d="M12 8v5M9.500 10.500h5M10 20.500v-3.500h4v3.500"/>')}<span><b>Вход для медцентров</b><small>Также для аптек и лабораторий</small></span></a>
        <button type="button" data-legal="terms"><b>Условия использования</b></button>
        <button type="button" data-legal="privacy"><b>Политика конфиденциальности</b></button>
      </div>
    </div>
    <div class="wl-mid"><div class="hb" aria-hidden="true"><img class="hb-low" src="assets/icons/heart-live.webp" alt=""><img class="hb-top" src="assets/icons/heart-live.webp" alt=""><div class="hb-line"><i></i><i></i><i></i><i></i></div></div></div>
    <div class="wl-low">
      <h1>Добро пожаловать</h1>
      <p class="au-sub">Выберите, как вы войдёте</p>
      <div class="wl-tiles">${TILES.map(([r, t, d, i]) => `<button class="pi frost wl-tile" type="button" data-as="${r}"><i>${ic(i)}</i><b>${t}</b><small>${d}</small></button>`).join('')}</div>
    </div>
  </div>
  <div class="au-step au-scroll" data-step="mail">
    ${BACK}${LANGBTN}
    <div class="au-body">
      <img class="au-logo" src="assets/icons/logo.svg" alt="HealKap">
      <h1 id="auMailH">Вход</h1>
      <p class="au-sub">Пришлём код на почту. Если аккаунта ещё нет, поможем его создать.</p>
      <form class="pi frost au-form" id="auMailForm" novalidate>
        <label class="pi-row"><span>Почта или логин</span><input name="id" inputmode="email" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="120" placeholder="name@example.com"></label>
      </form>
      <div class="pi frost au-cap" id="auMCapBox" hidden>
        <div class="au-cap-row"><img id="auMCapImg" alt="Символы для проверки" width="220" height="76"><button type="button" class="au-cap-new" id="auMCapNew" aria-label="Другая картинка"><svg viewBox="0 0 24 24"><path d="M20 11.5A8 8 0 1 0 17.6 17M20 5v6.5h-6.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
        <label class="pi-row"><span>Символы с картинки</span><input id="auMCap" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="12" placeholder="Проверка, что вы не робот"></label>
      </div>
      <p class="au-err" id="auMailErr" role="alert"></p>
      <button class="au-cta" id="auMailGo">Получить код</button>
      <button class="au-key glass" id="auKeyIn" type="button" hidden>${ic(FACE)}<span>Войти с ключом</span></button>
      <button class="au-link" type="button" data-au="byPw">Войти по паролю</button>
    </div>
    <div class="au-foot">
      <p class="au-fine">Продолжая, вы соглашаетесь с условиями использования и политикой конфиденциальности.</p>
      <p class="au-legal"><button type="button" data-legal="terms">Условия использования</button><button type="button" data-legal="privacy">Политика конфиденциальности</button></p>
    </div>
  </div>
  <div class="au-step au-scroll" data-step="ecode">
    <button class="au-back round glass" type="button" data-au="toMail" aria-label="Назад"><svg><use href="#i-back"/></svg></button>
    <div class="au-body">
      <h1>Введите код из письма</h1>
      <p class="au-sub"><span>Мы отправили 6 цифр на</span> <b id="auEcTo" data-no-i18n></b>. <span>Код действует 10 минут.</span></p>
      <div class="au-code" id="auEcCells">${'<i class="glass"></i>'.repeat(6)}<input id="auEc" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-label="Код из письма"></div>
      <p class="au-err" id="auEcErr" role="alert"></p>
      <button class="au-link" id="auEcAgain" type="button" disabled></button>
      <button class="au-link" type="button" data-au="toMail">Другая почта</button>
      <p class="au-fine">Письма нет? Проверьте папку «Спам» и нет ли опечатки в почте или логине.</p>
    </div>
  </div>
  <div class="au-step au-scroll" data-step="key">
    <div class="au-body au-center">
      <span class="au-mail au-face">${ic(FACE)}</span>
      <h1>Создайте ключ входа</h1>
      <p class="au-sub">В следующий раз войдёте по лицу или отпечатку, без кода из письма.</p>
      <ul class="pi frost au-why">${['Подойдёт Face ID, отпечаток или код телефона', 'Лицо и отпечаток не покидают телефон', 'Ключ нельзя подсмотреть или подобрать'].map(t => `<li>${ic('<path d="M5 12.500l4.500 4.500L19 7.500"/>')}<span>${t}</span></li>`).join('')}</ul>
      <p class="au-err" id="auKeyErr" role="alert"></p>
    </div>
    <div class="au-foot"><button class="au-cta" id="auKeyMake">Создать ключ</button><button class="au-link" id="auKeyLater" type="button">Позже</button></div>
  </div>
  <div class="au-step" data-step="login">
    ${BACK}${LANGBTN}
    <div class="au-body">
      <img class="au-logo" src="assets/icons/logo.svg" alt="HealKap">
      <h1 id="auLoginH">Вход</h1>
      <p class="au-sub">Введите логин и пароль.</p>
      <form class="pi frost au-form" id="auLoginForm" novalidate>
        <label class="pi-row"><span>Логин</span><input name="login" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Ваш логин"></label>
        <label class="pi-row"><span>Пароль</span><input name="pw" type="password" autocomplete="current-password" placeholder="Пароль"></label>
      </form>
      <div class="pi frost au-cap" id="auLCapBox" hidden>
        <div class="au-cap-row"><img id="auLCapImg" alt="Символы для проверки" width="220" height="76"><button type="button" class="au-cap-new" id="auLCapNew" aria-label="Другая картинка"><svg viewBox="0 0 24 24"><path d="M20 11.5A8 8 0 1 0 17.6 17M20 5v6.5h-6.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
        <label class="pi-row"><span>Символы с картинки</span><input id="auLCap" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="12" placeholder="Проверка, что вы не робот"></label>
      </div>
      <p class="au-err" id="auLoginErr" role="alert"></p>
      <button class="au-cta" id="auLoginGo">Войти</button>
      <button class="au-link" data-au="toReg">Нет аккаунта? Зарегистрироваться</button>
      <button class="au-link" type="button" data-au="byCode" hidden>Войти по коду из письма</button>
      <button class="au-link" id="auForgot" type="button" hidden>Забыли пароль?</button>
    </div>
    <div class="au-foot">
      <p class="au-fine">Продолжая, вы соглашаетесь с условиями использования и политикой конфиденциальности.</p>
      <p class="au-legal"><button type="button" data-legal="terms">Условия использования</button><button type="button" data-legal="privacy">Политика конфиденциальности</button></p>
    </div>
  </div>
  <div class="au-step" data-step="forgot">
    <div class="au-body">
      <h1>Восстановление пароля</h1>
      <p class="au-sub" id="auFgSub">Введите почту, указанную при регистрации. Мы пришлём ссылку, по которой можно задать новый пароль.</p>
      <form class="pi frost au-form" id="auFgForm" novalidate>
        <label class="pi-row"><span>Почта</span><input name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="name@example.com"></label>
      </form>
      <p class="au-err" id="auFgErr" role="alert"></p>
      <button class="au-cta" id="auFgGo">Отправить ссылку</button>
      <button class="au-link" data-au="toLogin">Назад</button>
    </div>
  </div>
  <div class="au-step" data-step="reset">
    <div class="au-body">
      <h1>Восстановление пароля</h1>
      <form class="pi frost au-form" id="auRsForm" novalidate>
        <label class="pi-row"><span>Пароль</span><input name="pw" type="password" autocomplete="new-password" placeholder="Новый пароль (от 8 символов)"></label>
        <label class="pi-row"><span>Ещё раз</span><input name="pw2" type="password" autocomplete="new-password" placeholder="Повторите пароль"></label>
        <label class="pi-row" id="auRsCodeRow" hidden><span>Код</span><input name="code" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" maxlength="20" placeholder="Код из приложения"></label>
      </form>
      <p class="au-err" id="auRsErr" role="alert"></p>
      <button class="au-cta" id="auRsGo">Сохранить пароль</button>
      <button class="au-link" data-au="toLogin">Отмена</button>
    </div>
  </div>
  <div class="au-step" data-step="tfa">
    <div class="au-body">
      <h1>Подтвердите вход</h1>
      <p class="au-sub" id="auTfSub">Введите шестизначный код из приложения аутентификатора</p>
      <div class="au-code" id="auTfCells">${'<i class="glass"></i>'.repeat(6)}<input id="auTf" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" aria-label="Код из приложения аутентификатора"></div>
      <form class="pi frost au-form" id="auTfBkForm" hidden novalidate><label class="pi-row"><span>Запасной код</span><input id="auTfBk" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="12" placeholder="xxxx xxxx"></label></form>
      <p class="au-err" id="auTfErr" role="alert"></p>
      <button class="au-cta" id="auTfGo" hidden>Войти</button>
      <button class="au-link" id="auTfMode">Нет доступа к приложению? Запасной код</button>
      <button class="au-link" data-au="toLogin">Отмена</button>
    </div>
  </div>
  <div class="au-step au-scroll" data-step="reg">
    <div class="au-body">
      <h1 id="auRegH">Регистрация</h1>
      <p class="au-sub" id="auRegSub">Придумайте логин и пароль и расскажите немного о себе.</p>
      <form class="pi frost au-form" id="auForm" novalidate>
        <label class="pi-row pi-nick"><span>Логин</span><input name="login" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Латиница, цифры и _, от 3 до 16 символов" maxlength="16"><i class="au-nick" id="auNick" hidden></i><small class="au-nick-msg" id="auNickMsg" hidden>Этот логин уже занят</small></label>
        <label class="pi-row"><span>Пароль</span><input name="pw" type="password" autocomplete="new-password" placeholder="Латиница, цифры и знаки" maxlength="64"><span class="au-rules" id="auPwRules"><i data-r="len">8+ символов</i><i data-r="up">Заглавная буква</i><i data-r="dig">Цифра</i></span></label>
        <label class="pi-row"><span>Повторите пароль</span><input name="pw2" type="password" autocomplete="new-password" placeholder="Ещё раз" maxlength="64"></label>
        <label class="pi-row" data-for="patient doctor"><span>Фамилия</span><input name="last" autocomplete="family-name" placeholder="Только латинские буквы" required></label>
        <label class="pi-row" data-for="patient doctor"><span>Имя</span><input name="first" autocomplete="given-name" placeholder="Только латинские буквы" required></label>
        <label class="pi-row" data-for="patient doctor"><span>Отчество</span><input name="mid" autocomplete="additional-name" placeholder="Если есть, латиницей"></label>
        <div class="pi-row" data-for="patient doctor"><span>Дата рождения</span>
          <div class="au-dob"><select name="d" aria-label="День"><option value="">День</option></select><select name="m" aria-label="Месяц"><option value="">Месяц</option></select><select name="y" aria-label="Год"><option value="">Год</option></select></div></div>
        <div class="pi-row" data-for="patient"><span>Пол</span>
          <div class="au-seg"><button type="button" data-sex="Женский">Женский</button><button type="button" data-sex="Мужской">Мужской</button></div></div>
        <label class="pi-row"><span>Страна</span><select name="country"><option>Армения</option><option disabled>Другие страны скоро</option></select></label>
        <label class="pi-row"><span>Город</span><select name="city"><option value="">Выберите город</option>${CITIES.map(c => `<option value="${c}">${c}</option>`).join('')}</select></label>
        <label class="pi-row" data-for="doctor"><span>Специальность</span><select name="specialty"><option value="">Выберите специальность</option></select><input name="specialtyText" placeholder="Например, терапевт" hidden></label>
        <label class="pi-row" data-for="doctor"><span>Стаж, лет</span><input name="experience" type="text" inputmode="numeric" maxlength="2" placeholder="Необязательно"></label>
        <label class="pi-row" data-for="doctor"><span>Номер лицензии</span><input name="license" autocapitalize="characters" placeholder="Если есть"></label>
        <label class="pi-row" data-for="doctor"><span>О себе</span><textarea name="about" rows="3" maxlength="1000" placeholder="Образование, опыт, услуги"></textarea></label>
        <label class="pi-row"><span>Email</span><input name="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" placeholder="name@example.com"></label>
      </form>
      <p class="au-note" id="auRef" hidden>Вы регистрируетесь по приглашению</p>
      <p class="au-note" id="auProNote" hidden>Аккаунты врачей проверяет HealKap. Полный доступ откроется после одобрения заявки.</p>
      <div class="pi frost au-cap">
        <div class="au-cap-row"><img id="auCapImg" alt="Символы для проверки" width="220" height="76"><button type="button" class="au-cap-new" id="auCapNew" aria-label="Другая картинка"><svg viewBox="0 0 24 24"><path d="M20 11.5A8 8 0 1 0 17.6 17M20 5v6.5h-6.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button></div>
        <label class="pi-row"><span>Символы с картинки</span><input id="auCap" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="12" placeholder="Проверка, что вы не робот"></label>
      </div>
      <label class="au-agree"><input type="checkbox" id="auAgree"><i></i><span>Я согласен(на) на обработку персональных данных<br><button type="button" data-legal="privacy">Политика конфиденциальности</button></span></label>
      <p class="au-err" id="auRegErr" role="alert"></p>
      <button class="au-cta" id="auReg">Зарегистрироваться</button>
      <button class="au-link" data-au="toLogin">Уже есть аккаунт? Войти</button>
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
`;
  document.getElementById('phone').appendChild(layer);

  /* ---------- язык на экране входа (по умолчанию — язык системы телефона) ---------- */
  const LG = window.HK_LANGS || [['en', 'English', 'English']];
  const curL = LG.find(x => x[0] === (window.HK_LANG || 'en')) || LG[0];
  layer.querySelectorAll('.au-lang-n').forEach(n => { n.textContent = curL[1]; });
  const lgBox = document.createElement('div'); lgBox.className = 'au-langs'; lgBox.hidden = true; lgBox.setAttribute('data-no-i18n', '');
  lgBox.innerHTML = '<div class="au-lg-card"><div class="tg-list">' + LG.map(([c, n, e]) => `<button class="tg-row" data-lg="${c}" type="button"><div><b>${n}</b>${e !== n ? `<small>${e}</small>` : ''}</div>${c === curL[0] ? '<svg class="tg-check" viewBox="0 0 24 24"><path d="M4.5 12.8l4.6 4.6L19.5 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>' : ''}</button>`).join('') + '</div></div>';
  layer.appendChild(lgBox);
  layer.querySelectorAll('[data-lang]').forEach(b => b.addEventListener('click', () => { lgBox.hidden = false; }));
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
  let cur = 'welcome';
  function go(n) { cur = n; Object.entries(steps).forEach(([k, el]) => { const on = k === n; el.classList.toggle('on', on); el.inert = !on; }); if (n === 'login' || n === 'mail') setTimeout(() => { if (cur === n) (n === 'login' ? $('auLoginForm').elements.login : $('auMailForm').elements.id).focus({ preventScroll: true }); }, 360); }
  // Невидимые шаги и приложение под входом не должны получать фокус клавиатуры.
  const pausedForAuth = new Set();
  function authShow() {
    layer.hidden = false;
    for (const el of layer.parentElement.children) if (el !== layer && !el.inert) { el.inert = true; pausedForAuth.add(el); }
  }
  function authHide() {
    layer.hidden = true;
    for (const el of pausedForAuth) el.inert = false;
    pausedForAuth.clear();
  }

  let sw0 = null;
  layer.addEventListener('touchstart', e => { e.stopPropagation(); const t = e.touches[0]; sw0 = t.clientX - layer.getBoundingClientRect().left < 44 ? { x: t.clientX, y: t.clientY } : null; }, { passive: true });
  layer.addEventListener('touchend', e => { if (!sw0) return; const t = e.changedTouches[0]; const dx = t.clientX - sw0.x, dy = Math.abs(t.clientY - sw0.y); sw0 = null; if (dx > 70 && dy < 60 && cur === 'reg') { signup = null; keepCode(null); go(entry()); } }, { passive: true });
  layer.addEventListener('click', e => {
    const b = e.target.closest('[data-au]'); if (!b) return;
    const to = b.dataset.au;
    if (to === 'toReg') role ? openReg() : home();   // роль ещё не выбрана (пришли по ссылке из письма): сначала первый экран
    else if (to === 'toLogin') { signup = null; keepCode(null); go(entry()); }
    else if (to === 'toMail' || to === 'byCode') { byPw = false; if (cur === 'ecode') keepCode(null); role ? go('mail') : home(); }
    else if (to === 'byPw') { byPw = true; go('login'); }
    else if (to === 'home') home();
  });

  /* ---------- первый экран и адреса /me (пациент) и /dr (врач) ---------- */
  const PATHS = { patient: '/me', doctor: '/dr' };
  const roleAt = () => Object.keys(PATHS).find(r => PATHS[r] === location.pathname.toLowerCase().replace(/\/$/, '')) || (document.documentElement.classList.contains('patient-app') ? 'patient' : '');
  const here = (path, push) => { try { history[push ? 'pushState' : 'replaceState'](push ? { au: 1 } : null, '', path); } catch (_) {} };
  // Вход по коду из письма, если на сервере настроена почта (emailCode); иначе прежний, по паролю.
  let codeOn = LS.get('hk_mail_on') === true, cfgOk = false, byPw = false, signup = null;   // пока сервер не ответил, верим прошлому ответу
  const entry = () => codeOn && role && !byPw ? 'mail' : 'login';
  function route() { if (!cfgOk) loadCfg(); const r = roleAt(); setRole(r); byPw = false; signup = null; go(r ? entry() : 'welcome'); }
  function home() { if (history.state && history.state.au) history.back(); else { here('/'); route(); } }   // «Назад» на экране и в браузере ведут в одно место
  addEventListener('popstate', () => { if (!layer.hidden) route(); });
  const more = $('wlMore'), menu = $('wlMenu');
  const menuOpen = on => { menu.hidden = !on; more.setAttribute('aria-expanded', on); };
  more.addEventListener('click', () => menuOpen(menu.hidden));
  // legal.js забирает нажатие на «Условия» и «Политику» себе, поэтому меню закрываем на том же уровне, что и он.
  document.addEventListener('click', e => { if (!menu.hidden && !more.contains(e.target)) menuOpen(false); }, true);
  steps.welcome.addEventListener('click', e => {
    const t = e.target.closest('[data-as]'); if (!t) return;
    hap('select'); here(PATHS[t.dataset.as], true); route();
  });
  steps.welcome.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { menuOpen(false); more.focus(); } });

  /* ---------- вход по логину и паролю ---------- */
  const LF = $('auLoginForm');
  LF.elements.login.addEventListener('input', e => { const c = e.target.value.toLowerCase().replace(/[^a-z0-9._]/g, '').slice(0, 20); if (c !== e.target.value) e.target.value = c; $('auLoginErr').textContent = ''; });
  LF.elements.pw.addEventListener('input', () => { $('auLoginErr').textContent = ''; });
  // После нескольких неверных паролей сервер просит капчу (вход по логину не блокируется). Картинка — на одну попытку.
  let lcapId = null;
  async function newLoginCaptcha() {
    lcapId = null; $('auLCap').value = ''; $('auLCapImg').removeAttribute('src'); $('auLCapBox').hidden = false;
    const r = await api('GET', '/app/auth/captcha');
    if (r.status === 200 && r.json.id) { lcapId = r.json.id; $('auLCapImg').src = r.json.image; }
  }
  $('auLCapNew').addEventListener('click', newLoginCaptcha);
  $('auLCap').addEventListener('input', e => { const c = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); if (c !== e.target.value) e.target.value = c; $('auLoginErr').textContent = ''; });
  let loginBusy = false;
  async function doLogin() {
    if (loginBusy) return;
    if (window.hkPushAsk) window.hkPushAsk(); // уведомления включены по умолчанию: разрешение — прямо в момент нажатия
    const lg = LF.elements.login.value.trim(), pw = LF.elements.pw.value;
    if (!lg || !pw) { $('auLoginErr').textContent = 'Введите логин и пароль'; return; }
    const capOn = !$('auLCapBox').hidden, cap = $('auLCap').value.trim();
    if (capOn && !cap) { $('auLoginErr').textContent = 'Введите символы с картинки'; $('auLCap').focus(); return; }
    loginBusy = true; $('auLoginGo').disabled = true;
    try {
      const r = await api('POST', '/app/auth/login', { login: lg, password: pw, ...(capOn && lcapId ? { captchaId: lcapId, captchaAnswer: cap } : {}) });
      if (capOn) newLoginCaptcha();   // картинка одноразовая — для следующей попытки нужна новая
      if (r.json.error === 'captcha_required' || r.json.error === 'captcha_failed') {
        hap('error'); if (!capOn) newLoginCaptcha();
        $('auLoginErr').textContent = r.json.error === 'captcha_failed' ? 'Неверные символы с картинки. Введите символы с новой картинки' : 'Было много неудачных попыток входа. Введите символы с картинки';
        $('auLCap').focus(); return;
      }
      if (r.status === 401 && r.json.captcha && !capOn) newLoginCaptcha();
      if (r.status === 200 && r.json.twofa) { hap('select'); LF.elements.pw.value = ''; $('auLCapBox').hidden = true; openTfa(r.json.ticket); return; }
      const ok = r.status === 200 && r.json.me; hap(ok ? 'success' : 'error');
      if (ok) { const a = fromMe(r.json.me); saveAcct(a); LF.reset(); $('auLCapBox').hidden = true; login(a); }
      else if (r.status === 401) { $('auLoginErr').textContent = 'Неверный логин или пароль'; LF.elements.pw.value = ''; LF.elements.pw.focus(); }
      else if (r.json.error === 'pending_review') $('auLoginErr').textContent = 'Заявка ещё на проверке у HealKap. Войти можно будет после одобрения.';
      else if (r.json.error === 'registration_rejected') $('auLoginErr').textContent = 'Заявка на регистрацию отклонена' + (r.json.note ? ': ' + r.json.note : '.');
      else $('auLoginErr').textContent = apiErr(r);
    } finally { loginBusy = false; $('auLoginGo').disabled = false; }
  }
  $('auLoginGo').addEventListener('click', doLogin);

  /* ---------- восстановление пароля по почте ---------- */
  // Ссылка «Забыли пароль?» видна, только если на сервере настроена почта (HK_SMTP_URL).
  // Без сети ответа нет: спрашиваем снова, когда связь вернулась или человек выбрал роль.
  function codeUi() {
    layer.querySelector('[data-au=byCode]').hidden = !codeOn;
    layer.querySelector('[data-au=toReg]').hidden = codeOn;   // новый аккаунт начинается с того же кода из письма
  }
  // Ссылка приглашения: /?ref=КОД. Код убираем из адреса и помним на телефоне 7 дней: за кодом из письма уходят из приложения, и iOS может его выгрузить. Если HealKoin выключен, код стираем.
  let ref = '';
  const keepRef = c => { ref = c || ''; if (c) LS.set('hk_ref', { c, till: Date.now() + 6048e5 }); else try { localStorage.removeItem('hk_ref'); } catch (_) {} };
  { const q = new URLSearchParams(location.search), c = q.get('ref'), o = LS.get('hk_ref');
    if (o) { if (o.till > Date.now()) ref = o.c; else keepRef(''); }
    if (c !== null) { q.delete('ref'); here(location.pathname + (String(q) ? '?' + q : '') + location.hash); if (/^[A-Za-z0-9]{4,20}$/.test(c)) keepRef(c); } }
  let cfgBusy = false;
  async function loadCfg() {
    if (cfgOk || cfgBusy) return; cfgBusy = true;
    const r = await api('GET', '/public/config'); cfgBusy = false; if (r.status !== 200) return;
    cfgOk = true; codeOn = !!r.json.emailCode; if (!r.json.coins) keepRef(''); $('auRef').hidden = !ref; LS.set('hk_mail_on', codeOn);
    $('auForgot').hidden = !r.json.passwordReset; codeUi();
    if (codeOn && role && cur === 'login' && !byPw && !LF.elements.login.value && !LF.elements.pw.value) go('mail');
    if (!codeOn && cur === 'mail') go('login');
  }
  codeUi(); loadCfg(); addEventListener('online', loadCfg);

  /* ---------- вход и регистрация по коду из письма ---------- */
  const MF = $('auMailForm');
  let ecTicket = null, ecId = '', ecT = 0, ecEnd = 0, mcapId = null, mailBusy = false, ecBusy = false;
  async function newMailCaptcha() {
    mcapId = null; $('auMCap').value = ''; $('auMCapImg').removeAttribute('src'); $('auMCapBox').hidden = false;
    const r = await api('GET', '/app/auth/captcha');
    if (r.status === 200 && r.json.id) { mcapId = r.json.id; $('auMCapImg').src = r.json.image; }
  }
  // За кодом человек уходит в почту, и iOS может выгрузить приложение. Пока код действует, запрос (без самого кода) лежит на телефоне: вернулся, и снова тот же экран. Стираем после входа, отмены и срока.
  const keepCode = o => { if (o) LS.set('hk_code', o); else try { localStorage.removeItem('hk_code'); } catch (_) {} };
  function backToCode() {
    const c = LS.get('hk_code'); if (!c) return;
    const at = roleAt();
    if (!(c.till > Date.now()) || !PATHS[c.role]) return keepCode(null);
    if (at && at !== c.role) return;
    if (!at) here(PATHS[c.role]);
    setRole(c.role); byPw = false; ecId = c.id;
    if (c.signup) { signup = c.signup; openReg(); return; }   // почта уже подтверждена, осталась анкета
    ecTicket = c.ticket; ecEnd = c.end; MF.elements.id.value = c.id;
    $('auEcTo').textContent = c.id.includes('@') ? c.id : '@' + c.id; $('auEc').value = ''; cells($('auEcCells'), ''); $('auEcErr').textContent = '';
    go('ecode'); ecTick();
  }
  const cells = (box, v) => { const cs = box.children; for (let i = 0; i < 6; i++) { cs[i].textContent = v[i] || ''; cs[i].classList.toggle('act', i === Math.min(v.length, 5)); cs[i].classList.toggle('full', !!v[i]); } };
  const pad = n => String(n).padStart(2, '0');
  // Отсчёт до повторной отправки идёт только на открытом экране кода.
  function ecTick() {
    clearTimeout(ecT); const left = Math.max(0, Math.ceil((ecEnd - Date.now()) / 1000)), b = $('auEcAgain');
    b.disabled = left > 0;
    if (!left) b.textContent = 'Отправить снова';
    else { if (!b.children.length) b.innerHTML = '<span>Отправить снова через</span> <span data-no-i18n></span>'; b.lastChild.textContent = `${Math.floor(left / 60)}:${pad(left % 60)}`; }
    if (left && cur === 'ecode') ecT = setTimeout(ecTick, 1000);
  }
  async function sendCode(again) {
    if (mailBusy) return;
    const id = again ? ecId : MF.elements.id.value.trim().toLowerCase().replace(/^@/, ''), mail = id.includes('@'), err = $(again ? 'auEcErr' : 'auMailErr');
    if (mail ? !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(id) : !/^[a-z0-9._]{3,20}$/.test(id)) { hap('error'); err.textContent = 'Проверьте почту или логин'; return; }
    const capOn = !$('auMCapBox').hidden, cap = $('auMCap').value.trim();
    if (!again && capOn && !cap) { err.textContent = 'Введите символы с картинки'; $('auMCap').focus(); return; }
    mailBusy = true; $('auMailGo').disabled = $('auEcAgain').disabled = true; err.textContent = '';
    try {
      const r = await api('POST', '/app/auth/code/request', { id, role, lang: window.HK_LANG || 'ru', ...(!again && capOn && mcapId ? { captchaId: mcapId, captchaAnswer: cap } : {}) }), e = r.json.error;
      if (r.status === 200 && r.json.ticket) {
        hap('success'); ecTicket = r.json.ticket; ecId = id; ecEnd = Date.now() + (r.json.wait || 60) * 1000; $('auMCapBox').hidden = true; mcapId = null;
        keepCode({ ticket: ecTicket, id, role, end: ecEnd, till: Date.now() + (r.json.minutes || 10) * 60000 });
        $('auEcTo').textContent = mail ? id : '@' + id; $('auEc').value = ''; cells($('auEcCells'), ''); $('auEcErr').textContent = '';
        if (cur !== 'ecode') { go('ecode'); setTimeout(() => $('auEc').focus({ preventScroll: true }), 360); } else toast('Новый код отправлен');
        return;
      }
      hap('error');
      if (e === 'captcha_required' || e === 'captcha_failed') {
        if (again) { MF.elements.id.value = id; go('mail'); }
        newMailCaptcha(); $('auMailErr').textContent = e === 'captcha_failed' ? 'Неверные символы с картинки. Введите символы с новой картинки' : 'Введите символы с картинки'; return;
      }
      if (capOn) newMailCaptcha();   // картинка одноразовая
      if (e === 'code_wait') {
        ecEnd = Date.now() + (r.json.wait || 60) * 1000;
        if (ecTicket && ecId === id && cur !== 'ecode') { go('ecode'); return; }   // код уже отправлен на этот адрес: вводим его
        err.textContent = 'Код уже отправлен. Новый можно запросить через минуту.';
      } else err.textContent = e === 'code_limit' ? 'Слишком много писем с кодами. Попробуйте через час.' : e === 'bad_email' || e === 'bad_login' ? 'Проверьте почту или логин' : e === 'mail_off' ? 'Письма сейчас не отправляются. Войдите по паролю.' : apiErr(r);
    } finally { mailBusy = false; $('auMailGo').disabled = false; ecTick(); }
  }
  async function checkCode() {
    if (ecBusy || !ecTicket) return; ecBusy = true; $('auEc').readOnly = true;
    try {
      const r = await api('POST', '/app/auth/code/verify', { ticket: ecTicket, code: $('auEc').value }), e = r.json.error;
      if (r.status === 200) {
        hap('success'); ecTicket = null; keepCode(null); clearTimeout(ecT);
        if (r.json.twofa) openTfa(r.json.ticket);
        else if (r.json.signup) { signup = r.json.signup; keepCode({ signup, id: ecId, role, till: Date.now() + 36e5 }); openReg(); }
        else if (r.json.me) { const a = fromMe(r.json.me); saveAcct(a); MF.reset(); offerKey(a); }
        return;
      }
      if (e === 'ticket_expired' || (e === 'bad_code' && !r.json.left)) keepCode(null);
      hap('error'); $('auEcCells').classList.remove('shake'); void $('auEcCells').offsetWidth; $('auEcCells').classList.add('shake');
      $('auEcErr').textContent = e === 'bad_code' ? (r.json.left ? 'Неверный код. Осталось попыток:' : 'Попытки закончились. Запросите новый код.')
        : e === 'ticket_expired' ? 'Код больше не действует. Запросите новый.'
        : e === 'pending_review' ? 'Заявка ещё на проверке у HealKap. Войти можно будет после одобрения.'
        : e === 'registration_rejected' ? 'Заявка на регистрацию отклонена' + (r.json.note ? ': ' + r.json.note : '.') : apiErr(r);
      if (e === 'bad_code' && r.json.left) $('auEcErr').append(' ' + r.json.left);
      $('auEc').value = ''; cells($('auEcCells'), '');
    } finally { ecBusy = false; $('auEc').readOnly = false; }
  }
  MF.addEventListener('input', () => { $('auMailErr').textContent = ''; });
  MF.addEventListener('submit', e => { e.preventDefault(); sendCode(); });
  $('auMailGo').addEventListener('click', () => sendCode());
  $('auMCapNew').addEventListener('click', newMailCaptcha);
  $('auMCap').addEventListener('input', e => { const c = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); if (c !== e.target.value) e.target.value = c; $('auMailErr').textContent = ''; });
  $('auEcAgain').addEventListener('click', () => sendCode(true));
  $('auEc').addEventListener('input', e => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); cells($('auEcCells'), e.target.value); $('auEcErr').textContent = '';
    if (e.target.value.length === 6) setTimeout(checkCode, 120);
  });

  /* ---------- ключ входа (passkey) ---------- */
  const KEYS_OK = !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
  const u64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unu64 = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const credJSON = c => ({ id: c.id, rawId: u64(c.rawId), type: c.type, clientExtensionResults: c.getClientExtensionResults(), response: Object.fromEntries(['clientDataJSON', 'attestationObject', 'authenticatorData', 'signature', 'userHandle'].filter(k => c.response[k]).map(k => [k, u64(c.response[k])]).concat(c.response.getTransports ? [['transports', c.response.getTransports()]] : [])) });
  const ids = l => (l || []).map(x => ({ ...x, id: unu64(x.id) }));
  /** Ответ на запрос ключа: options и verify с сервера. Человек закрыл окно: { cancel: true }. */
  async function keyDance(optUrl, sendUrl, make) {
    const o = make ? await fresh(() => api('POST', optUrl, {})) : await api('POST', optUrl, {}); if (o.status !== 200) return o;
    const pk = o.json.options || o.json; let c;
    try {
      c = make ? await navigator.credentials.create({ publicKey: { ...pk, challenge: unu64(pk.challenge), user: { ...pk.user, id: unu64(pk.user.id) }, excludeCredentials: ids(pk.excludeCredentials) } })
        : await navigator.credentials.get({ publicKey: { ...pk, challenge: unu64(pk.challenge), allowCredentials: ids(pk.allowCredentials) } });
    } catch (e) { return { status: 0, json: {}, cancel: true, have: e && e.name === 'InvalidStateError' }; }
    const r = await api('POST', sendUrl, { challengeId: o.json.challengeId, response: credJSON(c) });
    if (make && (r.status === 200 || r.status === 201) && c.authenticatorAttachment === 'platform') LS.set('hk_dev_key', u64(c.rawId));   // этим же ключом потом открываем экран по Face ID
    return r;
  }
  window.hkKeys = { ok: KEYS_OK, add: () => keyDance('/app/me/passkeys/options', '/app/me/passkeys', true),
    list: () => api('GET', '/app/me/passkeys'), ways: () => api('GET', '/app/me/confirm'), drop: id => fresh(() => api('DELETE', '/app/me/passkeys/' + encodeURIComponent(id))) };

  /* ---------- «Подтвердите, что это вы»: сервер просит подтвердить важное действие (fresh_required) ---------- */
  // Страница поверх всего: ключом, кодом из письма или паролем. После подтверждения действие повторяется само.
  const CF_ERR = { passkey_failed: 'Этот ключ не подходит', challenge_expired: 'Время вышло, попробуйте ещё раз', bad_password: 'Неверный пароль', bad_code: 'Неверный код', bad_2fa_code: 'Неверный код из приложения', ticket_expired: 'Код больше не действует. Запросите новый.', code_limit: 'Слишком много писем с кодами. Попробуйте через час.', code_wait: 'Код уже отправлен. Новый можно запросить через минуту.' };
  function askConfirm(ways, step) {
    return new Promise(done => {
      const el = document.createElement('section'); el.className = 'au cf'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Подтвердите, что это вы');
      const can = { passkey: ways.passkey && KEYS_OK, mail: ways.mail, password: ways.password }, list = Object.keys(can).filter(k => can[k]);
      const GO = { passkey: 'Подтвердить ключом', mail: 'Получить код', password: 'Подтвердить' }, SW = { passkey: 'Подтвердить ключом', mail: 'Подтвердить кодом из письма', password: 'Подтвердить паролем' };
      let way = list[0], ticket = null, busy = false;
      el.innerHTML = `<div class="au-step au-scroll on"><button class="au-back round glass" type="button" data-cf="x" aria-label="Закрыть"><svg><use href="#i-back"/></svg></button>
        <div class="au-body"><h1>${step ? 'Подтвердите почту' : 'Подтвердите, что это вы'}</h1><p class="au-sub"></p>
          <form class="pi frost au-form" novalidate>
            <label class="pi-row" data-f="password"><span>Пароль</span><input name="password" type="password" autocomplete="current-password" placeholder="Пароль от аккаунта"></label>
            <label class="pi-row" data-f="code"><span>Код из письма</span><input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000"></label>
            <label class="pi-row" data-f="totp"><span>Код из приложения</span><input name="totp" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="12" placeholder="6 цифр"></label>
          </form>
          <p class="au-err" role="alert"></p><button class="au-cta" type="button" data-cf="go"></button><div class="cf-ways"></div></div></div>`;
      const q = x => el.querySelector(x), form = q('form'), err = q('.au-err'), go1 = q('[data-cf=go]');
      const paint = () => {
        const on = { password: way === 'password', code: way === 'mail' && !!ticket, totp: !!ways.twofa && (way === 'password' || (way === 'mail' && !!ticket)) };
        form.querySelectorAll('[data-f]').forEach(l => { l.hidden = !on[l.dataset.f]; }); form.hidden = !Object.values(on).some(Boolean);
        q('.au-sub').textContent = !list.length ? 'Выйдите из аккаунта и войдите снова, тогда действие станет доступно.' : way === 'mail' && ticket ? 'Мы отправили 6 цифр на почту аккаунта. Нет письма? Проверьте папку «Спам».' : step ? 'Пришлём 6 цифр на почту вашего аккаунта' : 'Это важное действие. Мы проверяем, что телефон в ваших руках.';
        go1.hidden = !list.length; go1.textContent = way === 'mail' && ticket ? 'Подтвердить' : GO[way] || ''; err.textContent = '';
        q('.cf-ways').innerHTML = list.filter(k => k !== way).map(k => `<button class="au-link" type="button" data-way="${k}">${SW[k]}</button>`).join('');
        const f = form.querySelector('[data-f]:not([hidden]) input'); if (f) setTimeout(() => f.focus({ preventScroll: true }), 60);
      };
      const key = e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); end(false); } };
      const end = ok => { document.removeEventListener('keydown', key, true); el.classList.remove('open'); setTimeout(() => el.remove(), 350); done(ok); };
      const send = async () => {
        if (busy || !way) return; busy = true; go1.disabled = true; err.textContent = '';
        try {
          let r;
          if (way === 'passkey') { r = await keyDance('/app/me/confirm/options', '/app/me/confirm'); if (r.cancel) return; }
          else if (way === 'mail' && !ticket) { r = await api('POST', '/app/me/confirm/code', {}); if (r.status === 200) { ticket = r.json.ticket; paint(); return; } }
          else {
            const v = k => form.elements[k].value.trim(), b = way === 'password' ? { password: form.elements.password.value } : { ticket, code: v('code') };
            if (!(b.password || b.code) || (ways.twofa && !v('totp'))) { err.textContent = way === 'password' && !b.password ? 'Введите пароль' : 'Введите код'; return; }
            r = await api('POST', '/app/me/confirm', { ...b, ...(ways.twofa ? { totp: v('totp') } : {}) });
          }
          if (r.status === 200) { hap('success'); end(true); return; }
          hap('error'); if (r.json.error === 'ticket_expired') { ticket = null; form.reset(); paint(); }
          // Неверный код из приложения письмо не гасит: введённый код из письма оставляем и просим только второй.
          if (r.json.error === 'bad_2fa_code') { form.elements.totp.value = ''; form.elements.totp.focus({ preventScroll: true }); }
          err.textContent = r.json.error === 'login_locked' ? (can.passkey ? 'Слишком много попыток. Подтвердите ключом или подождите 15 минут.' : 'Слишком много попыток. Подождите 15 минут.') : CF_ERR[r.json.error] || apiErr(r);
        } finally { busy = false; go1.disabled = false; }
      };
      el.addEventListener('click', e => {
        const w = e.target.closest('[data-way]'), b = e.target.closest('[data-cf]');
        if (w && !busy) { way = w.dataset.way; ticket = null; form.reset(); paint(); } else if (b) b.dataset.cf === 'x' ? end(false) : send();
      });
      form.addEventListener('submit', e => { e.preventDefault(); send(); });
      form.elements.code.addEventListener('input', e => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6); });
      ['touchstart', 'touchend'].forEach(t => el.addEventListener(t, e => e.stopPropagation(), { passive: true }));
      document.addEventListener('keydown', key, true);
      document.getElementById('phone').appendChild(el); paint(); requestAnimationFrame(() => el.classList.add('open'));
    });
  }
  // Шаг «Подтвердите почту» (режим чтения): тот же код из письма, без ключа и пароля.
  window.hkMailStep = async () => { const w = await api('GET', '/app/me/confirm'); if (w.status !== 200) { toast(apiErr(w)); return false; } return askConfirm({ mail: true, twofa: (w.json.ways || {}).twofa }, true); };
  async function fresh(run) { const r = await run(); return r.status === 403 && r.json.error === 'fresh_required' ? (await askConfirm(r.json.ways || {}) ? run() : { status: 0, json: {}, cancel: true }) : r; }
  // Общий запрос приложения: то же подтверждение и повтор. Человек передумал: приходит прежний отказ сервера.
  if (window.hkJson) {
    const raw = window.hkJson;
    window.hkJson = async (...a) => {
      const r = await raw(...a); if (r.status !== 403) return r;
      const j = await r.clone().json().catch(() => ({}));
      return j.error === 'fresh_required' && await askConfirm(j.ways || {}) ? raw(...a) : r;
    };
  }
  $('auKeyIn').hidden = !KEYS_OK;
  let keyBusy = false;
  /* На телефоне могут лежать ключи обоих аккаунтов человека. Выбрал на странице врачей ключ пациента: говорим, какой аккаунт открыт. */
  function otherRole(a) {
    const T = window.HK_T || (x => x), say = () => setTimeout(() => toast(`${T(a.role === 'doctor' ? 'Врач' : 'Пациент')}: ${a.phone}`), 700);
    if (lk.hidden) return say();
    const o = new MutationObserver(() => { if (lk.hidden) { o.disconnect(); say(); } }); o.observe(lk, { attributes: true, attributeFilter: ['hidden'] });
  }
  $('auKeyIn').addEventListener('click', async () => {
    if (keyBusy) return; keyBusy = true; $('auMailErr').textContent = '';
    try {
      const r = await keyDance('/app/auth/passkey/options', '/app/auth/passkey'), e = r.json.error;
      if (r.status === 200 && r.json.me) { hap('success'); const a = fromMe(r.json.me), at = roleAt(); saveAcct(a); MF.reset(); await login(a);
        if (at && at !== (a.role || 'patient')) otherRole(a); return; }
      if (r.cancel) return;
      hap('error');
      $('auMailErr').textContent = e === 'passkey_failed' ? 'Этот ключ не подходит' : e === 'challenge_expired' ? 'Время вышло, попробуйте ещё раз' : e === 'pending_review' ? 'Заявка ещё на проверке у HealKap. Войти можно будет после одобрения.'
        : e === 'registration_rejected' ? 'Заявка на регистрацию отклонена' + (r.json.note ? ': ' + r.json.note : '.') : apiErr(r);
    } finally { keyBusy = false; }
  });
  // После входа по коду предлагаем ключ, если его ещё нет. «Позже» откладывает предложение на 30 дней.
  let keyFor = null;
  async function offerKey(a, fresh) {
    const later = LS.get('hk_key_later') || {}, wait = later[a.uid || a.phone];
    if (KEYS_OK && !(wait && Date.now() - wait < 30 * 864e5)) {
      const can = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
      const r = can && await api('GET', '/app/me/passkeys');
      const list = r && r.status === 200 && r.json.keys;
      if (list && !list.length) { LS.set('hk_session', a.phone); keyFor = { a, fresh }; $('auKeyErr').textContent = ''; go('key'); return; }
    }
    login(a, fresh, 'Добро пожаловать в HealKap');
  }
  function keyDone(msg) { const { a, fresh } = keyFor; keyFor = null; login(a, true, msg || (fresh ? 'Добро пожаловать в HealKap' : 'С возвращением, ' + (a.first || ''))); }
  $('auKeyLater').addEventListener('click', () => {
    if (!keyFor) return;
    LS.set('hk_key_later', { ...(LS.get('hk_key_later') || {}), [keyFor.a.uid || keyFor.a.phone]: Date.now() }); keyDone();
  });
  $('auKeyMake').addEventListener('click', async () => {
    if (keyBusy || !keyFor) return; keyBusy = true; $('auKeyMake').disabled = true; $('auKeyErr').textContent = '';
    try {
      const r = await window.hkKeys.add();
      if (r.status === 200 || r.status === 201 || r.have) { hap('success'); keyDone('Ключ входа создан'); return; }
      hap('error'); $('auKeyErr').textContent = r.cancel ? 'Ключ не создан. Попробуйте ещё раз.' : apiErr(r);
    } finally { keyBusy = false; $('auKeyMake').disabled = false; }
  });
  $('auForgot').addEventListener('click', () => {
    $('auFgErr').textContent = ''; $('auFgGo').hidden = false; $('auFgForm').hidden = false;
    $('auFgSub').textContent = 'Введите почту, указанную при регистрации. Мы пришлём ссылку, по которой можно задать новый пароль.';
    go('forgot'); setTimeout(() => $('auFgForm').elements.email.focus({ preventScroll: true }), 360);
  });
  let fgBusy = false;
  async function doForgot() {
    const em = $('auFgForm').elements.email.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { $('auFgErr').textContent = 'Проверьте адрес почты'; return; }
    if (fgBusy) return; fgBusy = true; $('auFgGo').disabled = true;
    try {
      const r = await api('POST', '/app/auth/reset/request', { email: em });
      if (r.status === 200) {
        hap('success'); $('auFgErr').textContent = ''; $('auFgForm').hidden = true; $('auFgGo').hidden = true;
        $('auFgSub').textContent = 'Если эта почта указана в аккаунте HealKap, на неё придёт письмо со ссылкой. Ссылка действует 30 минут. Проверьте папку «Спам».';
      } else $('auFgErr').textContent = r.status === 429 ? 'Слишком много попыток. Подождите минуту и попробуйте снова.' : r.json.error === 'mail_off' ? 'Восстановление по почте сейчас недоступно' : apiErr(r);
    } finally { fgBusy = false; $('auFgGo').disabled = false; }
  }
  $('auFgGo').addEventListener('click', doForgot);
  $('auFgForm').addEventListener('submit', e => { e.preventDefault(); doForgot(); });
  const RF = $('auRsForm');
  let rsToken = null, rsBusy = false;
  RF.addEventListener('input', () => { $('auRsErr').textContent = ''; });
  async function doReset() {
    const pw = RF.elements.pw.value, code = RF.elements.code.value.trim(), codeOn = !$('auRsCodeRow').hidden;
    const bad = pwProblem(pw) || (pw !== RF.elements.pw2.value ? 'Пароли не совпадают' : '') || (codeOn && !code ? 'Введите код' : '');
    if (bad) { $('auRsErr').textContent = bad; return; }
    if (rsBusy || !rsToken) return; rsBusy = true; $('auRsGo').disabled = true;
    try {
      const r = await api('POST', '/app/auth/reset/complete', { token: rsToken, password: pw, ...(codeOn && code ? { code } : {}) });
      if (r.status === 200) {
        hap('success'); rsToken = null; RF.reset();
        // Сервер закрыл все сеансы аккаунта, этот тоже: входим заново с новым паролем.
        if (own) return endSession('Пароль изменён');
        go('login'); if (typeof toast === 'function') toast('Пароль изменён'); return;
      }
      hap('error');
      if (r.json.error === 'code_required') { $('auRsCodeRow').hidden = false; $('auRsErr').textContent = 'Включена двухфакторная защита: введите код из приложения или запасной код'; RF.elements.code.focus(); }
      else if (r.json.error === 'bad_code') { rsToken = null; $('auRsErr').textContent = 'Неверный код. Ссылка больше не действует: запросите новую'; }
      else if (r.json.error === 'reset_expired') { rsToken = null; $('auRsErr').textContent = 'Ссылка устарела или уже использована. Запросите новую'; }
      else $('auRsErr').textContent = r.status === 429 ? 'Слишком много попыток. Подождите минуту и попробуйте снова.' : apiErr(r);
    } finally { rsBusy = false; $('auRsGo').disabled = false; }
  }
  $('auRsGo').addEventListener('click', doReset);
  RF.addEventListener('submit', e => { e.preventDefault(); doReset(); });

  /* ---------- второй шаг: код из приложения аутентификатора или запасной код ---------- */
  let tfTicket = null, tfBk = false, tfBusy = false;
  function tfPaint() {
    const v = $('auTf').value, cs = $('auTfCells').children;
    for (let i = 0; i < 6; i++) { cs[i].textContent = v[i] || ''; cs[i].classList.toggle('act', i === Math.min(v.length, 5)); cs[i].classList.toggle('full', !!v[i]); }
  }
  function tfMode(bk) {
    tfBk = bk; $('auTfCells').hidden = bk; $('auTfBkForm').hidden = !bk; $('auTfGo').hidden = !bk; $('auTfErr').textContent = '';
    $('auTfSub').textContent = bk ? 'Введите один из запасных кодов для входа, которые вы сохранили при включении защиты. Каждый код срабатывает один раз.' : 'Введите шестизначный код из приложения аутентификатора';
    $('auTfMode').textContent = bk ? 'Ввести код из приложения' : 'Нет доступа к приложению? Запасной код';
    setTimeout(() => (bk ? $('auTfBk') : $('auTf')).focus({ preventScroll: true }), 300);
  }
  function openTfa(ticket) { tfTicket = ticket; $('auTf').value = ''; $('auTfBk').value = ''; tfPaint(); tfMode(false); go('tfa'); }
  async function tfSend(code) {
    if (tfBusy || !tfTicket) return; tfBusy = true; $('auTfGo').disabled = true;
    try {
      const r = await api('POST', '/app/auth/login/2fa', { ticket: tfTicket, code });
      if (r.status === 200 && r.json.me) {
        hap('success'); tfTicket = null; const a = fromMe(r.json.me); saveAcct(a); LF.reset(); login(a);
        if (r.json.backupLeft != null && typeof toast === 'function') setTimeout(() => toast(r.json.backupLeft ? `Запасных кодов осталось: ${r.json.backupLeft}` : 'Запасные коды закончились. Создайте новые в «Пароль и безопасность»'), 600);
        return;
      }
      hap('error'); $('auTfCells').classList.remove('shake'); void $('auTfCells').offsetWidth; $('auTfCells').classList.add('shake');
      if (r.json.error === 'ticket_expired') { $('auTfErr').textContent = 'Время или попытки вышли. Войдите заново.'; setTimeout(() => go(entry()), 1600); }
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
  $('auTfGo').addEventListener('click', () => { const v = $('auTfBk').value.trim(); if (v.replace(/[^a-z0-9]/gi, '').length !== 8) { $('auTfErr').textContent = 'Запасной код состоит из 8 символов, например k7m2 x9pq'; return; } tfSend(v); });
  $('auTfBkForm').addEventListener('submit', e => { e.preventDefault(); $('auTfGo').click(); });
  LF.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doLogin(); } });

  /* ---------- шаг 3: регистрация ---------- */
  const F = $('auForm'); let sex = '';
  ['last', 'first', 'mid'].forEach(k => F.elements[k].addEventListener('input', e => { const c = e.target.value.replace(/[^A-Za-z '\-]/g, ''); if (c !== e.target.value) e.target.value = c; }));
  (function fillDob() {
    const d = F.elements.d, m = F.elements.m, y = F.elements.y;
    for (let i = 1; i <= 31; i++) d.insertAdjacentHTML('beforeend', `<option value="${i}">${i}</option>`);
    months().forEach((n, i) => m.insertAdjacentHTML('beforeend', `<option value="${i + 1}">${n}</option>`));
    for (let i = new Date().getFullYear() - 16; i >= 1920; i--) y.insertAdjacentHTML('beforeend', `<option>${i}</option>`);
  })();
  F.querySelectorAll('[data-sex]').forEach(b => b.addEventListener('click', () => { sex = b.dataset.sex; F.querySelectorAll('[data-sex]').forEach(x => x.classList.toggle('on', x === b)); }));
  /* Тип аккаунта: пациент входит сразу, врач — после проверки модератором. */
  let role = '', specsLoaded = false;
  const specList = async () => { const r = await api('GET', '/public/catalog'), L = lang(); return (r.json.specialties || []).map(x => { const n = x.names || {}, ru = n.ru || Object.values(n)[0] || x.slug; return [ru, n[L] || ru]; }).filter(x => x[0]); };
  window.hkRegKit = { cities: CITIES, name: NAME_RE, specs: specList };   // анкета врача после отказа (readonly.js)
  async function loadSpecs() {
    if (specsLoaded) return; specsLoaded = true;
    const list = await specList();
    const sel = F.elements.specialty, txt = F.elements.specialtyText;
    if (!list.length) { sel.hidden = true; txt.hidden = false; return; }
    list.forEach(([ru, n]) => { const o = document.createElement('option'); o.value = ru; o.textContent = n; sel.append(o); });   // в анкету идёт название из справочника, на свой язык его переводит каждый экран
  }
  /* Ошибка стоит под своим полем, экран прокручивается к ней. Без поля (нет связи, регистрация закрыта) она внизу, у кнопки. */
  let errRow = null;
  const clearErr = () => { if (!errRow) return; errRow.classList.remove('au-bad'); const m = steps.reg.querySelector('.au-ferr'); m && m.remove(); const f = errRow.querySelector('[aria-invalid]'); f && f.removeAttribute('aria-invalid'); errRow = null; };
  function regErr(t, el) {
    clearErr(); $('auRegErr').textContent = el ? '' : t;
    if (!t) return;
    hap('error'); if (!el) return;
    errRow = el.closest('.pi-row,.au-agree');
    errRow.classList.add('au-bad'); el.setAttribute('aria-invalid', 'true');
    const m = document.createElement('small'); m.className = 'au-ferr'; m.setAttribute('role', 'alert'); m.textContent = t;
    if (el === F.elements.login) $('auNickMsg').hidden = true;   // о занятом логине уже сказано здесь
    errRow.classList.contains('au-agree') ? errRow.after(m) : errRow.append(m);
    // Человек печатает в этом поле и видит его: экран не двигаем. На iPhone нажатие кнопки не снимает фокус с поля, поэтому проверяем и видимость.
    if (document.activeElement === el) { const r = errRow.getBoundingClientRect(), box = steps.reg.getBoundingClientRect(); if (r.top >= box.top && r.bottom <= box.bottom) return; }
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && el.type !== 'checkbox') el.focus({ preventScroll: true });
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    errRow.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  }
  ['input', 'change'].forEach(ev => steps.reg.addEventListener(ev, e => { if (errRow && errRow.contains(e.target)) clearErr(); }, true));
  steps.reg.addEventListener('click', e => { if (errRow && e.target.closest('[data-sex]') && errRow.contains(e.target)) clearErr(); }, true);
  function setRole(r) {
    role = r;
    $('auLoginH').textContent = $('auMailH').textContent = r === 'doctor' ? 'Вход для врачей' : r ? 'Вход для пациентов' : 'Вход';
    $('auRegH').textContent = r === 'doctor' ? 'Регистрация врача' : 'Регистрация пациента';
    F.querySelectorAll('[data-for]').forEach(el => { el.hidden = !el.dataset.for.split(' ').includes(r); });
    $('auProNote').hidden = r !== 'doctor';
    $('auReg').textContent = r === 'doctor' ? 'Отправить заявку' : 'Зарегистрироваться';
    regErr('');
    if (r === 'doctor') loadSpecs();
  }
  // Капча: каждая картинка действует на одну попытку, поэтому после любой отправки берётся новая.
  let capId = null;
  async function newCaptcha() {
    capId = null; $('auCap').value = ''; $('auCapImg').removeAttribute('src');
    const r = await api('GET', '/app/auth/captcha');
    if (r.status === 200 && r.json.id) { capId = r.json.id; $('auCapImg').src = r.json.image; }
  }
  $('auCapNew').addEventListener('click', newCaptcha);
  $('auCap').addEventListener('input', e => { const c = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); if (c !== e.target.value) e.target.value = c; });
  function openReg() {
    // Почта подтверждена кодом: пароль и картинка не нужны, почту здесь не меняют.
    [F.elements.pw, F.elements.pw2].forEach(i => { i.closest('.pi-row').hidden = !!signup; }); $('auCap').closest('.au-cap').hidden = !!signup;
    F.elements.email.readOnly = !!signup; if (signup) F.elements.email.value = ecId;
    $('auRegSub').textContent = signup ? 'Почта подтверждена. Придумайте логин и расскажите немного о себе.' : 'Придумайте логин и пароль и расскажите немного о себе.';
    regErr(''); steps.reg.scrollTop = 0; if (!signup) newCaptcha(); go('reg');
  }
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
    ['pw', 'pw2'].forEach(k => F.elements[k].addEventListener('input', e => { const c = e.target.value.replace(/[^!-~]/g, ''); if (c !== e.target.value) { e.target.value = c; regErr('В пароле можно латинские буквы, цифры и знаки, без пробелов', e.target); } }));
    const paintRules = () => { const v = F.elements.pw.value; PW_RULES.forEach(([k, ok]) => $('auPwRules').querySelector(`[data-r=${k}]`).classList.toggle('ok', ok(v))); };
    F.elements.pw.addEventListener('input', paintRules); paintRules();
  }
  let regBusy = false;
  $('auReg').addEventListener('click', async () => {
    if (regBusy) return;
    const v = k => F.elements[k].value.trim();
    if (!LOGIN_RE.test(v('login'))) return regErr('Логин: от 3 до 16 символов: латинские буквы, цифры и _, начинается с буквы или цифры', F.elements.login);
    if (nickTaken) return regErr($('auNickMsg').textContent, F.elements.login);   // занят или служебное слово
    if (!signup && pwProblem(F.elements.pw.value)) return regErr(pwProblem(F.elements.pw.value), F.elements.pw);
    if (!signup && F.elements.pw.value !== F.elements.pw2.value) return regErr('Пароли не совпадают', F.elements.pw2);
    // Телефона у аккаунтов нет: всё общение внутри платформы. Медцентр здесь не регистрируется: его создаёт HealKap в панели.
    if (v('last').length < 2) return regErr('Укажите фамилию', F.elements.last);
    if (v('first').length < 2) return regErr('Укажите имя', F.elements.first);
    for (const k of ['last', 'first', 'mid']) if (v(k) && !NAME_RE.test(v(k))) return regErr('ФИО: только латинские буквы, без цифр и символов', F.elements[k]);
    const d = +v('d'), m = +v('m'), y = +v('y');
    const dt = new Date(y, m - 1, d);
    if (role === 'patient') {
      if (!d || !m || !y || dt.getDate() !== d || dt.getMonth() !== m - 1 || dt > new Date()) return regErr('Проверьте дату рождения', F.elements.d);
      if (!ageOk(dt)) return regErr('Регистрация доступна с 16 лет', F.elements.d);
      if (!sex) return regErr('Выберите пол', F.querySelector('[data-sex]'));
    }
    if (role === 'doctor') {
      // Врач регистрируется только с 18 лет. Дату рождения потом изменить нельзя.
      if (!d || !m || !y || dt.getDate() !== d || dt.getMonth() !== m - 1 || dt > new Date()) return regErr('Укажите дату рождения', F.elements.d);
      const lim = new Date(); lim.setFullYear(lim.getFullYear() - 18);
      if (dt > lim) return regErr('Врач может зарегистрироваться только с 18 лет', F.elements.d);
    }
    const spec = F.elements.specialty.hidden ? v('specialtyText') : v('specialty'), exp = v('experience');
    if (role === 'doctor') {
      if (!spec) return regErr('Укажите специальность', F.elements.specialty.hidden ? F.elements.specialtyText : F.elements.specialty);
      if (exp && !/^\d{1,2}$/.test(exp)) return regErr('Стаж: число лет', F.elements.experience);
    }
    if (!v('city')) return regErr('Выберите город', F.elements.city);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v('email'))) return regErr('Укажите корректную почту', F.elements.email);
    if (!$('auAgree').checked) return regErr('Нужно согласие на обработку персональных данных', $('auAgree'));
    if (!signup && !$('auCap').value.trim()) return regErr('Введите символы с картинки', $('auCap'));
    const a = { last: v('last'), first: v('first'), mid: v('mid'), birth: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, sex, country: 'Армения', city: v('city'), email: v('email') };
    if (window.hkPushAsk) window.hkPushAsk(); // новому аккаунту уведомления и виброотклик включены сразу
    try { localStorage.setItem('hk_haptics', '1'); } catch (_) {}
    regBusy = true; $('auReg').disabled = true; let r;
    const body = { role, ref: ref || undefined, consent: { version: window.HK_LEGAL.version, lang: window.HK_LEGAL.lang() }, login: v('login'), city: a.city, email: a.email, ...(signup ? { signup } : { password: F.elements.pw.value, captchaId: capId || undefined, captchaAnswer: $('auCap').value.trim() || undefined }) };
    if (role === 'patient') Object.assign(body, { last: a.last, first: a.first, mid: a.mid, birth: a.birth, sex });
    else Object.assign(body, { last: a.last, first: a.first, mid: a.mid, birth: a.birth, specialty: spec, ...(exp ? { experience: +exp } : {}), license: v('license'), about: v('about') });
    try { r = await api('POST', '/app/auth/register', body); }
    finally { regBusy = false; $('auReg').disabled = false; }
    if (r.status === 200) { keepRef(''); $('auRef').hidden = true; }   // код нужен один раз
    if (r.status === 200 && r.json.pending && !r.json.me) {   // в режиме чтения врач входит сразу
      F.elements.pw.value = F.elements.pw2.value = ''; if (!signup) newCaptcha();
      keepCode(null);
      $('auWaitSub').textContent = signup ? 'Заявка врача передана в HealKap. После проверки вы сможете войти по коду из письма.' : 'Заявка врача передана в HealKap. После проверки вы сможете войти с логином «' + body.login + '» и своим паролем.';
      hap('success'); go('wait'); return;
    }
    if (r.status !== 200 || !r.json.me) {
      const e = r.json.error;
      if (e === 'signup_expired') { signup = null; keepCode(null); go('mail'); $('auMailErr').textContent = 'Время вышло. Подтвердите почту ещё раз, анкета сохранится.'; return; }
      if (!signup) newCaptcha();
      if (e === 'captcha_failed' || e === 'captcha_required') return regErr('Неверные символы с картинки. Введите символы с новой картинки', $('auCap'));
      if (e === 'login_reserved') { nickState('taken'); return regErr('Это служебное слово, выберите другой логин', F.elements.login); }
      if (e === 'login_taken') { nickState('taken'); return regErr('Этот логин уже занят', F.elements.login); }
      if (e === 'email_taken') return regErr('Эта почта уже зарегистрирована', F.elements.email);
      if (e === 'bad_birth') return regErr('Проверьте дату рождения', F.elements.d);
      if (e === 'bad_birth_doctor') return regErr('Врач может зарегистрироваться только с 18 лет', F.elements.d);
      if (e === 'registration_disabled') return regErr('Регистрация временно закрыта');
      if (r.status === 400) return regErr('Проверьте данные анкеты');
      return regErr(apiErr(r));
    }
    F.elements.pw.value = F.elements.pw2.value = '';
    hap('success'); const s2 = fromMe(r.json.me, { email: a.email }); saveAcct(s2); if (signup) { signup = null; keepCode(null); offerKey(s2, true); return; } login(s2, true, 'Добро пожаловать в HealKap'); return;
  });



  /* ---------- Face ID (WebAuthn, платформенный аутентификатор) ---------- */
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const rnd = n => crypto.getRandomValues(new Uint8Array(n));
  const FID = { supported: !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext) };
  FID.enabled = () => { const f = LS.get('hk_fid'); return !!(f && f.id && accts()[f.phone]); };
  FID.disable = () => { try { localStorage.removeItem('hk_fid'); } catch (_) {} syncFace(); };
  FID.enable = async () => {
    const ph = LS.get('hk_session'); if (!FID.supported || !ph) return false;
    // Ключ входа уже создан на этом телефоне: второй не заводим, только проверяем человека.
    const dk = LS.get('hk_dev_key');
    if (dk) { LS.set('hk_fid', { phone: ph, id: b64(unu64(dk)) }); if (await FID.verify()) { syncFace(); return true; } FID.disable(); return false; }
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

  /* ---------- блокировка при запуске: Face ID и код пароль (6 цифр) ---------- */
  const sha = async str => { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)); return b64(b); };
  const lk = document.createElement('section'); lk.className = 'au lk'; lk.id = 'lockScr'; lk.hidden = true;
  lk.innerHTML = `<div class="lk-body">
    <img class="lk-logo" src="assets/icons/logo.svg" alt="HealKap">
    <h1 id="lkTitle">Введите код пароль</h1>
    <p class="au-sub" id="lkSub"></p>
    <div class="lk-dots" id="lkDots"><i></i><i></i><i></i><i></i><i></i><i></i></div>
    <p class="au-err" id="lkErr" role="alert"></p>
    <div class="lk-pad" id="lkPad">${[1,2,3,4,5,6,7,8,9].map(n => `<button type="button" class="lk-key glass" data-k="${n}">${n}</button>`).join('')}
      <button type="button" class="lk-key lk-fid" id="lkFace" aria-label="Face ID"><svg viewBox="0 0 24 24"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 10v1.5M15 10v1.5M12 10v3.5h-1M9 16c1.7 1.3 4.3 1.3 6 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
      <button type="button" class="lk-key glass" data-k="0">0</button>
      <button type="button" class="lk-key lk-del" id="lkDel" aria-label="Удалить"><svg viewBox="0 0 24 24"><path d="M9 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-6-6 6-6zM12 10l4 4M16 10l-4 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    </div>
    <div class="lk-offer" id="lkOffer" hidden><span class="au-mail au-face">${ic(FACE)}</span>
      <button class="au-cta" id="lkFaceOn" type="button">Включить Face ID</button>
      <button class="au-link" id="lkFaceLater" type="button">Позже</button>
    </div>
    <button class="au-link" id="lkForgot" type="button">Забыли код?</button>
    <button class="au-link" id="lkOut" type="button" hidden>Выйти из аккаунта</button>
    <button class="au-link" id="lkCancel" type="button" hidden>Отмена</button>
  </div>`;
  document.getElementById('phone').appendChild(lk);
  const LOCK = { mode: 'unlock', val: '', first: '', tries: 0, until: 0, done: null, hiddenAt: 0 };
  LOCK.has = () => !!LS.get('hk_lock');
  // Счёт неверных кодов переживает перезагрузку страницы: иначе ею обходилась бы пауза между попытками.
  const saved = LS.get('hk_lock_try'); if (saved) { LOCK.tries = saved.n || 0; LOCK.until = saved.until || 0; }
  const saveTry = () => LS.set('hk_lock_try', { n: LOCK.tries, until: LOCK.until });
  LOCK.on = () => !!(LS.get('hk_session') && (LOCK.has() || FID.enabled()));
  const dots = () => lk.querySelectorAll('#lkDots i').forEach((d, i) => d.classList.toggle('on', i < LOCK.val.length));
  const setTxt = (t, sub) => { $('lkTitle').textContent = t; $('lkSub').textContent = sub || ''; $('lkErr').textContent = ''; };
  let hideT = 0;
  LOCK.hide = () => { lk.classList.remove('open'); clearTimeout(hideT); hideT = setTimeout(() => { lk.hidden = true; }, 300); };
  // Слишком простые: одинаковые цифры, подряд вверх или вниз (123456, 987654, 890123), повтор двух или трёх (121212, 123123).
  const weak = v => /^(\d{1,3})\1+$/.test(v) || [1, 9].some(s => [...v].every((c, i) => !i || (+v[i - 1] + s) % 10 === +c));
  // kind: must (новый человек, без кода дальше не пройти), change (смена, прежний код уже введён), old (просим прежний код перед сменой).
  LOCK.show = (mode, done, kind = '') => {
    clearTimeout(hideT);
    LOCK.mode = mode; LOCK.kind = kind; LOCK.val = ''; LOCK.first = ''; LOCK.done = done || null; dots();
    const unl = mode === 'unlock', ask = mode === 'confirm', face = mode === 'face', must = kind === 'must';
    if (face) setTxt('Открывать по Face ID?', 'Приложение узнает вас по лицу или отпечатку. Код пароль понадобится, если это не сработает.');
    else if (unl || ask) setTxt(kind === 'old' ? 'Введите нынешний код пароль' : 'Введите код пароль');
    else first();
    $('lkForgot').hidden = !(unl || ask); $('lkCancel').hidden = unl || face || must; $('lkOut').hidden = !must || face;
    $('lkPad').hidden = $('lkDots').hidden = face; $('lkOffer').hidden = !face;
    $('lkFace').style.visibility = unl && FID.enabled() ? 'visible' : 'hidden';
    lk.hidden = false; requestAnimationFrame(() => lk.classList.add('open'));
    if (unl && FID.enabled() && FID.supported) setTimeout(tryFace, 450);
  };
  const first = () => setTxt(LOCK.kind === 'change' ? 'Придумайте новый код пароль' : 'Создайте код пароль',
    LOCK.kind ? '6 цифр. Он будет запрашиваться при запуске и после 5 минут без действий.' : '6 цифр при запуске и после 5 минут без действий. Выключить потом нельзя, только сменить.');
  async function tryFace() { if (lk.hidden || LOCK.mode !== 'unlock') return; const a = await FID.verify(); if (a) LOCK.hide(); }
  const bad = async t => { $('lkErr').textContent = t; const d = $('lkDots'); d.classList.remove('shake'); void d.offsetWidth; d.classList.add('shake'); LOCK.val = ''; dots(); };
  async function submit() {
    const v = LOCK.val;
    if (LOCK.mode === 'unlock' || LOCK.mode === 'confirm') {
      if (Date.now() < LOCK.until) return bad('Слишком много попыток. Подождите ' + Math.ceil((LOCK.until - Date.now()) / 1000) + ' с');
      const o = LS.get('hk_lock'); const ok = o && (await sha(o.salt + v)) === o.hash;
      if (ok) { LOCK.tries = 0; saveTry(); const d = LOCK.done; LOCK.hide(); d && d(); return; }
      if (++LOCK.tries >= 5) { LOCK.tries = 0; LOCK.until = Date.now() + 30000; saveTry(); return bad('Слишком много попыток. Подождите 30 с'); }
      saveTry(); return bad('Неверный код пароль');
    }
    if (LOCK.mode === 'set1' && weak(v)) return bad('Слишком простой код. Придумайте другой');
    if (LOCK.mode === 'set1') { LOCK.first = v; LOCK.val = ''; LOCK.mode = 'set2'; dots(); setTxt('Повторите код пароль', ''); return; }
    if (LOCK.mode === 'set2') {
      if (v !== LOCK.first) { LOCK.mode = 'set1'; LOCK.first = ''; first(); return bad('Коды не совпали. Попробуйте ещё раз'); }
      const salt = b64(rnd(12)); LS.set('hk_lock', { salt, hash: await sha(salt + v) });
      const d = LOCK.done, can = !FID.enabled() && FID.supported && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().catch(() => false);
      if (can) return LOCK.show('face', d);
      LOCK.hide(); d && d();
    }
  }
  lk.addEventListener('click', async e => {
    const k = e.target.closest('[data-k]');
    if (k && LOCK.val.length < 6) { LOCK.val += k.dataset.k; dots(); if (LOCK.val.length === 6) setTimeout(submit, 120); return; }
    if (e.target.closest('#lkDel')) { LOCK.val = LOCK.val.slice(0, -1); dots(); }
    if (e.target.closest('#lkFace') && LOCK.mode === 'unlock') tryFace();
    if (e.target.closest('#lkForgot') && confirm((window.HK_T || String)('Выйти из аккаунта? После входа понадобится создать новый код пароль.'))) window.hkLogout();
    if (e.target.closest('#lkOut')) window.hkLogout();
    const on = e.target.closest('#lkFaceOn');
    if (on || e.target.closest('#lkFaceLater')) {
      const d = LOCK.done; if (on) { on.disabled = true; const ok = await FID.enable(); on.disabled = false; if (!ok) { $('lkErr').textContent = 'Не удалось подтвердить Face ID'; return; } }
      LOCK.hide(); d && d();
    }
    if (e.target.closest('#lkCancel')) { LOCK.hide(); LOCK.done = null; window.dispatchEvent(new Event('hk-lock-cancel')); }
  });
  lk.addEventListener('touchstart', e => e.stopPropagation(), { passive: true });
  lk.addEventListener('touchend', e => e.stopPropagation(), { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) LOCK.hiddenAt = Date.now();
    else if (LOCK.hiddenAt && Date.now() - LOCK.hiddenAt > IDLE && LOCK.on() && lk.hidden && layer.hidden) LOCK.show('unlock');
  });
  // Экран закрывается сам через 5 минут без действий, если включён код пароль. Во время звонка не закрываем.
  const IDLE = 5 * 60000, inCall = () => { const c = $('call'); return !!c && c.classList.contains('open'); };
  let act = Date.now();
  for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(ev, () => { act = Date.now(); }, { passive: true, capture: true });
  setInterval(() => { if (inCall()) act = Date.now(); if (!document.hidden && Date.now() - act > IDLE && LOCK.on() && lk.hidden && layer.hidden) LOCK.show('unlock'); }, 5000);
  // Код можно набрать и на клавиатуре компьютера. Пока экран закрыт, страница под ним клавиш не получает.
  addEventListener('keydown', e => {
    if (lk.hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    const b = /^[0-9]$/.test(e.key) ? lk.querySelector(`[data-k="${e.key}"]`) : e.key === 'Backspace' ? $('lkDel') : null;
    if (b) b.click();
    if (b || (!lk.contains(e.target) && !/^F\d/.test(e.key))) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  window.hkLock = { has: LOCK.has, set: done => LOCK.show('set1', done), change: done => LOCK.show('confirm', () => LOCK.show('set1', done, 'change'), 'old') };
  /* Код пароль обязателен тем, кто зарегистрировался по коду из письма (у аккаунта нет пароля, np): его просим сразу
     после входа на каждом новом телефоне и при каждом запуске, пока код не создан. У остальных это по желанию. */
  async function knowNp(a) {
    if (LOCK.has() || typeof a.np === 'boolean' || !a.server) return;
    const r = await Promise.race([window.hkKeys.ways(), new Promise(ok => setTimeout(ok, 4000, { status: 0 }))]);
    if (r.status === 200 && r.json.ways) { a.np = !r.json.ways.password; const all = LS.get('hk_accts', {}); if (all[a.phone]) { all[a.phone].np = a.np; LS.set('hk_accts', all); } }
  }
  const mustLock = a => { if (!a.np || LOCK.has()) return false; LOCK.show('set1', () => toast('Код пароль создан'), 'must'); return true; };

  /* ---------- конец сеанса ----------
     Чаты, записи, черновики и документы прошлого аккаунта лежат в памяти страницы, поэтому любой конец сеанса
     (кнопка «Выйти», сеанс закрыт на сервере, вход другим человеком) сразу закрывает экран и перезагружает приложение.
     Ключи переписки и сообщения, ждущие отправки, остаются: их видит только их владелец после своего входа. */
  let own = LS.get('hk_session'), leaving = false;   // чей аккаунт загружен на этой странице
  const cover = () => { leaving = true; document.documentElement.classList.add('hk-bye'); };
  const restart = () => { cover(); location.replace(location.pathname); };   // без #… и ?open=…: чужой чат не откроется
  const uidOf = s => (accts()[s] || {}).uid || null;
  // Показанные уведомления и число на значке.
  const clearShown = async () => {
    try { if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {}); } catch (_) {}
    const reg = 'serviceWorker' in navigator && await navigator.serviceWorker.getRegistration();
    if (reg && reg.getNotifications) (await reg.getNotifications()).forEach(n => n.close());
  };
  // «Недавние» фото при отправке в чат (messenger.js) этого аккаунта. Базы ещё нет: не создаём её.
  const clearGallery = mine => new Promise(ok => {
    const r = indexedDB.open('hk-gallery');
    r.onupgradeneeded = () => r.transaction.abort(); r.onerror = ok;
    r.onsuccess = () => {
      const t = r.result.transaction('items', 'readwrite'), c = t.objectStore('items').openCursor();
      c.onsuccess = () => { const x = c.result; if (x) { if (mine.includes(x.value.acct)) x.delete(); x.continue(); } };
      t.oncomplete = t.onerror = t.onabort = ok;
    };
  });
  async function endSession(note, jobs = []) {
    if (leaving) return; cover();
    const s = LS.get('hk_session'), mine = [s, '#' + (window.HK_UID || uidOf(s))];   // фото лежат под номером аккаунта, прежние под ником
    if (s) { const all = LS.get('hk_accts', {}); delete all[s]; LS.set('hk_accts', all); }
    try { ['hk_session', 'hk_fid', 'hk_lock', 'hk_lock_try', 'hk_dev_key', 'hk_lang_sent'].forEach(k => localStorage.removeItem(k)); if (note) sessionStorage.setItem('hk_bye', note); } catch (_) {}
    await Promise.race([Promise.allSettled([...jobs, window.hkPushGone && window.hkPushGone(), clearShown(), s && clearGallery(mine)]), new Promise(r => setTimeout(r, 1500))]);
    restart();
  }
  // Сеанс закрыт на сервере (выход со всех устройств, блокировка, удаление): push этого телефона тоже отвязываем.
  const closed = () => { if (leaving) return; if (window.hkMarketOut) window.hkMarketOut(); if (window.hkPushForget) window.hkPushForget(); endSession('Войдите в аккаунт заново'); };
  // Любой ответ 401 посреди работы перепроверяем через /app/me: закрыт ли сеанс на самом деле.
  const rawFetch = window.fetch; let asked = 0;
  window.fetch = async function (...a) {
    const r = await rawFetch.apply(this, a);
    if (r.status === 401 && !leaving && own && accts()[own] && Date.now() - asked > 5000 && r.url.startsWith(location.origin + '/api/app/')) {
      asked = Date.now(); const s = own;
      rawFetch('/api/app/me', { credentials: 'same-origin' }).then(m => { if (m.status === 401 && own === s && LS.get('hk_session') === s) closed(); }, () => {});
    }
    return r;
  };
  // Аккаунт сменили в другой вкладке или страницу вернула кнопка «Назад»: прошлый аккаунт не показываем.
  const recheck = () => {
    const now = LS.get('hk_session');
    if (leaving || now === own || (!own && !uidOf(now))) return;
    if (own && now && uidOf(now) && uidOf(now) === window.HK_UID) { own = now; return; }   // тот же человек сменил логин
    if (!document.hidden) return restart();
    cover(); document.addEventListener('visibilitychange', () => { if (!document.hidden) restart(); });
  };
  addEventListener('storage', e => { if (e.key === 'hk_session' || e.key === null) recheck(); });
  addEventListener('pageshow', e => { if (e.persisted) leaving ? restart() : recheck(); });
  try { const n = sessionStorage.getItem('hk_bye'); if (n) { sessionStorage.removeItem('hk_bye'); setTimeout(() => toast(n), 400); } } catch (_) {}

  /* ---------- вход / выход ---------- */
  async function login(a, fresh, hello) {
    keepCode(null);
    LS.set('hk_session', a.phone); if (own || (window.HK_AUTO_EN && !localStorage.getItem('hk_lang'))) { cover(); location.reload(); return; }
    await knowNp(a);   // экран входа ещё закрывает приложение: сначала узнаём, обязателен ли код пароль
    own = a.phone; if (roleAt()) here('/'); applyAcct(a); mustLock(a);
    layer.classList.remove('open'); setTimeout(() => { if (!layer.classList.contains('open')) authHide(); }, 350);
    if (window.show) show('feed');
    if (window.loadHK) window.loadHK(); // сообщения и посты от HealKap для этого аккаунта
    if (window.loadDirectory) window.loadDirectory(true); // врачи и медцентры для поиска
    if (window.hkPushSync) window.hkPushSync(); // уведомления уже разрешены — привязать устройство к этому аккаунту
    if (lk.hidden) setTimeout(() => toast(fresh && hello || 'С возвращением, ' + (a.first || '')), 500);   // на экране кода пароля подсказка закрыла бы цифры
  }
  function open() {
    authShow();
    LF.reset(); $('auLoginErr').textContent = ''; $('auLCapBox').hidden = true;
    MF.reset(); $('auMailErr').textContent = ''; $('auMCapBox').hidden = true;
    route(); requestAnimationFrame(() => layer.classList.add('open'));
  }
  /* Кнопка «Выйти»: запрос уходит сразу, со своей кукой и даже если приложение закрыли: следующий вход он не заденет. */
  window.hkLogout = note => {
    if (leaving) return;
    const cur0 = accts()[LS.get('hk_session')], jobs = [];
    if (cur0 && cur0.server) {
      const push = window.hkPushForget && window.hkPushForget(), call = window.hkCallId && window.hkCallId();
      const bye = saved => fetch('/api/app/auth/logout', { method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'x-hk-csrf': '1', 'content-type': 'application/json' }, body: JSON.stringify({ ...(push ? { push } : {}), ...(call ? { call } : {}), ...(saved.length ? { saved } : {}) }) }).then(r => r.ok ? r.json() : {}).then(j => !!j.saved, () => false);
      jobs.push(window.hkMarketOut ? window.hkMarketOut(bye) : bye([]));
    }
    endSession(note, jobs);
  };
  document.addEventListener('submit', e => { if (e.target.id === 'piForm') setTimeout(saveFromPatient, 0); });

  /* ---------- старт ---------- */
  // Заставка с сердцем закрывает приложение, пока не готов нужный экран. Без входа под ней сразу первый экран.
  const boot = window.hkBoot || { done() {}, beat() {} };
  // Ссылка из письма восстановления: #reset=… — токен убираем из адреса сразу (не останется в истории и закладках).
  const rsHash = /[#&]reset=([A-Za-z0-9_-]{20,100})/.exec(location.hash);
  if (rsHash) {
    try { history.replaceState(null, '', location.pathname + location.search); } catch (_) {}
    rsToken = rsHash[1]; RF.reset(); $('auRsCodeRow').hidden = true; $('auRsErr').textContent = '';
    setTimeout(() => { authShow(); go('reset'); requestAnimationFrame(() => layer.classList.add('open')); boot.done(); }, 0);
  }
  let np0 = null;
  const sess = LS.get('hk_session'), a0 = sess && accts()[sess];
  if (a0) { if (roleAt()) here('/'); applyAcct(a0); 
    // Код пароль уже закрывает приложение. Иначе ждём ответа о сеансе: он мог закончиться, тогда ленту показывать нельзя. Без сети ответ об ошибке приходит сразу.
    if (LOCK.on()) { LOCK.show('unlock'); boot.done(); } else if (mustLock(a0)) boot.done();
    else if (a0.server) { setTimeout(boot.done, 3500); np0 = knowNp(a0).then(() => { if (LS.get('hk_session') === sess) mustLock(a0); }); }
  } else { LS.set('hk_session', null); open(); if (!rsHash) backToCode(); boot.beat(steps.welcome); if (!rsHash) boot.done(); }
  // Аккаунт с сервера: проверяем сеанс. Сеанс закрыт (выход на другом устройстве, блокировка) — на экран входа;
  // нет связи — работаем с сохранённой копией. Заодно обновляем профиль данными сервера.
  if (a0 && a0.server) api('GET', '/app/me').then(async (r) => {
    if (LS.get('hk_session') !== sess) return;   // пока ждали ответ, вышли или вошли в другой аккаунт
    if (r.status === 401 || r.status === 403) closed();
    else if (r.status === 200 && r.json.login) {
      const a = fromMe(r.json); moveSession(a); saveAcct(a); applyAcct(a);
    }
    if (!leaving) { await np0; boot.done(); }
  });
  // Копия аккаунта без сервера (прежние демо-аккаунты, созданные на устройстве) — войти заново через сервер.
  else if (a0) endSession();
  // Данные с сервера заново (после одобрения изменений модератором или правки администрацией): имя, город, фото.
  window.hkRefreshMe = async () => {
    const s = LS.get('hk_session'), a1 = s && accts()[s]; if (!a1 || !a1.server) return;
    const r = await api('GET', '/app/me');
    if (LS.get('hk_session') === s && r.status === 200 && r.json.login) { const a = fromMe(r.json); moveSession(a); saveAcct(a); applyAcct(a); }
  };
})();
