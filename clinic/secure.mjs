// Ключ переписки: открыть её на этом компьютере, код восстановления, подключение других устройств. Само шифрование в e2ee.js (общий с приложением).
import { $, dialog, draw, errText, get, html, run, toast, when } from './core.mjs';
import { tr } from './i18n.mjs';

export const E2 = window.HKE2EE;

/** Состояние ключа: ready, restore, unsupported, error, off. */
export const ready = () => (E2 ? E2.init() : Promise.resolve('unsupported'));

export function restoreDialog(done) {
  const k = E2.server() || {};
  let link = null;
  const ok = (close) => { link = null; close(); toast(tr('Переписка открыта на этом компьютере')); done?.(); };
  const ask = html`<button type="button" class="btn ${k.hasBackup ? '' : 'primary'}" data-k="link">Запросить с телефона</button>`;
  dialog(tr('Открыть переписку'), html`<p class="muted">Переписка зашифрована ключом, который хранится только на ваших устройствах.</p>
    <h3>С телефона</h3><p class="muted">Откройте HealKap на телефоне, где переписка уже видна, и подтвердите вход.</p><div id="lk">${ask}</div>
    ${k.hasBackup && html`<h3>Код восстановления</h3><label>Код<input name="code" autocomplete="off" spellcheck="false" placeholder="XXXX XXXX XXXX XXXX XXXX XXXX"></label><p class="error" role="alert"></p><button type="button" class="btn primary" data-k="code">Открыть переписку</button>`}
    <p class="muted small">Если нет ни телефона, ни кода, новый ключ создаётся в приложении на телефоне.</p>`, {
    onClose: () => link?.cancel(),
    onClick: (b, close, d) => run(b, async () => {
      if (b.dataset.k === 'code') {
        try { await E2.restoreWithCode($('[name=code]', d).value); ok(close); }
        catch (e) { $('.error', d).textContent = e.code === 'bad_code' ? tr('Код не подходит. Проверьте его') : e.code === 'key_changed' ? tr('Этот код от прежнего ключа') : errText(e); }
      }
      if (b.dataset.k === 'link') {
        const L = link = await E2.requestLink(), box = $('#lk', d);
        if (!d.open || !box) return L.cancel();
        draw(box, html`<p>На телефоне появится вопрос. Проверьте, что там такой же код:</p><div class="code">${L.code}</div><p class="muted">Ждём подтверждения…</p>`);
        L.done.then(() => { if (link === L) ok(close); }).catch((e) => { if (link !== L) return; link = null; draw(box, html`<p class="error">${errText(e)}</p>${ask}`); });
      }
    }),
  });
}

export function backupDialog(done) {
  const has = E2.server()?.hasBackup;
  dialog(tr('Код восстановления'), html`<p>С этим кодом переписка откроется на новом телефоне или компьютере, даже если старых устройств уже нет.</p>${has && html`<p class="muted">Код уже создан. После создания нового прежний перестанет действовать.</p>`}<div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="make">Создать код</button></div>`, {
    onClick: (b, close, d) => run(b, async () => {
      if (b.dataset.k === 'copy') { await navigator.clipboard.writeText($('.code', d).textContent); return toast(tr('Код скопирован')); }
      const code = await E2.makeBackup();
      draw($('.dlg-body', d), html`<p>Сохраните код. Он показывается один раз, HealKap его не хранит и восстановить не сможет.</p><div class="code">${code}</div><p class="muted">Не закрывайте кабинет ещё минуту: сохраняется зашифрованная копия переписки.</p><div class="actions"><button type="button" class="btn" data-k="copy">Скопировать</button><button type="button" class="btn primary" data-k="close">Готово</button></div>`);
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

/** Прежний код восстановления после смены ключа не подходит: предложить новый. */
export function lostBackup() {
  if (!E2?.takeLostBackup()) return;
  dialog(tr('Нужен новый код восстановления'), html`<p>Ключ переписки сменился, потому что один из сотрудников или устройств больше не работает с медцентром. Прежний код восстановления к новому ключу не подходит.</p><div class="actions"><button type="button" class="btn" data-k="close">Позже</button><button type="button" class="btn primary" data-k="new">Создать новый код</button></div>`,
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
