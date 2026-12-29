// Сотрудник: форма, карточка, ключ подключения и сброс входа. Кто что может, решает сервер (server/src/clinic-posts.js), сюда приходит готовый список m.can.
import { $, $$, addDays, api, confirmDialog, dialog, draw, html, localDay, post, run, tag, toast, when } from './core.mjs';
import { POST_ABOUT, POST_REACH, PERM, POST, SHARED, BY_POST, appoints, fits, hires, permBoxes, positionOf, postOf, readPerms, rightsOf } from './perms.mjs';
import { afterCut, codeLost } from './secure.mjs';
import { staffPhoto } from './photo.mjs';
import { center, has, tr, word } from './i18n.mjs';

const U = '/app/clinic/members';
export const day = (d) => d.split('-').reverse().join('.');
const ST = { active: [tr('Работает'), 'green'], suspended: [tr('Приостановлен'), 'red'], dismissed: [tr('Уволен'), ''] };
export const status = (m) => (m.status === 'invited' ? (m.keyUntil ? [tr('Ключ выдан'), 'blue'] : [tr('Ждёт ключ'), 'blue']) : ST[m.status]);
/** Замещение одной строкой: кого замещает этот человек или кто замещает его. */
export const standLine = (m) => (m.acting ? tr`замещает: ${m.acting.name}, до ${day(m.acting.until)}` : m.substitute ? tr`замещающий: ${m.substitute.name}, до ${day(m.substitute.until)}` : '');
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** Право на переписку забирают: заранее сказать, что ключ сменится и понадобится новый код. had: право было. */
export const lost = (had, d) => had && !readPerms(d).includes('chats');
export const warnKey = (had, d) => { const n = $('[data-warn]', d), was = n.hidden; n.hidden = !lost(had, d); if (was && !n.hidden) n.scrollIntoView({ block: 'center' }); };   // иначе её закрывают кнопки внизу окна
export const cutNote = () => html`<p class="muted" data-warn hidden>Без права «Переписка» ключ переписки медцентра сменится.${codeLost()}</p>`;

