import { $, avatar, confirmDialog, dayShort, dialog, draw, empty, get, html, loading, post, run, tag, toast } from '../core.mjs';
import { serviceText, tr, word } from '../i18n.mjs';

const ST = { awaiting: [tr('Ждёт ответа врача'), 'blue'], moderation: [tr('На проверке HealKap'), 'blue'], declined: [tr('Врач отклонил'), 'red'], rejected: [tr('Не прошло проверку'), 'red'] };

export default async function (el, { alive, can, go }) {
  draw(el, loading);
  let d = null, found = null, t = 0, turn = 0;
  const load = async () => { const x = await get('/app/workplaces'); if (alive()) { d = x; render(); } };
  const person = (p, sub, right) => html`<li>${avatar(p.name, p.avatar)}<div><b>${p.name}</b><small>${sub}</small></div>${right}</li>`;
  function render() {
    const asks = d.links.filter((l) => l.status === 'awaiting' && !l.mine), sent = d.links.filter((l) => !asks.includes(l));
    draw($('#lists', el), html`${asks.length > 0 && html`<section class="card"><h2>Ждут вашего ответа</h2><ul class="rows">${asks.map((l) => person(l.peer, tr('Указал ваш медцентр местом работы'), html`<button class="btn small" data-no="${l.id}">Отклонить</button><button class="btn small primary" data-yes="${l.id}">Подтвердить</button>`))}</ul></section>`}
      <section class="card"><h2>Врачи медцентра</h2>${d.current.length ? html`<ul class="rows">${d.current.map((p) => person(p, word(p.city), html`<button class="btn small" data-rm="${p.id}">Убрать</button>`))}</ul>` : empty(tr('Пока нет врачей. Найдите врача и отправьте приглашение'))}</section>
      ${sent.length > 0 && html`<section class="card"><h2>Приглашения</h2><ul class="rows">${sent.map((l) => person(l.peer, l.note || word(l.peer.city), html`${tag(l.status === 'awaiting' || l.status === 'moderation' || l.mine ? ST[l.status][0] : tr('Отклонено'), ST[l.status][1])}${l.mine && ['awaiting', 'moderation'].includes(l.status) && html`<button class="btn small" data-undo="${l.id}">Отозвать</button>`}`))}</ul></section>`}`);
  }
  /** У врача есть будущие записи: показываем их. Перенести можно в расписании, отменить все сразу здесь. */
  function withAppts(name, { count, hidden = 0, appts }, remove) {
    const see = can('staff') && can('appts.view'), right = can('appts.manage'), edit = right && !hidden;
    dialog(tr('Сначала решите, что с записями'), html`<p class="muted">${tr`${name}: будущих записей ${count}. Перенесите их к другим врачам в расписании или отмените. Пациенты получат уведомление.`}</p>
      ${hidden > 0 && html`<p class="muted">${tr`Записей, к которым у вас нет доступа: ${hidden}. Убрать врача сможет владелец или сотрудник с доступом ко всему медцентру.`}</p>`}
      ${see && appts.length > 0 && html`<ul class="rows">${appts.map((a, i) => html`<li><button type="button" data-k="open" data-i="${i}"><div><b>${dayShort(a.day)}, ${a.t}</b><small>${[a.patient, serviceText(a.service)].filter(Boolean).join(', ')}</small></div></button></li>`)}</ul>`}
      ${!right && html`<p class="muted">${tr('У вас нет права менять записи. Попросите владельца или администратора.')}</p>`}
      <div class="actions wrap"><button type="button" class="btn" data-k="close">Назад</button>${see && appts.length > 0 && html`<button type="button" class="btn" data-k="open" data-i="0">Открыть расписание</button>`}${edit && html`<button type="button" class="btn danger" data-k="cancel">Отменить записи и убрать врача</button>`}</div>`, {
      onClick: (b, close) => {
        if (b.dataset.k === 'open') { const a = appts[+b.dataset.i]; close(); go('board', { branch: a.branchId, day: a.day }); }
        if (b.dataset.k === 'cancel') run(b, async () => { await remove({ appts: 'cancel' }); close(); });
      } });
  }
  const renderFound = () => {
    const busy = new Set([...d.current.map((p) => p.id), ...d.links.filter((l) => ['awaiting', 'moderation'].includes(l.status)).map((l) => l.peer.id)]);
    draw($('#found', el), found && (found.length ? html`<ul class="rows">${found.map((p) => person(p, [word(p.specialty), word(p.city)].filter(Boolean).join(', '), busy.has(p.id) ? tag(tr('Уже в списке')) : html`<button class="btn small primary" data-ask="${p.id}">Пригласить</button>`))}</ul>` : empty(tr('Никого не нашли'))));
  };
  draw(el, html`<header class="head"><div><h1>Врачи</h1><p class="muted">После согласия врача и проверки HealKap он появится на вашей странице</p></div></header>
    <section class="card"><input type="search" class="search" placeholder="Найти врача по ФИО или нику" maxlength="80" aria-label="Найти врача"><div id="found"></div></section><div id="lists">${loading}</div>`);
  await load();
  $('.search', el).oninput = (e) => {
    clearTimeout(t); const q = e.target.value.trim().replace(/^@/, ''), my = ++turn;
    t = setTimeout(() => run(null, async () => { const r = q.length < 2 ? null : (await get('/app/workplaces/search?q=' + encodeURIComponent(q))).items; if (alive() && my === turn) { found = r; renderFound(); } }), 300);
  };
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const { yes, no, undo, ask, rm } = b.dataset;
    const act = (url, body, text) => run(b, async () => { await post(url, body); toast(text); await load(); renderFound(); });
    if (yes) act(`/app/workplaces/${yes}/accept`, {}, tr('Подтверждено. Осталась проверка HealKap'));
    if (no) act(`/app/workplaces/${no}/decline`, {}, tr('Отклонено'));
    if (undo) act(`/app/workplaces/${undo}/cancel`, {}, tr('Приглашение отозвано'));
    if (ask) act('/app/workplaces', { peerId: ask }, tr('Приглашение отправлено'));
    const remove = async (body = {}) => { await post('/app/workplaces/remove', { peerId: rm, ...body }); toast(tr('Врач убран')); await load(); };
    if (rm) confirmDialog(tr('Убрать врача?'), tr`${d.current.find((p) => p.id === rm).name} исчезнет с вашей страницы и получит уведомление.`, tr('Убрать'), () => remove().catch((x) => { if (x.code !== 'doctor_has_appts') throw x; setTimeout(() => withAppts(d.current.find((p) => p.id === rm).name, x.data, remove)); }));
  };
}
