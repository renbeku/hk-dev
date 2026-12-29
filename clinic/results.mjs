// Результаты анализов в карточке записи: отправить файл пациенту, открыть свою копию, исправить, отправить ещё раз, отозвать.
// Файл и его имя шифрует этот компьютер (result-keys.mjs). Права, срок и согласие пациента проверяет сервер (routes/clinic-results.js).
import { $, api, confirmDialog, dayShort, dialog, draw, errText, fail, get, html, localDay, post, run, toast, when } from './core.mjs';
import { Results } from './result-keys.mjs';
import { tr } from './i18n.mjs';

const U = '/app/clinic/results', MAX = 15, REASONS = { person: tr('Файл другого человека'), error: tr('Ошибка в результате'), other: tr('Другая причина') };
const WHY = { results_off: tr('Отправка результатов сейчас выключена'), no_account: tr('У пациента нет аккаунта HealKap. Выдайте результат на бумаге'), early: tr('Результат можно добавить после приёма'),
  no_consent: tr('Пациент не разрешил присылать результаты. Он включит это в «Моих записях», сделать это может только человек с 16 лет'), res_patient_no_key: tr('Пациент ещё не открывал HealKap на телефоне, поэтому зашифровать файл для него нельзя') };
const size = (n) => (n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + tr(' МБ') : Math.max(1, Math.round((n || 0) / 1024)) + tr(' КБ'));

/** Тип по содержимому: имени файла не верим. */
async function typed(file) {
  const h = new Uint8Array(await file.slice(0, 12).arrayBuffer()), s = String.fromCharCode(...h);
  const mime = s.startsWith('%PDF') ? 'application/pdf' : h[0] === 0xff && h[1] === 0xd8 ? 'image/jpeg' : s.startsWith('\x89PNG') ? 'image/png' : null;
  if (!mime) throw fail('res_bad_file'); if (file.size > MAX * 1048576) throw fail('res_big_file');
  return new File([file], file.name, { type: mime });
}
const show = (blob) => { const u = URL.createObjectURL(blob); window.open(u, '_blank', 'noopener'); setTimeout(() => URL.revokeObjectURL(u), 60000); };
/** Ключ результатов на этом компьютере. У владельца первый ключ создаётся сам. */
async function keys(ctx) {
  const id = ctx.me.member.id, c = await Results.load(id); if (c.own || !ctx.can('owner') || c.st) return c;
  await window.HKE2EE.init(); await Results.grant(id); return Results.load(id);
}
/** Новый ключ пациента: сотрудник сверяет код и подтверждает. fn(ключ) повторяет действие. */
async function sure(e, name, fn) {
  if (e.code !== 'res_patient_changed') throw e;
  const code = await Results.code(e.data.key);
  dialog(tr('Ключ пациента сменился'), html`<p class="muted">${tr`${name} недавно сменил телефон или создал новый ключ. Позвоните и попросите назвать код из раздела «Результаты». Если он совпадает, отправляйте.`}</p><p class="code">${code}</p>
    <div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="ok">Код совпадает</button></div>`, { onClick: (b, close) => run(b, async () => { await fn(e.data.key); close(); }) });
}