/** ctx: { me: кто назначает, members, roles, branches, depts, doctors, done(текст): показать и обновить раздел, history(id) или null } */
export function memberForm(ctx, m = null, start = {}) {
  const { me, roles, branches, depts, doctors, done } = ctx, owner = me.role === 'owner', posts = m ? appoints(me) : hires(me), first = m?.post || start.post || posts.find((p) => p !== 'manager' && (p !== 'chief' || !ctx.members.some((x) => x.post === 'chief' && x.status !== 'dismissed')));
  const heads = new Map(depts.map((d) => [d.id, d.headId && d.headId !== m?.id ? d.head : '']));
  const many = branches.length > 1, place = (d) => (many ? `${d.name}, ${word(branches.find((b) => b.id === d.branchId)?.name)}` : d.name);   // сервер отдаёт только доступные филиалы
  const dlg = dialog(m ? m.name : tr('Новый сотрудник'), html`<label>ФИО<input name="name" minlength="2" maxlength="120" value="${m?.name || ''}" required></label>
      <label>Должность<select name="post">${posts.map((p) => html`<option value="${p}" ${p === first ? 'selected' : ''}>${POST[p]}</option>`)}</select></label><p class="muted small about" id="about"></p>
      <div id="extra"></div>
      <div class="two"><label>Телефон<input name="phone" type="tel" maxlength="20" placeholder="+37477123456" value="${m?.phone || ''}"></label><label>Почта<input name="email" type="email" maxlength="120" value="${m?.email || ''}"></label>
      <label>Начало работы<input name="startedOn" type="date" value="${m?.startedOn || ''}"></label><label>Доступ до, если временный<input name="accessUntil" type="date" value="${m?.accessUntil || ''}"></label></div>
      <details class="log" id="rights"><summary></summary><div id="perms"></div><p class="muted small" id="shared" hidden>${owner ? tr('Переписка, уведомления и страница общие для всех филиалов. Если открыть их, сотрудник увидит и другие филиалы.') : tr('Переписка, уведомления и страница общие для всех филиалов, их открывает только владелец.')}</p><button type="button" class="link" data-k="reset" hidden>Вернуть права должности</button></details>${cutNote()}
      ${!m && (owner ? html`<p class="muted small">После сохранения выдайте сотруднику ключ: с ним он войдёт первый раз.</p>` : html`<p class="muted small">Ключ первого входа сотруднику выдаст владелец медцентра. Он получит уведомление.</p>`)}
      <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
    onClick: (b, close, d) => {
      if (b.dataset.k === 'reset') return showPerms(byPost());
      run(b, async () => {
        const f = $('form', d); if (!f.reportValidity()) return;
        const v = Object.fromEntries(new FormData(f)), free = $('#reach', d), dept = $('#mine', d) && !$('#mine', d).hidden;
        const body = { name: v.name.trim(), post: v.post, position: (v.position ?? m?.position ?? '').trim(), permissions: readPerms(d), phone: v.phone.replace(/[^+\d]/g, ''), email: v.email.trim(), startedOn: v.startedOn || null, accessUntil: v.accessUntil || null,
          ...(every() ? { everyBranch: true } : many && v.post !== 'head' ? { branchIds: chosen() } : {}), ...(v.post === 'other' ? { roleId: v.roleId || null } : {}), ...('doctorId' in v ? { doctorId: v.doctorId || null } : {}),
          ...(free ? { reach: v.reach } : center && !POST_REACH[v.post] ? { reach: 'departments' } : {}), ...(dept ? { departmentIds: $$('[name=dept]:checked', d).map((i) => i.value) } : {}) };
        if (many && !['head', 'other'].includes(v.post) && !every() && !$$('[name=branch]:checked', d).length) return toast(tr('Выберите хотя бы один филиал'));
        const r = await (m ? api('PATCH', `${U}/${m.id}`, body) : post(U, body));
        close(); await done(m ? tr('Сохранено') : tr('Сотрудник добавлен'));
        if (m && owner) return setTimeout(afterCut, 300);   // забрали переписку или закончился срок доступа
        if (!m && owner) giveKey(ctx, { id: r.id, name: body.name, status: 'invited' });
      });
    } });
  /** Отмеченные филиалы. Прежнему сотруднику «всех филиалов» отметки стоят везде, список остаётся пустым: новые филиалы ему тоже откроются. */
  const chosen = () => { const on = $$('[name=branch]:checked', dlg).map((i) => i.value); return m && !$('[name=every]', dlg) && !m.branchIds.length && now() === m.post && on.length === branches.length ? [] : on; };
  /** Администратору владелец может открыть все филиалы сразу, вместе с будущими. */
  const every = () => !!$('[name=every]', dlg)?.checked;
  /** Открыты ли все филиалы. У заведующего филиалы те, где его отделения. */
  const wide = () => {
    if (!many) return me.wide;
    const on = now() === 'head' ? depts.filter((d) => $(`[name=dept][value="${d.id}"]`, dlg)?.checked).map((d) => d.branchId) : $$('[name=branch]:checked', dlg).map((i) => i.value);
    return me.wide && (every() || (now() === 'other' && !on.length) || branches.every((b) => on.includes(b.id)));
  };
  const mine = () => [...me.permissions.filter((k) => wide() || !SHARED.includes(k)), ...BY_POST];
  const now = () => $('[name=post]', dlg).value, whole = () => { const p = now(), i = $('[name=reach]:checked', dlg); if (!center) return true; return POST_REACH[p] ? POST_REACH[p] === 'clinic' : !!i && i.value === 'clinic'; };
  const byPost = () => { const p = now(), set = p === 'other' && roles.find((r) => r.id === $('[name=roleId]', dlg)?.value); return (set ? set.permissions : rightsOf(p, wide())).filter((k) => owner || mine().includes(k)); };
  const base = () => byPost().filter((k) => fits(now(), whole()).includes(k));
  let pristine = true;   // права как у должности: при смене филиала они меняются вместе с ней
  function mark() {
    const p = now(), changed = p !== 'other' && !same(readPerms(dlg), base());
    $('#rights summary', dlg).textContent = p === 'other' ? tr('Права') : changed ? tr('Права изменены') : tr('Права: как у должности');
    $('[data-k=reset]', dlg).hidden = !changed;
    warnKey(m?.permissions.includes('chats'), dlg);
  }
  function showPerms(on) { draw($('#perms', dlg), permBoxes(on, { post: now(), whole: whole(), mine: owner ? null : mine() })); $('#shared', dlg).hidden = wide() || !whole(); mark(); }
  /** Поля, которые зависят от должности. */
  function showPost(on) {
    const p = now(), keep = p === m?.post, reach = keep ? m.reach : me.reach === 'departments' ? 'departments' : 'clinic', picked = keep ? m.departmentIds : depts.length === 1 && POST_REACH[p] ? [depts[0].id] : [];
    const ticked = (id) => (m && m.post !== 'head' ? (m.branchIds.length ? m.branchIds.includes(id) : m.post !== 'other') : start.branch === id);
    const doc = (d) => { const by = ctx.members.find((x) => x.doctorId === d.id && x.id !== m?.id && x.status !== 'dismissed'), dept = depts.filter((x) => d.departmentIds.includes(x.id)).map((x) => x.name).join(', '); return html`<option value="${d.id}" ${(keep || POST_REACH[m?.post]) && m.doctorId === d.id ? 'selected' : ''} ${by ? 'disabled' : ''}>${[d.name, word(d.specialty), dept, by && tr`уже у сотрудника ${by.name}`].filter(Boolean).join(', ')}</option>`; };
    $('#about', dlg).textContent = POST_ABOUT[p];
    draw($('#extra', dlg), html`${(p === 'other' || (keep && m.position)) && html`<label>Название должности<input name="position" maxlength="80" value="${m?.position || ''}" placeholder="Например: Бухгалтер" ${p === 'other' ? 'required' : ''}></label>`}
      ${p === 'other' && roles.length > 0 && html`<label>Набор прав<select name="roleId"><option value="">Без набора</option>${roles.map((r) => html`<option value="${r.id}" ${m?.roleId === r.id ? 'selected' : ''}>${r.name}</option>`)}</select></label>`}
      ${many && p !== 'head' && html`<fieldset class="perms"><legend>${p === 'other' && me.wide ? tr('Филиалы. Если не выбрать ни одного, доступны все') : tr('Филиалы сотрудника')}</legend>${owner && center && p === 'admin' && html`<label class="check"><input type="checkbox" name="every" ${keep && !m.branchIds.length ? 'checked' : ''}><span>${tr('Все филиалы, и новые тоже')}</span></label>`}${branches.map((b) => html`<label class="check"><input type="checkbox" name="branch" value="${b.id}" ${ticked(b.id) ? 'checked' : ''}><span>${word(b.name)}</span></label>`)}</fieldset>`}
      ${POST_REACH[p] && doctors.length > 0 && html`<label>${tr('Если сам принимает пациентов, выберите его среди врачей')}<select name="doctorId"><option value="">${tr('Не принимает')}</option>${doctors.map(doc)}</select></label>`}
      ${center && !POST_REACH[p] && me.reach === 'clinic' && html`<fieldset class="perms" id="reach"><legend>Чьи записи и пациентов видит</legend>${[['clinic', many ? tr('Все записи своих филиалов') : tr('Весь медцентр')], ['departments', tr('Только свои отделения')]].map(([k, t]) => html`<label class="check"><input type="radio" name="reach" value="${k}" ${reach === k ? 'checked' : ''} ${k === 'departments' && !depts.length ? 'disabled' : ''}><span>${t}</span></label>`)}</fieldset>`}
      ${center && POST_REACH[p] !== 'clinic' && html`<fieldset class="perms" id="mine" ${POST_REACH[p] || reach === 'departments' ? '' : 'hidden'}><legend>${p === 'head' ? tr('Какими отделениями руководит') : tr('Отделения сотрудника')}</legend>${depts.map((d) => html`<label class="check"><input type="checkbox" name="dept" value="${d.id}" ${picked.includes(d.id) && !(p === 'head' && heads.get(d.id)) ? 'checked' : ''} ${p === 'head' && heads.get(d.id) ? 'disabled' : ''}><span>${place(d)}${p === 'head' && heads.get(d.id) && html`<small class="muted">${tr`уже есть заведующий: ${heads.get(d.id)}`}</small>`}</span></label>`)}
        ${!depts.length && html`<p class="muted small">Отделений пока нет. Сначала создайте отделение на вкладке «Отделения».</p>`}<p class="muted small">Чужие записи, пациенты и история закрыты. Переписка и уведомления у медцентра общие, поэтому недоступны.</p></fieldset>`}`);
    if (every()) $$('[name=branch]', dlg).forEach((i) => { i.disabled = true; });
    showPerms(on || byPost()); pristine = same(readPerms(dlg), base());
    $('#rights', dlg).open = p === 'other';
  }
  const lockBranches = () => $$('[name=branch]', dlg).forEach((i) => { i.disabled = every(); if (every()) i.checked = true; });
  $('form', dlg).addEventListener('change', (e) => {
    if (e.target.name === 'every') lockBranches();
    const n = e.target.name;
    if (n === 'post') showPost(now() === m?.post ? m.permissions : null);
    else if (n === 'roleId') showPerms(byPost());
    else if (n === 'reach') { $('#mine', dlg).hidden = whole(); showPerms(whole() && now() !== 'other' ? byPost() : readPerms(dlg)); }
    else if (n === 'branch' || n === 'dept') { showPerms(pristine ? byPost() : readPerms(dlg)); pristine = same(readPerms(dlg), base()); }
    else if (n === 'perm') { mark(); pristine = same(readPerms(dlg), base()); }
  });
  showPost(m?.permissions);
}

/** Одноразовый ключ: первый вход или новое устройство. Выдаёт только владелец медцентра. */
export async function giveKey(ctx, m) {
  const first = m.status === 'invited';
  confirmDialog(first ? tr('Выдать ключ?') : tr('Ключ для нового устройства?'), first ? tr`${m.name} войдёт с ним первый раз и настроит свой вход. Прежний ключ, если он был, перестанет действовать.` : tr`${m.name} подключит с ним ещё один компьютер. Прежние устройства продолжат работать.`, tr('Выдать ключ'), async () => {
    const k = await post(`${U}/${m.id}/key`);
    setTimeout(() => {
      dialog(tr('Ключ подключения'), html`<p class="muted">${tr`Передайте лично: ${m.name}. Действует ${k.minutes} минут, один раз. Второй раз ключ не показывается.`}</p><p class="code">${k.code}</p>
        <p class="muted small">Сотрудник открывает кабинет на своём компьютере, нажимает «Подключить по ключу», вводит ключ и выбирает, как будет входить: Passkey или код из приложения.</p>
        <div class="actions"><button type="button" class="btn" data-k="copy">Копировать</button><button type="button" class="btn primary" data-k="close">Готово</button></div>`,
      { onClick: (b) => run(b, async () => { await navigator.clipboard.writeText(k.code); toast(tr('Скопировано')); }), onClose: () => ctx.done() });
    }, 0);
  }, { danger: false });
}
function resetEntry(ctx, m) {
  dialog(tr('Сбросить вход?'), html`<p class="muted">${tr`${m.name}: все его устройства отключатся, прежний Passkey и код из приложения перестанут действовать. Делайте это, только если человек потерял Passkey или телефон и вы убедились, что это он. Потом выдайте новый ключ.`}</p>${m.permissions.includes('chats') && html`<p class="muted">Ключ переписки медцентра сменится.${codeLost()}</p>`}
    <label>Причина<input name="reason" minlength="3" maxlength="300" placeholder="Например: сменил телефон" required></label><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn danger" data-k="ok">Сбросить вход</button></div>`, {
    onClick: (b, close, d) => run(b, async () => { if (!$('form', d).reportValidity()) return; await post(`${U}/${m.id}/reset`, { reason: $('[name=reason]', d).value.trim() }); close(); await ctx.done(tr('Вход сброшен. Выдайте новый ключ')); setTimeout(afterCut, 300); }) });
}

