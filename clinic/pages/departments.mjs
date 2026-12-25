// Отделения: вкладка раздела «Сотрудники». Отделение врача решает, чьи записи видит сотрудник, которому открыты только отделения.
import { $, $$, api, confirmDialog, dialog, draw, empty, get, html, loading, plural, post, run, toast } from '../core.mjs';
import { tr, word } from '../i18n.mjs';

const U = '/app/clinic/departments';
/** el: место вкладки. edit: можно ли менять. Возвращает { form }: окно нового отделения открывает кнопка в шапке раздела. */
export async function departments(el, { alive, edit }) {
  draw(el, loading);
  let list = [], doctors = [];
  const load = async () => { const r = await get(U); if (alive()) { list = r.departments; doctors = r.doctors; render(); } };
  const done = async (text) => { toast(text); await load(); };
  const of = (id) => doctors.filter((d) => d.departmentId === id), names = (l) => l.map((x) => x.name).join(', '), nurses = (d) => d.members.filter((m) => m.post === 'nurse'), rest = (d) => d.members.filter((m) => m.post !== 'nurse');
  function render() {
    const free = of(null);
    draw(el, html`${list.length ? html`<section class="card"><ul class="rows">${list.map((d) => html`<li><button data-open data-d="${d.id}" ${edit ? '' : 'disabled'}><div><b>${d.name}</b><small>${d.head ? tr`Заведующий: ${d.head}` : tr('Заведующий не назначен')}</small><small>${of(d.id).length ? tr`Врачи: ${names(of(d.id))}` : tr('Врачей пока нет')}</small>${nurses(d).length > 0 && html`<small>${tr`Медсёстры: ${names(nurses(d))}`}</small>`}${rest(d).length > 0 && html`<small>${tr`Другие сотрудники: ${names(rest(d))}`}</small>`}</div><span class="tag">${plural(of(d.id).length, tr('врач'), tr('врача'), tr('врачей'))}</span></button></li>`)}</ul></section>`
      : html`<section class="card">${empty(tr('Отделений пока нет. Создайте первое и выберите его врачей'))}</section>`}
      ${list.length > 0 && free.length > 0 && html`<p class="muted small">${tr`Без отделения: ${names(free)}. Их видят только те, кому открыт весь медцентр.`}</p>`}`);
  }
  function form(d) {
    const where = (x) => (x.departmentId && x.departmentId !== d?.id ? tr`сейчас: ${list.find((y) => y.id === x.departmentId)?.name || ''}` : word(x.specialty));
    dialog(d ? d.name : tr('Новое отделение'), html`<label>Название<input name="name" minlength="2" maxlength="80" value="${d?.name || ''}" placeholder="Например: Кардиология" required></label>
      ${doctors.length ? html`<fieldset class="perms"><legend>Врачи отделения. У врача может быть только одно</legend>${doctors.map((x) => html`<label class="check"><input type="checkbox" name="doctor" value="${x.id}" ${d && x.departmentId === d.id ? 'checked' : ''}><span>${x.name}${where(x) && html`<small class="muted">${where(x)}</small>`}</span></label>`)}</fieldset>` : html`<p class="muted">В медцентре пока нет врачей. Сначала пригласите их в разделе «Врачи».</p>`}
      <p class="muted small">Врач и его пациенты сразу станут видны сотрудникам этого отделения и закроются для прежнего. Заведующего назначают в карточке сотрудника.</p>
      <div class="actions">${d && html`<button type="button" class="btn danger" data-k="end">В архив</button>`}<button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
      onClick: (b, close, w) => {
        if (b.dataset.k === 'end') return confirmDialog(tr('Убрать отделение в архив?'), tr`${d.name} исчезнет из списков. Сначала переведите из него врачей и сотрудников.`, tr('В архив'), async () => { await post(`${U}/${d.id}/archive`); await done(tr('Отделение в архиве')); });
        run(b, async () => {
          const f = $('form', w); if (!f.reportValidity()) return;
          const body = { name: f.elements.name.value.trim(), doctorIds: $$('[name=doctor]:checked', w).map((i) => i.value) };
          await (d ? api('PATCH', `${U}/${d.id}`, body) : post(U, body)); close(); await done(d ? tr('Сохранено') : tr('Отделение создано'));
        });
      } });
  }
  el.onclick = (e) => { const b = e.target.closest('[data-d]'); if (b && edit) form(list.find((d) => d.id === b.dataset.d)); };
  await load();
  return { form };
}
