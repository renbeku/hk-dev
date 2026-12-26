// Вход сотрудника: Passkey или код из приложения аутентификатора, подключение по одноразовому ключу, закрытый экран, подтверждение личности.
import { $, draw, errText, fail, get, html, post } from './core.mjs';
import { tr } from './i18n.mjs';
import { langLine } from './look.mjs';
import { jobOf } from './perms.mjs';

// ---- Passkey ----
const dec = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const enc = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const creds = (list) => (list || []).map((c) => ({ ...c, id: dec(c.id) }));
export async function passkey(kind, options) {
  if (!window.PublicKeyCredential) throw fail('passkey_unsupported');
  const publicKey = { ...options, challenge: dec(options.challenge) };
  if (kind === 'create') Object.assign(publicKey, { user: { ...options.user, id: dec(options.user.id) }, excludeCredentials: creds(options.excludeCredentials) });
  else publicKey.allowCredentials = creds(options.allowCredentials);
  let c;
  try { c = await navigator.credentials[kind]({ publicKey }); }
  catch (e) { throw fail(e.name === 'InvalidStateError' ? 'passkey_exists' : e.name === 'NotAllowedError' || e.name === 'AbortError' ? 'passkey_cancelled' : 'passkey_failed'); }
  const r = c.response, pick = (...names) => Object.fromEntries(names.filter((n) => r[n]).map((n) => [n, enc(r[n])]));
  return { id: c.id, rawId: enc(c.rawId), type: c.type, clientExtensionResults: {}, response: kind === 'create' ? { ...pick('clientDataJSON', 'attestationObject'), transports: r.getTransports?.() || [] } : pick('clientDataJSON', 'authenticatorData', 'signature', 'userHandle') };
}
async function confirmPasskey() {
  const o = await post('/app/clinic/unlock/options');
  return post('/app/clinic/unlock', { challengeId: o.challengeId, response: await passkey('get', o.options) });
}

const confirmCode = (code) => post('/app/clinic/unlock', { code });

// ---- Общая карточка входа ----
const logo = html`<span class="wm" role="img" aria-label="HealKap"></span>`;
/** Форма на карточке. submit получает значения полей; ошибка показывается словами под полями. links: { имя: действие }. */
function card(root, body, submit, links = {}, wide = false) {
  draw(root, html`<div class="login"><form class="card ${wide ? 'wide' : ''}">${body}</form></div>`);
  const form = $('form', root), err = $('.error', form), btn = $('.primary', form) || {};
  const guard = async (fn) => {
    if (form.dataset.busy) return; form.dataset.busy = '1'; btn.disabled = true; err.textContent = '';
    try { await fn(); } catch (e) { err.textContent = errText(e); } finally { delete form.dataset.busy; btn.disabled = false; }
  };
  form.onsubmit = (e) => { e.preventDefault(); guard(() => submit(Object.fromEntries(new FormData(form)))); };
  form.onclick = (e) => { const a = e.target.closest('[data-link]'); if (a) guard(async () => links[a.dataset.link]()); };
  $('input', form)?.focus();
  return form;
}
const error = html`<p class="error" role="alert"></p>`;
/** Поле кода из приложения: шестая цифра сразу отправляет форму. Вставленный код с пробелами тоже подходит. */
const codeField = (label) => html`<label>${label}<input class="pin" name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" minlength="6" required></label>`;
function six(form) {
  const i = $('input.pin', form);
  i.oninput = () => { i.value = i.value.replace(/\D/g, '').slice(0, 6); if (i.value.length === 6) form.requestSubmit(); };
  return form;
}
/** Отправить код; неверный убираем из поля. */
const sendCode = async (form, fn) => { try { return await fn(); } catch (e) { const i = $('input.pin', form); i.value = ''; setTimeout(() => i.focus()); throw e; } };
const onlyHere = html`<p class="muted small">Код меняется каждые 30 секунд и действует один раз.</p>`;

