// Люди без входа в кабинет: медсёстры, уборщики, охрана. Форма общая для списка персонала и страницы человека.
import { $, $$, api, dialog, html, localDay, place, post, run, toast } from './core.mjs';
import { tr, word } from './i18n.mjs';

const JOBS = [tr('Медсестра'), tr('Санитар'), tr('Лаборант'), tr('Уборщик'), tr('Охранник'), tr('Водитель'), tr('Бухгалтер'), tr('Техник')];
/** ctx: { branches, depts, done(текст, ключ) }. p: человек, если его меняют. */
export function personForm({ branches, depts, done }, p = null) {
  const many = branches.length > 1, on = p ? p.branchIds : many ? [place()].filter(Boolean) : [branches[0].id];
  const dlg = dialog(p ? p.name : tr('Человек без входа'), html`<label>ФИО<input name="name" minlength="2" maxlength="120" value="${p?.name || ''}" required></label>
      <label>Должность<input name="position" list="jobs" minlength="2" maxlength="80" value="${word(p?.position || '')}" placeholder="Например: Медсестра" required></label><datalist id="jobs">${JOBS.map((j) => html`<option value="${j}">`)}</datalist>
      ${many && html`<fieldset class="perms"><legend>В каких филиалах работает</legend>${branches.map((b) => html`<label class="check"><input type="checkbox" name="branch" value="${b.id}" ${on.includes(b.id) ? 'checked' : ''}><span>${word(b.name)}</span></label>`)}</fieldset>`}
      ${depts.length > 0 && html`<fieldset class="perms" id="mine"><legend>Отделение, если есть</legend>${depts.map((d) => html`<label class="check" data-of="${d.branchId}"><input type="checkbox" name="dept" value="${d.id}" ${p?.departmentIds.includes(d.id) ? 'checked' : ''}><span>${many ? `${d.name}, ${word(branches.find((b) => b.id === d.branchId)?.name)}` : d.name}</span></label>`)}</fieldset>`}
      <div class="two"><label>Телефон<input name="phone" type="tel" maxlength="20" placeholder="+37477123456" value="${p?.phone || ''}"></label><label>Почта<input name="email" type="email" maxlength="120" value="${p?.email || ''}"></label></div>
      <label>Работает с<input name="startedOn" type="date" value="${p ? p.startedOn || '' : localDay()}"></label>
      <p class="muted small">Войти в кабинет этот человек не сможет. Телефон и почта хранятся зашифрованными. Предупредите его, что медцентр хранит эти данные.</p>
      <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
    onClick: (b, close, d) => run(b, async () => {
      const f = $('form', d); if (!f.reportValidity()) return;
      const v = Object.fromEntries(new FormData(f)), branchIds = many ? $$('[name=branch]:checked', d).map((i) => i.value) : on;
      if (!branchIds.length) return toast(tr('Выберите хотя бы один филиал'));
      const body = { name: v.name.trim(), position: v.position.trim(), branchIds, departmentIds: $$('[name=dept]:checked', d).filter((i) => !i.closest('[hidden]')).map((i) => i.value), phone: v.phone.replace(/[^+\d]/g, ''), email: v.email.trim(), startedOn: v.startedOn || null };
      const r = await (p ? api('PATCH', '/app/clinic/people/' + p.key.slice(2), body) : post('/app/clinic/people', body));
      close(); await done(p ? tr('Сохранено') : tr('Человек добавлен'), r.key);
    }) });
  /** Отделения только выбранных филиалов. */
  function fit() {
    if (!many || !$('#mine', dlg)) return;
    const list = $$('[name=branch]:checked', dlg).map((i) => i.value); let n = 0;
    $$('[data-of]', dlg).forEach((l) => { l.hidden = !list.includes(l.dataset.of); n += !l.hidden; }); $('#mine', dlg).hidden = !n;
  }
  $('form', dlg).addEventListener('change', (e) => { if (e.target.name === 'branch') fit(); }); fit();
}
