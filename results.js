/* Результаты анализов у пациента: страница «Результаты», строки в «Моих записях» и «Моих документах», разрешение лаборатории.
   Файл зашифрован HKS для этого человека: открывает его и проверяет подпись лаборатории само приложение (e2ee.js), сервер видит только шифр. */
(() => {
  const $ = $id, box = $('resBody'); if (!box) return;
  const E = t => esc(String(t ?? '')).replace(/>/g, '&gt;');
  const isPat = () => window.HK_ROLE === 'patient' && !!window.HK_UID;
  const day = d => new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  const size = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' МБ' : Math.max(1, Math.round(b / 1024)) + ' КБ';
  const WHY = { person: 'это файл другого человека', error: 'в результате была ошибка', other: 'причину уточните в лаборатории' };
  const BAD = {
    res_key_changed: 'Ключ шифрования лаборатории сменился. Напишите ей и сверьте код в переписке, потом файл откроется',
    res_key_wait: 'Лаборатория сменила ключ и ещё не подтвердила свои файлы. Загляните позже',
    res_no_key: 'Файл зашифрован для вашего прежнего ключа. Попросите лабораторию отправить его ещё раз',
    res_key_gone: 'Лаборатория сменила ключ, и подпись этого файла уже не проверить. Попросите отправить его ещё раз',
    e2ee_restore: 'Сначала восстановите ключ шифрования в настройках переписки',
    res_forged: 'Подпись файла не подтверждена, открывать его нельзя. Сообщите об этом лаборатории',
  };
  let D = { items: [], labs: {} }, state = new Map(), metas = new Map(), ask = new Map(), cur = null, uid = null, seq = 0, code = '', sure = null;
  const reset = () => { D = { items: [], labs: {} }; state = new Map(); metas = new Map(); ask = new Map(); code = ''; uid = window.HK_UID; };
  const J = async (method, url, body) => { const r = await window.hkJson(method, url, body); if (!r.ok) throw Object.assign(new Error('api'), { code: (await r.json().catch(() => ({}))).error }); return r.json(); };
  const get = async url => { const r = await fetch('/api' + url, { credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } }); if (!r.ok) throw Object.assign(new Error('api'), { code: (await r.json().catch(() => ({}))).error }); return r; };
  const redraw = () => { if (window.cabSync) cabSync(); if (current === 'results') render(); };

  async function load() {
    if (!isPat()) { if (uid) reset(); return; }
    if (uid !== window.HK_UID) reset();
    const n = ++seq; let d; try { d = await (await get('/app/me/results')).json(); } catch { return; }
    if (n !== seq) return;
    D = d; redraw(); if (!d.items.length) return;
    const st = await window.HKE2EE.init().catch(() => 'error'); if (n !== seq) return;
    if (st !== 'ready') { state = new Map(d.items.map(r => [r.id, 'e2ee_restore'])); return redraw(); }
    const s = await window.HKE2EE.resultStates(d.items, d.labs), m = new Map();
    for (const r of d.items) if (['ok', 'next'].includes(s.get(r.id))) { try { m.set(r.id, await window.HKE2EE.resultMeta(r)); } catch (e) { s.set(r.id, e.code || 'res_forged'); } }
    const c = await window.HKE2EE.resultCode().catch(() => ''); if (n !== seq) return;
    state = s; metas = m; code = c; redraw();
  }
  /** Спросить ли у человека разрешение для лаборатории: Map(id -> true/false), ответ сервера. */
  async function askFor(lab) {
    if (!isPat() || !lab || ask.has(lab)) return; ask.set(lab, false);
    try { const r = await (await get('/app/me/result-access/' + lab)).json(); if (r.ask) { ask.set(lab, true); redraw(); } } catch { ask.delete(lab); }
  }

  const names = r => r.tests.map(t => t[1]).join(', ');
  const title = r => (metas.get(r.id) || {}).name || names(r);
  const live = r => ['ok', 'next'].includes(state.get(r.id));
  const list = appt => D.items.filter(r => r.appt === appt);
  const status = r => { const s = state.get(r.id);
    return !s ? 'Проверяем…' : s === 'stop' ? `Лаборатория отозвала файл: ${WHY[r.stop && r.stop.reason] || WHY.other}` : s === 'next' ? 'Заменён, лаборатория прислала исправленный файл' : BAD[s] || (s === 'ok' ? '' : BAD.res_forged); };
  function fileCard(r) {
    const m = metas.get(r.id), s = state.get(r.id), note = status(r), img = m && /^image\//.test(m.mime);
    return `<article class="review appt frost res-file${s === 'next' || s === 'stop' ? ' old' : ''}" data-res="${r.id}">
      <div class="res-row"><span class="di-thumb file">${icon('file')}</span><span class="row-text"><b data-no-i18n>${E(title(r))}</b>${m ? `<small data-no-i18n>${E(names(r))}</small>` : ''}<small>Отправлен ${day(r.createdAt)}, ${size(r.size)}</small></span></div>
      ${note ? `<p class="res-note">${note}</p>` : ''}
      <div class="appt-acts">${live(r) ? `${img ? '<button class="appt-btn glass" data-res-act="open">Открыть</button>' : ''}<button class="appt-btn glass" data-res-act="save">Скачать</button>${s === 'ok' ? '<button class="appt-btn glass blue" data-res-act="send">Отправить врачу</button>' : ''}` : ''}
        ${s === 'res_key_changed' && !(D.labs[r.lab] || {}).gone ? `<button class="appt-btn glass blue" data-res-act="chat">Написать в лабораторию</button>` : ''}
        <button class="appt-btn glass danger" data-res-act="del">${sure === r.id ? 'Точно удалить?' : 'Удалить'}</button></div></article>`;
  }
  /** Чего ещё ждать: анализы записи, которых нет ни в одном действующем файле. */
  function waits(a, items) {
    if (!a || !a.tests || !items.length) return '';
    const got = new Set(items.filter(r => !r.stop).flatMap(r => r.tests.map(t => t[1])));
    return a.tests.filter(t => !got.has(t.name)).map(t => `<div class="row frost doc-row res-wait"><span class="di-thumb file">${icon('calendar')}</span><span class="row-text"><b data-no-i18n>${E(t.name)}</b><small>${t.ready == null ? 'Ещё не готов' : `Ещё не готов, ждите ${day(+a.when + t.ready * 864e5)}`}</small></span></div>`).join('');
  }
  function render() {
    const items = cur ? list(cur.appt) : D.items, a = cur && window.hkApptById ? window.hkApptById(cur.appt) : null, lab = items[0] && D.labs[items[0].lab], name = a ? a.name : lab ? E(lab.name) : '';
    box.innerHTML = (cur && name ? `<article class="review appt frost"><div class="review-head"><span class="who"><b data-no-i18n>${name}</b><small>Лаборатория</small></span></div>${a ? `<div class="appt-info"><span>${icon('calendar')}<b>${a.time}</b></span><span>${icon('pinf')}${a.place}</span></div>` : ''}</article>` : '')
      + (items.length ? items.map(fileCard).join('') : '<div class="empty glass"><b>Результатов пока нет</b><small>Когда лаборатория пришлёт файл, он появится здесь</small></div>')
      + waits(a, items)
      + (items.length ? `<p class="res-foot">Файл зашифрован HKS: его открываете только вы и лаборатория, она хранит свою копию 12 месяцев.<br>Результат не диагноз, обсудите его с врачом.</p>${code ? `<p class="res-foot"><span>Если лаборатория спросит код, назовите его:</span> <b data-no-i18n>${code}</b></p>` : ''}` : '');
  }

  const blobOf = async r => { const buf = await (await get(`/app/me/results/${r.id}/file`)).arrayBuffer(), g = D.labs[r.lab]; return window.HKE2EE.openResult({ ...r, gone: g.gone, chain: g.chain }, g.st, buf); };
  const EXT = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png' };
  const fileName = (m, type) => { const n = String(m.name || 'result').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').trim() || 'result', x = EXT[type] || ''; return !x || n.toLowerCase().endsWith(x) || (x === '.jpg' && /\.jpeg$/i.test(n)) ? n : n + x; };
  box.addEventListener('click', async e => {
    const b = e.target.closest('[data-res-act]'); if (!b || b.disabled) return;
    const r = D.items.find(x => x.id === b.closest('[data-res]').dataset.res), act = b.dataset.resAct; if (!r) return;
    if (act === 'chat') return void (window.hkChatWithUser && hkChatWithUser(r.lab, (D.labs[r.lab] || {}).name));
    if (act === 'del') {
      if (sure !== r.id) { sure = r.id; return render(); }
      sure = null; b.disabled = true;
      try { await J('DELETE', '/app/me/results/' + r.id, {}); toast('Файл удалён'); } catch { toast('Не удалось удалить. Проверьте интернет'); }
      return load();
    }
    b.disabled = true;
    try {
      const { meta, blob } = await blobOf(r), name = fileName(meta, blob.type);
      if (act === 'send') { window.hkSendFile(new File([blob], name, { type: blob.type }), 'Отправить врачу'); return; }
      const u = URL.createObjectURL(blob);
      if (act === 'open') openViewer({ src: u, cap: name }); else { const a = document.createElement('a'); a.href = u; a.download = name; a.click(); }
      setTimeout(() => URL.revokeObjectURL(u), 600000);
    } catch (er) { toast(BAD[er.code] || (er.code === 'res_stopped' ? 'Лаборатория отозвала этот файл' : 'Не удалось открыть файл. Проверьте интернет')); if (er.code) load(); }
    finally { b.disabled = false; }
  });

  /* ---------- «Мои записи», «Мои документы», разрешение ---------- */
  window.hkResults = {
    /** Кнопка в карточке записи в лабораторию. */
    button(appt, lab) {
      const n = list(appt).filter(r => !r.stop && !r.next).length;
      if (list(appt).length) return `<button class="appt-btn glass blue res-btn" data-res-open="${appt}">Результаты${n ? `: ${n}` : ""}</button>`;
      askFor(lab); return ask.get(lab) ? `<button class="appt-btn glass res-btn" data-res-allow="${lab}">Разрешить присылать результаты</button>` : '';
    },
    ready: appt => list(appt).some(r => !r.stop && !r.next),
    count: () => D.items.length,
    rows: () => D.items.map(r => `<button class="row frost doc-row" data-res-open="${r.appt || ''}"><span class="di-thumb file">${icon('file')}</span><span class="row-text"><b data-no-i18n>${E(title(r))}</b><small><em>Анализы</em>${day(r.createdAt)} · ${size(r.size)}</small></span>${icon('chev', 'row-chev')}</button>`).join(''),
    openAll() { cur = null; sure = null; render(); show('results'); load(); },
    changed: lab => { ask.delete(lab); },
  };
  document.addEventListener('click', async e => {
    const o = e.target.closest('[data-res-open]');
    if (o) { cur = o.dataset.resOpen ? { appt: o.dataset.resOpen } : null; sure = null; render(); show('results'); return load(); }
    const al = e.target.closest('[data-res-allow]');
    if (al) return window.openSheet('Результаты анализов', `<p class="sh-note">Лаборатория будет присылать файлы с вашими результатами в HealKap. Отозвать разрешение можно в разделе «Конфиденциальность».</p><p class="sh-note">Файл зашифрован HKS: его открываете только вы и лаборатория, она хранит свою копию 12 месяцев.</p><p class="sh-note"><button type="button" class="bk-pol" data-legal="privacy">Политика конфиденциальности</button></p>
      <div class="sh-acts"><button type="button" class="st-btn st-blue" data-res-allow-ok="${al.dataset.resAllow}">Разрешить</button></div>`, 'privacy');
    const ok = e.target.closest('[data-res-allow-ok]');
    if (ok) {
      ok.disabled = true;
      try { await J('PUT', '/app/me/result-access/' + ok.dataset.resAllowOk, { version: window.HK_LEGAL.version, lang: window.HK_LEGAL.lang() }); ask.set(ok.dataset.resAllowOk, false); $('shClose').click(); toast('Разрешение сохранено'); redraw(); }
      catch (er) { ok.disabled = false; toast(er.code === 'results_off' ? 'Результаты анализов сейчас недоступны' : 'Не удалось сохранить. Проверьте интернет'); }
    }
  });
  window.addEventListener('screen', e => { if (['appointments', 'mydocs', 'results'].includes(e.detail)) load(); });
  window.addEventListener('hk-role', () => { reset(); if (['appointments', 'mydocs', 'results'].includes(current)) load(); });
})();