/** Перевести в персонал без входа, например медсестру, которой раньше дали «свои права». Только владелец. */
export const unlogin = (m, done) => confirmDialog(tr('Оставить без входа?'), tr`${m.name}: вход в кабинет, ключи и устройства отключатся сразу. Человек останется в персонале, его оклад и начисления сохранятся.` + (m.permissions.includes('chats') ? ' ' + tr('Ключ переписки медцентра сменится.') + codeLost() : ''), tr('Оставить без входа'), async () => {
  await post('/app/clinic/people/from-member', { memberId: m.id }); await done(tr('Переведён в персонал без входа')); setTimeout(() => afterCut({ dismissed: true }), 300);
});

/** Замещение: на время отпуска должность и её права получает другой сотрудник или врач. Подходящих присылает сервер (m.deputies). */
function actingForm(ctx, m) {
  const { me, members, doctors, done } = ctx, owner = me.role === 'owner', people = members.filter((x) => m.deputies.includes(x.id)), today = localDay();
  const free = doctors.filter((d) => !members.some((x) => x.doctorId === d.id && ['active', 'invited', 'suspended'].includes(x.status) && !(x.post === 'other' && x.accessUntil && x.accessUntil < today)));
  if (!people.length && !free.length) return dialog(tr('Назначить замещение'), html`<p class="muted">${center ? tr('Заменить некому: нужен сотрудник этого же филиала или врач без входа в кабинет.') : tr('Заменить некому: нужен сотрудник этого же филиала.')}</p><div class="actions"><button type="button" class="btn primary" data-k="close">Понятно</button></div>`);
  const dlg = dialog(tr('Назначить замещение'), html`<p class="muted">${tr`На это время сотрудник получит должность «${postOf(m)}» и её права. Потом всё вернётся само.`}</p>
    <label>Кто замещает<select name="who">${people.map((x) => html`<option value="m:${x.id}">${x.name}, ${postOf(x)}</option>`)}${free.map((d) => html`<option value="d:${d.id}">${d.name}, ${tr('врач, временный вход')}</option>`)}</select></label>
    <label>Последний день<input type="date" name="until" min="${today}" max="${addDays(today, 366)}" required></label>
    <p class="muted small" id="temp">${owner ? tr('Врачу создаётся вход в кабинет на этот срок. После сохранения выдайте ему ключ.') : tr('Врачу создаётся вход в кабинет на этот срок. Ключ выдаст владелец медцентра.')}</p>
    <p class="muted small">Переписка на время замещения не передаётся: её ключ остался бы на компьютере.</p>
    <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Назначить</button></div>`, {
    onClick: (b, close, d) => run(b, async () => {
      const f = $('form', d); if (!f.reportValidity()) return;
      const [kind, id] = f.elements.who.value.split(':'), name = f.elements.who.selectedOptions[0].textContent.split(',')[0];
      const r = await post(`${U}/${m.id}/acting`, { [kind === 'm' ? 'memberId' : 'doctorId']: id, until: f.elements.until.value });
      close(); await done(tr('Замещение назначено'));
      if (owner && r.status === 'invited') giveKey(ctx, { id: r.id, name, status: 'invited' });
    }) });
  const mark = () => { $('#temp', dlg).hidden = !$('[name=who]', dlg).value.startsWith('d:'); };
  $('[name=who]', dlg).addEventListener('change', mark); mark();
}

