// Код пароль сотрудника: 6 цифр открывают закрытый кабинет. Создать, сменить, убрать и один раз предложить тем, у кого его нет.
import { $, dialog, html, post, putJson, run, toast } from './core.mjs';
import { pinField } from './access.mjs';
import { tr } from './i18n.mjs';

/** Окно кода. done(есть ли код) вызывается после изменения. */
export function pinDialog(me, done = () => {}) {
  const set = (on) => { me.pin = on; done(on); };
  const box = dialog(tr('Код пароль'), html`<p class="muted">Шесть цифр открывают кабинет, когда он закрыт: после ${me.lockMinutes} мин без действий, кнопкой с замком и при каждом запуске программы. Для первого входа и важных действий код пароль не подходит.</p>
    <div class="form">${pinField(tr('Новый код, 6 цифр'))}${pinField(tr('Повторите код'), 'again')}</div><p class="error" role="alert"></p>
    <div class="actions">${me.pin && html`<button type="button" class="btn danger" data-k="off">Убрать код</button>`}<button type="button" class="btn primary" data-k="save">Сохранить</button></div>`,
  { onClick: (b, close, d) => {
    if (b.dataset.k === 'off') return run(b, async () => { await post('/app/clinic/pin/off'); set(false); close(); toast(tr('Код пароль убран')); });
    const f = $('form', d), pin = f.elements.pin.value, no = !/^\d{6}$/.test(pin) ? tr('Нужно ровно 6 цифр') : pin !== f.elements.again.value ? tr('Коды не совпали') : '';
    $('.error', d).textContent = no; if (no) return;
    return run(b, async () => { await putJson('/app/clinic/pin', { pin }); set(true); close(); toast(tr('Код пароль сохранён')); });
  } });
  $('form', box).onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); $('[data-k=save]', box).click(); } };
}

/** Мягкое предложение после входа: один раз для человека на этом компьютере и не поверх другого окна. */
export function offerPin(me, still) {
  const key = 'hk_clinic_pin_offer:' + me.member?.id;
  if (!me.member || me.pin || localStorage.getItem(key)) return;
  setTimeout(() => {
    if (!still() || me.pin || document.querySelector('dialog[open]')) return;   // не вышло сейчас, предложим при следующем входе
    localStorage.setItem(key, '1');
    dialog(tr('Создайте код пароль'), html`<p class="muted">Шесть цифр, чтобы быстро открывать закрытый кабинет. Без него каждый раз понадобится код из приложения или Passkey. Создать код можно и позже в «Настройках».</p>
      <div class="actions"><button type="button" class="btn" data-k="close">Позже</button><button type="button" class="btn primary" data-k="ok">Создать</button></div>`, { onClick: (b) => { if (b.dataset.k === 'ok') pinDialog(me); } });
  }, 1500);
}
