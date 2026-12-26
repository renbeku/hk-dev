// Ключ переписки: открыть её на этом компьютере, код восстановления, подключение других устройств. Само шифрование в e2ee.js (общий с приложением).
import { $, dialog, draw, errText, get, html, run, toast, when } from './core.mjs';
import { confirmIdentity } from './access.mjs';
import { tr } from './i18n.mjs';

export const E2 = window.HKE2EE;

/** Сохранить здесь ещё не открытые сообщения: новое устройство их уже не расшифрует. На кнопке видно, сколько готово. */
async function gather(b) {
  const label = b.textContent;
  try { return await E2.gather((n, all) => { b.textContent = `${n} / ${all}`; }); } finally { b.textContent = label; }
}
/** Не всё загрузилось: решает человек. true: можно продолжать. */
async function prepare(b) {
  const r = await gather(b);
  if (!r.failed && !r.pending) return true;
  return new Promise((ok) => {
    let go = false;
    dialog(tr('Готовы не все сообщения'), html`${r.failed > 0 && html`<p>Не загрузились сообщения: ${r.failed}. Проверьте интернет и нажмите «Открыть» ещё раз.</p>`}${r.pending > 0 && html`<p>Ждут, когда вы подтвердите новый ключ собеседника: ${r.pending}.</p>`}<p class="muted">Если продолжить сейчас, на новом устройстве эти сообщения не откроются. Здесь они останутся.</p><div class="actions"><button type="button" class="btn" data-k="go">Продолжить без них</button><button type="button" class="btn primary" data-k="close">Назад</button></div>`,
      { onClick: (x, close) => { go = true; close(); }, onClose: () => ok(go) });
  });
}

/** Запросы других компьютеров открыть переписку: полоса вверху любого раздела. Не окно, чтобы Enter при наборе текста случайно не отдал ключ. */
let asked = new Set();
export async function showAsks(el, alive) {
  const list = E2?.state() === 'ready' ? await E2.pendingLinks().catch(() => null) : [];
  if (!list || !alive() || !el.isConnected || el.querySelector('[disabled]')) return;   // во время ответа полосу не перерисовываем
  const who = (l) => l.device || tr('Новое устройство');
  const key = list.map((l) => l.id).join();
  for (const l of list) if (!asked.has(l.id)) { asked.add(l.id); window.hkDesktop?.notify(tr('Запрос на открытие переписки'), who(l), 'chats'); }
  if (el.dataset.ids === key) return;
  el.dataset.ids = key;
  draw(el, html`${list.map((l, i) => html`<div class="ask-key"><span><b>${who(l)}</b> просит открыть переписку медцентра. Откройте, только если там такой же код:</span><b class="num">${l.code}</b><button class="btn small" data-no="${i}">Отклонить</button><button class="btn small primary" data-yes="${i}">Открыть</button></div>`)}`);
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const yes = 'yes' in b.dataset, l = list[yes ? b.dataset.yes : b.dataset.no];
    run(b, async () => { if (yes) { if (await prepare(b)) { await E2.approveLink(l); toast(tr('Переписка открыта на новом устройстве')); } } else await E2.declineLink(l); }).then(() => showAsks(el, alive));
  };
}

/** Состояние ключа: ready, restore, unsupported, error, off. */
export const ready = () => (E2 ? E2.init() : Promise.resolve('unsupported'));

/** Перенос переписки с прежнего компьютера: до ответа, во время загрузки и при обрыве связи. Окно можно закрыть, загрузка продолжится. */
let link = null, onMoved = null;
function linkDraw() {
  const box = document.getElementById('lk'), j = link; if (!box || !j) return;
  const { n, all, off } = j.now, nk = document.getElementById('lknew'); if (nk) nk.hidden = all !== null;   // пока переписка загружается, новый ключ её бы оборвал
  draw(box, all === null ? html`<p>На другом компьютере вверху появится запрос. Проверьте, что там такой же код, и нажмите «Открыть»:</p><div class="code">${j.code}</div><p class="muted">${j.late ? tr('Прежний компьютер пока не отвечает. Откройте на нём кабинет и проверьте интернет.') : tr('Ждём подтверждения…')}</p>`
    : html`<p>Загружаем переписку</p><div class="code">${n} / ${all}</div><p class="muted">${off ? tr('Нет связи. Загрузка продолжится сама, когда связь появится.') : tr('Это окно можно закрыть, загрузка продолжится.')}</p>`);
}
function linkFollow(j) {
  if (link === j) return;
  link = j; let seen = false; linkDraw();
  j.on = () => { linkDraw(); if (!seen && j.now.all !== null && E2.state() === 'ready') { seen = true; dispatchEvent(new Event('hk-moved')); } };   // открытый чат: «ещё загружается» вместо «нет ключа»
  setTimeout(() => { if (link === j && j.now.all === null) { j.late = true; linkDraw(); } }, 30e3);
  j.done.then(() => { const f = onMoved; if (link === j) link = null; toast(tr('Переписка открыта на этом компьютере')); if (document.getElementById('lk')) $('#dlg').close(); if (f) f(); else dispatchEvent(new Event('hk-moved')); })
    .catch((e) => {
      if (link !== j) return; link = null;
      const t = e.code === 'declined' || e.code === 'timeout' ? errText(e) : tr('Перенос прервался. Откройте кабинет на прежнем компьютере и запросите переписку ещё раз.'), box = document.getElementById('lk');
      if (box) draw(box, html`<p class="error">${t}</p><button type="button" class="btn" data-k="link">Запросить с другого компьютера</button>`); else if (j.now.all !== null) toast(t);
      if (j.now.all !== null) dispatchEvent(new Event('hk-moved'));
    });
}
/** После запуска: перенос, который прервали, продолжается сам. */
export const linkResume = () => E2?.resumeLink().then((j) => { if (j) linkFollow(j); }).catch(() => {});

