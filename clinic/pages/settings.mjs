import { $, confirmDialog, dialog, draw, empty, get, html, loading, post, putJson, run, systemOf, tag, toast, when } from '../core.mjs';
import { E2, backupDialog, ready, restoreDialog } from '../secure.mjs';
import { pinField } from '../access.mjs';
import { CLINIC, PLAN, ROLE } from '../perms.mjs';
import { askLogout } from '../main.mjs';
import { lookCard } from '../look.mjs';
import { subscriptionCard } from '../subscription.mjs';
import { tr } from '../i18n.mjs';

export default async function (el, { me, can, alive }) {
  const m = me.member, owner = m?.role === 'owner';
  const pinState = () => (me.pin ? tr('Включён') : tr('Не создан'));
  draw(el, html`<h1>Настройки</h1><div class="cols"><section class="card" id="acc"></section><section class="card" id="key"></section></div><section class="card" id="sub">${loading}</section><section class="card">${lookCard()}</section><section class="card" id="ses">${loading}</section>`);
  if (!can('chats')) $('#key', el).remove();
  if (m && !owner) { $('#ses', el).remove(); $('#sub', el).remove(); }
  if (m) draw($('#acc', el), html`<h2>Вы вошли как</h2><dl><dt>Сотрудник</dt><dd>${m.name}</dd><dt>Роль</dt><dd>${m.roleName || ROLE[m.role]}</dd><dt>Медцентр</dt><dd>${me.name}, ${me.clinic.number}</dd><dt>Статус</dt><dd>${CLINIC[me.clinic.status]}${me.clinic.status !== 'active' && tr('. Пациенты увидят медцентр после подтверждения HealKap')}</dd><dt>Тариф</dt><dd>${PLAN[me.clinic.plan] || me.clinic.plan}</dd><dt>Устройство</dt><dd>${me.device.name}</dd><dt>Код экрана</dt><dd id="pinst">${pinState()}</dd></dl><div class="tools"><button class="btn" data-pin>${me.pin ? tr('Изменить код экрана') : tr('Создать код экрана')}</button><button class="btn danger" data-out>Выйти</button></div>`);
  else draw($('#acc', el), html`<h2>Аккаунт</h2><dl><dt>Медцентр</dt><dd>${me.name}</dd><dt>Логин</dt><dd>${me.login}</dd><dt>Почта</dt><dd>${me.emailMask || tr('Не указана')}</dd></dl><p class="muted small">Пароль, почта и защита входа меняются в приложении на телефоне</p><button class="btn danger" data-out>Выйти</button>`);

  async function key() {
    const st = await ready(), links = st === 'ready' ? await E2.pendingLinks().catch(() => []) : [];
    const full = st === 'ready' && E2.deviceFull(), devs = full && (!m || owner) ? (await E2.myDevices().catch(() => [])).filter((d) => !d.current) : [];
    if (!alive()) return;
    const k = E2?.server() || {};
    draw($('#key', el), html`<h2>Шифрование переписки</h2>${st === 'ready' ? html`<p>${tag(tr('Переписка открыта на этом компьютере'), 'green')}</p>
      ${full && html`<p class="error">${m && !owner ? tr('Подключено слишком много устройств, новые сообщения здесь не откроются. Попросите владельца отключить лишнее.') : tr('Подключено слишком много устройств, новые сообщения здесь не откроются. Отключите лишнее.')}</p>`}
      ${devs.length > 0 && html`<ul class="rows">${devs.map((d) => html`<li><div><b>${d.name}</b><small>Активность ${when(d.last_seen_at || d.created_at)}</small></div><button class="btn small" data-cut="${d.id}">Отключить</button></li>`)}</ul>`}
      ${links.map((l, i) => html`<div class="banner"><span>${l.device || tr('Новое устройство')} просит открыть вашу переписку. Код на нём должен быть ${l.code}</span><button class="btn small" data-no="${i}">Отклонить</button><button class="btn small primary" data-yes="${i}">Открыть</button></div>`)}
      <p class="muted">${k.hasBackup ? tr('Код восстановления создан.') : tr('Код восстановления не создан. Без него переписка пропадёт, если потерять все устройства.')}</p>${m && !owner ? html`<p class="muted small">Код создаёт владелец.</p>` : html`<button class="btn" data-backup>${k.hasBackup ? tr('Создать новый код') : tr('Создать код восстановления')}</button>`}`
      : st === 'restore' ? html`<p>На этом компьютере переписка ещё закрыта.</p><button class="btn primary" data-restore>Открыть переписку</button>` : html`<p class="muted">Ключ не загрузился. Проверьте интернет.</p><button class="btn" data-again>Повторить</button>`}`);
    $('#key', el).onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
      if (d.yes) run(b, async () => { await E2.approveLink(links[d.yes]); toast(tr('Переписка открыта на новом устройстве')); await key(); });
      if (d.no) run(b, async () => { await E2.declineLink(links[d.no]); await key(); });
      if (d.cut) confirmDialog(tr('Отключить устройство?'), tr('Переписка на нём закроется. Открыть её снова можно кодом восстановления или с другого устройства.'), tr('Отключить'), async () => { await E2.revokeDevice(d.cut); toast(tr('Устройство отключено')); await key(); });
      if ('backup' in d) backupDialog(key);
      if ('restore' in d) restoreDialog(key);
      if ('again' in d) run(b, key);
    };
  }
  async function security() {
    const s = await get('/app/clinic/settings'); if (!alive()) return;
    draw($('#ses', el), html`<h2>Безопасность медцентра</h2><form class="form"><label>Закрывать экран через, минут<input name="lock" type="number" min="1" max="60" value="${s.lockMinutes}" required></label>
      <label class="check"><input type="checkbox" name="shared" ${s.sharedLogin ? 'checked' : ''}><span>Разрешить общий вход по логину и паролю медцентра</span></label><p class="muted small">${s.hasPassword ? tr('По общему логину видно всё, кто именно работал, неизвестно. Когда все сотрудники подключатся, выключите его. Приложение на телефоне тоже выйдет из аккаунта медцентра.') : tr('У этого медцентра нет общего пароля, вход возможен только для сотрудников.')}</p><button class="btn primary">Сохранить</button></form>`);
    $('#ses form', el).onsubmit = (e) => { e.preventDefault(); const f = e.target; run($('.primary', f), async () => { const r = await putJson('/app/clinic/settings', { lockMinutes: +f.lock.value, sharedLogin: f.shared.checked }); me.lockMinutes = r.lockMinutes; toast(tr('Сохранено')); }); };
  }
  const pinDialog = () => {
    const set = (on) => { me.pin = on; if (!alive()) return; $('#pinst', el).textContent = pinState(); $('[data-pin]', el).textContent = on ? tr('Изменить код экрана') : tr('Создать код экрана'); };
    const box = dialog(tr('Код экрана'), html`<p class="muted">Шесть цифр открывают закрытый экран. Он закрывается через ${me.lockMinutes} мин без действий или кнопкой с замком вверху. Для входа и важных действий код экрана не подходит.</p>
      <div class="form">${pinField(tr('Новый код, 6 цифр'))}${pinField(tr('Повторите код'), 'again')}</div><p class="error" role="alert"></p>
      <div class="actions">${me.pin && html`<button type="button" class="btn danger" data-k="off">Убрать код</button>`}<button type="button" class="btn primary" data-k="save">Сохранить</button></div>`,
    { onClick: (b, close, d) => {
      if (b.dataset.k === 'off') return run(b, async () => { await post('/app/clinic/pin/off'); set(false); close(); toast(tr('Код экрана убран')); });
      const f = $('form', d), pin = f.elements.pin.value, no = !/^\d{6}$/.test(pin) ? tr('Нужно ровно 6 цифр') : pin !== f.elements.again.value ? tr('Коды не совпали') : '';
      $('.error', d).textContent = no; if (no) return;
      return run(b, async () => { await putJson('/app/clinic/pin', { pin }); set(true); close(); toast(tr('Код экрана сохранён')); });
    } });
    $('form', box).onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); $('[data-k=save]', box).click(); } };
  };
  async function sessions() {
    const list = await get('/app/me/sessions'); if (!alive()) return;
    draw($('#ses', el), html`<h2>Где выполнен вход</h2>${list.length ? html`<ul class="rows">${list.map((s) => html`<li><div><b>${systemOf(s.userAgent)}</b><small>Вход ${when(s.createdAt)}. Активность ${when(s.lastSeenAt)}</small></div>${s.current ? tag(tr('Этот компьютер'), 'green') : html`<button class="btn small" data-end="${s.id}">Завершить</button>`}</li>`)}</ul>` : empty(tr('Нет данных'))}`);
  }
  if (!m) $('#ses', el).onclick = (e) => { const b = e.target.closest('[data-end]'); if (b) confirmDialog(tr('Завершить сеанс?'), tr('На том устройстве нужно будет войти снова.'), tr('Завершить'), async () => { await post(`/app/me/sessions/${b.dataset.end}/revoke`); toast(tr('Сеанс завершён')); await sessions(); }); };
  $('[data-out]', el).onclick = askLogout;
  if (m) $('[data-pin]', el).onclick = pinDialog;
  await Promise.all([(!m || owner) && subscriptionCard($('#sub', el), alive), can('chats') && key(), m ? owner && security() : sessions()]);
  const t = setInterval(() => { if (can('chats') && !$('#dlg').open && E2?.state() === 'ready') key().catch(() => {}); }, 10000);
  return () => clearInterval(t);
}
