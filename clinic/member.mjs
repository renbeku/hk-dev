// Сотрудник: форма, карточка, ключ подключения и сброс входа. Кто что может, решает сервер (server/src/clinic-posts.js), сюда приходит готовый список m.can.
import { $, $$, api, confirmDialog, dialog, draw, html, post, run, tag, toast, when } from './core.mjs';
import { POST_ABOUT, POST_REACH, POST_RIGHTS, PERM, POST, appoints, fits, permBoxes, positionOf, postOf, readPerms } from './perms.mjs';
import { afterCut, codeLost } from './secure.mjs';
import { tr, word } from './i18n.mjs';

const U = '/app/clinic/members';
export const day = (d) => d.split('-').reverse().join('.');
const ST = { active: [tr('Работает'), 'green'], suspended: [tr('Приостановлен'), 'red'], dismissed: [tr('Уволен'), ''] };
export const status = (m) => (m.status === 'invited' ? (m.keyUntil ? [tr('Ключ выдан'), 'blue'] : [tr('Ждёт ключ'), 'blue']) : ST[m.status]);
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** Право на переписку забирают: заранее сказать, что ключ сменится и понадобится новый код. had: право было. */
export const lost = (had, d) => had && !readPerms(d).includes('chats');
export const warnKey = (had, d) => { const n = $('[data-warn]', d), was = n.hidden; n.hidden = !lost(had, d); if (was && !n.hidden) n.scrollIntoView({ block: 'center' }); };   // иначе её закрывают кнопки внизу окна
export const cutNote = () => html`<p class="muted" data-warn hidden>Без права «Переписка» ключ переписки медцентра сменится.${codeLost()}</p>`;