/** owner: вошёл владелец медцентра, ему доступен новый ключ. again: переписка уже открыта, но часть прежних сообщений сюда не попала. */
export function restoreDialog(done, owner = false, again = false) {
  const k = E2.server() || {}; onMoved = done;
  dialog(again ? tr('Вернуть переписку') : tr('Открыть переписку'), html`<p class="muted">${again ? tr('Загрузите прежние сообщения с другого компьютера или по коду восстановления.') : tr('Переписка зашифрована ключом, который хранится только на ваших устройствах.')}</p>
    <h3>С другого компьютера</h3><p class="muted">Откройте кабинет на компьютере медцентра, где переписка уже видна. Там вверху появится запрос с кодом.</p><div id="lk"><button type="button" class="btn ${k.hasBackup ? '' : 'primary'}" data-k="link">Запросить с другого компьютера</button></div>
    ${k.hasBackup && html`<h3>Код восстановления переписки</h3><label>Код<input name="code" autocomplete="off" spellcheck="false" placeholder="XXXX XXXX XXXX XXXX XXXX XXXX"></label><p class="error" role="alert"></p><button type="button" class="btn primary" data-k="code">Открыть переписку</button>`}
    ${!again && html`<div id="lknew"><p class="muted small">Если нет ни такого компьютера, ни кода восстановления, прежнюю переписку открыть нельзя.</p>${owner ? html`<button type="button" class="link" data-k="reset">Создать новый ключ</button>` : html`<p class="muted small">Начать новую может владелец медцентра.</p>`}</div>`}`, {
    onClose: () => { if (link && link.now.all === null) { link.cancel(); link = null; } onMoved = null; },
    onClick: (b, close, d) => run(b, async () => {
      if (b.dataset.k === 'reset') return resetDialog(done);
      if (b.dataset.k === 'code') {
        try { await E2.restoreWithCode($('[name=code]', d).value); close(); toast(tr('Переписка открыта на этом компьютере')); done?.(); }
        catch (e) { $('.error', d).textContent = e.code === 'bad_code' ? tr('Код не подходит. Проверьте его') : e.code === 'key_changed' ? tr('Этот код от прежнего ключа') : errText(e); }
      }
      if (b.dataset.k === 'link') { const j = await E2.requestLink(); if (!d.open || !$('#lk', d)) return j.cancel(); linkFollow(j); }
    }),
  });
  if (link) linkDraw();
}

/** Крайний случай: ни открытого компьютера, ни кода восстановления. Право и подтверждение по Passkey проверяет сервер. */
function resetDialog(done) {
  dialog(tr('Новый ключ переписки'), html`<p class="error">Прежняя переписка останется только на компьютерах, где её уже читали. На остальных вернуть её будет нельзя.</p>
    <p>Создавайте новый ключ, только если нет ни компьютера, где переписка видна, ни кода восстановления.</p><p class="muted">Остальные компьютеры отключатся от переписки, их нужно будет подключить заново. Пациенты и врачи увидят, что ключ сменился, и подтвердят его сами.</p>
    <label class="check"><input type="checkbox" name="sure"><span>Понимаю, на остальных компьютерах прежней переписки не будет</span></label><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn danger" data-k="new">Создать новый ключ</button></div>`, {
    onClick: (b, close, d) => run(b, async () => {
      if (!$('[name=sure]', d).checked) return toast(tr('Сначала поставьте галочку'));
      try { await E2.resetKey(); }
      catch (e) { if (e.code !== 'stepup_required') throw e; await confirmIdentity(); await E2.resetKey(); }
      close(); toast(tr('Новый ключ создан')); done?.(); backupDialog(done);
    }),
  });
}

