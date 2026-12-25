// Команда медцентра: дерево подчинения и подсказка владельцу, с чего начать.
import { html, tag } from './core.mjs';
import { positionOf, postOf } from './perms.mjs';
import { status } from './member.mjs';
import { tr, word } from './i18n.mjs';

const SKIP = 'hk_clinic_team';
/** Подсказку на главной владелец отложил или уже всё сделал. */
export const teamSkipped = () => localStorage.getItem(SKIP) === '1';
export const skipTeam = () => localStorage.setItem(SKIP, '1');
const on = (m) => m.status !== 'dismissed';
export function teamSteps(members, depts) {
  const has = (p) => members.some((m) => on(m) && m.post === p);
  return [['departments', tr('Создать отделения'), depts.length > 0], ['new:chief', tr('Назначить главврача'), has('chief')], ['new:admin', tr('Назначить администратора'), has('admin')]];
}
/** Карточка «Соберите команду». Кнопки с data-step открывает раздел «Сотрудники», later: показать «Позже». */
export const teamCard = (steps, later = false) => html`<section class="card team"><div class="split"><h2>Соберите команду</h2>${later && html`<button class="btn small" data-later>Позже</button>`}</div><p class="muted">Главврач назначит заведующих, заведующие добавят врачей и медсестёр, администратор добавит регистраторов. Ключ первого входа каждому выдаёте вы.</p>
  <div class="steps">${steps.map(([k, t, ok]) => (ok ? html`<span class="tag green">✓ ${t}</span>` : html`<button class="btn small" data-step="${k}">${t}</button>`))}</div></section>`;

/** Дерево: кто кому подчиняется. me: сам смотрящий, его в списке сотрудников нет (кроме владельца). */
export function tree({ me, members, depts, doctors }) {
  const list = members.filter(on), owner = me.role === 'owner', by = (p) => list.filter((m) => m.post === p), free = (m) => !m.departmentIds.length;
  const row = (m) => html`<button class="node" data-m="${m.id}"><span class="ava">${m.name.slice(0, 1).toUpperCase()}</span><span class="nm"><b>${m.name}</b><small>${[postOf(m), positionOf(m)].filter(Boolean).join(', ')}</small></span>${m.role !== 'owner' && m.status !== 'active' && tag(...status(m))}</button>`;
  const self = html`<div class="node"><span class="ava">${me.name.slice(0, 1).toUpperCase()}</span><span class="nm"><b>${me.name}</b><small>${postOf(me)}</small></span>${tag(tr('Это вы'))}</div>`;
  const gap = (text, step) => html`<div class="node gap"><span class="nm"><b>${text}</b></span>${step && html`<button class="btn small" data-step="${step}">Назначить</button>`}</div>`;
  const li = (head, kids = []) => html`<li>${head}${kids.length > 0 && html`<ul>${kids}</ul>`}</li>`;
  // Врач без входа в кабинет тоже стоит в своём отделении: он работает в медцентре.
  const plain = (d) => li(html`<div class="node"><span class="ava">${d.name.replace(/^Dr /, '').slice(0, 1).toUpperCase()}</span><span class="nm"><b>${d.name}</b><small>${[tr('Врач'), word(d.specialty), tr('без входа в кабинет')].filter(Boolean).join(', ')}</small></span></div>`);
  const taken = new Set(list.map((m) => m.doctorId).filter(Boolean));
  const group = (title, sub, kids) => html`<li><details open><summary><b>${title}</b><small>${sub}</small></summary><ul>${kids}</ul></details></li>`;
  const dept = (d) => {
    const inside = (p) => by(p).filter((m) => m.departmentIds.includes(d.id)), head = inside('head');
    const kids = [...(head.length ? head.map((m) => li(row(m))) : me.post === 'head' ? [] : [li(gap(tr('Заведующий не назначен'), 'new:head'))]), ...inside('doctor').map((m) => li(row(m))), ...doctors.filter((x) => x.departmentId === d.id && !taken.has(x.id)).map(plain), ...inside('nurse').map((m) => li(row(m)))];
    return group(d.name, tr('Отделение'), kids.length ? kids : [li(gap(tr('В отделении пока никого нет')))]);
  };
  const loose = [...['head', 'doctor', 'nurse'].flatMap(by).filter(free).map((m) => li(row(m))), ...doctors.filter((x) => !x.departmentId && !taken.has(x.id)).map(plain)];
  const medical = [...depts.map(dept), ...(loose.length ? [group(tr('Без отделения'), tr('Ими руководит главврач'), loose)] : [])];
  const reception = by('reception').map((m) => li(row(m)));
  if (!owner) return html`<ul class="tree">${li(self, me.post === 'admin' ? reception : medical)}</ul>`;
  const chiefs = by('chief'), admins = by('admin'), others = by('other').map((m) => li(row(m)));
  return html`<ul class="tree">${li(row(list.find((m) => m.role === 'owner')), [
    ...(chiefs.length ? chiefs.map((m, i) => li(row(m), i ? [] : medical)) : [li(gap(tr('Главврач не назначен'), 'new:chief'), medical)]),
    ...(admins.length ? admins.map((m, i) => li(row(m), i ? [] : reception)) : [li(gap(tr('Администратор не назначен'), 'new:admin'), reception)]),
    ...(others.length ? [group(tr('Другие сотрудники'), tr('Подчиняются владельцу'), others)] : [])])}</ul>`;
}
