// Персонал: структура, список всех, кто работает в центре, отделения, зарплаты и расходы. Менять можно только своих подчинённых. Наборы прав у владельца.
import { $, api, avatar, dialog, draw, empty, get, getBranches, html, icon, loading, place, post, putJson, run, tag, toast } from '../core.mjs';
import { departments } from './departments.mjs';
import { day, memberForm, standLine, status, unlogin } from '../member.mjs';
import { PERM, POST, POSTS, appoints, hires, permBoxes, postOf, readPerms, workOf } from '../perms.mjs';
import { teamCard, teamSteps, tree } from '../team.mjs';
import { personForm } from '../people.mjs';
import { center, tr, word } from '../i18n.mjs';
import { costs, salaries } from './pay.mjs';
import personPage from './person.mjs';
import memberPage from './member.mjs';

// Медсестре вход не нужен: владельцу предлагаем перевести её в персонал без входа.
const NURSE = /медсестр|медбрат|сестра|nurse|բուժք/i;
const STATUS = { work: tr('Кроме уволенных'), active: tr('Работают'), invited: tr('Ждут ключ'), suspended: tr('Приостановлены'), dismissed: tr('Уволены') };

export default async function (el, page) {
  const { me: { member: me }, alive, go, can, arg } = page;
  if (typeof arg === 'string' && !/^(departments|new:)/.test(arg)) return memberPage(el, { ...page, arg: { member: arg } });
  if (arg?.member) return memberPage(el, page);
  if (arg?.person) return personPage(el, page);
  draw(el, loading);
  const owner = me.role === 'owner', edits = can('staff.manage') && hires(me).length > 0, builds = can('departments.manage');
  const ctx = { me, members: [], people: [], roles: [], branches: [], depts: [], doctors: [], done: async (text) => { if (text) toast(text); await load(); }, history: can('audit.view') ? (id) => go('history', id) : null, pay: can('pay') ? (key) => go('staff', { person: key }) : null };
  const TABS = [['tree', tr('Структура')], ['list', tr('Список')], ...(me.post === 'admin' || !center ? [] : [['departments', tr('Отделения')]]), ...(can('pay') ? [['pay', tr('Зарплаты')], ['costs', tr('Расходы')]] : [])], OWN = ['departments', 'pay', 'costs'], want = { q: '', branch: place(), post: '', dept: '', status: 'work' };
  let tab = 'tree', box = null, month = arg?.month || null;
  async function load() {
    const [members, roles, branches, d, crew] = await Promise.all([get('/app/clinic/members'), owner && center ? get('/app/clinic/roles') : [], getBranches(), center ? get('/app/clinic/departments') : { departments: [], doctors: [] }, get('/app/clinic/people')]);
    if (!alive()) return;
    // Временный вход врача на время замещения в персонале не отдельный человек, но карточка входа нужна.
    const seen = new Set(crew.map((p) => p.memberId)), extra = members.filter((m) => m.status !== 'dismissed' && !seen.has(m.id)).map((m) => ({ ...m, key: 'm:' + m.id, kind: 'login', memberId: m.id, over: false }));
    Object.assign(ctx, { people: [...crew, ...extra], members, roles, branches, depts: d.departments, doctors: d.doctors });
    if (!OWN.includes(tab)) render();
  }
  const top = () => html`<header class="head"><div><h1>Персонал</h1><p class="muted">${owner && !center ? tr('Все, кто работает у вас. Фармацевтам, лаборантам и курьерам вход не нужен') : owner ? tr('Все, кто работает в медцентре. Врачи видят всё в телефоне, медсёстрам и охране вход не нужен') : me.post === 'head' ? tr('Ваше отделение и его врачи') : edits ? tr('Все, кто работает в вашем филиале. Меняете вы своих подчинённых') : tr('Все, кто работает в вашем филиале. Новых сотрудников принимает управляющий или владелец')}</p></div>${tab === 'departments' ? builds && html`<button class="btn primary" data-newdept>Создать отделение</button>` : !OWN.includes(tab) && edits && html`<div class="tools"><button class="btn" data-newplain>Добавить без входа</button><button class="btn primary" data-new>Добавить сотрудника</button></div>`}</header>
      <div class="bar"><div class="chips">${TABS.map(([k, t]) => html`<button class="chip ${k === tab ? 'on' : ''}" data-tab="${k}" aria-pressed="${k === tab}">${t}</button>`)}</div></div>`;
  async function show(k) {
    tab = k; box = null;
    if (!OWN.includes(k)) { render(); return load(); }
    if (k !== 'departments') {
      draw(el, html`${top()}<div id="pay">${loading}</div>`);
      return (k === 'pay' ? salaries : costs)($('#pay', el), { alive: () => alive() && tab === k, month, setMonth: (m) => { month = m; }, open: (key) => go('staff', { person: key, tab: 'pay', month }) });
    }
    draw(el, html`${top()}<div id="depts"></div>`);
    box = await departments($('#depts', el), { alive: () => alive() && tab === k, edit: builds });
  }
  function render() {
    if (tab === 'tree') {
      const steps = owner ? teamSteps(ctx.members, ctx.depts, ctx.branches) : [];
      return draw(el, html`${top()}${steps.some((s) => !s[2]) && teamCard(steps)}<section class="card">${tree(place() ? { ...ctx, branches: ctx.branches.filter((b) => b.id === place()), depts: ctx.depts.filter((d) => d.branchId === place()), members: ctx.members.filter((m) => !m.branchIds.length || m.branchIds.includes(place())) } : ctx)}</section>`);
    }
    const pick = (name, label, all, items) => html`<select data-f="${name}" aria-label="${label}"><option value="">${all}</option>${items.map(([k, t]) => html`<option value="${k}" ${want[name] === k ? 'selected' : ''}>${t}</option>`)}</select>`;
    const nurses = owner ? ctx.members.filter((m) => m.post === 'other' && !m.doctorId && ['active', 'invited', 'suspended'].includes(m.status) && NURSE.test(m.position)) : [];
    draw(el, html`${top()}${nurses.length > 0 && html`<section class="card"><h2>Медсёстрам вход не нужен</h2><p class="muted">Их можно оставить в персонале без входа в кабинет. Оклад и начисления сохранятся</p><ul class="rows">${nurses.map((m) => html`<li>${avatar(m.name, m.photo)}<div><b>${m.name}</b><small>${postOf(m)}</small></div><button class="btn small" data-plain="${m.id}">Оставить без входа</button></li>`)}</ul></section>`}<div class="bar filters"><input type="search" data-f="q" value="${want.q}" placeholder="Поиск по имени" aria-label="Поиск по имени" maxlength="80">${pick('post', tr('Должность'), tr('Все должности'), [...POSTS.map((p) => [p, POST[p]]), ...(center ? [['doctor', tr('Врач')]] : []), ['plain', tr('Без входа')]])}
        ${ctx.depts.length > 0 && pick('dept', tr('Отделение'), tr('Все отделения'), ctx.depts.map((d) => [d.id, d.name]))}<select data-f="status" aria-label="Статус">${Object.entries(STATUS).map(([k, t]) => html`<option value="${k}" ${want.status === k ? 'selected' : ''}>${t}</option>`)}</select></div>
      <section class="card" id="people"></section>
      ${owner && center && html`<section class="card"><div class="split"><h2>Наборы прав</h2><button class="btn small" data-newrole>Создать набор</button></div><p class="muted">Готовые права для других должностей: бухгалтера, маркетолога и так далее</p>${ctx.roles.length ? html`<ul class="rows">${ctx.roles.map((r) => html`<li><button data-open data-r="${r.id}"><div><b>${r.name}</b><small>${r.permissions.map((p) => PERM[p]).join(', ') || tr('Без прав')}</small></div>${tag(tr('Назначен: ') + r.members)}</button></li>`)}</ul>` : empty(tr('Например: «Бухгалтер» или «Менеджер». Набор можно назначить нескольким сотрудникам'))}</section>`}`);
    people();
  }
  function people() {
    const q = want.q.trim().toLowerCase(), of = (p) => ctx.members.find((m) => m.id === p.memberId), state = (p) => (p.over ? 'dismissed' : of(p)?.status || 'active');
    const list = ctx.people.filter((p) => (want.status === 'work' ? !p.over : state(p) === want.status) && (!want.branch || !p.branchIds.length || p.branchIds.includes(want.branch)) && (!want.post || (p.kind === 'login' ? p.post : p.kind) === want.post) && (!want.dept || p.departmentIds.includes(want.dept)) && (!q || p.name.toLowerCase().includes(q)));
    const sign = (p, m) => (p.over ? tag(tr('Уволен')) : m ? html`${m.rightsChanged && tag(tr('Права изменены'), 'yellow')}${tag(...status(m))}` : p.kind === 'login' ? tag(tr('Есть вход')) : p.kind === 'doctor' ? tag(tr('В телефоне')) : tag(tr('Без входа')));
    const row = (p) => { const m = of(p), set = m ? m.can.length > 0 || (owner && m.role !== 'owner') : p.edit || p.kind === 'doctor' || can('pay'), box = (x) => (m && !set ? html`<li>${x}</li>` : html`<li><button data-open data-p="${p.key}" ${set && html`title="${tr('Настройки сотрудника')}"`}>${x}</button></li>`);
      return box(html`${avatar(p.name, p.photo)}<div><b class="${set ? 'geared' : ''}">${p.name}${set && icon('gear')}</b><small>${[workOf(p), ...new Set(p.departments), m?.accessUntil && tr('доступ до ') + day(m.accessUntil), p.over && p.endedOn && tr`до ${day(p.endedOn)}`].filter(Boolean).join(', ')}</small>${m?.boss && !p.over && html`<small>${tr`Подчиняется: ${m.boss}`}</small>`}${m && standLine(m) && html`<small class="cap">${standLine(m)}</small>`}</div>${sign(p, m)}`); };
    draw($('#people', el), list.length ? html`<ul class="rows">${list.map(row)}</ul>` : empty(ctx.people.length ? tr('Никого не нашли') : tr('Здесь пока никого нет')));
  }
  function roleForm(r) {
    dialog(r ? tr('Набор прав') : tr('Новый набор прав'), html`<label>Название<input name="name" minlength="2" maxlength="60" value="${r?.name || ''}" placeholder="Например: Бухгалтер" required></label>${permBoxes(r?.permissions || [])}
      ${r?.members > 0 && html`<p class="muted small">Права всех, кому назначен этот набор, изменятся сразу.</p>`}<div class="actions">${r && html`<button type="button" class="btn" data-k="del">Удалить</button>`}<button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
      onClick: (b, close, d) => run(b, async () => {
        if (b.dataset.k === 'del') { await api('DELETE', '/app/clinic/roles/' + r.id); close(); return ctx.done(tr('Набор удалён')); }
        if (!$('form', d).reportValidity()) return;
        const body = { name: $('[name=name]', d).value.trim(), permissions: readPerms(d) };
        await (r ? putJson('/app/clinic/roles/' + r.id, body) : post('/app/clinic/roles', body)); close(); await ctx.done(tr('Сохранено'));
      }) });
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
    if ('newplain' in d) return personForm({ branches: ctx.branches, depts: ctx.depts, done: ctx.done });
    if (d.plain) return unlogin(ctx.members.find((m) => m.id === d.plain), ctx.done);
    if (d.p) { const p = ctx.people.find((x) => x.key === d.p), m = ctx.members.find((x) => x.id === p.memberId); return go('staff', m ? { member: m.id, tab: 'list' } : { person: p.key, tab: 'list' }); }
    if ('new' in d) memberForm(ctx); if ('newrole' in d) roleForm();
    if (d.m) return go('staff', { member: d.m, tab: 'tree' }); if (d.r) roleForm(ctx.roles.find((r) => r.id === d.r));
  };
  if (arg?.tab && TABS.some((t) => t[0] === arg.tab)) return show(arg.tab);
  await load();
  if (!arg || !alive()) return;
  if (owner && typeof arg === 'string' && /^(departments|new:)/.test(arg)) await step(arg);
}