/** ctx: { me: кто назначает, members, roles, branches, depts, doctors, done(текст): показать и обновить раздел, history(id) или null } */
export function memberForm(ctx, m = null, start = {}) {
  const { me, roles, branches, depts, doctors, done } = ctx, owner = me.role === 'owner', posts = appoints(me), first = m?.post || start.post || posts.find((p) => p !== 'chief' || !ctx.members.some((x) => x.post === 'chief' && x.status !== 'dismissed'));
  const heads = new Map(depts.map((d) => [d.id, d.headId && d.headId !== m?.id ? d.head : '']));
  const yours = me.branchIds.length ? branches.filter((b) => me.branchIds.includes(b.id)) : branches;   // кому открыты не все филиалы, тот и другим все не откроет
  const dlg = dialog(m ? m.name : tr('Новый сотрудник'), html`<label>ФИО<input name="name" minlength="2" maxlength="120" value="${m?.name || ''}" required></label>
      <label>Должность<select name="post">${posts.map((p) => html`<option value="${p}" ${p === first ? 'selected' : ''}>${POST[p]}</option>`)}</select></label><p class="muted small about" id="about"></p>
      <div id="extra"></div>
      <div class="two"><label>Телефон<input name="phone" type="tel" maxlength="20" placeholder="+37477123456" value="${m?.phone || ''}"></label><label>Почта<input name="email" type="email" maxlength="120" value="${m?.email || ''}"></label>
      <label>Начало работы<input name="startedOn" type="date" value="${m?.startedOn || ''}"></label><label>Доступ до, если временный<input name="accessUntil" type="date" value="${m?.accessUntil || ''}"></label></div>
      ${branches.length > 1 && html`<fieldset class="perms"><legend>${me.branchIds.length ? tr('Филиалы сотрудника') : tr('Филиалы. Если не выбрать ни одного, доступны все')}</legend>${yours.map((b) => html`<label class="check"><input type="checkbox" name="branch" value="${b.id}" ${(m ? m.branchIds : me.branchIds).includes(b.id) ? 'checked' : ''}><span>${b.name}</span></label>`)}</fieldset>`}
      <details class="log" id="rights"><summary></summary><div id="perms"></div><button type="button" class="link" data-k="reset" hidden>Вернуть права должности</button></details>${cutNote()}
      ${!m && (owner ? html`<p class="muted small">После сохранения выдайте сотруднику ключ: с ним он войдёт первый раз.</p>` : html`<p class="muted small">Ключ первого входа сотруднику выдаст владелец медцентра. Он получит уведомление.</p>`)}
      <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="save">Сохранить</button></div>`, {
    onClick: (b, close, d) => {
      if (b.dataset.k === 'reset') return showPerms(byPost());
      run(b, async () => {
        const f = $('form', d); if (!f.reportValidity()) return;
        const v = Object.fromEntries(new FormData(f)), free = $('#reach', d), dept = $('#mine', d) && !$('#mine', d).hidden;
        const body = { name: v.name.trim(), post: v.post, position: (v.position ?? m?.position ?? '').trim(), permissions: readPerms(d), phone: v.phone.replace(/[^+\d]/g, ''), email: v.email.trim(), startedOn: v.startedOn || null, accessUntil: v.accessUntil || null,
          ...(branches.length > 1 ? { branchIds: $$('[name=branch]:checked', d).map((i) => i.value) } : {}), ...(v.post === 'other' ? { roleId: v.roleId || null } : {}), ...('doctorId' in v ? { doctorId: v.doctorId || null } : {}),
          ...(free ? { reach: v.reach } : !POST_REACH[v.post] ? { reach: 'departments' } : {}), ...(dept ? { departmentIds: $$('[name=dept]:checked', d).map((i) => i.value) } : {}) };
        const r = await (m ? api('PATCH', `${U}/${m.id}`, body) : post(U, body));
        close(); await done(m ? tr('Сохранено') : tr('Сотрудник добавлен'));
        if (m && owner) return setTimeout(afterCut, 300);   // забрали переписку или закончился срок доступа
        if (!m && owner) giveKey(ctx, { id: r.id, name: body.name, status: 'invited' });
      });
    } });
  const now = () => $('[name=post]', dlg).value, whole = () => { const p = now(), i = $('[name=reach]:checked', dlg); return POST_REACH[p] ? POST_REACH[p] === 'clinic' : !!i && i.value === 'clinic'; };
  const byPost = () => { const p = now(), set = p === 'other' && roles.find((r) => r.id === $('[name=roleId]', dlg)?.value); return (set ? set.permissions : POST_RIGHTS[p]).filter((k) => owner || me.permissions.includes(k)); };
  const base = () => byPost().filter((k) => fits(now(), whole()).includes(k));
  function mark() {
    const p = now(), changed = p !== 'other' && !same(readPerms(dlg), base());
    $('#rights summary', dlg).textContent = p === 'other' ? tr('Права') : changed ? tr('Права изменены') : tr('Права: как у должности');
    $('[data-k=reset]', dlg).hidden = !changed;
    warnKey(m?.permissions.includes('chats'), dlg);
  }
  function showPerms(on) { draw($('#perms', dlg), permBoxes(on, { post: now(), whole: whole(), mine: owner ? null : me.permissions })); mark(); }
  /** Поля, которые зависят от должности. */
  function showPost(on) {
    const p = now(), keep = p === m?.post, reach = keep ? m.reach : me.reach === 'departments' ? 'departments' : 'clinic', chosen = keep ? m.departmentIds : depts.length === 1 && POST_REACH[p] ? [depts[0].id] : [];
    const doc = (d) => { const by = ctx.members.find((x) => x.doctorId === d.id && x.id !== m?.id && x.status !== 'dismissed'), dept = depts.find((x) => x.id === d.departmentId); return html`<option value="${d.id}" ${(keep || ['chief', 'head', 'doctor'].includes(m?.post)) && m.doctorId === d.id ? 'selected' : ''} ${by ? 'disabled' : ''}>${[d.name, word(d.specialty), dept?.name, by && tr`уже у сотрудника ${by.name}`].filter(Boolean).join(', ')}</option>`; };
    $('#about', dlg).textContent = POST_ABOUT[p];
    draw($('#extra', dlg), html`${(p === 'other' || (keep && m.position)) && html`<label>Название должности<input name="position" maxlength="80" value="${m?.position || ''}" placeholder="Например: Бухгалтер" ${p === 'other' ? 'required' : ''}></label>`}
      ${p === 'other' && roles.length > 0 && html`<label>Набор прав<select name="roleId"><option value="">Без набора</option>${roles.map((r) => html`<option value="${r.id}" ${m?.roleId === r.id ? 'selected' : ''}>${r.name}</option>`)}</select></label>`}
      ${['doctor', 'chief', 'head'].includes(p) && (doctors.length > 0 || p === 'doctor') && html`<label>${p === 'doctor' ? tr('Кто это из врачей медцентра') : tr('Если сам принимает пациентов, выберите его среди врачей')}<select name="doctorId" ${p === 'doctor' ? 'required' : ''}><option value="">${p === 'doctor' ? tr('Выберите врача') : tr('Не принимает')}</option>${doctors.map(doc)}</select></label>`}
      ${p === 'doctor' && (doctors.length ? html`<p class="muted small">Отделение врача меняется на вкладке «Отделения».</p>` : html`<p class="muted small">Врачей пока нет. Сначала пригласите их в разделе «Врачи» и добавьте в отделение.</p>`)}
      ${!POST_REACH[p] && me.reach === 'clinic' && html`<fieldset class="perms" id="reach"><legend>Чьи записи и пациентов видит</legend>${[['clinic', tr('Весь медцентр')], ['departments', tr('Только свои отделения')]].map(([k, t]) => html`<label class="check"><input type="radio" name="reach" value="${k}" ${reach === k ? 'checked' : ''} ${k === 'departments' && !depts.length ? 'disabled' : ''}><span>${t}</span></label>`)}</fieldset>`}
      ${POST_REACH[p] !== 'clinic' && POST_REACH[p] !== 'own' && html`<fieldset class="perms" id="mine" ${POST_REACH[p] || reach === 'departments' ? '' : 'hidden'}><legend>${p === 'head' ? tr('Какими отделениями руководит') : tr('Отделения сотрудника')}</legend>${depts.map((d) => html`<label class="check"><input type="checkbox" name="dept" value="${d.id}" ${chosen.includes(d.id) && !(p === 'head' && heads.get(d.id)) ? 'checked' : ''} ${p === 'head' && heads.get(d.id) ? 'disabled' : ''}><span>${d.name}${p === 'head' && heads.get(d.id) && html`<small class="muted">${tr`уже есть заведующий: ${heads.get(d.id)}`}</small>`}</span></label>`)}
        ${!depts.length && html`<p class="muted small">Отделений пока нет. Сначала создайте отделение на вкладке «Отделения».</p>`}<p class="muted small">Чужие записи, пациенты и история закрыты. Переписка и уведомления у медцентра общие, поэтому недоступны.</p></fieldset>`}`);
    showPerms(on || byPost());
    $('#rights', dlg).open = p === 'other';
  }
  $('form', dlg).addEventListener('change', (e) => {
    const n = e.target.name;
    if (n === 'post') showPost(now() === m?.post ? m.permissions : null);
    else if (n === 'roleId') showPerms(byPost());
    else if (n === 'reach') { $('#mine', dlg).hidden = whole(); showPerms(whole() && now() !== 'other' ? byPost() : readPerms(dlg)); }
    else if (n === 'perm') mark();
  });
  showPost(m?.permissions);
}