/** Блок «Результаты» в карточке записи. a: запись, reopen: показать карточку снова. */
export async function resultsBlock(el, ctx, a, reopen) {
  const d = await get(`${U}/appt/${a.id}`); if (!el.isConnected || (!d.on && !d.results.length)) return;
  const sent = new Set(d.results.filter((r) => !r.stop && !r.next).flatMap((r) => r.tests.map(([id]) => id))), left = a.tests.filter((t) => !sent.has(t.id));
  let anew = null; const boss = ctx.can('owner'), c = await Results.load(ctx.me.member.id).catch(async (e) => {
    if (boss && e.code === 'res_list_forged') anew = { again: true }; else if (e.code === 'res_list_new') anew = {}; else if (e.code === 'res_list_signer') anew = { signer: e.data.signer, code: await Results.listCode(e.data.signer) };
    return null; }), names = new Map();
  for (const r of d.results) if (c && r.lk && r.env) names.set(r.id, (await Results.metaOf(c, r).catch(() => null))?.name);
  if (!el.isConnected) return;
  // «Заменён» ставим по проверенной подписи новой строки.
  const good = c ? await Results.genuineOf(c, d.patient?.id, d.results) : new Set(), next = new Set(d.results.filter((r) => r.prev && !r.stop && good.has(r.id)).map((r) => r.prev));
  for (const r of d.results) r.next = next.has(r.id);
  const what = (r) => r.tests.map(([, n]) => n).join(', ');
  const state = (r) => (r.stop ? tr`Отозван: ${REASONS[r.stop.reason]}` : [tr`Отправлен ${when(r.at)}`, r.member, r.next ? tr('заменён') : r.openedAt ? tr('пациент открыл') : tr('пациент ещё не открывал'), size(r.size)].filter(Boolean).join(', '));
  const ready = (t) => (t.ready == null ? tr('Ещё не отправлен') : tr`Готов ${dayShort(localDay(+new Date(a.at) + t.ready * 864e5))}`);
  draw(el, html`<div class="results"><h3>Результаты</h3><p class="muted small">Зашифрованы HKS: откроют только пациент и ваша лаборатория</p>
    <ul class="rows">${d.results.map((r) => html`<li><div><b>${names.get(r.id) || what(r)}</b><small>${names.get(r.id) && what(r) + '. '}${state(r)}</small>${!r.stop && !r.lk && html`<small>${tr('Прошло 12 месяцев: файл открывает только пациент')}</small>`}</div>
      ${!r.stop && html`<span class="acts">${r.lk && html`<button type="button" class="btn small" data-r="open" data-id="${r.id}">Открыть</button>${!r.next && html`<button type="button" class="btn small" data-r="more" data-id="${r.id}">Ещё</button>`}`}</span>`}</li>`)}
      ${d.results.length > 0 && left.map((t) => html`<li><div><b>${t.name}</b><small>${ready(t)}</small></div></li>`)}</ul>
    ${anew?.again ? html`<p class="note">Список ключей результатов не подтверждён, отправлять нельзя</p><div class="actions"><button type="button" class="btn" data-r="anew">Начать заново</button></div>`
    : anew ? html`<p class="note">${tr('Владелец начал ключи результатов заново. Уточните это у него')}</p>${anew.code && html`<p class="muted small">Код в кабинете владельца должен быть таким же</p><p class="code">${anew.code}</p>`}<div class="actions"><button type="button" class="btn" data-r="anew">Владелец подтвердил</button></div>` : d.why ? html`<p class="note">${WHY[d.why] || tr('Сейчас отправить нельзя')}</p>` : d.left > 0 ? html`<div class="actions"><button type="button" class="btn primary" data-r="add">Добавить результат</button></div>` : html`<p class="note">По одной записи можно отправить до 10 файлов</p>`}</div>`);
  el.onclick = (e) => {
    const b = e.target.closest('[data-r]'); if (!b) return; e.stopPropagation();
    const r = d.results.find((x) => x.id === b.dataset.id);
    if (b.dataset.r === 'add') sendForm(ctx, a, d, null, reopen);
    if (b.dataset.r === 'open') run(b, async () => { show((await openOwn(ctx, d, r)).blob); });
    if (b.dataset.r === 'anew') anew.again ? restartKeys(ctx.me, [], reopen) : run(b, async () => { await Results.relist(ctx.me.member.id, anew.signer); await resultsBlock(el, ctx, a, reopen); });
    if (b.dataset.r === 'more') more(ctx, a, d, r, reopen);
  };
}
async function openOwn(ctx, d, r) {
  const c = await keys(ctx), res = await fetch(`/api${U}/${r.id}/file`, { headers: { 'x-hk-csrf': '1' } }); if (!res.ok) throw fail((await res.json().catch(() => ({}))).error || 'http');
  return Results.open(c, d.patient.id, r, await res.arrayBuffer());
}

