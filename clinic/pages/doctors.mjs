import { $, avatar, confirmDialog, dayShort, dialog, draw, empty, get, html, inPlace, loading, place, plural, post, run, tag, toast } from '../core.mjs';
import { matches, serviceText, tr, word } from '../i18n.mjs';
import doctorPage from './doctor.mjs';

const ST = { awaiting: [tr('Ждёт ответа врача'), 'blue'], moderation: [tr('На проверке HealKap'), 'blue'], declined: [tr('Врач отклонил'), 'red'], rejected: [tr('Не прошло проверку'), 'red'] };

export default async function (el, ctx) {
  const { me, alive, can, go, arg } = ctx, invites = can('doctors.manage');
  if (arg?.doctor && me.member) return doctorPage(el, ctx);
  draw(el, loading);
  let d = null, own = null, q = '', found = null, t = 0, turn = 0;
  const load = async () => { const [x, y] = await Promise.all([invites ? get('/app/workplaces') : { current: [], links: [] }, me.member ? get(inPlace('/app/clinic/doctors')) : null]); if (alive()) { d = x; own = y; render(); } };
  const person = (p, sub, right) => html`<li>${avatar(p.name, p.avatar)}<div><b>${p.name}</b><small>${sub}</small></div>${right}</li>`;
  /** Свои врачи: открываются на своей странице с графиком. У общего входа медцентра графика врачей нет, там только список. */
  function mine() {
    const rm = (p) => invites && d.current.some((x) => x.id === p.id) && html`<button class="btn small" data-rm="${p.id}">Убрать</button>`, all = own || d.current, list = all.filter((p) => !q || matches(q, [p.name, p.full, p.nick, word(p.specialty)].filter(Boolean).join(' ')));
    const item = (p) => (own ? html`<li><button data-open data-doctor="${p.id}">${avatar(p.name, p.avatar)}<div><b>${p.name}</b><small>${[word(p.specialty), p.nick && '@' + p.nick].filter(Boolean).join(', ')}</small></div>${p.off ? tag(tr('Временно недоступен'), 'red') : !p.here && !p.days ? tag(tr('Здесь не принимает')) : p.days ? tag(tr`Приём: ${plural(p.days, tr('день'), tr('дня'), tr('дней'))} из 14`) : tag(tr('Часы не заданы'), 'red')}</button>${rm(p)}</li>` : person(p, word(p.city), rm(p)));
    // Сверху выбран филиал: сначала его врачи. Остальные рядом: любому можно поставить часы и здесь.
    const br = own && place() && me.branches.find((b) => b.id === place()), here = list.filter((p) => p.here), other = list.filter((p) => !p.here);
    if (br) return html`<section class="card"><h2>${tr`Врачи, ${br.name}`}</h2>${here.length ? html`<ul class="rows docs">${here.map(item)}</ul>` : empty(tr('В этом филиале пока никто не принимает'))}</section>${other.length > 0 && html`<section class="card"><h2>Остальные врачи медцентра</h2><p class="muted small">Чтобы врач принимал и в этом филиале, откройте его и поставьте часы</p><ul class="rows docs">${other.map(item)}</ul></section>`}`;
    return html`<section class="card"><h2>Врачи медцентра</h2>${list.length ? html`<ul class="rows docs">${list.map(item)}</ul>` : empty(all.length ? tr('Среди ваших врачей таких нет') : invites ? tr('Пока нет врачей. Найдите врача и отправьте приглашение') : tr('Здесь пока нет ваших врачей. Врачей принимает управляющий, главврач или владелец медцентра'))}</section>`;
  }
  function render() {
    const asks = d.links.filter((l) => l.status === 'awaiting' && !l.mine), sent = d.links.filter((l) => !asks.includes(l));
    draw($('#lists', el), html`${asks.length > 0 && html`<section class="card"><h2>Ждут вашего ответа</h2><ul class="rows">${asks.map((l) => person(l.peer, tr('Указал ваш медцентр местом работы'), html`<button class="btn small" data-no="${l.id}">Отклонить</button><button class="btn small primary" data-yes="${l.id}">Подтвердить</button>`))}</ul></section>`}
      ${mine()}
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
    // Свои врачи уже показаны выше, в приглашениях их не повторяем.
    const mineIds = d.current.map((p) => p.id), list = found?.filter((p) => !mineIds.includes(p.id)), busy = new Set(d.links.filter((l) => ['awaiting', 'moderation'].includes(l.status)).map((l) => l.peer.id));
    draw($('#found', el), found && (list.length || !found.length) && html`<section class="card"><h2>Пригласить из HealKap</h2>${list.length ? html`<ul class="rows">${list.map((p) => person(p, [word(p.specialty), word(p.city)].filter(Boolean).join(', '), busy.has(p.id) ? tag(tr('Уже в списке')) : html`<button class="btn small primary" data-ask="${p.id}">Пригласить</button>`))}</ul>` : empty(tr('Никого не нашли'))}</section>`);
  };
  draw(el, html`<header class="head"><div><h1>Врачи</h1><p class="muted">${me.member ? (invites ? tr('Нажмите на врача, чтобы настроить дни, часы приёма и кабинет') : tr('Нажмите на врача, чтобы открыть его график. Новых врачей принимает управляющий, главврач или владелец')) : tr('После согласия врача и проверки HealKap он появится на вашей странице')}</p></div></header>
    <input type="search" class="search" placeholder="Найти врача по ФИО или нику" maxlength="80" aria-label="Найти врача"><div id="lists">${loading}</div><div id="found"></div>`);
  await load();
  $('.search', el).oninput = (e) => {
    clearTimeout(t); q = e.target.value.trim().replace(/^@/, ''); const my = ++turn;
    render(); if (!invites) return;
    t = setTimeout(() => run(null, async () => { const r = q.length < 2 ? null : (await get('/app/workplaces/search?q=' + encodeURIComponent(q))).items; if (alive() && my === turn) { found = r; renderFound(); } }), 300);
  };
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const { yes, no, undo, ask, rm, doctor } = b.dataset;
    if (doctor) return go('doctors', { doctor });
    const act = (url, body, text) => run(b, async () => { await post(url, body); toast(text); await load(); renderFound(); });
    if (yes) act(`/app/workplaces/${yes}/accept`, {}, tr('Подтверждено. Осталась проверка HealKap'));
    if (no) act(`/app/workplaces/${no}/decline`, {}, tr('Отклонено'));
    if (undo) act(`/app/workplaces/${undo}/cancel`, {}, tr('Приглашение отозвано'));
    if (ask) act('/app/workplaces', { peerId: ask }, tr('Приглашение отправлено'));
    const remove = async (body = {}) => { await post('/app/workplaces/remove', { peerId: rm, ...body }); toast(tr('Врач убран')); await load(); };
    if (rm) confirmDialog(tr('Убрать врача?'), tr`${d.current.find((p) => p.id === rm).name} исчезнет с вашей страницы и получит уведомление.`, tr('Убрать'), () => remove().catch((x) => { if (x.code !== 'doctor_has_appts') throw x; setTimeout(() => withAppts(d.current.find((p) => p.id === rm).name, x.data, remove)); }));
  };
}