/** Одноразовый ключ: первый вход или новое устройство. Выдаёт только владелец медцентра. */
export async function giveKey(ctx, m) {
  const first = m.status === 'invited';
  confirmDialog(first ? tr('Выдать ключ?') : tr('Ключ для нового устройства?'), first ? tr`${m.name} войдёт с ним первый раз и создаст свой Passkey. Прежний ключ, если он был, перестанет действовать.` : tr`${m.name} подключит с ним ещё один компьютер. Прежние устройства продолжат работать.`, tr('Выдать ключ'), async () => {
    const k = await post(`${U}/${m.id}/key`);
    setTimeout(() => {
      dialog(tr('Ключ подключения'), html`<p class="muted">${tr`Передайте лично: ${m.name}. Действует ${k.minutes} минут, один раз. Второй раз ключ не показывается.`}</p><p class="code">${k.code}</p>
        <p class="muted small">Сотрудник открывает кабинет на своём компьютере, нажимает «Подключить по ключу», вводит ключ и создаёт Passkey.</p>
        <div class="actions"><button type="button" class="btn" data-k="copy">Копировать</button><button type="button" class="btn primary" data-k="close">Готово</button></div>`,
      { onClick: (b) => run(b, async () => { await navigator.clipboard.writeText(k.code); toast(tr('Скопировано')); }), onClose: () => ctx.done() });
    }, 0);
  }, { danger: false });
}
function resetEntry(ctx, m) {
  dialog(tr('Сбросить вход?'), html`<p class="muted">${tr`${m.name}: все его устройства отключатся, прежний Passkey перестанет действовать. Делайте это, только если человек потерял Passkey и вы убедились, что это он. Потом выдайте новый ключ.`}</p>${m.permissions.includes('chats') && html`<p class="muted">Ключ переписки медцентра сменится.${codeLost()}</p>`}
    <label>Причина<input name="reason" minlength="3" maxlength="300" placeholder="Например: сменил телефон" required></label><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn danger" data-k="ok">Сбросить вход</button></div>`, {
    onClick: (b, close, d) => run(b, async () => { if (!$('form', d).reportValidity()) return; await post(`${U}/${m.id}/reset`, { reason: $('[name=reason]', d).value.trim() }); close(); await ctx.done(tr('Вход сброшен. Выдайте новый ключ')); setTimeout(afterCut, 300); }) });
}