function sendForm(ctx, a, d, prev, reopen) {
  let file = null; const pre = new Set(prev ? prev.tests.map(([id]) => id) : d.tests.length === 1 ? [d.tests[0][0]] : []);
  const w = dialog(prev ? tr('Исправить результат') : tr('Отправить результат'), html`<div class="split"><div><b>${a.patient.name}</b><small class="muted">${tr`Запись № ${a.number}`}, ${when(a.at)}</small></div></div>
    <label class="btn file-pick">${tr('Выбрать файл')}<input type="file" name="file" accept="application/pdf,image/jpeg,image/png" hidden></label><div id="rf"><p class="muted small">${tr`PDF или фото до ${MAX} МБ`}</p></div>
    <fieldset class="tests"><legend>Какие анализы в файле</legend>${d.tests.map(([id, n]) => html`<label class="check"><input type="checkbox" name="t" value="${id}" ${pre.has(id) ? 'checked' : ''}><span>${n}</span></label>`)}</fieldset>
    <label class="check"><input type="checkbox" name="same" required><span>Я сверил имя и дату рождения в файле с пациентом</span></label>
    <p class="muted small">Пациент получит уведомление «Результат готов» без названий анализов. Скачанный файл вернуть нельзя, поэтому проверьте его до отправки.</p>
    <div class="actions"><button type="button" class="btn" data-k="back">Назад</button><button type="button" class="btn primary" data-k="send">Отправить</button></div>`, { onClick: (b) => {
    if (b.dataset.k === 'back') return reopen();
    if (b.dataset.k === 'see') return show(file);
    const f = $('form', w), on = [...f.querySelectorAll('[name=t]:checked')].map((x) => x.value);
    if (!file) return toast(tr('Выберите файл')); if (!on.length) return toast(tr('Отметьте анализы, которые есть в файле')); if (!f.reportValidity()) return;
    const go = async (ok) => {
      const c = await keys(ctx), { blob, body } = await Results.seal(c, d.patient, { appt: a.id, tests: d.tests.filter(([id]) => on.includes(id)), prev: prev?.id || null }, file, ok);
      const j = new TextEncoder().encode(JSON.stringify(body)), n = new Uint8Array(4); new DataView(n.buffer).setUint32(0, j.length);
      await api('POST', U, new Blob([n, j, blob])); toast(tr('Результат отправлен')); await reopen();
    };
    run(b, () => go().catch((e) => sure(e, a.patient.name, go)));
  }, onClose: () => { $('#dlg').onchange = null; } });
  w.onchange = (e) => { if (e.target.name !== 'file') return; const x = e.target.files[0]; if (x) run(null, async () => { file = await typed(x); draw($('#rf', w), html`<div class="split"><div><b>${file.name}</b><small class="muted">${size(file.size)}</small></div><button type="button" class="btn small" data-k="see">Посмотреть</button></div>`); }); };
}

function more(ctx, a, d, r, reopen) {
  dialog(tr('Результат'), html`<p><b>${r.tests.map(([, n]) => n).join(', ')}</b></p><p class="muted">${tr('Если пациент потерял ключ и не может открыть файл, отправьте тот же файл ещё раз.')}</p>
    <div class="actions wrap">${!d.why && html`<button type="button" class="btn" data-k="again">Отправить ещё раз</button>${d.left > 0 && html`<button type="button" class="btn" data-k="fix">Прислать исправленный</button>`}`}<button type="button" class="btn danger" data-k="stop">Отозвать</button></div>`, { onClick: (b) => {
    if (b.dataset.k === 'fix') return sendForm(ctx, a, d, r, reopen);
    if (b.dataset.k === 'stop') return stopForm(ctx, r, reopen);
    const go = async (ok) => { await post(`${U}/${r.id}/again`, await Results.again(await keys(ctx), d.patient, r, ok)); toast(tr('Результат отправлен ещё раз')); await reopen(); };
    run(b, () => go().catch((e) => sure(e, a.patient.name, go)));
  } });
}
const stopForm = (ctx, r, reopen) => { const w = dialog(tr('Отозвать результат?'), html`<p class="muted">Файл сотрётся у вас и у пациента, останется отметка с причиной. Если пациент уже скачал файл, вернуть его нельзя.</p>${r.prev && html`<p class="note">Файл, который он заменил, снова станет у пациента действующим. Если и там ошибка, отзовите его тоже.</p>`}
  <label>Причина<select name="reason">${Object.entries(REASONS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}</select></label><div class="actions"><button type="button" class="btn" data-k="back">Назад</button><button type="button" class="btn danger" data-k="ok">Отозвать</button></div>`, { onClick: (b) => {
  if (b.dataset.k === 'back') return reopen();
  run(b, async () => { await post(`${U}/${r.id}/stop`, await Results.stop(await keys(ctx), r.id, $('[name=reason]', w).value)); toast(tr('Результат отозван')); await reopen(); });
} }); };