export function backupDialog(done) {
  const has = E2.server()?.hasBackup;
  dialog(tr('Код восстановления переписки'), html`<p>С этим кодом переписка откроется на новом компьютере, даже если старых уже нет.</p>${has && html`<p class="muted">Код уже создан. После создания нового прежний перестанет действовать.</p>`}<div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="make">Создать код</button></div>`, {
    onClick: (b, close, d) => run(b, async () => {
      if (b.dataset.k === 'copy') { await navigator.clipboard.writeText($('.code', d).textContent); return toast(tr('Код скопирован')); }
      const g = await gather(b).catch(() => null), code = await E2.makeBackup();   // в копию должно попасть и то, что ещё не открывали
      draw($('.dlg-body', d), html`<p>Сохраните код. Он показывается один раз, HealKap его не хранит и восстановить не сможет.</p><div class="code">${code}</div><p class="muted">Не закрывайте кабинет ещё минуту: сохраняется зашифрованная копия переписки.</p>${(!g || g.failed + g.pending > 0) && html`<p>Часть новых сообщений ещё не загрузилась. Откройте их на этом компьютере, и они добавятся в копию.</p>`}<div class="actions"><button type="button" class="btn" data-k="copy">Скопировать</button><button type="button" class="btn primary" data-k="close">Готово</button></div>`);
      done?.();
    }),
  });
}

/** Код безопасности. Если ключ собеседника сменился, здесь же его подтверждают; done вызывается после подтверждения. */
export async function safetyDialog(peerId, name, done) {
  const pk = await E2.peerKey(peerId, true).catch(() => null), code = pk?.key ? await E2.safetyCode(peerId, pk.key).catch(() => null) : null;
  if (code && pk.changed) {
    dialog(tr('Новый ключ собеседника'), html`<p>Ключ шифрования собеседника (${name}) сменился. Так бывает, если он сменил телефон или создал новый ключ, но так же выглядит и подмена. Сообщения не отправляются, пока вы не подтвердите новый ключ.</p><h3>Код безопасности</h3><div class="code">${code.join(' ')}</div><p class="muted">Сверьте код с собеседником при встрече или по обычному телефону, не в этом чате. Если код другой, не подтверждайте.</p><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="trust">Подтвердить новый ключ</button></div>`, {
      onClick: (b, close) => run(b, async () => { await E2.trustPeer(peerId, pk.key); close(); toast(tr('Новый ключ подтверждён')); done?.(); }),
    });
    return;
  }
  dialog(tr('Шифрование переписки'), html`<p>Сообщения и файлы шифруются на ваших устройствах. Сервер HealKap прочитать их не может.</p>${pk?.rotatedAt && html`<p>Собеседник обновил ключ ${when(pk.rotatedAt)}. Новый ключ подписан прежним.</p>`}${code ? html`<h3>Код безопасности</h3><div class="code">${code.join(' ')}</div><p class="muted">Сравните с кодом на телефоне собеседника: ${name}. Если совпадает, переписку никто не подменяет.</p>` : html`<p class="muted">У собеседника ещё нет ключа. Сообщения подождут его и уйдут сами.</p>`}`);
}

/** Предупреждение перед сменой ключа. Нужно только тем, у кого код восстановления создан. */
export const codeLost = () => (E2?.server()?.hasBackup ? ' ' + tr('Прежний код восстановления перестанет действовать, понадобится создать новый.') : '');

/** Прежний код восстановления после смены ключа не подходит: предложить новый. */
export function lostBackup() {
  if (!E2?.takeLostBackup()) return;
  dialog(tr('Нужен новый код восстановления'), html`<p>Ключ переписки медцентра сменился. Прежний код восстановления к нему не подходит.</p><div class="actions"><button type="button" class="btn" data-k="close">Позже</button><button type="button" class="btn primary" data-k="new">Создать новый код</button></div>`,
    { onClick: (b, close) => { close(); backupDialog(); } });
}
/** После увольнения или удаления устройства: сменить ключ переписки, остальные рабочие места получат новый сами. */
export async function afterCut({ dismissed = false } = {}) {
  const r = await (E2 ? E2.rotateIfDue() : Promise.resolve(null)).catch(() => 'later');
  const shared = dismissed && (await get('/app/clinic/settings').catch(() => null))?.sharedLogin;
  if (r === 'done') toast(tr('Ключ переписки обновлён, остальные рабочие места продолжают работать'));
  if (r !== 'later' && !shared) return lostBackup();
  dialog(tr('Что ещё нужно сделать'), html`${r === 'later' && html`<p>Ключ переписки пока прежний. Он сменится сам, когда вы откроете кабинет на компьютере, где вам видна переписка.</p>`}${shared && html`<p>Включён общий вход по логину и паролю медцентра. Если уволенный сотрудник знает пароль, он сможет войти. Выключите общий вход в «Настройках» или смените пароль.</p>`}<div class="actions"><button type="button" class="btn primary" data-k="close">Понятно</button></div>`, { onClose: lostBackup });
}