/** Начальный экран. done: сеанс сотрудника открыт; shared: показать вход по общему логину медцентра. */
export function welcome(root, { done, shared, note = '' }) {
  const back = () => welcome(root, { done, shared });
  card(root, html`${logo}<h1>Медцентр</h1><p class="muted">Вход для сотрудников медцентра</p><p class="error" role="alert">${note}</p>
    <button class="btn primary">Войти по Passkey</button><button type="button" class="btn" data-link="code">Войти по коду из приложения</button><button type="button" class="btn" data-link="key">Подключить по ключу</button>
    <p class="muted small">Ключ подключения выдаёт владелец медцентра, а ему самому HealKap. Он нужен для первого входа и для нового устройства.</p><button type="button" class="link" data-link="shared">Войти с общим логином медцентра</button>${langLine()}`,
  async () => {
    const o = await post('/app/clinic/login/options');
    const t = await post('/app/clinic/login', { challengeId: o.challengeId, response: await passkey('get', o.options) });
    if (t.needDevice) newDevice(t); else await finish({ ticket: t.ticket });
  }, { key: () => enterKey(), code: () => byCode(), shared });

  const finish = async (body) => {
    try { await post('/app/clinic/login/finish', body); }
    catch (e) { if (['device_pending', 'device_blocked', 'ticket_expired'].includes(e.code)) return welcome(root, { done, shared, note: errText(e) }); throw e; }
    await done();
  };
  /** Код сам по себе не открывает кабинет: нужен компьютер, который уже подключали ключом. */
  async function byCode() {
    const people = await post('/app/clinic/code/people');
    if (!people.length) throw fail('code_no_device');
    const form = six(card(root, html`${logo}<h1>Вход по коду</h1>${people.length > 1 ? html`<label>Кто входит<select name="member">${people.map((p) => html`<option value="${p.id}">${p.name}</option>`)}</select></label>` : html`<p class="muted">${people[0].name}</p>`}
      ${codeField(tr('Код из приложения, 6 цифр'))}${onlyHere}${error}<button class="btn primary">Войти</button><button type="button" class="btn" data-link="back">Назад</button>`,
    (v) => sendCode(form, async () => { await post('/app/clinic/code/login', { member: v.member || people[0].id, code: v.code }); await done(); }), { back }));
    $('input.pin', form).focus();
  }
  function newDevice(t) {
    card(root, html`${logo}<h1>${t.name}</h1><label>Название этого устройства<input name="device" minlength="2" maxlength="60" placeholder="Например: Регистратура 1" required></label><p class="muted small">Это устройство ещё не подключено. Владелец медцентра подтвердит его в разделе «Устройства».</p>
      ${error}<button class="btn primary">Войти</button><button type="button" class="btn" data-link="back">Назад</button>`, (v) => finish({ ticket: t.ticket, device: v.device.trim() }), { back });
  }
  function enterKey() {
    card(root, html`${logo}<h1>Подключение</h1><p class="muted">Введите одноразовый ключ. Он действует 30 минут</p><label>Ключ<input name="key" class="mono" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40" placeholder="XXXX XXXX XXXX XXXX XXXX" required></label>
      ${error}<button class="btn primary">Далее</button><button type="button" class="btn" data-link="back">Назад</button>`, async (v) => join(await post('/app/clinic/activate', { key: v.key })), { back });
  }
  function join(a) {
    let body = null;
    /** Данные человека: одинаковы для обоих способов входа. */
    const details = () => {
      const v = body || {};
      card(root, html`<h1>${a.name}</h1><p class="muted">${a.clinic}. ${jobOf(a)}</p>
        <label>Название этого устройства<input name="device" minlength="2" maxlength="60" placeholder="Например: Кабинет директора" value="${v.device || ''}" required></label>
        ${a.first && html`<div class="two"><label>Телефон<input name="phone" type="tel" maxlength="20" placeholder="+37477123456" value="${v.phone ?? a.phone}"></label><label>Почта<input name="email" type="email" maxlength="120" value="${v.email ?? a.email}"></label></div>
          <label class="check"><input type="checkbox" name="terms" ${v.terms ? 'checked' : ''} required><span>Я работаю в этом медцентре, согласен с правилами HealKap и не передам свой вход другому человеку</span></label>`}
        ${error}<button class="btn primary">Далее</button><button type="button" class="btn" data-link="back">Назад</button>`, (f) => {
        body = { device: f.device.trim(), ...(a.first ? { terms: !!f.terms, phone: f.phone.replace(/[^+\d]/g, ''), email: f.email.trim() } : {}) };
        ways();
      }, { back }, true);
    };
    const send = async (proof) => {
      try { await post('/app/clinic/activate/finish', { ticket: a.ticket, ...body, ...proof }); }
      catch (e) { if (['bad_key', 'ticket_expired', 'passkey_failed'].includes(e.code)) return welcome(root, { done, shared, note: errText(e) }); throw e; }
      await done();
    };
    let cred = null;
    const ways = () => card(root, html`${logo}<h1>Как будете входить</h1><p class="muted">Выберите один способ. Добавить Passkey можно и позже в «Настройках»</p>${error}
      <button class="way primary"><b>Ключ входа Passkey</b><span class="tag green">Рекомендуем</span><small>Отпечаток, лицо, PIN код Windows или телефон. Ничего вводить не нужно</small></button>
      <button type="button" class="way" data-link="app"><b>Приложение аутентификатор</b><small>Google Authenticator, Microsoft Authenticator и другие. При входе вводите 6 цифр с телефона</small></button>
      <button type="button" class="btn" data-link="back">Назад</button>`, async () => {
      // Passkey уже создан, а отправить форму не вышло: второй раз создавать его не нужно.
      cred ||= await passkey('create', a.options);
      await send({ response: cred });
    }, { app: () => (a.code ? haveApp() : setup()), back: details });
    /** Приложение уже настроено на другом компьютере: второй раз сканировать не нужно. */
    function haveApp() {
      const form = six(card(root, html`${logo}<h1>Код из приложения</h1><p class="muted">Приложение у вас уже настроено. Откройте в нём HealKap</p>${codeField(tr('Код из приложения, 6 цифр'))}${onlyHere}${error}
        <button class="btn primary">Войти</button><button type="button" class="btn" data-link="back">Назад</button><button type="button" class="link" data-link="setup">Нет прежнего приложения, настроить заново</button>`,
      async (v) => {
        try { await sendCode(form, () => send({ code: v.code })); }
        catch (e) { if (e.code !== 'code_locked') throw e; $('.error', form).textContent = tr('Слишком много неверных кодов. Попробуйте позже или настройте приложение заново'); }
      }, { back: ways, setup }));
    }
    async function setup() {
      const n = await post('/app/clinic/activate/code', { ticket: a.ticket });
      const form = six(card(root, html`<h1>Приложение аутентификатор</h1><p class="muted">Откройте приложение на телефоне, нажмите «Добавить» и наведите камеру на картинку</p>
        <img class="qr" src="${n.qr}" alt="QR код для приложения"><details><summary>Не получается навести камеру</summary><p class="muted small">Выберите в приложении ввод вручную и наберите этот ключ</p><p class="code">${n.secret}</p></details>
        ${codeField(tr('Код, который показало приложение'))}${error}<button class="btn primary">Проверить и войти</button><button type="button" class="btn" data-link="back">Назад</button>${a.code && html`<p class="muted small">Прежний код в старом приложении перестанет действовать.</p>`}`,
      (v) => sendCode(form, () => send({ code: v.code })), { back: ways }));
    }
    details();
  }
}