// ---- Право сотрудника ----
/** Владелец начинает ключи результатов заново и видит код нового списка: его сверяют сотрудники, у которых попросят подтверждение. */
function restartKeys(me, ids, done) {
  confirmDialog(tr('Создать новый ключ результатов?'), tr('На этом компьютере нет действующего ключа. Если другой компьютер с ключом ещё работает, просто откройте на нём кабинет. Если такого компьютера нет, создайте новый ключ: прежние файлы в кабинете больше не откроются, у пациентов они останутся.'), tr('Создать'), async () => {
    await window.HKE2EE.init(); await Results.grant(me.member.id, ids, true); await done();
    dialog(tr('Новый ключ создан'), html`<p class="muted">Выдайте его сотрудникам на их страницах. Если кабинет сотрудника попросит подтверждение, назовите этот код лично или по телефону.</p><p class="code">${await Results.listCode(window.HKE2EE.server().sigPub)}</p><div class="actions"><button type="button" class="btn primary" data-k="close">Понятно</button></div>`);
  });
}
/** Владелец открыл сотруднику результаты: показать код его компьютера и выдать ключ. Если ключа нет и у владельца или список не подтверждается, предлагаем начать заново. */
export async function giveResults(me, m, done) {
  await window.HKE2EE.init();
  const anew = (e) => { if (!['res_no_lab_key', 'res_list_forged'].includes(e.code)) throw e; restartKeys(me, [m.id], done); };
  let list; try { list = await Results.places(me.member.id, m.id); } catch (e) { return anew(e); }
  dialog(tr('Выдать ключ результатов?'), html`<p class="muted">${tr`${m.name} сможет отправлять пациентам результаты и открывать отправленные.`}</p>
    ${list.length ? html`<p class="muted">Сверьте код компьютера лично или по телефону. У сотрудника он виден в «Сообщениях», «Сотрудники», значок замка.</p>${list.map((x) => html`<p class="code">${x.code}</p>${!x.trusted && html`<p class="note">Этот компьютер новый. Сначала подтвердите его в чате сотрудников, потом ключ придёт сам.</p>`}`)}` : html`<p class="muted">Сотрудник ещё не входил в кабинет. Ключ придёт на его компьютер сам, когда он войдёт.</p>`}
    <div class="actions"><button type="button" class="btn" data-k="close">Не сейчас</button><button type="button" class="btn primary" data-k="ok">Выдать ключ</button></div>`, { onClick: (b, close) => run(b, async () => {
    try { await Results.grant(me.member.id, [m.id]); } catch (e) { return anew(e); }
    toast(tr('Ключ результатов выдан')); await done(); close();
  }) });
}
/** Кому право открыли, а ключ ещё не выдали. */
export const withoutKey = async (me) => Results.waiting({ ...await Results.load(me.member.id), member: me.member.id });
/** В фоне: владелец меняет устаревший ключ, все остальные передают его новым компьютерам. */
export const keepResults = async (me) => { if (me.member.role === 'owner') await Results.tend(me.member.id).catch(() => {}); await Results.share(me.member.id).catch(() => {}); };