export function memberCard(ctx, m) {
  const { me, branches, done, history } = ctx, owner = me.role === 'owner', can = (a) => m.can.includes(a), act = async (a, text) => { await post(`${U}/${m.id}/${a}`); await done(text); };
  const chats = m.permissions.includes('chats'), seesAll = m.reach === 'clinic', branchNames = !m.branchIds.length ? tr('Все') : branches.filter((b) => m.branchIds.includes(b.id)).map((b) => b.name).join(', ');
  const btn = (k, text, kind = '') => html`<button type="button" class="btn ${kind}" data-k="${k}">${text}</button>`;
  const lines = [[can('key') && btn('key', m.status === 'invited' ? tr('Выдать ключ') : tr('Ключ для нового устройства'), m.status === 'invited' ? 'primary' : ''), can('key') && m.keyUntil && btn('revoke', tr('Отозвать ключ')), can('edit') && btn('edit', tr('Изменить'), m.status === 'invited' && owner ? '' : 'primary'), history && btn('log', tr('История действий'))],
    [can('reset') && btn('reset', tr('Сбросить вход')), can('suspend') && btn('suspend', tr('Приостановить')), can('restore') && btn('restore', tr('Вернуть доступ')), can('dismiss') && btn('dismiss', tr('Уволить'), 'danger')]].map((l) => l.filter(Boolean)).filter((l) => l.length);
  dialog(m.name, html`<dl><dt>Должность</dt><dd>${postOf(m)}${positionOf(m) && html`<small>${positionOf(m)}</small>`}</dd>${m.departments.length > 0 && html`<dt>Отделение</dt><dd>${m.departments.join(', ')}</dd>`}${m.boss && html`<dt>Подчиняется</dt><dd>${m.boss}</dd>`}<dt>Статус</dt><dd>${tag(...status(m))}</dd>
      ${m.phone && html`<dt>Телефон</dt><dd>${m.phone}</dd>`}${m.email && html`<dt>Почта</dt><dd>${m.email}</dd>`}${m.startedOn && html`<dt>Работает с</dt><dd>${day(m.startedOn)}</dd>`}${m.accessUntil && html`<dt>Доступ до</dt><dd>${day(m.accessUntil)}</dd>`}<dt>Был в кабинете</dt><dd>${m.lastSeenAt ? when(m.lastSeenAt) : tr('Ещё не входил')}</dd>${branches.length > 1 && html`<dt>Филиалы</dt><dd>${branchNames}</dd>`}
      ${m.role !== 'owner' && html`<dt>Видит записи</dt><dd>${seesAll ? tr('Весь медцентр') : m.reach === 'own' ? tr('Только свои записи') : m.departments.join(', ') || tr('Отделение не назначено')}</dd>`}<dt>Права</dt><dd>${m.rightsChanged && html`<p>${tag(tr('Права изменены'), 'yellow')}</p>`}${m.role === 'owner' ? tr('Все') : m.permissions.map((p) => PERM[p]).join(', ') || tr('Нет')}</dd></dl>
      ${m.role === 'owner' && html`<p class="muted small">Права владельца передаёт HealKap после проверки личности.</p>`}${!owner && m.status === 'invited' && html`<p class="muted small">Ключ первого входа выдаёт владелец медцентра.</p>`}${!owner && m.status === 'suspended' && can('edit') && !can('restore') && html`<p class="muted small">Доступ приостановил ваш руководитель, вернуть его может только он.</p>`}
      ${lines.map((l) => html`<div class="actions wrap">${l}</div>`)}`, {
    onClick: (b, close) => ({
      edit: () => memberForm(ctx, m), log: () => { close(); history(m.id); }, key: () => giveKey(ctx, m), reset: () => resetEntry(ctx, m),
      revoke: () => run(b, async () => { await post(`${U}/${m.id}/key/revoke`); close(); await done(tr('Ключ отозван')); }),
      restore: () => run(b, async () => { await act('restore', tr('Доступ возвращён')); close(); }),
      suspend: () => confirmDialog(tr('Приостановить доступ?'), chats ? tr`${m.name}: все сеансы завершатся, ключ переписки сменится. Доступ можно вернуть, переписку нужно будет открыть заново.` + (owner ? codeLost() : '') : tr`${m.name}: все сеансы завершатся. Доступ можно вернуть.`, tr('Приостановить'), async () => { await act('suspend', tr('Доступ приостановлен')); if (owner) setTimeout(afterCut, 300); }),
      dismiss: () => confirmDialog(tr('Уволить сотрудника?'), (chats ? tr`${m.name}: сеансы, ключи и устройства отключатся сразу и навсегда, ключ переписки сменится. История действий останется.` : tr`${m.name}: сеансы, ключи и устройства отключатся сразу и навсегда. История действий останется.`) + (m.post === 'head' ? ' ' + tr('Отделение останется без заведующего.') : ''), tr('Уволить'), async () => { await act('dismiss', tr('Сотрудник уволен')); if (owner) setTimeout(() => afterCut({ dismissed: true }), 300); }),
    })[b.dataset.k]?.(),
  });
}
