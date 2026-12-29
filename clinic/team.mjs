// Команда медцентра: дерево подчинения и подсказка владельцу, с чего начать.
import { avatar, html, icon, tag } from './core.mjs';
import { positionOf, postOf, hires } from './perms.mjs';
import { standLine, status } from './member.mjs';
import { center, tr, word } from './i18n.mjs';

const SKIP = 'hk_clinic_team';
/** Подсказку на главной владелец отложил или уже всё сделал. */
export const teamSkipped = () => localStorage.getItem(SKIP) === '1';
export const skipTeam = () => localStorage.setItem(SKIP, '1');
const on = (m) => m.status !== 'dismissed', at = (m, branch) => !m.branchIds.length || m.branchIds.includes(branch);
export function teamSteps(members, depts, branches) {
  const has = (p) => members.some((m) => on(m) && m.post === p), empty = branches.find((b) => !members.some((m) => on(m) && m.post === 'manager' && at(m, b.id)));
  if (!center) return [...(branches.length > 1 ? [['new:manager:' + (empty?.id || ''), tr('Назначить управляющих'), !empty]] : []), ['new:admin', tr('Назначить администратора'), has('admin')]];
  return [['departments', tr('Создать отделения'), depts.length > 0], ...(branches.length > 1 ? [['new:manager:' + (empty?.id || ''), tr('Назначить управляющих'), !empty]] : []), ['new:chief', tr('Назначить главврача'), has('chief')], ['new:admin', tr('Назначить администратора'), has('admin')]];
}
/** Карточка «Соберите команду». Кнопки с data-step открывает раздел «Сотрудники», later: показать «Позже». */
export const teamCard = (steps, later = false) => html`<section class="card team"><div class="split"><h2>Соберите команду</h2>${later && html`<button class="btn small" data-later>Позже</button>`}</div><p class="muted">${center ? tr('Управляющий примет главврача, заведующих, администраторов и регистраторов, а главврач примет врачей. Если филиалов несколько, начните с управляющих. Врачам вход на компьютере не нужен: они видят свои записи в приложении HealKap. Ключ первого входа каждому выдаёте вы.') : tr('В каждом филиале может быть управляющий и администратор. Управляющий примет администратора сам. Ключ первого входа каждому выдаёте вы.')}</p>
  <div class="steps">${steps.map(([k, t, ok]) => (ok ? html`<span class="tag green">✓ ${t}</span>` : html`<button class="btn small" data-step="${k}">${t}</button>`))}</div></section>`;

/** Дерево: кто кому подчиняется. me: сам смотрящий, его в списке сотрудников нет (кроме владельца). Врачи без входа тоже стоят в своих отделениях. */
export function tree({ me, members, branches, depts, doctors }) {
  const list = members.filter(on), many = branches.length > 1, by = (p, branch) => list.filter((m) => m.post === p && (!branch || at(m, branch)));
  const node = (name, sub, extra, photo, set) => html`${avatar(name, photo)}<span class="nm"><b class="${set ? 'geared' : ''}">${name}${set && icon('gear')}</b><small>${sub}</small></span>${extra}`;
  // Шестерёнка у имени: страница настроек сотрудника. У владельца её нет, у остальных она там, где человеком можно управлять.
  const row = (m) => { const sub = [postOf(m), positionOf(m), standLine(m)].filter(Boolean).join(', ');
    if (m.role === 'owner') return html`<div class="node">${node(m.name, sub, m.id === me.id && tag(tr('Это вы')), m.photo)}</div>`;
    const set = m.can.length > 0, body = node(m.name, sub, m.status !== 'active' && tag(...status(m)), m.photo, set);
    return set ? html`<button class="node" data-m="${m.id}" title="${tr('Настройки сотрудника')}">${body}</button>` : html`<div class="node">${body}</div>`; };
  const gap = (text, step) => html`<div class="node gap"><span class="nm"><b>${text}</b></span>${step && hires(me).includes(step.split(':')[1]) && html`<button class="btn small" data-step="${step}">Назначить</button>`}</div>`;
  const li = (head, kids = []) => html`<li>${head}${kids.length > 0 && html`<ul>${kids}</ul>`}</li>`;
  const group = (title, sub, kids) => html`<li><details open><summary><b>${title}</b><small>${sub}</small></summary><ul>${kids}</ul></details></li>`;
  const doctor = (d) => li(html`<div class="node">${node(d.name, [tr('Врач'), word(d.specialty)].filter(Boolean).join(', '))}</div>`);
  /** Первый из людей держит под собой подчинённых; если должность свободна, об этом видно и её можно занять. */
  const lead = (people, empty, step, kids) => (people.length ? people.map((m, i) => li(row(m), i ? [] : kids)) : [li(gap(empty, step), kids)]);
  const dept = (d) => {
    const head = by('head').filter((m) => m.departmentIds.includes(d.id)), own = head.map((m) => m.doctorId).filter(Boolean), kids = doctors.filter((x) => x.departmentIds.includes(d.id) && !own.includes(x.id)).map(doctor);
    return group(d.name, tr('Отделение'), me.post === 'head' ? (kids.length ? kids : [li(gap(tr('В отделении пока никого нет')))]) : lead(head, tr('Заведующий не назначен'), 'new:head', kids));
  };
  const loose = doctors.filter((x) => !x.departmentIds.length).map(doctor), stray = loose.length ? [group(tr('Без отделения'), tr('Врачи, которых ещё не добавили в отделение'), loose)] : [];
  const medical = (b) => [...depts.filter((d) => !b || d.branchId === b).map(dept), ...(many ? [] : stray)], desk = (b) => by('reception', b).map((m) => li(row(m)));
  const team = (b) => !center ? lead(by('admin', b), tr('Администратор не назначен'), 'new:admin:' + b, []) : [...lead(by('chief', b), tr('Главврач не назначен'), 'new:chief:' + b, medical(b)), ...lead(by('admin', b), tr('Администратор не назначен'), 'new:admin:' + b, desk(b))];
  const each = (fn) => (many ? branches.map((b) => group(word(b.name), tr('Филиал'), fn(b.id))) : fn(branches[0]?.id || ''));
  const self = html`<div class="node">${node(me.name, postOf(me), tag(tr('Это вы')), me.photo)}</div>`;
  if (me.role !== 'owner') return html`<ul class="tree">${li(self, me.post === 'manager' ? each(team) : me.post === 'admin' ? each(desk) : each(medical))}</ul>`;
  const others = by('other').map((m) => li(row(m)));
  return html`<ul class="tree">${li(row(list.find((m) => m.role === 'owner')), [
    // Управляющий нужен, когда филиалов несколько. Пока его нет, филиалом управляет сам владелец.
    ...each((b) => (many || by('manager', b).length ? lead(by('manager', b), tr('Управляющий не назначен'), 'new:manager:' + b, team(b)) : team(b))), ...(many ? stray : []),
    ...(others.length ? [group(tr('Другие сотрудники'), tr('Подчиняются владельцу'), others)] : [])])}</ul>`;
}
