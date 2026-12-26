/* Мой график — для врача и медцентра.
   Календарь: дни на 3 недели вперёд; в дне — окна приёма. Свободное окно можно закрыть (и открыть снова), день — сделать
   выходным или задать в нём другие часы. Занятое окно — кто записан; запись можно отменить.
   Правила: длительность приёма, часы по дням недели, перерыв, на сколько дней вперёд открыта запись,
   до какого времени можно записаться и сколько записей в день. Всё хранится на сервере. */
(() => {
  const $ = id => document.getElementById(id);
  const body = $('schBody'); if (!body) return;
  const WD = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const WDF = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
  const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const H = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const api = async (method, url, data) => {
    const r = await fetch('/api' + url, { method, credentials: 'same-origin', headers: { 'x-hk-csrf': '1', ...(data ? { 'content-type': 'application/json' } : {}) }, body: data ? JSON.stringify(data) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'http_' + r.status), { code: j.error, status: r.status });
    return j;
  };
  const hap = k => { try { window.hkHaptic && window.hkHaptic(k); } catch (_) {} };
  const say = t => (window.toast ? window.toast(t) : alert(t));
  const DAYF = s => new Date(s + 'T12:00:00');
  const dayTitle = s => { const d = DAYF(s); return `${WDF[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]}`; };
  const isPro = () => window.HK_ROLE === 'doctor' || window.HK_ROLE === 'clinic';

  let seg = 'cal', cal = null, dayI = 0, rules = null, busy = false, editHours = false, openAppt = null, only = '', askI = null, past = null, pastTurn = 0;

  /* ---------- Календарь ---------- */
  async function loadCal(keep) {
    try { cal = await api('GET', '/app/schedule/calendar?days=21'); } catch (e) { body.innerHTML = `<div class="empty glass"><b>Не удалось загрузить график</b><small>${e.status === 403 ? 'График есть только у врача и медцентра' : 'Проверьте интернет'}</small></div>`; return; }
    rules = cal.rules; lockRules();
    if (only && only !== 'own' && !cal.clinics.some(c => c.id === only)) only = '';
    if (!keep) dayI = 0;
    renderCal();
    const n = cal.days.reduce((s, d) => s + d.slots.filter(x => x.status === 'booked').length, 0);
    const c = $('cntSched'); if (c) c.textContent = n ? `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'запись' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'записи' : 'записей'}` : '';
  }
  /** «Правила» есть только у того, кто сам ведёт свой график. */
  function lockRules() {
    const b = document.querySelector('#schSeg [data-sch-seg="rules"]'); if (!b || b.hidden === !!cal.managed) return;
    b.hidden = !!cal.managed; if (window.segSync) window.segSync($('schSeg'), '.seg-btn');
  }
  const ST = { free: 'Свободно', booked: 'Запись', closed: 'Закрыто', past: 'Прошло', busy: 'Занято', full: 'Лимит дня', later: 'Запись ещё не открыта' };
  // Врач медцентра свой график только видит: часы, дни и правила задаёт медцентр в своём кабинете.
  const managedHint = () => cal && cal.managed ? '<p class="sch-hint">Часы приёма задаёт медцентр. Чтобы изменить их, напишите администратору.</p>' : '';
  // Врач принимает в разных местах: сверху «Все» или одно. «own»: приём по личному графику, не через кабинет медцентра.
  const placeChips = () => {
    const list = cal ? cal.clinics || [] : []; if (list.length + (cal && !cal.managed ? 1 : 0) < 2) return '';
    const chip = (id, name, own) => `<button class="chip glass${only === id ? ' on' : ''}" data-sch-only="${id}" aria-pressed="${only === id}"${own ? ' data-no-i18n' : ''}>${H(name)}</button>`;
    return `<div class="sch-places">${chip('', 'Все')}${list.map(c => chip(c.id, c.name, true)).join('')}${cal.managed ? '' : chip('own', 'Личный график')}</div>`;
  };
  const inPlace = s => !only || (only === 'own' ? !s.clinic : s.clinic === only);
  const clinicName = id => ((cal && cal.clinics || []).find(c => c.id === id) || {}).name || '';
  const spot = (...x) => x.filter(Boolean).join(', ');
  const whereOf = s => spot(clinicName(s.clinic), s.place, s.room);
  // Смены этого дня: в каком медцентре, филиале и кабинете приём и с какого времени.
  function shiftLines(slots) {
    const by = new Map();
    slots.filter(s => s.clinic).forEach(s => { const w = whereOf(s); if (w && !by.has(w)) by.set(w, s.t); });
    return by.size ? `<div class="sch-where">${[...by].map(([w, t]) => `<p><b>${t}</b><span data-no-i18n>${H(w)}</span></p>`).join('')}</div>` : '';
  }
  const DM = iso => { const s = cal.days.flatMap(d => d.slots.map(x => [d.day, x])).find(([, x]) => +new Date(x.at) === +new Date(iso)); if (s) { const d = DAYF(s[0]); return `${d.getDate()} ${MON[d.getMonth()]}, ${s[1].t}`; } const d = new Date(iso); return `${d.getDate()} ${MON[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  // Время в медцентре задают смены: врач предлагает свободное окно того же медцентра, переносит администратор.
  function askPick(s) {
    // Приём должен поместиться целиком: свободны и следующие окна этой же смены. Своё прежнее время не мешает.
    const step = (s.step || rules.slot) * 60000, at = new Map(cal.days.flatMap(d => d.slots).map(x => [+new Date(x.at), x]));
    const ok = x => { for (let t = +new Date(x.at), e = t + s.appt.minutes * 60000; t < e; t += step) { const y = at.get(t); if (!y || y.place !== x.place || y.clinic !== s.clinic || !(y.status === 'free' || y.at === s.at || (y.status === 'busy' && t > +new Date(s.at) && t < +new Date(s.at) + s.appt.minutes * 60000))) return false; } return x.at !== s.at; };
    const days = cal.days.map((d, i) => [i, d, d.slots.filter(x => x.status === 'free' && x.clinic === s.clinic && ok(x))]).filter(x => x[2].length), many = new Set(days.flatMap(x => x[2].map(y => y.place))).size > 1;
    if (!days.length) return '<p class="sch-hint">Нет свободных окон</p>';
    const cur = days.find(x => x[0] === askI) || days[0];
    return `<p class="sch-hint">Выберите новое время. Запись перенесёт администратор медцентра</p>
      <div class="sch-ask-days">${days.map(([i, d]) => { const dt = DAYF(d.day); return `<button class="chip glass${i === cur[0] ? ' on' : ''}" data-sch-askday="${i}">${dt.getDate()} ${MON[dt.getMonth()]}</button>`; }).join('')}</div>
      <div class="sch-grid">${cur[2].map(x => `<button class="sch-slot s-free" data-sch-askat="${x.at}"><b>${x.t}</b><small${many ? ' data-no-i18n' : ''}>${H(many ? x.place.split(',')[0] : 'Свободно')}</small></button>`).join('')}</div>`;
  }
  const apptActs = s => `<div class="sch-appt-acts">${s.clinic ? s.appt.ask ? `<button class="sch-btn" data-sch-unask="${s.appt.id}">Отозвать просьбу</button>` : `<button class="sch-btn${askI !== null ? ' blue' : ''}" data-sch-ask>Попросить перенести</button>` : ''}<button class="sch-btn danger" data-sch-cancel="${s.appt.id}">Отменить запись</button>${askI !== null && s.clinic && !s.appt.ask ? askPick(s) : ''}</div>`;
  /* ---------- Прошедшие приёмы ---------- */
  async function loadPast(more) {
    const my = ++pastTurn, last = more && past && past.items[past.items.length - 1];
    try {
      const r = await api('GET', '/app/schedule/past' + (last ? '?before=' + encodeURIComponent(last.at) : ''));
      if (my !== pastTurn || seg !== 'past') return;
      past = { more: r.more, items: more && past ? past.items.concat(r.items) : r.items };
    } catch (_) { if (my === pastTurn && seg === 'past') { if (more) say('Проверьте интернет'); else body.innerHTML = '<div class="empty glass"><b>Не удалось загрузить график</b><small>Проверьте интернет</small></div>'; } return; }
    renderPast();
  }
  function renderPast() {
    let day = '';
    body.innerHTML = past.items.length ? past.items.map(a => {
      const head = a.day !== day ? `<p class="bk-label">${dayTitle(a.day)}</p>` : ''; day = a.day;
      const w = spot(a.clinic, a.place, a.room);
      return `${head}<div class="sch-appt frost"><div class="sch-appt-main"><b>${a.t}</b><span><b data-no-i18n>${H(a.patient)}</b><small>${H(a.service || 'Приём')} · ${a.minutes} мин</small>${w ? `<small data-no-i18n>${H(w)}</small>` : ''}${a.missed ? '<small class="sch-miss">Пациент не пришёл</small>' : ''}</span></div></div>`;
    }).join('') + (past.more ? '<button class="pill sch-more" data-sch-more>Показать ещё</button>' : '') : '<div class="empty glass"><b>Прошедших приёмов нет</b></div>';
  }
  function renderCal() {
    if (!cal) { body.innerHTML = '<div class="empty glass"><small>Загрузка…</small></div>'; return; }
    const d = cal.days[dayI];
    const days = cal.days.map((x, i) => { const dt = DAYF(x.day), n = x.slots.filter(s => s.status === 'booked' && inPlace(s)).length;
      return `<button class="bk-day chip glass${i === dayI ? ' on' : ''}${x.off ? ' off' : ''}" data-sch-day="${i}"><small>${WD[dt.getDay()]}</small><b>${dt.getDate()}</b>${n ? `<i>${n}</i>` : ''}</button>`; }).join('');
    const booked = d.slots.filter(s => s.status === 'booked' && inPlace(s));
    const slots = d.slots.filter(s => s.status !== 'past' && inPlace(s));   // прошедшее время не показываем: менять в нём нечего
    const hours = d.special && !d.special.off ? d.special.ranges.map(r => 'с ' + r[0] + ' до ' + r[1]).join(', ') : '';
    body.innerHTML = `${cal.booking === false ? '<p class="sch-hint">Пациенты сейчас не могут записаться: запись на приём недоступна на вашем тарифе или отключена HealKap</p>' : ''}
      ${cal.connected === false ? '<p class="sch-hint">Пациенты записываются к врачу только через медцентр. Укажите место работы на своей странице, и запись откроется.</p>' : ''}${managedHint()}${placeChips()}
      <div class="sch-days">${days}</div>
      <div class="sch-day frost">
        <div class="sch-day-head"><b>${dayTitle(d.day)}</b><small>${d.off ? 'Выходной' : hours ? 'Особые часы: ' + hours : cal.managed ? 'По сменам медцентра' : 'По обычному графику'}</small></div>
        ${cal.managed ? '' : `<div class="sch-acts">
          <button class="sch-tg${d.off ? ' on' : ''}" data-sch-off role="switch" aria-checked="${d.off}"><span>Выходной</span><i class="switch${d.off ? ' on' : ''}"></i></button>
          <button class="sch-btn" data-sch-hours>${hours ? 'Изменить часы' : 'Другие часы'}</button>
          ${d.special ? '<button class="sch-btn" data-sch-reset>Как обычно</button>' : ''}
        </div>`}
        ${editHours ? hoursEditor(d) : ''}
        ${shiftLines(d.slots.filter(inPlace))}
        ${slots.length ? `${slots.some(s => !s.clinic && s.status !== 'booked') ? '<p class="sch-hint">Нажмите на свободное окно, чтобы закрыть его для записи. Нажмите ещё раз, и оно откроется.</p>' : ''}
          <div class="sch-grid">${slots.map(s => `<button class="sch-slot s-${s.status}${s.clinic ? ' ro' : ''}" data-sch-at="${s.at}" data-st="${s.status}"${s.status !== 'booked' && (s.clinic || s.status === 'later' || s.status === 'busy') ? ' disabled' : ''}><b>${s.t}</b><small>${s.status === 'booked' ? H(s.appt.patient.split(/\s+/).slice(0, 2).join(' ')) : ST[s.status]}</small></button>`).join('')}</div>`
          : `<p class="sch-hint">${d.off ? 'В этот день приёма нет.' : 'Нет окон приёма в этот день.'}</p>`}
      </div>
      ${booked.length ? `<p class="bk-label">Записи на этот день</p>${booked.map(s => `
        <div class="sch-appt frost${openAppt === s.appt.id ? ' open' : ''}">
          <button class="sch-appt-main" data-sch-appt="${s.appt.id}"><b>${s.t}</b><span><b>${H(s.appt.patient)}</b><small>${H(s.appt.service || 'Приём')} · ${s.appt.minutes} мин</small>${s.clinic ? `<small data-no-i18n>${H(whereOf(s))}</small>` : ''}<small class="${s.appt.wait ? 'sch-wait' : 'sch-ok'}">${s.appt.wait ? 'Ожидает подтверждения' : 'Подтверждена'}</small>${s.appt.ask ? `<small>Вы просили перенести: ${DM(s.appt.ask)}</small>` : ''}</span></button>
          ${openAppt === s.appt.id && new Date(s.at) > Date.now() ? apptActs(s) : ''}
        </div>`).join('')}` : ''}`;
    const strip = body.querySelector('.sch-days'), on = strip.querySelector('.on');
    if (on) strip.scrollLeft = Math.max(0, on.offsetLeft - strip.clientWidth / 2 + on.offsetWidth / 2);
  }
  const timeSel = (name, v) => `<input type="time" step="900" name="${name}" value="${v}">`;
  function hoursEditor(d) {
    const r = d.special && !d.special.off && d.special.ranges[0] || (rules.week[d.dow] || [])[0] || ['09:00', '18:00'];
    return `<form class="sch-hours" id="schHours"><span class="sch-wd-t">${timeSel('from', r[0])}<em>до</em>${timeSel('to', r[1])}</span><button class="sch-btn blue" type="submit">Сохранить часы</button></form>`;
  }

  /* ---------- Правила ---------- */
  const SLOT_OPT = [15, 20, 30, 40, 45, 60, 90];
  const HOR_OPT = [7, 14, 30, 60, 90];
  const NOTICE_OPT = [0, 1, 2, 3, 6, 12, 24];
  const MAX_OPT = [0, 4, 6, 8, 10, 12, 16, 20];
  const sel = (name, opts, v, lab) => `<select name="${name}">${opts.map(o => `<option value="${o}"${o === v ? ' selected' : ''}>${lab(o)}</option>`).join('')}</select>`;
  async function loadRules() {
    try { rules = (await api('GET', '/app/schedule')).rules; } catch (_) { body.innerHTML = '<div class="empty glass"><b>Не удалось загрузить правила</b><small>Проверьте интернет</small></div>'; return; }
    renderRules();
  }
  function renderRules() {
    const order = [1, 2, 3, 4, 5, 6, 0];
    const br = rules.breaks[0];
    body.innerHTML = `
      <form class="sch-rules" id="schRules">
        <p class="bk-label">Приём</p>
        <div class="pi frost">
          <label class="pi-row"><span>Длительность приёма</span>${sel('slot', SLOT_OPT, rules.slot, o => o + ' мин')}</label>
          <label class="pi-row"><span>Запись открыта вперёд на</span>${sel('horizon', HOR_OPT.includes(rules.horizon) ? HOR_OPT : [...HOR_OPT, rules.horizon].sort((a, b) => a - b), rules.horizon, o => o + ' дн.')}</label>
          <label class="pi-row"><span>Записаться можно не позже чем за</span>${sel('notice', NOTICE_OPT.includes(rules.notice) ? NOTICE_OPT : [...NOTICE_OPT, rules.notice].sort((a, b) => a - b), rules.notice, o => o ? o + ' ч до приёма' : 'в любое время')}</label>
          <label class="pi-row"><span>Записей в день не больше</span>${sel('maxPerDay', MAX_OPT.includes(rules.maxPerDay) ? MAX_OPT : [...MAX_OPT, rules.maxPerDay].sort((a, b) => a - b), rules.maxPerDay, o => o ? String(o) : 'без ограничения')}</label>
        </div>
        <div>
        <p class="bk-label">Рабочие дни и часы</p>
        <div class="pi frost">${order.map(d => { const r = (rules.week[d] || [])[0]; return `
          <div class="pi-row sch-wd${r ? '' : ' off'}" data-wd="${d}">
            <button type="button" class="sch-tg${r ? ' on' : ''}" data-wd-tg="${d}" role="switch" aria-checked="${!!r}"><span>${WDF[d]}</span><i class="switch${r ? ' on' : ''}"></i></button>
            <span class="sch-wd-t">${timeSel('f' + d, r ? r[0] : '09:00')}<em>до</em>${timeSel('t' + d, r ? r[1] : '18:00')}</span>
          </div>`; }).join('')}
        </div>
        <p class="bk-label">Перерыв</p>
        <div class="pi frost">
          <div class="pi-row sch-wd${br ? '' : ' off'}" data-wd="br">
            <button type="button" class="sch-tg${br ? ' on' : ''}" data-wd-tg="br" role="switch" aria-checked="${!!br}"><span>Перерыв каждый день</span><i class="switch${br ? ' on' : ''}"></i></button>
            <span class="sch-wd-t">${timeSel('fbr', br ? br[0] : '13:00')}<em>до</em>${timeSel('tbr', br ? br[1] : '14:00')}</span>
          </div>
        </div>
        </div>
        <button class="pill primary pi-save" type="submit">Сохранить правила</button>
        <p class="sch-hint">Пациенты видят только свободные окна по этим правилам. Уже сделанные записи сохраняются, даже если правила изменятся.</p>
      </form>`;
  }
  function readRules(f) {
    const v = n => f.elements[n].value, week = {};
    for (let d = 0; d < 7; d++) {
      const on = f.querySelector(`[data-wd="${d}"]`).classList.contains('off') === false;
      if (on) { if (!v('f' + d) || !v('t' + d) || v('f' + d) >= v('t' + d)) throw new Error(`${WDF[d]}: время начала должно быть раньше конца`); week[d] = [[v('f' + d), v('t' + d)]]; }
      else week[d] = [];
    }
    const brOn = !f.querySelector('[data-wd="br"]').classList.contains('off');
    if (brOn && (!v('fbr') || !v('tbr') || v('fbr') >= v('tbr'))) throw new Error('Перерыв: время начала должно быть раньше конца');
    return { slot: +v('slot'), horizon: +v('horizon'), notice: +v('notice'), maxPerDay: +v('maxPerDay'), week, breaks: brOn ? [[v('fbr'), v('tbr')]] : [] };
  }

  function render() {
    document.querySelectorAll('#schSeg .seg-btn').forEach(b => b.classList.toggle('on', b.dataset.schSeg === seg));
    if (window.segSync) window.segSync($('schSeg'), '.seg-btn');
    if (seg === 'rules' && cal && cal.managed) { seg = 'cal'; return render(); }
    if (seg === 'cal') { renderCal(); loadCal(true); } else if (seg === 'past') { if (past) renderPast(); else body.innerHTML = '<div class="empty glass"><small>Загрузка…</small></div>'; loadPast(); } else { body.innerHTML = '<div class="empty glass"><small>Загрузка…</small></div>'; loadRules(); }
  }
  window.addEventListener('screen', e => { if (e.detail === 'schedule') { editHours = false; openAppt = askI = null; render(); } });
  window.addEventListener('hk-role', () => { if (isPro()) loadCal(); });

  const run = async (fn, ok) => {
    if (busy) return; busy = true;
    try { await fn(); if (ok) { hap('success'); say(ok); } }
    catch (e) { hap('error'); say(e.code === 'bad_schedule' ? 'Проверьте время: начало раньше конца, промежутки не пересекаются' : e.code === 'already_started' ? 'Приём уже начался, отменить его нельзя' : e.code === 'slot_unavailable' ? 'Это время уже занято. Выберите другое' : e.code === 'clinic_schedule' ? 'Часы приёма задаёт медцентр. Чтобы изменить их, напишите администратору.' : e.code === 'bad_day' ? 'Этот день уже прошёл' : e.message && !/^http_|^[a-z_]+$/.test(e.message) ? e.message : 'Не получилось. Проверьте интернет'); }
    finally { busy = false; }
  };
  /** Показать запись посередине списка. Не scrollIntoView: он сдвигает и сам экран вместе с нижним меню. */
  const toAppt = el => { const box = el?.closest('.scroll'); if (!box) return; const r = el.getBoundingClientRect(), b = box.getBoundingClientRect(); box.scrollTo({ top: box.scrollTop + r.top - b.top - (b.height - r.height) / 2, behavior: 'smooth' }); };
  document.addEventListener('click', e => {
    const sg = e.target.closest('[data-sch-seg]'); if (sg) { seg = sg.dataset.schSeg; render(); return; }
    if (!e.target.closest('#screen-schedule')) return;
    const dy = e.target.closest('[data-sch-day]'); if (dy) { dayI = +dy.dataset.schDay; editHours = false; openAppt = null; renderCal(); return; }
    const d = cal && cal.days[dayI];
    if (e.target.closest('[data-sch-off]') && d) {
      const off = !d.off;
      return run(async () => { await (off ? api('PUT', `/app/schedule/days/${d.day}`, { off: true }) : d.special ? api('POST', `/app/schedule/days/${d.day}/reset`, {}) : api('PUT', `/app/schedule/days/${d.day}`, { off: false, ranges: [['09:00', '18:00']] })); await loadCal(true); },
        off ? 'День отмечен выходным' : 'День снова рабочий');
    }
    if (e.target.closest('[data-sch-hours]')) { editHours = !editHours; renderCal(); return; }
    if (e.target.closest('[data-sch-reset]') && d) return run(async () => { await api('POST', `/app/schedule/days/${d.day}/reset`, {}); editHours = false; await loadCal(true); }, 'День по обычному графику');
    const sl = e.target.closest('[data-sch-at]');
    if (sl && !sl.disabled) {
      const st = sl.dataset.st;
      if (st === 'booked') { const s = d.slots.find(x => x.at === sl.dataset.schAt); openAppt = s && s.appt.id; renderCal(); toAppt(body.querySelector('.sch-appt.open')); return; }
      if (st === 'free' || st === 'closed' || st === 'full') {
        const close = st !== 'closed';
        hap('select');
        return run(async () => { await api('POST', '/app/schedule/blocks', { at: sl.dataset.schAt, on: close }); await loadCal(true); }, close ? 'Окно закрыто для записи' : 'Окно открыто для записи');
      }
    }
    const on = e.target.closest('[data-sch-only]'); if (on) { only = on.dataset.schOnly; openAppt = askI = null; hap('select'); renderCal(); return; }
    if (e.target.closest('[data-sch-more]')) { loadPast(true); return; }
    if (e.target.closest('[data-sch-ask]')) { askI = askI === null ? dayI : null; renderCal(); return; }
    const ad = e.target.closest('[data-sch-askday]'); if (ad) { askI = +ad.dataset.schAskday; const x = ad.parentNode.scrollLeft; renderCal(); const n = body.querySelector('.sch-ask-days'); if (n) n.scrollLeft = x; return; }
    const aa = e.target.closest('[data-sch-askat]');
    if (aa) return run(async () => { await api('POST', `/app/appointments/${openAppt}/ask-move`, { at: aa.dataset.schAskat }); askI = null; await loadCal(true); }, 'Просьба отправлена администратору');
    const ua = e.target.closest('[data-sch-unask]');
    if (ua) return run(async () => { await api('POST', `/app/appointments/${ua.dataset.schUnask}/ask-move/cancel`, {}); await loadCal(true); }, 'Просьба отозвана');
    const ap = e.target.closest('[data-sch-appt]'); if (ap) { askI = null; openAppt = openAppt === ap.dataset.schAppt ? null : ap.dataset.schAppt; renderCal(); return; }
    const cn = e.target.closest('[data-sch-cancel]');
    if (cn) {
      if (cn.dataset.sure !== '1') { cn.dataset.sure = '1'; cn.textContent = 'Точно отменить?'; hap('warning'); return; }
      return run(async () => { await api('POST', `/app/appointments/${cn.dataset.schCancel}/cancel`, {}); openAppt = null; await loadCal(true); }, 'Запись отменена');
    }
    const tg = e.target.closest('[data-wd-tg]');
    if (tg) { const row = tg.closest('.sch-wd'), on = row.classList.toggle('off') === false; tg.classList.toggle('on', on); tg.querySelector('.switch').classList.toggle('on', on); tg.setAttribute('aria-checked', on); return; }
  });
  document.addEventListener('submit', e => {
    if (e.target.id === 'schHours') {
      e.preventDefault();
      const f = e.target, a = f.elements.from.value, b = f.elements.to.value, d = cal.days[dayI];
      if (!a || !b || a >= b) { say('Время начала должно быть раньше конца'); return; }
      run(async () => { await api('PUT', `/app/schedule/days/${d.day}`, { off: false, ranges: [[a, b]] }); editHours = false; await loadCal(true); }, 'Часы на этот день сохранены');
    }
    if (e.target.id === 'schRules') {
      e.preventDefault();
      let r; try { r = readRules(e.target); } catch (err) { say(err.message); return; }
      run(async () => { rules = (await api('PUT', '/app/schedule/rules', { rules: r })).rules; }, 'Правила графика сохранены');
    }
  });
})();
