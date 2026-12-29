// Страница сотрудника: переключатель звонков и сообщений, должность и права, вход, замещение, увольнение. Что можно этому руководителю, решает сервер (m.can).
import { $, api, avatar, confirmDialog, draw, get, getBranches, html, icon, loading, post, run, tag, toast, when } from '../core.mjs';
import { U, actingForm, day, giveKey, memberForm, resetEntry, status, unlogin } from '../member.mjs';
import { PERM, positionOf, postOf } from '../perms.mjs';
import { staffPhoto } from '../photo.mjs';
import { afterCut, codeLost } from '../secure.mjs';
import { center, tr, word } from '../i18n.mjs';
import { giveResults, keepResults, withoutKey } from '../results.mjs';

export default async function (el, { me: who, arg, can, go, alive }) {
  const me = who.member;
  draw(el, loading);
  const owner = me.role === 'owner', ctx = { me, history: can('audit.view'), done: async (text) => { if (text) toast(text); await load(); } };
  let m = null;
  const back = () => go('staff', { tab: arg.tab || 'list' });
  async function load() {
    const [members, roles, branches, d] = await Promise.all([get('/app/clinic/members'), owner && center ? get('/app/clinic/roles') : [], getBranches(), center ? get('/app/clinic/departments') : { departments: [], doctors: [] }]);
    if (!alive()) return;
    Object.assign(ctx, { members, roles, branches, depts: d.departments, doctors: d.doctors });
    m = members.find((x) => x.id === arg.member);
    if (!m || m.role === 'owner') return back();
    render();
  }
  const btn = (k, text, kind = '') => html`<button type="button" class="btn ${kind}" data-a="${k}">${text}</button>`;
  const group = (title, body, list) => { const on = list.filter(Boolean); return (body || on.length > 0) && html`<section class="card"><h2>${title}</h2>${body}${on.length > 0 && html`<div class="actions wrap">${on}</div>`}</section>`; };
  function render() {
    const ok = (a) => m.can.includes(a), here = m.status !== 'dismissed', chats = m.permissions.includes('chats'), first = m.status === 'invited';
    const places = !m.branchIds.length ? tr('Все') : ctx.branches.filter((b) => m.branchIds.includes(b.id)).map((b) => b.name).join(', ');
    // Вход нужен не всем: «другую должность» владелец может перевести в персонал без входа, человек и его начисления останутся.
    const plain = owner && m.post === 'other' && !m.doctorId && here, pays = can('pay') && here && (owner || (m.post !== 'manager' && m.id !== me.id));
    const info = [[tr('Должность'), postOf(m)], [tr('Уточнение'), positionOf(m)], [tr('Отделение'), m.departments.join(', ')], ctx.branches.length > 1 && [tr('Филиалы'), places], [tr('Подчиняется'), m.boss], [tr('Телефон'), m.phone], [tr('Почта'), m.email], [tr('Работает с'), m.startedOn && day(m.startedOn)], [tr('Доступ до'), m.accessUntil && day(m.accessUntil)], [tr('Права'), !ok('edit') && (m.permissions.map((p) => PERM[p]).join(', ') || tr('Нет'))]].filter((x) => x && x[1]);
    draw(el, html`<header class="head"><div class="doc-head"><button class="round" data-a="back" aria-label="Назад к персоналу">${icon('left')}</button>${avatar(m.name, m.photo)}<div><h2>${m.name}</h2><p class="muted small">${postOf(m)}</p></div>${tag(...status(m))}</div></header>
      ${owner && here && html`<section class="card calls-on"><label class="switch"><span><b>${PERM.chats}</b><small class="muted">Звонок пациента слышат все, у кого это включено, и отвечает первый. Кто говорил, видно в истории действий. Переписка с пациентами у медцентра одна: сотрудник увидит её всю, по всем филиалам.</small></span><input type="checkbox" role="switch" data-chats ${chats ? 'checked' : ''}></label>${who.results && html`<label class="switch"><span><b>${PERM.results}</b><small class="muted">Сотрудник отправляет пациентам файлы с результатами и открывает их, только в своём филиале. Переписку с пациентами это не открывает.</small></span><input type="checkbox" role="switch" data-results ${m.permissions.includes('results') ? 'checked' : ''}></label><div id="reskey"></div>`}</section>`}
      <div class="cols"><div>${ok('edit') && html`<section class="card"><h2>${tr('Должность и права')}</h2><div id="form"></div></section>`}${!ok('edit') && group(tr('Карточка'), html`<dl>${info.map(([t, v]) => html`<dt>${t}</dt><dd>${v}</dd>`)}</dl>`, [])}</div>
      <div><section class="card" id="photo"><div class="photo own"></div></section>
        ${here && group(tr('Вход в кабинет'), html`<dl><dt>Был в кабинете</dt><dd>${m.lastSeenAt ? when(m.lastSeenAt) : tr('Ещё не входил')}</dd>${m.boss && html`<dt>Подчиняется</dt><dd>${m.boss}</dd>`}</dl>
          ${!owner && first && html`<p class="muted small">Ключ первого входа выдаёт владелец медцентра.</p>`}${!owner && m.status === 'suspended' && ok('edit') && !ok('restore') && html`<p class="muted small">Доступ приостановил ваш руководитель, вернуть его может только он.</p>`}`,
    [ok('key') && btn('key', first ? tr('Выдать ключ') : tr('Ключ для нового устройства'), first ? 'primary' : ''), ok('key') && m.keyUntil && btn('revoke', tr('Отозвать ключ')), ok('reset') && btn('reset', tr('Сбросить вход')), ok('suspend') && btn('suspend', tr('Приостановить')), ok('restore') && btn('restore', tr('Вернуть доступ'))])}
        ${here && (m.acting || m.substitute || ok('acting')) && group(tr('Замещение'), html`<p class="muted">${m.acting ? tr`Замещает: ${m.acting.name}, до ${day(m.acting.until)}` : m.substitute ? tr`Замещающий: ${m.substitute.name}, до ${day(m.substitute.until)}` : tr('На время отпуска должность и её права получит другой сотрудник')}</p>`, [ok('acting') && (m.substitute ? btn('unact', tr('Закончить замещение')) : btn('act', tr('Назначить замещение')))])}
        ${group(tr('Ещё'), null, [pays && btn('pay', tr('Зарплата')), ctx.history && btn('log', tr('История действий')), plain && btn('plain', tr('Оставить без входа')), owner && !here && (m.phone || m.email) && btn('erase', tr('Стереть контакты')), ok('dismiss') && btn('dismiss', tr('Уволить'), 'danger')])}</div></div>`);
    if (ok('edit')) memberForm(ctx, m, {}, $('#form', el));
    staffPhoto($('.photo.own', el), m, { me }); if (!$('.photo.own', el)) $('#photo', el).remove();
  }
  const did = async (a, text) => { await post(`${U}/${m.id}/${a}`); await load(); toast(text); };
  /** Звонки и сообщения. Выключение сразу закрывает переписку, и ключ её сменится, поэтому сначала спрашиваем. */
  async function setChats(on) { await api('PATCH', `${U}/${m.id}`, { permissions: [...m.permissions.filter((p) => p !== 'chats'), ...(on ? ['chats'] : [])] }); await load(); }
  async function setResults(box) {
    const on = box.checked; box.disabled = true;
    const ok = await run(null, async () => { await api('PATCH', `${U}/${m.id}`, { permissions: [...m.permissions.filter((p) => p !== 'results'), ...(on ? ['results'] : [])] }); await load(); });
    if (!ok) { box.checked = !on; box.disabled = false; return; }
    if (on) await giveResults(who, m, resKey); else { toast(tr('Выключено')); await keepResults(who); }
    resKey();
  }
  /** Право есть, а ключа ещё нет: например, его включили на компьютере без ключа переписки. */
  async function resKey() {
    if (!owner || !who.results || !m.permissions.includes('results')) return;
    const need = (await withoutKey(who).catch(() => [])).includes(m.id), at = $('#reskey', el);
    if (at) draw(at, need && html`<p class="note">Ключ результатов этому сотруднику ещё не выдан, отправлять он не может.</p><button type="button" class="btn" data-a="reskey">Выдать ключ результатов</button>`);
  }
  function chats(box) {
    if (box.checked) { box.disabled = true; return run(null, async () => { await setChats(true); toast(tr('Включено. Переписку на своём компьютере сотрудник откроет сам: программа подскажет как')); }).then((ok) => { box.disabled = false; if (!ok) box.checked = false; }); }
    box.checked = true;   // выключится, когда подтвердят
    confirmDialog(tr('Выключить звонки и сообщения?'), tr`${m.name}: звонки и переписка с пациентами закроются сразу, ключ переписки сменится.` + codeLost(), tr('Выключить'), async () => { await setChats(false); toast(tr('Выключено')); setTimeout(afterCut, 300); });
  }
  const act = {
    reskey: (b) => run(b, async () => { await giveResults(who, m, resKey); }),
    back, act: () => actingForm(ctx, m), pay: () => go('staff', { person: 'm:' + m.id }), log: () => go('history', m.id), key: () => giveKey(ctx, m), reset: () => resetEntry(ctx, m),
    unact: () => confirmDialog(tr('Закончить замещение?'), tr`${m.substitute.name} сразу потеряет права этой должности.`, tr('Закончить'), () => did('acting/end', tr('Замещение закончено'))),
    plain: () => unlogin(m, async (text) => { toast(text); back(); }),
    erase: () => confirmDialog(tr('Стереть телефон и почту?'), tr`${m.name}: контакты удалятся навсегда. Имя, начисления и история действий останутся для учёта.`, tr('Стереть'), async () => { await post('/app/clinic/people/erase', { key: 'm:' + m.id }); await ctx.done(tr('Контакты стёрты')); }),
    revoke: (b) => run(b, () => did('key/revoke', tr('Ключ отозван'))), restore: (b) => run(b, () => did('restore', tr('Доступ возвращён'))),
    suspend: () => confirmDialog(tr('Приостановить доступ?'), m.permissions.includes('chats') ? tr`${m.name}: все сеансы завершатся, ключ переписки сменится. Доступ можно вернуть, переписку нужно будет открыть заново.` + (owner ? codeLost() : '') : tr`${m.name}: все сеансы завершатся. Доступ можно вернуть.`, tr('Приостановить'), async () => { await did('suspend', tr('Доступ приостановлен')); if (owner) setTimeout(afterCut, 300); }),
    dismiss: () => confirmDialog(tr('Уволить сотрудника?'), (m.permissions.includes('chats') ? tr`${m.name}: сеансы, ключи и устройства отключатся сразу и навсегда, ключ переписки сменится. История действий останется.` : tr`${m.name}: сеансы, ключи и устройства отключатся сразу и навсегда. История действий останется.`) + (m.post === 'head' ? ' ' + tr('Отделение останется без заведующего.') : ''), tr('Уволить'), async () => { await post(`${U}/${m.id}/dismiss`); toast(tr('Сотрудник уволен')); back(); if (owner) setTimeout(() => afterCut({ dismissed: true }), 300); }),
  };
  el.onclick = (e) => { const b = e.target.closest('[data-a]'); if (b) act[b.dataset.a](b); };
  el.onchange = (e) => { if ('chats' in e.target.dataset) chats(e.target); if ('results' in e.target.dataset) setResults(e.target); };
  await load(); resKey();
}