/** Поле кода экрана: только цифры, шестая сразу отправляет форму. */
export const pinField = (label, name = 'pin') => html`<label>${label}<input class="pin" name="${name}" type="password" inputmode="numeric" autocomplete="off" pattern="[0-9]{6}" minlength="6" maxlength="6" required></label>`;

/** Экран закрыт. Данных кабинета на странице в это время нет. pin: сотрудник задал код экрана, и он ещё действует. ways: чем он подтверждает личность. */
export function lockScreen(root, { name, pin, ways, done, out }) {
  const way = ways || { passkey: true }, title = html`${logo}<h1>Экран закрыт</h1><p class="muted">${name}</p>`, leave = html`<button type="button" class="link" data-link="out">Выйти</button>`;
  const key = async () => { await confirmPasskey(); await done(); }, code = () => byCode(), links = { key, code, out };
  function byCode() {
    const form = six(card(root, html`${title}${codeField(tr('Код из приложения, 6 цифр'))}${onlyHere}${error}<button class="btn primary">Открыть</button>${way.passkey && html`<button type="button" class="btn" data-link="key">Открыть по Passkey</button>`}${pin && html`<button type="button" class="btn" data-link="pin">Открыть кодом экрана</button>`}${leave}`,
      (v) => sendCode(form, async () => { await confirmCode(v.code); await done(); }), { ...links, pin: () => lockScreen(root, { name, pin, ways, done, out }) }));
  }
  if (!pin) return way.passkey ? card(root, html`${title}${error}<button class="btn primary">Открыть по Passkey</button>${way.code && html`<button type="button" class="btn" data-link="code">Открыть кодом из приложения</button>`}${leave}`, key, links) : byCode();
  const form = six(card(root, html`${title}${pinField(tr('Код экрана, 6 цифр'))}${error}<button class="btn primary">Открыть</button>${way.passkey && html`<button type="button" class="btn" data-link="key">Открыть по Passkey</button>`}${way.code && html`<button type="button" class="btn" data-link="code">Открыть кодом из приложения</button>`}${leave}`,
    async (v) => {
      try { await sendCode(form, () => post('/app/clinic/unlock', { pin: v.pin })); }
      catch (e) { if (e.code === 'pin_blocked') { lockScreen(root, { name, ways, done, out }); $('.error', root).textContent = errText(e); return; } throw e; }
      await done();
    }, links));
}

