// Отделения: вкладка раздела «Сотрудники». Отделение врача решает, чьи записи видит сотрудник, которому открыты только отделения.
import { $, $$, api, confirmDialog, dialog, draw, empty, get, getBranches, html, loading, place as here, plural, post, run, toast } from '../core.mjs';
import { tr, word } from '../i18n.mjs';

const U = '/app/clinic/departments';
/** el: место вкладки. edit: можно ли менять. Возвращает { form }: окно нового отделения открывает кнопка в шапке раздела. */
export async function departments(el, { alive, edit }) {
  draw(el, loading);
  let list = [], all = [], doctors = [], branches = [];
  const load = async () => { const [r, b] = await Promise.all([get(U), getBranches()]); if (alive()) { branches = b; list = here() ? r.departments.filter((d) => d.branchId === here()) : r.departments; all = r.departments; doctors = r.doctors; render(); } };
  const done = async (text) => { toast(text); await load(); };
  const of = (id) => doctors.filter((d) => d.departmentIds.includes(id)), names = (l) => l.map((x) => x.name).join(', '), place = (d) => (branches.length > 1 ? word(branches.find((b) => b.id === d.branchId)?.name) : '');
  function render() {
    const free = doctors.filter((d) => !d.departmentIds.length);
    draw(el, html`${list.length ? html`<section class="card"><ul class="rows">${list.map((d) => html`<li><button data-open data-d="${d.id}" ${edit ? '' : 'disabled'}><div><b>${d.name}</b>${place(d) && html`<small>${place(d)}</small>`}<small>${d.head ? tr`Заведующий: ${d.head}` : tr('Заведующий не назначен')}</small><small>${of(d.id).length ? tr`Врачи: ${names(of(d.id))}` : tr('Врачей пока нет')}</small>${d.members.length > 0 && html`<small>${tr`Другие сотрудники: ${names(d.members)}`}</small>`}</div><span class="tag">${plural(of(d.id).length, tr('врач'), tr('врача'), tr('врачей'))}</span></button></li>`)}</ul></section>`
      : html`<section class="card">${empty(tr('Отделений пока нет. Создайте первое и выберите его врачей'))}</section>`}
      ${list.length > 0 && free.length > 0 && html`<p class="muted small">${tr`Без отделения: ${names(free)}. Их не видит ни один заведующий.`}</p>`}`);
  }
  function form(d) {
    let branch = d?.branchId || here() || branches[0]?.id;
    /** Врачи. Отделение в этом филиале у врача одно: рядом видно, откуда он перейдёт. */
    const pick = (on) => doctors.map((x) => { const now = all.find((y) => y.id !== d?.id && y.branchId === branch && x.departmentIds.includes(y.id)); return html`<label class="check"><input type="checkbox" name="doctor" value="${x.id}" ${on(x) ? 'checked' : ''}><span>${x.name}<small class="muted">${now ? tr`сейчас: ${now.name}` : word(x.specialty)}</small></span></label>`; });
    const dlg = dialog(d ? d.name : tr('Новое отделение'), html`<label>Название<input name="name" minlength="2" maxlength="80" value="${d?.name || ''}" placeholder="Например: Кардиология" required></label>${branches.length > 1 && html`<label>Филиал<select name="branch">${branches.map((b) => html`<option value="${b.id}" ${b.id === branch ? 'selected' : ''}>${word(b.name)}</option>`)}</select></label><div id="moved"></div>`}
      ${doctors.length ? html`<fieldset class="perms"><legend>${branches.length > 1 ? tr('Врачи отделения. В одном филиале у врача одно отделение') : tr('Врачи отделения. У врача может быть только одно')}</legend><div id="docs">${pick((x) => d && x.departmentIds.includes(d.id))}</div></fieldset>` : html`<p class="muted">В медцентре пока нет врачей. Сначала пригласите их в разделе «Врачи».</p>`}
      <p class="muted small">Врач и его пациенты сразу станут видны сотрудникам этого отделения и закроются для прежнего. Заведующего назначают в карточке сотрудника.</p>
      <div class="actions">${d && html`<button type="button" class="btn danger" data-k="end">В архив</button>`}<button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
      onClick: (b, close, w) => {
        if (b.dataset.k === 'end') return confirmDialog(tr('Убрать отделение в архив?'), tr`${d.name} исчезнет из списков. Сначала переведите из него врачей и сотрудников.`, tr('В архив'), async () => { await post(`${U}/${d.id}/archive`); await done(tr('Отделение в архиве')); });
        run(b, async () => {
          const f = $('form', w); if (!f.reportValidity()) return;
          const body = { name: f.elements.name.value.trim(), ...(branches.length > 1 && branch !== d?.branchId ? { branchId: branch } : {}), doctorIds: $$('[name=doctor]:checked', w).map((i) => i.value) };
          await (d ? api('PATCH', `${U}/${d.id}`, body) : post(U, body)); close(); await done(d ? tr('Сохранено') : tr('Отделение создано'));
        });
      } });
    /** До сохранения показать, у кого вместе с отделением сменится филиал. Не узнали: выбор возвращается, вслепую не переносим. */
    async function moved(sel, was) {
      const save = $('[data-k=save]', dlg), box = $('#moved', dlg); draw(box, ''); save.disabled = false;
      if (!d || branch === d.branchId) return;
      const to = branch; save.disabled = true;
      const ok = await run(null, async () => {
        const { people, ended = [] } = await api('PATCH', `${U}/${d.id}`, { branchId: to, check: true }); if (branch !== to) return;
        if (people.length || ended.length) draw(box, html`${people.length > 0 && html`<p class="muted">${tr`Вместе с отделением филиал сменится у сотрудников: ${names(people)}. Они увидят филиал «${word(branches.find((b) => b.id === to)?.name)}», а прежний останется только у тех, у кого там есть другое отделение.`}</p>`}${ended.length > 0 && html`<p class="muted">${tr`Замещение закончится: ${ended.join(', ')}. После переноса оно открыло бы лишнее.`}</p>`}`);
      });
      if (branch !== to) return;
      save.disabled = false; if (!ok) { sel.value = was; sel.dispatchEvent(new Event('change')); }
    }
    $('[name=branch]', dlg)?.addEventListener('change', (e) => { const was = branch; branch = e.target.value; moved(e.target, was); const on = $$('[name=doctor]:checked', dlg).map((i) => i.value); draw($('#docs', dlg), html`${pick((x) => on.includes(x.id))}`); });
  }
  el.onclick = (e) => { const b = e.target.closest('[data-d]'); if (b && edit) form(list.find((d) => d.id === b.dataset.d)); };
  await load();
  return { form };
}
