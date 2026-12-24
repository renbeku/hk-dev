import { $, confirmDialog, draw, empty, get, html, loading, post, run, tag, toast, when } from '../core.mjs';
import { E2, backupDialog, ready, restoreDialog } from '../secure.mjs';
import { logout } from '../main.mjs';

const device = (ua) => (/HealKapDesktop/.test(ua) ? 'Программа для компьютера' : /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : 'Устройство');

export default async function (el, { me, alive }) {
  draw(el, html`<header class="head"><div><h1>Настройки</h1></div></header><div class="cols"><section class="card" id="acc"></section><section class="card" id="key"></section></div><section class="card" id="ses">${loading}</section>`);
  draw($('#acc', el), html`<h2>Аккаунт</h2><dl><dt>Медцентр</dt><dd>${me.name}</dd><dt>Логин</dt><dd>${me.login}</dd><dt>Почта</dt><dd>${me.emailMask || 'Не указана'}</dd></dl><p class="muted small">Пароль, почта и защита входа меняются в приложении на телефоне</p><button class="btn danger" data-out>Выйти</button>`);

  async function key() {
    const st = await ready(), links = st === 'ready' ? await E2.pendingLinks().catch(() => []) : [];
    if (!alive()) return;
    const k = E2?.server() || {};
    draw($('#key', el), html`<h2>Шифрование переписки</h2>${st === 'ready' ? html`<p>${tag('Переписка открыта на этом компьютере', 'green')}</p>
      ${links.map((l, i) => html`<div class="banner"><span>${l.device || 'Новое устройство'} просит открыть вашу переписку. Код на нём должен быть ${l.code}</span><button class="btn small" data-no="${i}">Отклонить</button><button class="btn small primary" data-yes="${i}">Открыть</button></div>`)}
      <p class="muted">${k.hasBackup ? 'Код восстановления создан.' : 'Код восстановления не создан. Без него переписка пропадёт, если потерять все устройства.'}</p><button class="btn" data-backup>${k.hasBackup ? 'Создать новый код' : 'Создать код восстановления'}</button>`
      : st === 'restore' ? html`<p>На этом компьютере переписка ещё закрыта.</p><button class="btn primary" data-restore>Открыть переписку</button>` : html`<p class="muted">Ключ не загрузился. Проверьте интернет.</p><button class="btn" data-again>Повторить</button>`}`);
    $('#key', el).onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
      if (d.yes) run(b, async () => { await E2.approveLink(links[d.yes]); toast('Переписка открыта на новом устройстве'); await key(); });
      if (d.no) run(b, async () => { await E2.declineLink(links[d.no]); await key(); });
      if ('backup' in d) backupDialog(key);
      if ('restore' in d) restoreDialog(key);
      if ('again' in d) run(b, key);
    };
  }
  async function sessions() {
    const list = await get('/app/me/sessions'); if (!alive()) return;
    draw($('#ses', el), html`<h2>Где выполнен вход</h2>${list.length ? html`<ul class="rows">${list.map((s) => html`<li><div><b>${device(s.userAgent)}</b><small>Вход ${when(s.createdAt)}. Активность ${when(s.lastSeenAt)}</small></div>${s.current ? tag('Этот компьютер', 'green') : html`<button class="btn small" data-end="${s.id}">Завершить</button>`}</li>`)}</ul>` : empty('Нет данных')}`);
  }
  $('#ses', el).onclick = (e) => { const b = e.target.closest('[data-end]'); if (b) confirmDialog('Завершить сеанс?', 'На том устройстве нужно будет войти снова.', 'Завершить', async () => { await post(`/app/me/sessions/${b.dataset.end}/revoke`); toast('Сеанс завершён'); await sessions(); }); };
  $('[data-out]', el).onclick = () => confirmDialog('Выйти из кабинета?', 'Ключ переписки останется на этом компьютере в защищённом виде. После входа она снова откроется.', 'Выйти', logout);
  await Promise.all([key(), sessions()]);
  const t = setInterval(() => { if (!$('#dlg').open && E2?.state() === 'ready') key().catch(() => {}); }, 10000);
  return () => clearInterval(t);
}