export function memberCard(ctx, m) {
  const { me, branches, done, history } = ctx, owner = me.role === 'owner', can = (a) => m.can.includes(a), act = async (a, text) => { await post(`${U}/${m.id}/${a}`); await done(text); };
  const chats = m.permissions.includes('chats'), seesAll = m.reach === 'clinic', branchNames = !m.branchIds.length ? tr('Все') : branches.filter((b) => m.branchIds.includes(b.id)).map((b) => word(b.name)).join(', ');
  // Вход нужен не всем: «другую должность» владелец может перевести в персонал без входа, человек и его начисления останутся.
  const plain = owner && m.post === 'other' && !m.doctorId && m.status !== 'dismissed', erase = owner && m.status === 'dismissed' && (m.phone || m.email), pays = ctx.pay && m.status !== 'dismissed' && (owner || (m.post !== 'manager' && m.id !== me.id));
  const btn = (k, text, kind = '') => html`<button type="button" class="btn ${kind}" data-k="${k}">${text}</button>`;
  const lines = [[can('key') && btn('key', m.status === 'invited' ? tr('Выдать ключ') : tr('Ключ для нового устройства'), m.status === 'invited' ? 'primary' : ''), can('key') && m.keyUntil && btn('revoke', tr('Отозвать ключ')), can('edit') && btn('edit', tr('Изменить'), m.status === 'invited' && owner ? '' : 'primary'), pays && btn('pay', tr('Зарплата')), history && btn('log', tr('История действий')), can('acting') && (m.substitute ? btn('unact', tr('Закончить замещение')) : btn('act', tr('Назначить замещение')))],
    [can('reset') && btn('reset', tr('Сбросить вход')), can('suspend') && btn('suspend', tr('Приостановить')), can('restore') && btn('restore', tr('Вернуть доступ')), plain && btn('plain', tr('Оставить без входа')), erase && btn('erase', tr('Стереть контакты')), can('dismiss') && btn('dismiss', tr('Уволить'), 'danger')]].map((l) => l.filter(Boolean)).filter((l) => l.length);
  const dlg = dialog(m.name, html`<div class="photo own"></div><dl><dt>Должность</dt><dd>${postOf(m)}${positionOf(m) && html`<small>${positionOf(m)}</small>`}</dd>${m.departments.length > 0 && html`<dt>Отделение</dt><dd>${m.departments.join(', ')}</dd>`}${m.boss && html`<dt>Подчиняется</dt><dd>${m.boss}</dd>`}${m.acting && html`<dt>Замещает</dt><dd>${tr`${m.acting.name}, до ${day(m.acting.until)}`}</dd>`}${m.substitute && html`<dt>Замещающий</dt><dd>${tr`${m.substitute.name}, до ${day(m.substitute.until)}`}</dd>`}<dt>Статус</dt><dd>${tag(...status(m))}</dd>
      ${m.phone && html`<dt>Телефон</dt><dd>${m.phone}</dd>`}${m.email && html`<dt>Почта</dt><dd>${m.email}</dd>`}${m.startedOn && html`<dt>Работает с</dt><dd>${day(m.startedOn)}</dd>`}${m.accessUntil && html`<dt>Доступ до</dt><dd>${day(m.accessUntil)}</dd>`}<dt>Был в кабинете</dt><dd>${m.lastSeenAt ? when(m.lastSeenAt) : tr('Ещё не входил')}</dd>${branches.length > 1 && html`<dt>Филиалы</dt><dd>${branchNames}</dd>`}
      ${m.role !== 'owner' && html`<dt>${center ? tr('Видит записи') : tr('Филиалы')}</dt><dd>${seesAll ? (m.wide ? tr('Весь медцентр') : tr('Только свои филиалы')) : m.departments.join(', ') || tr('Отделение не назначено')}</dd>`}<dt>Права</dt><dd>${m.rightsChanged && html`<p>${tag(tr('Права изменены'), 'yellow')}</p>`}${m.role === 'owner' ? tr('Все') : m.permissions.map((p) => PERM[p]).join(', ') || tr('Нет')}</dd></dl>
      ${m.role === 'owner' && html`<p class="muted small">Права владельца передаёт HealKap после проверки личности.</p>`}${!owner && m.status === 'invited' && html`<p class="muted small">Ключ первого входа выдаёт владелец медцентра.</p>`}${!owner && m.status === 'suspended' && can('edit') && !can('restore') && html`<p class="muted small">Доступ приостановил ваш руководитель, вернуть его может только он.</p>`}
      ${lines.map((l) => html`<div class="actions wrap">${l}</div>`)}`, {
    onClick: (b, close) => ({
      edit: () => memberForm(ctx, m), act: () => actingForm(ctx, m),
      unact: () => confirmDialog(tr('Закончить замещение?'), tr`${m.substitute.name} сразу потеряет права этой должности.`, tr('Закончить'), async () => { await act('acting/end', tr('Замещение закончено')); }),
      pay: () => { close(); ctx.pay('m:' + m.id); }, plain: () => unlogin(m, done),
      erase: () => confirmDialog(tr('Стереть телефон и почту?'), tr`${m.name}: контакты удалятся навсегда. Имя, начисления и история действий останутся для учёта.`, tr('Стереть'), async () => { await post('/app/clinic/people/erase', { key: 'm:' + m.id }); await done(tr('Контакты стёрты')); }),
      log: () => { close(); history(m.id); }, key: () => giveKey(ctx, m), reset: () => resetEntry(ctx, m),
      revoke: () => run(b, async () => { await post(`${U}/${m.id}/key/revoke`); close(); await done(tr('Ключ отозван')); }),
      restore: () => run(b, async () => { await act('restore', tr('Доступ возвращён')); close(); }),
      suspend: () => confirmDialog(tr('Приостановить доступ?'), chats ? tr`${m.name}: все сеансы завершатся, ключ переписки сменится. Доступ можно вернуть, переписку нужно будет открыть заново.` + (owner ? codeLost() : '') : tr`${m.name}: все сеансы завершатся. Доступ можно вернуть.`, tr('Приостановить'), async () => { await act('suspend', tr('Доступ приостановлен')); if (owner) setTimeout(afterCut, 300); }),
      dismiss: () => confirmDialog(tr('Уволить сотрудника?'), (chats ? tr`${m.name}: сеансы, ключи и устройства отключатся сразу и навсегда, ключ переписки сменится. История действий останется.` : tr`${m.name}: сеансы, ключи и устройства отключатся сразу и навсегда. История действий останется.`) + (m.post === 'head' ? ' ' + tr('Отделение останется без заведующего.') : ''), tr('Уволить'), async () => { await act('dismiss', tr('Сотрудник уволен')); if (owner) setTimeout(() => afterCut({ dismissed: true }), 300); }),
    })[b.dataset.k]?.(),
  });
  staffPhoto($('.photo.own', dlg), m, { me, done });
}
