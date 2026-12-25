// Сотрудники и наборы прав. Раздел владельца.
import { $, $$, api, confirmDialog, dialog, draw, empty, get, getBranches, html, loading, post, putJson, run, tag, toast, when } from '../core.mjs';
import { departments } from './departments.mjs';
import { ADMIN_DEFAULT, PERM, permBoxes, positionOf, readPerms, roleOf } from '../perms.mjs';
import { afterCut, codeLost } from '../secure.mjs';
import { tr } from '../i18n.mjs';

const ST = { active: [tr('Работает'), 'green'], suspended: [tr('Приостановлен'), 'red'], dismissed: [tr('Уволен'), ''] };
const status = (m) => (m.status === 'invited' ? (m.keyUntil ? [tr('Ключ выдан'), 'blue'] : [tr('Ждёт ключ от HealKap'), 'blue']) : ST[m.status]);
const day = (d) => d.split('-').reverse().join('.');

export default async function (el, { alive, go, arg }) {
  draw(el, loading);
  let members = [], roles = [], branches = [], depts = [], tab = 'list', box = null;
  const load = async () => { const [m, r, b, d] = await Promise.all([get('/app/clinic/members'), get('/app/clinic/roles'), getBranches(), get('/app/clinic/departments')]); if (alive()) { members = m; roles = r; branches = b; depts = d.departments; render(); } };
  const done = async (text) => { toast(text); await load(); };
  const branchNames = (m) => (m.role === 'owner' || !m.branchIds.length ? tr('Все') : branches.filter((b) => m.branchIds.includes(b.id)).map((b) => b.name).join(', '));
  const deptNames = (m) => depts.filter((d) => m.departmentIds.includes(d.id)).map((d) => d.name).join(', ');
  const tabs = (add) => html`<header class="head"><div><h1>Сотрудники</h1><p class="muted">У каждого свой вход, свои права и своя история действий</p></div>${add}</header>
      <div class="bar"><div class="chips">${[['list', tr('Список')], ['departments', tr('Отделения')]].map(([k, t]) => html`<button class="chip ${k === tab ? 'on' : ''}" data-tab="${k}" aria-pressed="${k === tab}">${t}</button>`)}</div></div>`;
  async function show(k) {
    tab = k; box = null;
    if (k === 'list') return load();
    draw(el, html`${tabs(html`<button class="btn primary" data-newdept>Создать отделение</button>`)}<div id="depts"></div>`);
    box = await departments($('#depts', el), { alive: () => alive() && tab === k });
  }
  function render() {
    if (tab !== 'list') return;
    const work = members.filter((m) => m.status !== 'dismissed'), gone = members.filter((m) => m.status === 'dismissed');
    const row = (m) => html`<li><button data-open data-m="${m.id}"><span class="ava">${m.name.slice(0, 1).toUpperCase()}</span><div><b>${m.name}</b><small>${[roleOf(m), positionOf(m), deptNames(m), m.accessUntil && tr('доступ до ') + day(m.accessUntil)].filter(Boolean).join(', ')}</small></div>${tag(...status(m))}</button></li>`;
    draw(el, html`${tabs(html`<button class="btn primary" data-new>Добавить сотрудника</button>`)}
      <section class="card"><ul class="rows">${work.map(row)}</ul></section>
      <section class="card"><div class="split"><h2>Наборы прав</h2><button class="btn small" data-newrole>Создать набор</button></div>${roles.length ? html`<ul class="rows">${roles.map((r) => html`<li><button data-open data-r="${r.id}"><div><b>${r.name}</b><small>${r.permissions.map((p) => PERM[p]).join(', ') || tr('Без прав')}</small></div>${tag(tr('Назначен: ') + r.members)}</button></li>`)}</ul>` : empty(tr('Например: «Регистратор» или «Менеджер». Набор можно назначить нескольким сотрудникам'))}</section>
      ${gone.length > 0 && html`<section class="card"><h2>Уволенные</h2><ul class="rows">${gone.map((m) => html`<li><span class="ava">${m.name.slice(0, 1).toUpperCase()}</span><div><b>${m.name}</b><small>${roleOf(m)}</small></div>${tag(tr('Уволен'))}</li>`)}</ul></section>`}`);
  }
  /** Право на переписку забирают: заранее сказать, что ключ сменится и понадобится новый код. had: право было. */
  const lost = (had, d) => had && !readPerms(d).includes('chats');
  const warnKey = (had, d) => { const f = $('form', d); f.onchange = () => { const n = $('[data-warn]', d), was = n.hidden; n.hidden = !lost(had, d); if (was && !n.hidden) n.scrollIntoView({ block: 'center' }); }; };   // иначе её закрывают кнопки внизу окна
  const cutNote = () => html`<p class="muted" data-warn hidden>Без права «Переписка» ключ переписки медцентра сменится.${codeLost()}</p>`;
  function form(m) {
    const kind = m ? (m.roleId || m.role) : 'admin';
    const dlg = dialog(m ? m.name : tr('Новый сотрудник'), html`<label>ФИО<input name="name" minlength="2" maxlength="120" value="${m?.name || ''}" required></label>
      <div class="two"><label>Должность<input name="position" maxlength="80" value="${m?.position || ''}"></label><label>Роль<select name="kind"><option value="admin" ${kind === 'admin' ? 'selected' : ''}>Администратор</option>${roles.map((r) => html`<option value="${r.id}" ${kind === r.id ? 'selected' : ''}>${r.name}</option>`)}<option value="custom" ${kind === 'custom' ? 'selected' : ''}>Свои права</option></select></label>
      <label>Телефон<input name="phone" type="tel" maxlength="20" placeholder="+37477123456" value="${m?.phone || ''}"></label><label>Почта<input name="email" type="email" maxlength="120" value="${m?.email || ''}"></label>
      <label>Начало работы<input name="startedOn" type="date" value="${m?.startedOn || ''}"></label><label>Доступ до, если временный<input name="accessUntil" type="date" value="${m?.accessUntil || ''}"></label></div>
      ${branches.length > 1 && html`<fieldset class="perms"><legend>Филиалы. Если не выбрать ни одного, доступны все</legend>${branches.map((b) => html`<label class="check"><input type="checkbox" name="branch" value="${b.id}" ${m?.branchIds.includes(b.id) ? 'checked' : ''}><span>${b.name}</span></label>`)}</fieldset>`}<fieldset class="perms" id="reach"><legend>Чьи записи и пациентов видит</legend>${[['clinic', tr('Весь медцентр')], ['departments', tr('Только свои отделения')]].map(([k, t]) => html`<label class="check"><input type="radio" name="reach" value="${k}" ${(m?.reach || 'clinic') === k ? 'checked' : ''} ${k === 'departments' && !depts.length ? 'disabled' : ''}><span>${t}</span></label>`)}</fieldset>
      <fieldset class="perms" id="mine" ${m?.reach === 'departments' ? '' : 'hidden'}><legend>Отделения сотрудника</legend>${depts.map((d) => html`<label class="check"><input type="checkbox" name="dept" value="${d.id}" ${m?.departmentIds.includes(d.id) ? 'checked' : ''}><span>${d.name}</span></label>`)}<p class="muted small">Чужие записи, пациенты и история закрыты. Переписка и уведомления у медцентра общие, поэтому недоступны.</p></fieldset>
      ${!depts.length && html`<p class="muted small">Чтобы ограничить доступ отделением, сначала создайте его на вкладке «Отделения».</p>`}<div id="perms">${permBoxes(m ? m.permissions : ADMIN_DEFAULT, m?.reach !== 'departments')}</div>${cutNote()}${!m && html`<p class="muted small">После сохранения HealKap выдаст сотруднику одноразовый ключ подключения.</p>`}
      <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
      onClick: (b, close, d) => run(b, async () => {
        const f = $('form', d); if (!f.reportValidity()) return;
        const v = Object.fromEntries(new FormData(f)), own = ['admin', 'custom'].includes(v.kind);
        const body = { name: v.name.trim(), position: v.position.trim(), role: own ? v.kind : 'custom', roleId: own ? null : v.kind, permissions: readPerms(d), branchIds: $$('[name=branch]:checked', d).map((i) => i.value), ...(v.reach ? { reach: v.reach, departmentIds: v.reach === 'departments' ? $$('[name=dept]:checked', d).map((i) => i.value) : [] } : {}), phone: v.phone.replace(/[^+\d]/g, ''), email: v.email.trim(), startedOn: v.startedOn || null, accessUntil: v.accessUntil || null };
        await (m ? api('PATCH', '/app/clinic/members/' + m.id, body) : post('/app/clinic/members', body));
        close(); await done(m ? tr('Сохранено') : tr('Сотрудник создан. HealKap выдаст ему ключ'));
        if (m) setTimeout(afterCut, 300);   // забрали переписку или закончился срок доступа
      }) });
    warnKey(m?.permissions.includes('chats'), dlg);
    const whole = () => !$('[name=reach][value=departments]').checked;
    $('[name=kind]').onchange = (e) => draw($('#perms'), permBoxes(e.target.value === 'admin' ? ADMIN_DEFAULT : roles.find((r) => r.id === e.target.value)?.permissions || [], whole()));
    $('#reach').onchange = () => { $('#mine').hidden = whole(); draw($('#perms'), permBoxes(readPerms($('#perms')), whole())); };
  }
  function open(m) {
    const act = (a, text) => async () => { await post(`/app/clinic/members/${m.id}/${a}`); await done(text); };
    dialog(m.name, html`<dl><dt>Роль</dt><dd>${roleOf(m)}</dd>${positionOf(m) && html`<dt>Должность</dt><dd>${m.position}</dd>`}${m.phone && html`<dt>Телефон</dt><dd>${m.phone}</dd>`}${m.email && html`<dt>Почта</dt><dd>${m.email}</dd>`}${m.startedOn && html`<dt>Работает с</dt><dd>${day(m.startedOn)}</dd>`}<dt>Был в кабинете</dt><dd>${m.lastSeenAt ? when(m.lastSeenAt) : tr('Ещё не входил')}</dd>${branches.length > 1 && html`<dt>Филиалы</dt><dd>${branchNames(m)}</dd>`}${m.role !== 'owner' && html`<dt>Видит записи</dt><dd>${m.reach === 'departments' ? deptNames(m) || tr('Отделение не назначено') : tr('Весь медцентр')}</dd>`}<dt>Права</dt><dd>${m.role === 'owner' ? tr('Все') : m.permissions.map((p) => PERM[p]).join(', ') || tr('Нет')}</dd></dl>
      ${m.role === 'owner' ? html`<p class="muted small">Права владельца передаёт HealKap после проверки личности.</p><div class="actions"><button type="button" class="btn" data-k="log">История действий</button></div>` : html`<div class="actions"><button type="button" class="btn primary" data-k="edit">Изменить</button><button type="button" class="btn" data-k="log">История действий</button></div>
      <div class="actions"><button type="button" class="btn" data-k="${m.status === 'suspended' ? 'restore' : 'suspend'}">${m.status === 'suspended' ? tr('Вернуть доступ') : tr('Приостановить')}</button><button type="button" class="btn danger" data-k="dismiss">Уволить</button></div>`}`, {
      onClick: (b, close) => {
        const k = b.dataset.k;
        if (k === 'edit') form(m);
        if (k === 'log') { close(); go('history', m.id); }
        if (k === 'restore') run(b, async () => { await act('restore', tr('Доступ возвращён'))(); close(); });
        if (k === 'suspend') confirmDialog(tr('Приостановить доступ?'), m.permissions.includes('chats') ? tr`${m.name}: все сеансы завершатся, ключ переписки сменится. Доступ можно вернуть, переписку нужно будет открыть заново.` + codeLost() : tr`${m.name}: все сеансы завершатся. Доступ можно вернуть.`, tr('Приостановить'), async () => { await act('suspend', tr('Доступ приостановлен'))(); setTimeout(afterCut, 300); });
        if (k === 'dismiss') confirmDialog(tr('Уволить сотрудника?'), tr`${m.name}: сеансы, ключи и устройства отключатся сразу и навсегда, ключ переписки сменится. История действий останется.`, tr('Уволить'), async () => { await act('dismiss', tr('Сотрудник уволен'))(); setTimeout(() => afterCut({ dismissed: true }), 300); });
      } });
  }
  function roleForm(r) {
    const dlg = dialog(r ? tr('Набор прав') : tr('Новый набор прав'), html`<label>Название<input name="name" minlength="2" maxlength="60" value="${r?.name || ''}" placeholder="Например: Регистратор" required></label>${permBoxes(r?.permissions || [])}
      ${r?.members > 0 && html`<p class="muted small">Права всех, кому назначен этот набор, изменятся сразу.</p>`}${cutNote()}<div class="actions">${r && html`<button type="button" class="btn" data-k="del">Удалить</button>`}<button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
      onClick: (b, close, d) => run(b, async () => {
        if (b.dataset.k === 'del') { await api('DELETE', '/app/clinic/roles/' + r.id); close(); return done(tr('Набор удалён')); }
        if (!$('form', d).reportValidity()) return;
        const body = { name: $('[name=name]', d).value.trim(), permissions: readPerms(d) };
        const cut = lost(r?.members > 0 && r.permissions.includes('chats'), d);
        await (r ? putJson('/app/clinic/roles/' + r.id, body) : post('/app/clinic/roles', body)); close(); await done(tr('Сохранено'));
        if (cut) setTimeout(afterCut, 300);
      }) });
    warnKey(r?.members > 0 && r.permissions.includes('chats'), dlg);
  }
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
    if (d.tab && d.tab !== tab) return run(null, () => show(d.tab));
    if ('newdept' in d) return box?.form();
    if ('new' in d) form(); if ('newrole' in d) roleForm();
    if (d.m) open(members.find((m) => m.id === d.m)); if (d.r) roleForm(roles.find((r) => r.id === d.r));
  };
  await load();
  const want = arg && members.find((m) => m.id === arg); if (want) open(want);
}