/** Подтвердить личность перед важным действием. Отдельное окно поверх открытого. */
let asking = null;
export function confirmIdentity() {
  return asking ||= get('/app/clinic/state').then((s) => s.ways).then((ways) => new Promise((ok, no) => {
    const d = document.createElement('dialog'); let yes = false;
    document.body.append(d);
    draw(d, html`<div class="dlg"><header><span></span><h2>Подтвердите личность</h2></header><div class="dlg-body"><p class="muted">Это важное действие. После подтверждения 5 минут повторно спрашивать не будем.</p><div id="idn"></div></div></div>`);
    const at = $('#idn', d), sure = async (fn) => { await fn(); yes = true; d.close(); }, no2 = html`<button type="button" class="btn" data-link="no">Отмена</button>`;
    const byKey = () => card(at, html`${error}<div class="actions">${no2}<button class="btn primary">Подтвердить по Passkey</button></div>${ways.code && html`<button type="button" class="link" data-link="code">Ввести код из приложения</button>`}`, () => sure(confirmPasskey), { no: () => d.close(), code: byCode });
    function byCode() {
      const form = six(card(at, html`${codeField(tr('Код из приложения, 6 цифр'))}${onlyHere}${error}<div class="actions">${no2}<button class="btn primary">Подтвердить</button></div>${ways.passkey && html`<button type="button" class="link" data-link="key">Подтвердить по Passkey</button>`}`,
        (v) => sure(() => sendCode(form, () => confirmCode(v.code))), { no: () => d.close(), key: byKey }));
    }
    (ways.passkey ? byKey : byCode)();
    d.onclose = () => { d.remove(); yes ? ok() : no(fail('cancelled')); };
    d.showModal();
  })).finally(() => { asking = null; });
}
