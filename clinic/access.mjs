// Вход сотрудника: Passkey и код, подключение по одноразовому ключу, закрытый экран, подтверждение личности.
import { $, draw, errText, fail, html, post } from './core.mjs';
import { tr } from './i18n.mjs';
import { langLine } from './look.mjs';

// ---- Passkey ----
const dec = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const enc = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const creds = (list) => (list || []).map((c) => ({ ...c, id: dec(c.id) }));
async function passkey(kind, options) {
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

// ---- Общая карточка входа ----
const logo = html`<img src="/assets/icons/icon-192.png" alt="">`;
const codeField = html`<label>Код из приложения или резервный код<input name="code" inputmode="text" autocomplete="one-time-code" minlength="6" maxlength="20" required></label>`;
/** Форма на карточке. submit получает значения полей; ошибка показывается словами под полями. links: { имя: действие }. */
function card(root, body, submit, links = {}, wide = false) {
  draw(root, html`<div class="login"><form class="card ${wide ? 'wide' : ''}">${body}</form></div>`);
  const form = $('form', root), err = $('.error', form), btn = $('.primary', form);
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

/** Начальный экран. done: сеанс сотрудника открыт; shared: показать вход по общему логину медцентра. */
export function welcome(root, { done, shared, note = '' }) {
  const back = () => welcome(root, { done, shared });
  card(root, html`${logo}<h1>HealKap Медцентр</h1><p class="muted">Вход для сотрудников медцентра</p><p class="error" role="alert">${note}</p>
    <button class="btn primary">Войти по Passkey</button><button type="button" class="btn" data-link="key">Подключить по ключу</button>
    <p class="muted small">Ключ подключения выдаёт HealKap. Он нужен для первого входа и для нового устройства.</p><button type="button" class="link" data-link="shared">Войти с общим логином медцентра</button>${langLine()}`,
  async () => {
    const o = await post('/app/clinic/login/options');
    second(await post('/app/clinic/login', { challengeId: o.challengeId, response: await passkey('get', o.options) }));
  }, { key: () => enterKey(), shared });

  function second(t) {
    card(root, html`${logo}<h1>${t.name}</h1><p class="muted">Введите код из приложения аутентификатора</p>${codeField}
      ${t.needDevice && html`<label>Название этого устройства<input name="device" minlength="2" maxlength="60" placeholder="Например: Регистратура 1" required></label><p class="muted small">Это устройство ещё не подключено. Владелец медцентра подтвердит его в разделе «Устройства».</p>`}
      ${error}<button class="btn primary">Войти</button><button type="button" class="btn" data-link="back">Назад</button>`, async (v) => {
      try { await post('/app/clinic/login/code', { ticket: t.ticket, code: v.code.trim(), ...(v.device ? { device: v.device.trim() } : {}) }); }
      catch (e) { if (['device_pending', 'device_blocked', 'ticket_expired'].includes(e.code)) return welcome(root, { done, shared, note: errText(e) }); throw e; }
      await done();
    }, { back });
  }
  function enterKey() {
    card(root, html`${logo}<h1>Подключение</h1><p class="muted">Введите одноразовый ключ. Он действует 30 минут</p><label>Ключ<input name="key" class="mono" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40" placeholder="XXXX XXXX XXXX XXXX XXXX" required></label>
      ${error}<button class="btn primary">Далее</button><button type="button" class="btn" data-link="back">Назад</button>`, async (v) => join(await post('/app/clinic/activate', { key: v.key })), { back });
  }
  function join(a) {
    const ROLE = { owner: tr('Владелец медцентра'), admin: tr('Администратор') };
    let cred = null;
    card(root, html`<h1>${a.name}</h1><p class="muted">${a.clinic}. ${ROLE[a.role] || a.position || tr('Сотрудник')}</p>
      ${a.first && html`<div class="qr"><img src="data:image/svg+xml,${encodeURIComponent(a.qr)}" alt="QR код для приложения аутентификатора"><div><b>Приложение аутентификатор</b><p class="muted small">Отсканируйте код в Google Authenticator, Microsoft Authenticator или «Паролях» на iPhone. Или введите ключ вручную:</p><code>${a.secret.match(/.{1,4}/g).join(' ')}</code></div></div>`}
      <label>${a.first ? tr('Код из приложения') : tr('Код из приложения или резервный код')}<input name="code" autocomplete="one-time-code" minlength="6" maxlength="20" required></label>
      <label>Название этого устройства<input name="device" minlength="2" maxlength="60" placeholder="Например: Кабинет директора" required></label>
      ${a.first && html`<div class="two"><label>Телефон<input name="phone" type="tel" maxlength="20" placeholder="+37477123456" value="${a.phone}"></label><label>Почта<input name="email" type="email" maxlength="120" value="${a.email}"></label></div>
        <label class="check"><input type="checkbox" name="terms" required><span>Я работаю в этом медцентре, согласен с правилами HealKap и не передам свой вход другому человеку</span></label>`}
      <p class="muted small">Дальше компьютер попросит создать Passkey: отпечаток, лицо, PIN код Windows или телефон.</p>${error}<button class="btn primary">Создать Passkey и войти</button><button type="button" class="btn" data-link="back">Назад</button>`, async (v) => {
      // Passkey уже создан, а код не подошёл: второй раз создавать его не нужно.
      cred ||= await passkey('create', a.options);
      let r;
      try { r = await post('/app/clinic/activate/finish', { ticket: a.ticket, response: cred, code: v.code.trim(), device: v.device.trim(), ...(a.first ? { terms: !!v.terms, phone: v.phone.replace(/[^+\d]/g, ''), email: v.email.trim() } : {}) }); }
      catch (e) { if (['bad_key', 'ticket_expired', 'passkey_failed'].includes(e.code)) return welcome(root, { done, shared, note: errText(e) }); throw e; }
      if (r.backupCodes) codes(r.backupCodes); else await done();
    }, { back }, true);
  }
  function codes(list) {
    card(root, html`<h1>Резервные коды</h1><p class="muted">Каждый код заменяет код из приложения один раз. Сохраните их: больше они не показываются</p>${codesBox(list)}
      <label class="check"><input type="checkbox" required><span>Я сохранил коды в надёжном месте</span></label>${error}<button class="btn primary">Открыть кабинет</button><button type="button" class="btn" data-link="copy">Скопировать</button>`, () => done(), { copy: () => navigator.clipboard.writeText(list.join('\n')) });
  }
}
export const codesBox = (list) => html`<div class="codes">${list.map((c) => html`<code>${c}</code>`)}</div>`;

/** Поле кода экрана: только цифры, шестая сразу отправляет форму. */
export const pinField = (label, name = 'pin') => html`<label>${label}<input class="pin" name="${name}" type="password" inputmode="numeric" autocomplete="off" pattern="[0-9]{6}" minlength="6" maxlength="6" required></label>`;

/** Экран закрыт. Данных кабинета на странице в это время нет. pin: сотрудник задал код экрана, и он ещё действует. */
export function lockScreen(root, { name, pin, done, out }) {
  const links = { key: async () => { await confirmPasskey(); await done(); }, out, other: () => lockScreen(root, { name, done, out }) }, leave = html`<button type="button" class="link" data-link="out">Выйти</button>`;
  if (!pin) return card(root, html`${logo}<h1>Экран закрыт</h1><p class="muted">${name}</p>${error}<button type="button" class="btn primary" data-link="key">Открыть по Passkey</button>${codeField}<button class="btn">Открыть по коду</button>${leave}`,
    async (v) => { await post('/app/clinic/unlock', { code: v.code.trim() }); await done(); }, links);
  const form = card(root, html`${logo}<h1>Экран закрыт</h1><p class="muted">${name}</p>${pinField(tr('Код экрана, 6 цифр'))}${error}<button class="btn primary">Открыть</button><button type="button" class="btn" data-link="other">Открыть другим способом</button>${leave}`,
    async (v) => {
      try { await post('/app/clinic/unlock', { pin: v.pin }); }
      catch (e) { if (e.code === 'pin_blocked') { lockScreen(root, { name, done, out }); $('.error', root).textContent = errText(e); return; } form.reset(); setTimeout(() => $('input', form)?.focus()); throw e; }
      await done();
    }, links);
  $('input', form).oninput = (e) => { const i = e.target; i.value = i.value.replace(/\D/g, ''); if (i.value.length === 6) form.requestSubmit(); };
}

/** Подтвердить личность перед важным действием. Отдельное окно поверх открытого. */
let asking = null;
export function confirmIdentity() {
  return asking ||= new Promise((ok, no) => {
    const d = document.createElement('dialog'); let yes = false;
    document.body.append(d);
    draw(d, html`<div class="dlg"><header><span></span><h2>Подтвердите личность</h2></header><div class="dlg-body"><p class="muted">Это важное действие. После подтверждения 5 минут повторно спрашивать не будем.</p><div id="idn"></div></div></div>`);
    card($('#idn', d), html`<button type="button" class="btn primary" data-link="key">Подтвердить по Passkey</button>${codeField}${error}<div class="actions"><button type="button" class="btn" data-link="no">Отмена</button><button class="btn">Подтвердить по коду</button></div>`,
      async (v) => { await post('/app/clinic/unlock', { code: v.code.trim() }); yes = true; d.close(); },
      { key: async () => { await confirmPasskey(); yes = true; d.close(); }, no: () => d.close() });
    d.onclose = () => { d.remove(); asking = null; yes ? ok() : no(fail('cancelled')); };
    d.showModal();
  });
}
