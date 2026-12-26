// Часы врачей: выбор кабинета и предупреждение, когда график медцентра сузили. Общее для разделов «Врачи», «Смены врачей», «График» и «Записи».
import { dialog, html } from './core.mjs';
import { tr } from './i18n.mjs';

/** Кабинет обязателен, если у филиала они есть: иначе двух врачей можно случайно посадить в один. */
export const roomSelect = (br, on, name = 'room') => html`<select name="${name}" aria-label="Кабинет" ${br.rooms.length ? 'required' : ''}>${br.rooms.some((r) => r.id === on) ? '' : html`<option value="">${br.rooms.length ? tr('Выберите кабинет') : tr('Без кабинета')}</option>`}${br.rooms.map((r) => html`<option value="${r.id}" ${r.id === on ? 'selected' : ''}>${r.name}</option>`)}</select>`;

/** Ответ сервера на новый график медцентра: сколько смен и записей осталось вне его. go: можно ли открыть смены. */
export function warnOutside({ outside }, go) {
  if (!outside?.shifts && !outside?.appts) return;
  dialog(tr('Часть часов врачей вне графика'), html`<p class="muted">Прежние смены и записи не удалены. Проверьте их: часы можно изменить, записи перенести или отменить.</p>
    <dl><dt>Смен вне графика</dt><dd>${outside.shifts}</dd><dt>Записей пациентов</dt><dd>${outside.appts}</dd></dl>
    <div class="actions"><button type="button" class="btn" data-k="close">Понятно</button>${go && html`<button type="button" class="btn primary" data-k="go">Открыть смены</button>`}</div>`, { onClick: (b, close) => { close(); go('shifts'); } });
}
