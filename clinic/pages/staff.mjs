// Сотрудники: структура, список и отделения. Владелец видит всех, остальные только своих подчинённых. Наборы прав у владельца.
import { $, api, dialog, draw, empty, get, getBranches, html, loading, place, post, putJson, run, tag, toast } from '../core.mjs';
import { departments } from './departments.mjs';
import { cutNote, day, lost, memberCard, memberForm, standLine, status, warnKey } from '../member.mjs';
import { PERM, POST, appoints, permBoxes, positionOf, postOf, readPerms } from '../perms.mjs';
import { afterCut } from '../secure.mjs';
import { teamCard, teamSteps, tree } from '../team.mjs';
import { tr, word } from '../i18n.mjs';

const STATUS = { work: tr('Кроме уволенных'), active: tr('Работают'), invited: tr('Ждут ключ'), suspended: tr('Приостановлены'), dismissed: tr('Уволены') };

export default async function (el, { me: { member: me }, alive, go, can, arg }) {
  draw(el, loading);
  const owner = me.role === 'owner', edits = can('staff.manage') && appoints(me).length > 0, builds = can('departments.manage');
  const ctx = { me, members: [], roles: [], branches: [], depts: [], doctors: [], done: async (text) => { if (text) toast(text); await load(); }, history: can('audit.view') ? (id) => go('history', id) : null };
  const TABS = [['tree', tr('Структура')], ...(me.post === 'head' ? [] : [['list', tr('Список')]]), ...(me.post === 'admin' ? [] : [['departments', tr('Отделения')]])], want = { q: '', branch: place(), post: '', dept: '', status: 'work' };
  let tab = 'tree', box = null;
  async function load() {
    const [members, roles, branches, d] = await Promise.all([get('/app/clinic/members'), owner ? get('/app/clinic/roles') : [], getBranches(), get('/app/clinic/departments')]);
    if (!alive()) return;
    Object.assign(ctx, { members, roles, branches, depts: d.departments, doctors: d.doctors });
    if (tab !== 'departments') render();
  }
  const top = () => html`<header class="head"><div><h1>Сотрудники</h1><p class="muted">${owner ? tr('У каждого свой вход, свои права и своя история действий') : me.post === 'head' ? tr('Ваше отделение и его врачи') : tr('Здесь ваши подчинённые')}</p></div>${tab === 'departments' ? builds && html`<button class="btn primary" data-newdept>Создать отделение</button>` : edits && html`<button class="btn primary" data-new>Добавить сотрудника</button>`}</header>
      <div class="bar"><div class="chips">${TABS.map(([k, t]) => html`<button class="chip ${k === tab ? 'on' : ''}" data-tab="${k}" aria-pressed="${k === tab}">${t}</button>`)}</div></div>`;
  async function show(k) {
    tab = k; box = null;
    if (k !== 'departments') { render(); return load(); }
    draw(el, html`${top()}<div id="depts"></div>`);
    box = await departments($('#depts', el), { alive: () => alive() && tab === k, edit: builds });
  }
  function render() {
    if (tab === 'tree') {
      const steps = owner ? teamSteps(ctx.members, ctx.depts, ctx.branches) : [];
      return draw(el, html`${top()}${steps.some((s) => !s[2]) && teamCard(steps)}<section class="card">${tree(place() ? { ...ctx, branches: ctx.branches.filter((b) => b.id === place()), depts: ctx.depts.filter((d) => d.branchId === place()), members: ctx.members.filter((m) => !m.branchIds.length || m.branchIds.includes(place())) } : ctx)}</section>`);
    }
    const pick = (name, label, all, items) => html`<select data-f="${name}" aria-label="${label}"><option value="">${all}</option>${items.map(([k, t]) => html`<option value="${k}" ${want[name] === k ? 'selected' : ''}>${t}</option>`)}</select>`;
    draw(el, html`${top()}<div class="bar filters"><input type="search" data-f="q" value="${want.q}" placeholder="Поиск по имени" aria-label="Поиск по имени" maxlength="80">${ctx.branches.length > 1 && !place() && pick('branch', tr('Филиал'), tr('Все филиалы'), ctx.branches.map((b) => [b.id, word(b.name)]))}${pick('post', tr('Должность'), tr('Все должности'), Object.entries(POST).filter(([k]) => owner || appoints(me).includes(k)))}
        ${ctx.depts.length > 0 && pick('dept', tr('Отделение'), tr('Все отделения'), ctx.depts.map((d) => [d.id, d.name]))}<select data-f="status" aria-label="Статус">${Object.entries(STATUS).map(([k, t]) => html`<option value="${k}" ${want.status === k ? 'selected' : ''}>${t}</option>`)}</select></div>
      <section class="card" id="people"></section>
      ${owner && html`<section class="card"><div class="split"><h2>Наборы прав</h2><button class="btn small" data-newrole>Создать набор</button></div><p class="muted">Готовые права для других должностей: бухгалтера, маркетолога и так далее</p>${ctx.roles.length ? html`<ul class="rows">${ctx.roles.map((r) => html`<li><button data-open data-r="${r.id}"><div><b>${r.name}</b><small>${r.permissions.map((p) => PERM[p]).join(', ') || tr('Без прав')}</small></div>${tag(tr('Назначен: ') + r.members)}</button></li>`)}</ul>` : empty(tr('Например: «Бухгалтер» или «Менеджер». Набор можно назначить нескольким сотрудникам'))}</section>`}`);
    people();
  }
  function people() {
    const q = want.q.trim().toLowerCase(), list = ctx.members.filter((m) => (want.status === 'work' ? ['active', 'invited', 'suspended'].includes(m.status) : m.status === want.status) && (!want.branch || !m.branchIds.length || m.branchIds.includes(want.branch)) && (!want.post || m.post === want.post) && (!want.dept || m.departmentIds.includes(want.dept)) && (!q || m.name.toLowerCase().includes(q)));
    draw($('#people', el), list.length ? html`<ul class="rows">${list.map((m) => html`<li><button data-open data-m="${m.id}"><span class="ava">${m.name.slice(0, 1).toUpperCase()}</span><div><b>${m.name}</b><small>${[postOf(m), positionOf(m), m.departments.join(', '), m.accessUntil && tr('доступ до ') + day(m.accessUntil)].filter(Boolean).join(', ')}</small>${m.boss && html`<small>${tr`Подчиняется: ${m.boss}`}</small>`}${standLine(m) && html`<small>${standLine(m)}</small>`}</div>${m.rightsChanged && tag(tr('Права изменены'), 'yellow')}${tag(...status(m))}</button></li>`)}</ul>` : empty(ctx.members.length ? tr('Никого не нашли') : tr('Подчинённых пока нет')));
  }
  function roleForm(r) {
    const had = r?.members > 0 && r.permissions.includes('chats');
    const dlg = dialog(r ? tr('Набор прав') : tr('Новый набор прав'), html`<label>Название<input name="name" minlength="2" maxlength="60" value="${r?.name || ''}" placeholder="Например: Бухгалтер" required></label>${permBoxes(r?.permissions || [])}
      ${r?.members > 0 && html`<p class="muted small">Права всех, кому назначен этот набор, изменятся сразу.</p>`}${cutNote()}<div class="actions">${r && html`<button type="button" class="btn" data-k="del">Удалить</button>`}<button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
      onClick: (b, close, d) => run(b, async () => {
        if (b.dataset.k === 'del') { await api('DELETE', '/app/clinic/roles/' + r.id); close(); return ctx.done(tr('Набор удалён')); }
        if (!$('form', d).reportValidity()) return;
        const body = { name: $('[name=name]', d).value.trim(), permissions: readPerms(d) }, cut = lost(had, d);
        await (r ? putJson('/app/clinic/roles/' + r.id, body) : post('/app/clinic/roles', body)); close(); await ctx.done(tr('Сохранено'));
        if (cut) setTimeout(afterCut, 300);
      }) });
    $('form', dlg).addEventListener('change', () => warnKey(had, dlg));
  }
  /** Шаг настройки команды: «departments» или «new:должность:филиал». */
  async function step(k) {
    if (k === 'departments') { await show('departments'); return box?.form(); }
    const [, p, branch] = k.split(':'); memberForm(ctx, null, { post: p, branch });
  }
  el.oninput = (e) => { const f = e.target.dataset.f; if (f) { want[f] = e.target.value; people(); } };
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.tab && d.tab !== tab) return run(null, () => show(d.tab));
    if (d.step) return run(null, () => step(d.step));
    if ('newdept' in d) return box?.form();
    if ('new' in d) memberForm(ctx); if ('newrole' in d) roleForm();
    if (d.m) memberCard(ctx, ctx.members.find((m) => m.id === d.m)); if (d.r) roleForm(ctx.roles.find((r) => r.id === d.r));
  };
  await load();
  if (!arg || !alive()) return;
  const who = ctx.members.find((m) => m.id === arg);
  if (who) memberCard(ctx, who); else if (owner && /^(departments|new:)/.test(arg)) await step(arg);
}
