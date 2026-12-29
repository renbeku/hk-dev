/* Личный кабинет пациента: шапка аккаунта, записи, документы, избранные врачи, личные данные */
(() => {
  const $ = $id;
  const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const WD = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const fmtDay = d => `${WD[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}`;
  const hm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' МБ' : Math.max(1, Math.round(b / 1024)) + ' КБ';
  const at = (days, h, m = 0) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d; };
  const safe = t => esc(String(t)).replace(/>/g, '&gt;');

  /* ---------- пациент ---------- */
  const PATIENT = { name: '', birth: '', sex: '', phone: '', email: '', city: '', photo: null }; // заполняется из аккаунта при входе
  const patIni = () => PATIENT.name.trim().split(/\s+/).slice(0, 2).map(w => w[0]).reverse().join('').toUpperCase();
  const patAva = () => (i => (PATIENT.photo ? phAva(PATIENT.photo, ` alt="${safe(PATIENT.name)}"`, i) : i))(`<span class="ini" style="--h:330">${safe(patIni())}</span>`);
  window.PATIENT = PATIENT; window.patAva = patAva;
  const plural = (n, a, b, c) => n % 10 === 1 && n % 100 !== 11 ? a : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? b : c;

  /* ---------- записи ---------- */
  const nb = t => t.replace(/(д\.|корп\.|ул\.) /g, '$1\u00a0');
  const apptPlace = a => a.clinic ? nb(safe([a.clinic, a.address].filter(Boolean).join(', '))) : placeOf(DOCS[a.doc]);   // запись через медцентр: его филиал
  const placeOf = d => { const c = d.org ? d : clinicOf(d); return nb(c ? [c.full, c.address].filter(Boolean).join(', ') : d.address || `г. ${d.city}, консультация онлайн`); };
  // Время приёма всегда по часам врача (day и t с сервера), а не по часовому поясу телефона.
  const apptWhen = a => a.day && a.t ? `${fmtDay(DAYF(a.day))} · ${a.t}` : `${fmtDay(a.when)} · ${hm(a.when)}`;
  let apptId = 0;
  const APPTS = [];
  /* Записи с сервера (вход по логину): врач берётся из справочника по его id на сервере (uid). */
  const srvOn = () => { try { return String(JSON.parse(localStorage.getItem('hk_session')) || '').startsWith('@'); } catch { return false; } };
  const proRole = () => window.HK_ROLE === 'doctor' || window.HK_ROLE === 'clinic';
  let srvAppts = [];
  function apptRemap() {
    if (!srvOn()) return;
    const keep = APPTS.filter(a => !a.srv);
    APPTS.length = 0; APPTS.push(...keep);
    srvAppts.forEach(a => {
      const i = DOCS.findIndex(d => d.uid === a.doctor.id); if (i < 0) return;
      APPTS.push({ id: a.id, srv: true, doc: i, when: new Date(a.at), day: a.day, t: a.t, service: a.service || (DOCS[i].org ? 'Приём' : 'Консультация'), status: a.status === 'cancelled' ? 'cancelled' : a.status === 'done' || (a.past && !a.wait) ? 'done' : 'upcoming',
        rated: a.review ? a.review.rating : 0, rvWait: !!(a.review && a.review.status === 'pending'), finished: !!a.finished, clinic: a.clinic || '', address: a.address || '', wait: !!a.wait, movable: a.movable !== false, tests: a.lab ? a.tests || [] : null });
    });
    if (window.cabSync) window.cabSync();
  }
  async function loadAppts() {
    if (!srvOn() || proRole()) return;
    try { const r = await fetch('/api/app/appointments', { credentials: 'same-origin' }); if (!r.ok) return; srvAppts = await r.json(); } catch { return; }
    apptRemap();
  }
  window.hkApptRemap = apptRemap;
  /* Для страницы «Результаты» (results.js): лаборатория, время, место и анализы записи. */
  window.hkApptById = id => { const a = APPTS.find(x => x.id === id && x.tests); return a ? { name: DOCS[a.doc].full, time: apptWhen(a), place: apptPlace(a), when: a.when, tests: a.tests } : null; };
  window.hkMyDoctors = () => [...APPTS.filter(a => a.srv && !a.tests).map(a => DOCS[a.doc]), ...[...FAV].map(i => DOCS[i])].filter(Boolean).map(d => d.uid);
  const resBtn = a => a.tests && a.srv && a.status !== 'cancelled' && !a.wait && window.hkResults ? window.hkResults.button(a.id, DOCS[a.doc].uid) : '';
  window.addEventListener('screen', e => { if (e.detail === 'appointments' || e.detail === 'settings') loadAppts(); });
  window.addEventListener('hk-role', () => loadAppts());
  const upcoming = () => APPTS.filter(a => a.status === 'upcoming').sort((a, b) => a.when - b.when);
  const past = () => APPTS.filter(a => a.status !== 'upcoming').sort((a, b) => b.when - a.when);
  let seg = 'upcoming', confirmCancel = 0, rating = 0;

  const ST = { upcoming: ['Подтверждена', 'ok'], wait: ['Ожидает подтверждения', 'done'], done: ['Приём состоялся', 'done'], cancelled: ['Отменена', 'off'] };
  function apptActs(a) {
    if (a.status === 'upcoming') return `${resBtn(a)}
      ${a.clinic || !a.movable ? '' : '<button class="appt-btn glass" data-appt-act="move">Перенести</button>'}
      <button class="appt-btn glass danger" data-appt-act="cancel">${confirmCancel === a.id ? 'Точно отменить?' : 'Отменить'}</button>
      <button class="appt-ico glass" data-open-chat="${a.doc}" aria-label="${a.tests ? 'Написать' : 'Написать врачу'}">${icon('chat')}</button>`;
    const again = resBtn(a) + (canBook(DOCS[a.doc]) ? `<button class="appt-btn glass" data-appt-act="again">Записаться снова</button>` : '');
    if (a.status === 'cancelled') return again;
    if (a.rated) return again + `<span class="appt-rated">${a.rvWait ? 'На проверке' : 'Ваша оценка'}: ${icon('star').repeat(a.rated)}${icon('star', 'off').repeat(5 - a.rated)}</span>`;
    return again + (a.srv && a.finished ? `<button class="appt-btn glass blue" data-appt-act="review">Оставить отзыв</button>` : '');
  }
  function renderAppts() {
    document.querySelectorAll('#apptSeg .seg-btn').forEach(b => b.classList.toggle('on', b.dataset.seg === seg));
    segSync($('apptSeg'), '.seg-btn');
    const list = seg === 'upcoming' ? upcoming() : past();
    $('apptList').innerHTML = list.length ? list.map(a => {
      const d = DOCS[a.doc], [st, cls] = a.tests && window.hkResults && window.hkResults.ready(a.id) ? ['Результат готов', 'ok'] : ST[a.status === 'upcoming' && a.wait ? 'wait' : a.status];
      return `
      <article class="review appt frost" data-appt="${a.id}">
        <div class="review-head" data-action="profile" data-doc="${d.id}">
          <span class="ava">${avaHTML(d)}</span>
          <span class="who"><b>${d.org ? d.full : d.short} ${badgeOf(d)}</b><small>${d.spec}, ${d.city}</small></span>
          <span class="appt-st ${cls}">${st}</span>
        </div>
        <div class="appt-info">
          <span>${icon('calendar')}<b>${apptWhen(a)}</b></span>
          <span>${icon('pinf')}${apptPlace(a)}</span>
          ${a.tests ? a.tests.map(t => `<div class="appt-test">${icon('docs')}<div><p data-no-i18n>${safe(t.name)}</p>${a.status === 'upcoming' ? testHints(t, safe) : ''}</div></div>`).join('') : `<span>${icon('docs')}${safe(a.service)}</span>`}
        </div>
        <div class="appt-acts">${apptActs(a)}</div>
      </article>`; }).join('')
      : `<div class="empty glass"><b>${seg === 'upcoming' ? 'Предстоящих записей нет' : 'Прошедших записей пока нет'}</b><small>Выберите врача и удобное время</small><button class="appt-btn glass blue" data-action="search">Найти врача</button></div>`;
  }

  /* ---------- окно записи ---------- */
  const SLOTS = ['09:00', '09:30', '10:00', '11:00', '11:30', '12:30', '14:00', '15:30', '16:00', '17:00', '17:30', '18:30'];
  const sheet = $('bkSheet'), backdrop = $('bkBackdrop');
  let bk = null;
  const dayKey = d => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const slotDate = (day, t) => { const [h, m] = t.split(':'); const d = new Date(day); d.setHours(+h, +m, 0, 0); return d; };
  /* занятые окна: детерминированно по врачу и дню + всё, что уже занято у самого пациента */
  function busy(day, t) {
    const when = slotDate(day, t);
    if (when < Date.now() + 36e5) return true;
    if (APPTS.some(a => a.status === 'upcoming' && a.id !== bk.id && +a.when === +when)) return true;
    const [h, m] = t.split(':');
    return (bk.doc.id * 7 + day.getDate() * 3 + +h * 5 + +m) % 4 === 0;
  }
  // Запись к врачу с сервера: свободное время берётся из его графика.
  const DAYF = s => new Date(s + 'T12:00:00');
  const fmtNear = s => { const d = DAYF(s); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };
  // Дни идут до конца открытой записи, поэтому перед первым днём нового месяца стоит его название.
  const monName = d => { const f = l => new Intl.DateTimeFormat(l, { month: 'long' }).format(d), s = f(window.HK_LANG || 'ru'); return /M\d/.test(s) ? f('en') : s; };
  /* Почему нельзя записаться раньше: сервер отдаёт только дни со свободным временем и причину. */
  const whyText = more => `<p class="bk-empty">${bk.why.code === 'late' ? `Записаться можно не позже чем за ${bk.why.hours} ч до приёма` : bk.why.code === 'later' ? 'Запись на эти дни ещё не открыта' : 'На ближайшие дни все места заняты'}<br>${more}</p>`;
  /* Галочка для медцентра: дата рождения, пол и город из аккаунта. Изначально снята, на запись не влияет; сервер присылает название, пока разрешения нет. */
  function renderShare() {
    const name = bk.srv && !bk.id && !bk.loading && !bk.booked && bk.days.length && bk.share ? bk.share.name : '';
    $('bkShare').hidden = !name;
    if (name) $('bkShareT').textContent = `Разрешаю ${bk.lab ? 'лаборатории' : 'медцентру'} «${name}» видеть мои дату рождения, пол и город из аккаунта HealKap`;
    // Разрешение присылать результаты анализов: отдельная галочка, тоже изначально снята.
    const res = bk.lab && bk.results && !bk.loading && bk.days.length;
    $('bkRes').hidden = !res;
    if (res) $('bkResT').textContent = `Разрешаю лаборатории «${bk.results}» присылать мне результаты анализов в HealKap`;
  }
  /* ---------- запись на анализы: филиал и анализы, затем время. Врача в лаборатории нет ---------- */
  const labTests = () => bk.lab.tests.filter(t => !t.branches.length || t.branches.includes(bk.lab.branch));
  const labPicked = () => labTests().filter(t => bk.lab.on.has(t.id));
  const labPrice = t => t.price == null ? '' : t.price === 0 ? 'Бесплатно' : t.from ? `Цена от ${rub(t.price, safe(t.cur))}` : rub(t.price, safe(t.cur));
  function labSum(list) {
    const by = {}; let from = false;
    list.forEach(t => { if (t.price == null) return; by[t.cur] = (by[t.cur] || 0) + t.price; from = from || t.from; });
    const s = Object.keys(by).filter(c => by[c]).map(c => rub(by[c], c)).join(' + ');
    return s && (from ? `Итого от ${s}` : `Итого: ${s}`);
  }
  function labRows() {
    const q = $('bkLabQ')?.value.trim().toLowerCase() || '', list = labTests().filter(t => !q || `${t.name} ${t.group}`.toLowerCase().includes(q));
    let g = null;
    return list.map(t => `${t.group === g ? '' : `<p class="bk-label" data-no-i18n>${safe(g = t.group)}</p>`}<label class="bk-test"><input type="checkbox" data-bk-test="${t.id}"${bk.lab.on.has(t.id) ? ' checked' : ''}><i></i><span><b data-no-i18n>${safe(t.name)}</b>${t.note ? `<small data-no-i18n>${safe(t.note)}</small>` : ''}${testHints(t, safe)}</span><em>${t.old ? `<s>${rub(t.old, safe(t.cur))}</s> ` : ''}${labPrice(t)}</em></label>`).join('') || '<p class="bk-empty">Ничего не нашлось</p>';
  }
  function labFoot() {
    const list = labPicked(), ok = $('bkOk');
    $('bkSub').textContent = list.length ? [`Выбрано: ${list.length}`, labSum(list)].filter(Boolean).join(', ') : 'Запись на анализы';
    ok.disabled = !list.length; ok.textContent = list.length ? 'Выбрать время' : 'Выберите анализы';
  }
  /* true: сейчас выбирают анализы, дни и время ещё не нужны. */
  function renderLab() {
    const L = bk.lab, box = $('bkLab'), step = L && !L.time;
    box.hidden = !L; ['bkDateL', 'bkDays', 'bkTimeL', 'bkTimes'].forEach(k => { $(k).hidden = !!step; });
    if (!L) return false;
    if (!step) {
      const br = L.branches.length > 1 ? L.branches.find(b => b.id === L.branch).name : '', names = labPicked().map(t => t.name).join(', ');
      box.innerHTML = `<button type="button" class="bk-back glass" data-bk-lab="back"><span><b data-no-i18n>${safe(names)}</b>${br ? `<small>${safe(br)}</small>` : ''}</span><em>Изменить</em></button>`;
      return false;
    }
    $('bkShare').hidden = $('bkRes').hidden = true; $('bkPick').hidden = true;
    if (bk.loading || bk.off) { box.innerHTML = `<p class="bk-empty">${bk.loading ? 'Загружаем…' : 'Запись онлайн сейчас недоступна'}</p>`; $('bkOk').disabled = true; $('bkOk').textContent = 'Выберите анализы'; return true; }
    const keep = $('bkLabList')?.scrollTop || 0;
    box.innerHTML = (L.branches.length > 1 ? `<div class="bk-pick">${L.branches.map(b => `<button type="button" class="bk-who chip glass${b.id === L.branch ? ' on' : ''}" data-bk-branch="${b.id}" aria-pressed="${b.id === L.branch}"><span><b>${safe(b.name)}</b>${b.place ? `<small>${safe(b.place)}</small>` : ''}</span></button>`).join('')}</div>` : '')
      + (labTests().length > 7 ? '<input class="bk-q" id="bkLabQ" type="search" placeholder="Найти анализ" aria-label="Найти анализ" autocomplete="off">' : '') + `<div class="bk-tests" id="bkLabList">${labRows()}</div>`;
    $('bkLabList').scrollTop = keep; labFoot();
    return true;
  }
  async function loadLab(names) {
    const b = bk; let r = null;
    try { const x = await fetch(`/api/app/labs/${b.doc.uid}`, { credentials: 'same-origin' }); if (x.ok) r = await x.json(); } catch { }
    if (bk !== b) return;
    if (!r) toast('Нет связи с сервером');
    b.loading = false; b.off = !r || !r.booking; b.results = r && r.results ? r.name : ''; $('bkResOn').checked = false;
    if (!b.off) {
      Object.assign(b.lab, { tests: r.tests, branches: r.branches, share: r.share || null });
      const best = r.branches.map(x => [x.id, r.tests.filter(t => !t.branches.length || t.branches.includes(x.id)).length]).sort((x, y) => y[1] - x[1])[0];
      b.lab.branch = best[0]; r.tests.forEach(t => { if (names.includes(t.name)) b.lab.on.add(t.id); });
    }
    renderSrvBooking();
  }
  async function loadLabSlots() {
    const b = bk, turn = b.turn = (b.turn || 0) + 1; let r = null, gone = false;
    try { const x = await window.hkJson('POST', `/app/labs/${b.doc.uid}/slots`, { branchId: b.lab.branch, tests: labPicked().map(t => t.id) }); if (x.ok) r = await x.json(); else gone = x.status === 409; } catch { }
    if (bk !== b || b.turn !== turn) return;
    if (gone) return labGone();
    if (!r) toast('Нет связи с сервером');
    b.loading = false; b.days = r ? r.days : []; b.slot = r && r.minutes; b.booked = !!(r && r.booked); b.share = b.lab.share; $('bkShareOn').checked = false; b.day = 0;
    renderSrvBooking();
  }
  /* Лаборатория убрала анализ, пока человек выбирал: список грузим заново, остальной выбор остаётся. */
  function labGone() {
    toast('Лаборатория изменила список анализов. Выберите ещё раз');
    const names = labPicked().map(t => t.name); bk.lab.time = false; bk.lab.on.clear(); bk.loading = true; bk.at = bk.time = null; renderSrvBooking(); loadLab(names);
  }
  function renderSrvBooking() {
    const ok = $('bkOk');
    if (renderLab()) return;
    renderShare();
    renderPick(); $('bkDateL').hidden = !bk.to;
    if (bk.loading || bk.booked || !bk.days.length) {
      $('bkDays').innerHTML = '';
      $('bkTimes').innerHTML = bk.booked && !bk.loading ? `<p class="bk-empty">${bk.lab ? 'У вас уже есть запись в эту лабораторию. Сначала отмените её' : 'У вас уже есть запись к этому врачу. Сначала отмените её'}</p>` : bk.to && !bk.loading && !bk.off && bk.why ? whyText('Свободного времени для записи пока нет') : `<p class="bk-empty">${!bk.to ? 'Выберите врача' : bk.loading ? 'Загружаем свободное время…' : bk.off ? 'Запись онлайн сейчас недоступна' : 'Свободного времени для записи пока нет'}</p>`;
      ok.disabled = true; ok.textContent = bk.to ? 'Выберите время' : 'Выберите врача'; return;
    }
    let mon = new Date().getMonth();
    $('bkDays').innerHTML = bk.days.map((d, i) => { const dt = DAYF(d.day), any = d.slots.some(x => x.free), m = dt.getMonth(), head = m === mon ? '' : `<span class="bk-mon">${monName(dt)}</span>`; mon = m;
      return head + `<button class="bk-day chip glass${i === bk.day ? ' on' : ''}${any ? '' : ' none'}" data-bk-day="${i}"><small>${WD[dt.getDay()]}</small><b>${dt.getDate()}</b></button>`; }).join('');
    const d = bk.days[bk.day];
    if (bk.at && !d.slots.some(x => x.at === bk.at && x.free)) bk.at = bk.time = null;
    const sl = d.slots.find(x => x.at === bk.at), spot = sl?.place;   // филиал, где врач принимает в это время
    $('bkSub').textContent = [bk.service, bk.slot && `${bk.slot} мин`, spot].filter(Boolean).join(' · ');
    $('bkTimes').innerHTML = (bk.why && !bk.day ? whyText(`Ближайший свободный день: ${fmtNear(d.day)}`) : '') + d.slots.map(x => `<button class="bk-time chip glass${x.at === bk.at ? ' on' : ''}" data-bk-at="${x.at}" data-t="${x.t}"${x.free ? '' : ' disabled'}>${x.t}</button>`).join('');
    ok.disabled = !bk.at;
    ok.textContent = !bk.at ? 'Выберите время' : `${bk.id ? 'Перенести' : 'Записаться'} на ${fmtDay(DAYF(d.day)).toLowerCase()}, ${bk.time}`;
  }
  /* Кого выбрать: на странице медцентра врача, у врача нескольких медцентров — медцентр. Выбирать не из чего — выбора нет. */
  function pickList(doc, id) {
    if (id) return [{ doc, ava: doc, name: '' }];   // перенос: врач и место те же
    if (!doc.org) return ORGS.filter(c => c.staff.includes(doc.id)).map(c => ({ doc, clinic: c.uid, ava: c, name: c.full, sub: c.city }));
    const list = doc.staff.map(i => DOCS[i]).map(d => ({ doc: d, clinic: doc.uid, ava: d, name: d.short, sub: d.spec }));
    return doc.cabinet ? list : [...list, { doc, ava: doc, name: 'Любой врач', sub: '' }];
  }
  function renderPick() {
    $('bkPick').hidden = !!bk.lab || (bk.pick.length < 2 && !bk.doc.org);
    if ($('bkPick').hidden) return;
    $('bkPickL').textContent = bk.doc.org ? 'Врач' : 'Медцентр';
    $('bkPickList').innerHTML = bk.pick.map((p, i) => `<button class="bk-who chip glass${bk.to === p ? ' on' : ''}" data-bk-pick="${i}" aria-pressed="${bk.to === p}"><span class="ava">${avaHTML(p.ava)}</span><span><b>${p.name}</b>${p.sub ? `<small>${p.sub}</small>` : ''}</span></button>`).join('');
  }
  async function loadSrvSlots() {
    const to = bk.to; if (!to) return;
    let data = null;
    try { const r = await fetch(`/api/app/doctors/${to.doc.uid}/slots?days=181${to.clinic ? '&clinic=' + to.clinic : ''}`, { credentials: 'same-origin' }); if (r.ok) data = await r.json(); } catch { }
    if (!bk || !bk.srv || bk.to !== to) return;   // пока грузили, выбрали другого
    bk.loading = false; bk.off = !!data && data.booking === false;
    bk.days = data ? data.days.filter(d => d.slots.length) : []; bk.why = data && data.why; bk.slot = data && data.slot; bk.share = data && data.share || null; $('bkShareOn').checked = false;
    bk.booked = !bk.id && !!data && !!data.booked;   // к одному врачу одна предстоящая запись
    if (!data) toast('Нет связи с сервером');
    const cur = bk.id && APPTS.find(a => a.id === bk.id);
    let i = cur ? bk.days.findIndex(d => d.day === (cur.day || dayKeyISO(cur.when))) : -1;
    if (i < 0) i = bk.days.findIndex(d => d.slots.some(x => x.free));
    bk.day = Math.max(0, i);
    renderSrvBooking();
  }
  const dayKeyISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function renderBooking() {
    if (bk.srv) return renderSrvBooking();
    $('bkDays').innerHTML = bk.days.map((d, i) => `<button class="bk-day chip glass${i === bk.day ? ' on' : ''}" data-bk-day="${i}"><small>${WD[d.getDay()]}</small><b>${d.getDate()}</b></button>`).join('');
    const day = bk.days[bk.day];
    if (bk.time && busy(day, bk.time)) bk.time = null;
    $('bkTimes').innerHTML = SLOTS.map(t => `<button class="bk-time chip glass${t === bk.time ? ' on' : ''}" data-bk-time="${t}"${busy(day, t) ? ' disabled' : ''}>${t}</button>`).join('');
    const ok = $('bkOk');
    ok.disabled = !bk.time;
    ok.textContent = !bk.time ? 'Выберите время' : `${bk.id ? 'Перенести' : 'Записаться'} на ${fmtDay(day).toLowerCase()}, ${bk.time}`;
  }
  // Аббревиатура в названии специальности остаётся заглавной: «отоларинголог (ЛОР)».
  const consult = d => { const s = String(d.spec || ''); return 'Консультация: ' + s.charAt(0).toLowerCase() + s.slice(1); };
  function openBooking({ doc, service, id, tests }) {
    if (proRole()) { toast('Врач и медцентр не записываются на приём к другим врачам'); return; }
    if (isLab(doc) && doc.uid && srvOn()) {
      bk = { doc, srv: true, pick: [], to: { doc }, loading: true, service: 'Запись на анализы', days: [], day: 0, time: null, at: null, lab: { tests: [], branches: [], branch: '', on: new Set(), time: false } };
      $('bkAva').innerHTML = avaHTML(doc); $('bkName').innerHTML = `${doc.full} ${badgeOf(doc)}`; $('bkSub').textContent = bk.service;
      renderSrvBooking(); sheet.classList.add('open'); backdrop.classList.add('open'); sheet.setAttribute('aria-hidden', 'false');
      loadLab(tests || []); return;
    }
    if (doc.uid && srvOn()) {
      const pick = pickList(doc, id);
      if (!pick.length) { toast('К этому врачу сейчас нельзя записаться: он не подключён к медцентру'); return; }
      bk = { doc, id, srv: true, pick, to: !doc.org || pick.length === 1 ? pick[0] : null, loading: true, service: (id && service) || (doc.org ? 'Консультация' : consult(doc)), days: [], day: 0, time: null, at: null };
      $('bkAva').innerHTML = avaHTML(doc);
      $('bkName').innerHTML = `${doc.org ? doc.full : doc.short} ${badgeOf(doc)}`;
      $('bkSub').textContent = bk.service;
      renderSrvBooking();
      sheet.classList.add('open'); backdrop.classList.add('open'); sheet.setAttribute('aria-hidden', 'false');
      loadSrvSlots(); return;
    }
    $('bkShare').hidden = $('bkRes').hidden = true; $('bkPick').hidden = true; $('bkLab').hidden = true; ['bkDateL', 'bkDays', 'bkTimeL', 'bkTimes'].forEach(k => { $(k).hidden = false; });
    const days = [];
    for (let i = 0; days.length < 10; i++) { const d = at(i, 0); if (d.getDay() !== 0) days.push(d); }
    bk = { doc, id, service: service || (doc.org ? 'Первичный приём' : consult(doc)), days, day: 0, time: null };
    const cur = id && APPTS.find(a => a.id === id);
    if (cur) { const i = days.findIndex(d => dayKey(d) === dayKey(cur.when)); if (i >= 0) bk.day = i; }
    if (!days.slice(bk.day, bk.day + 1).some(d => SLOTS.some(t => !busy(d, t)))) bk.day = Math.min(bk.day + 1, days.length - 1);
    $('bkAva').innerHTML = avaHTML(doc);
    $('bkName').innerHTML = `${doc.org ? doc.full : doc.short} ${badgeOf(doc)}`;
    $('bkSub').textContent = bk.service;
    renderBooking();
    sheet.classList.add('open'); backdrop.classList.add('open'); sheet.setAttribute('aria-hidden', 'false');
    $('bkDays').scrollLeft = 0;
  }
  function closeBooking() { sheet.classList.remove('open'); backdrop.classList.remove('open'); sheet.setAttribute('aria-hidden', 'true'); }
  window.openBooking = openBooking;
  backdrop.addEventListener('click', closeBooking);
  $('bkClose').addEventListener('click', closeBooking);
  sheet.addEventListener('input', e => { if (e.target.id === 'bkLabQ') $('bkLabList').innerHTML = labRows(); });
  sheet.addEventListener('change', e => {
    const t = e.target.dataset.bkTest; if (!t || !bk.lab) return;
    if (e.target.checked && labPicked().length >= 30) { e.target.checked = false; toast('За один раз можно выбрать до 30 анализов'); return; }
    if (e.target.checked) bk.lab.on.add(t); else bk.lab.on.delete(t);
    labFoot();
  });
  sheet.addEventListener('click', e => {
    const br = e.target.closest('[data-bk-branch]');
    if (br) { const x = br.parentNode.scrollLeft; bk.lab.branch = br.dataset.bkBranch; renderSrvBooking(); $('bkLab').firstElementChild.scrollLeft = x; return; }
    if (e.target.closest('[data-bk-lab]') && !bk.busy) { bk.lab.time = false; bk.at = bk.time = null; bk.days = []; bk.loading = false; bk.turn = (bk.turn || 0) + 1; renderSrvBooking(); return; }
    const p = e.target.closest('[data-bk-pick]');
    if (p && !bk.busy) {
      const x = $('bkPickList').scrollLeft; bk.to = bk.pick[+p.dataset.bkPick]; bk.at = bk.time = null; bk.days = []; bk.loading = true;
      $('bkSub').textContent = bk.service; renderSrvBooking(); $('bkPickList').scrollLeft = x; loadSrvSlots(); return;
    }
    const d = e.target.closest('[data-bk-day]'); if (d) { bk.day = +d.dataset.bkDay; renderBooking(); return; }
    const t = e.target.closest('[data-bk-time]'); if (t && !t.disabled) { bk.time = t.dataset.bkTime; renderBooking(); }
    const s2 = e.target.closest('[data-bk-at]'); if (s2 && !s2.disabled) { bk.at = s2.dataset.bkAt; bk.time = s2.dataset.t; renderBooking(); }
  });
  $('bkOk').addEventListener('click', async () => {
    if (bk && bk.lab && !bk.lab.time) {
      if (bk.loading || !labPicked().length) return;
      bk.lab.on = new Set(labPicked().map(t => t.id)); bk.lab.time = true; bk.loading = true; bk.days = []; bk.at = bk.time = null; renderSrvBooking(); loadLabSlots(); return;
    }
    if (bk && bk.srv) {
      if (!bk.at || bk.busy) return;
      bk.busy = true; $('bkOk').disabled = true;
      const day = bk.days[bk.day], label = `${fmtDay(DAYF(day.day)).toLowerCase()}, ${bk.time}`;
      let r = null; try { r = bk.id ? await window.hkJson('POST', `/app/appointments/${bk.id}/move`, { at: bk.at }) : await window.hkJson('POST', bk.lab ? `/app/labs/${bk.doc.uid}/appointments` : '/app/appointments', { ...(bk.lab ? { branchId: bk.lab.branch, tests: labPicked().map(t => t.id) } : { doctorId: bk.to.doc.uid, ...(bk.to.clinic ? { clinicId: bk.to.clinic } : {}), service: bk.service }), at: bk.at, ...(!$('bkShare').hidden && $('bkShareOn').checked ? { share: { clinicId: bk.share.id, version: window.HK_LEGAL.version, lang: window.HK_LEGAL.lang() } } : {}), ...(!$('bkRes').hidden && $('bkResOn').checked ? { results: { version: window.HK_LEGAL.version, lang: window.HK_LEGAL.lang() } } : {}) }); } catch { }
      bk.busy = false;
      if (!r) { toast('Нет связи с сервером'); renderSrvBooking(); return; }
      if (!r.ok) {
        const e2 = (await r.json().catch(() => ({}))).error;
        if (bk.lab && (e2 === 'test_gone' || e2 === 'test_elsewhere' || e2 === 'branch_not_found')) return labGone();
        toast(bk.lab && e2 === 'already_booked' ? 'У вас уже есть запись в эту лабораторию. Сначала отмените её' : bk.lab && e2 === 'patient_busy' ? 'На это время у вас уже есть другая запись' : e2 === 'demo_account' ? 'Демо аккаунт. Запись, переписка и звонки отключены' : e2 === 'not_connected' ? 'К этому врачу сейчас нельзя записаться: он не подключён к медцентру' : e2 === 'booking_off' ? 'Запись онлайн сейчас недоступна' : e2 === 'slot_unavailable' ? 'Это время уже заняли. Выберите другое' : e2 === 'already_booked' ? 'У вас уже есть запись к этому врачу. Сначала отмените её' : e2 === 'patient_busy' ? 'На это время вы уже записаны к другому врачу' : e2 === 'pro_cannot_book' ? 'Врач и медцентр не записываются на приём к другим врачам' : 'Не удалось записаться');
        bk.at = bk.time = null; bk.loading = true; renderSrvBooking(); if (bk.lab) loadLabSlots(); else loadSrvSlots(); return;
      }
      const sent = await r.json().catch(() => ({}));   // wait: запись ждёт подтверждения медцентра
      toast(sent.wait && bk.lab ? `Заявка отправлена: ${label}. Лаборатория её подтвердит` : sent.wait ? `Заявка отправлена: ${label}. Медцентр её подтвердит` : bk.id ? `Запись перенесена: ${label}` : `Вы записаны: ${label}`);
      closeBooking(); seg = 'upcoming'; loadAppts(); return;
    }
    if (!bk || !bk.time) return;
    const when = slotDate(bk.days[bk.day], bk.time);
    const cur = bk.id && APPTS.find(a => a.id === bk.id);
    if (cur) { cur.when = when; toast(`Запись перенесена: ${fmtDay(when).toLowerCase()}, ${bk.time}`); }
    else { APPTS.push({ id: ++apptId, doc: bk.doc.id, when, service: bk.service, status: 'upcoming' }); toast(`Вы записаны: ${fmtDay(when).toLowerCase()}, ${bk.time}`); }
    closeBooking(); seg = 'upcoming'; sync();
  });

  /* ---------- документы ---------- */
  let docF = 'all';
  // Пустые «Мои документы» здесь и под скрепкой в чате: добавляет только плюс вверху, поэтому вместо строки загрузки текст.
  const NO_DOCS = { all: 'Документов пока нет', xray: 'Рентгеновских снимков пока нет', photo: 'Фото пока нет', file: 'Файлов пока нет' };
  window.docsEmpty = k => `<div class="docs-empty"><b>${NO_DOCS[k] || NO_DOCS.all}</b><small>Нажмите плюс, чтобы добавить снимок, фото или файл</small></div>`;
  function renderDocs() {
    const R = window.hkResults, rn = R ? R.count() : 0; if (!rn && docF === 'res') docF = 'all';
    const f = [['all', 'Все'], ...(rn ? [['res', 'Анализы']] : []), ['xray', 'Рентген'], ['photo', 'Фото'], ['file', 'Файлы']];
    $('cabDocChips').innerHTML = f.map(([k, l]) => `<button class="chip glass${docF === k ? ' on' : ''}" data-cdocf="${k}">${l}<small>${k === 'all' ? MYDOCS.length + rn : k === 'res' ? rn : MYDOCS.filter(d => d.kind === k).length}</small></button>`).join('');
    segSync($('cabDocChips'), '.chip');
    const list = MYDOCS.map((d, i) => ({ d, i })).filter(({ d }) => docF === 'all' || d.kind === docF);
    const rows = rn && (docF === 'all' || docF === 'res') ? R.rows() : '';
    $('cabDocs').innerHTML = list.length || rows ? rows + list.map(({ d, i }) => `
      <button class="row frost doc-row" data-cdoc="${i}">
        <span class="di-thumb ${d.kind}">${d.src ? `<img src="${d.src}" alt="" loading="lazy">` : icon('file')}</span>
        <span class="row-text"><b>${safe(d.name)}</b><small><em class="k-${d.kind}">${kindLabel[d.kind]}</em>${d.date} · ${fmtSize(d.size)}</small></span>
        ${icon('chev', 'row-chev')}
      </button>`).join('')
      : window.docsEmpty(docF);
  }
  const view = $('docView');
  function openViewer({ src, html, cap, priv = true }) {
    view.classList.toggle('priv', priv !== false);   // приватное: без сохранения долгим нажатием
    $('dvImg').hidden = !src; $('dvPaper').hidden = !html;
    if (src) { $('dvImg').src = src; $('dvImg').alt = cap; }
    $('dvPaper').innerHTML = html || '';
    $('dvCap').textContent = cap;
    view.classList.add('open'); view.setAttribute('aria-hidden', 'false');
  }
  window.openViewer = openViewer;
  async function openDoc(d) {
    if (d.locked) { toast('Документ зашифрован. Восстановите ключ шифрования в настройках переписки'); return; }
    if (d.lazy || (d.enc && !d.url)) { try { await window.myDocURL(d); } catch (_) { toast('Не удалось открыть документ'); return; } }
    if (d.src) openViewer({ src: d.src, cap: `${d.name} · ${d.date}` });
    else if (d.url) { const a = document.createElement('a'); a.href = d.url; a.download = d.name; a.click(); }
    else toast('Предпросмотр этого файла недоступен');
  }
  const closeDoc = () => { view.classList.remove('open'); view.setAttribute('aria-hidden', 'true'); };
  view.addEventListener('click', e => { if (Date.now() < dragEnd) return; if (e.target !== $('dvImg') && !e.target.closest('#dvPaper')) closeDoc(); });
  /* Закрыть просмотр, как в фото iPhone: потянуть фото вверх или вниз (фон светлеет по ходу) или коснуться выше/ниже фото. Крестика нет. */
  let dvDrag = null, dragEnd = 0;
  const target = () => $('dvImg').hidden ? $('dvPaper') : $('dvImg');
  view.addEventListener('pointerdown', e => {
    if (!view.classList.contains('open') || (e.pointerType === 'mouse' && e.button)) return;
    dvDrag = { y: e.clientY, x: e.clientX, t: Date.now(), dy: 0, on: false, id: e.pointerId };
  });
  view.addEventListener('pointermove', e => {
    if (!dvDrag) return;
    const dy = e.clientY - dvDrag.y, dx = e.clientX - dvDrag.x;
    if (!dvDrag.on) { if (Math.abs(dy) < 8 || Math.abs(dy) < Math.abs(dx)) return; dvDrag.on = true; try { view.setPointerCapture(dvDrag.id); } catch {} }
    e.preventDefault(); dvDrag.dy = dy;
    const k = Math.min(1, Math.abs(dy) / 320);
    target().style.transition = 'none'; target().style.transform = `translateY(${dy}px) scale(${1 - k * 0.12})`;
    view.style.transition = 'none'; view.style.backgroundColor = `rgba(8,5,4,${0.94 * (1 - k * 0.85)})`;
  });
  const dragStop = () => {
    if (!dvDrag) return; const d = dvDrag; dvDrag = null;
    if (!d.on) return;
    dragEnd = Date.now() + 350;
    const el = target(), fast = Math.abs(d.dy) / Math.max(1, Date.now() - d.t) > 0.6;
    if (Math.abs(d.dy) > 110 || (fast && Math.abs(d.dy) > 40)) {
      el.style.transition = 'transform .22s ease-in, opacity .22s'; el.style.transform = `translateY(${d.dy > 0 ? 1 : -1}00vh)`; el.style.opacity = '0';
      view.style.transition = 'background-color .22s'; view.style.backgroundColor = 'rgba(8,5,4,0)';
      setTimeout(() => { closeDoc(); setTimeout(() => { el.style.cssText = ''; view.style.cssText = ''; }, 260); }, 200);
    } else {
      el.style.transition = 'transform .25s cubic-bezier(.22,.7,.3,1)'; el.style.transform = '';
      view.style.transition = 'background-color .25s'; view.style.backgroundColor = '';
      setTimeout(() => { el.style.cssText = ''; view.style.cssText = ''; }, 280);
    }
  };
  view.addEventListener('pointerup', dragStop); view.addEventListener('pointercancel', dragStop);
  $('cabDocAdd').addEventListener('click', () => $('cabDocFile').click());
  $('cabDocFile').addEventListener('change', async e => {
    const files = [...e.target.files]; if (!files.length) return;
    e.target.value = ''; docF = 'all';
    toast(files.length > 1 ? 'Загружаем документы…' : 'Загружаем документ…');
    const ok = await window.uploadMyDocs(files);
    if (ok === files.length) toast(ok > 1 ? `Добавлено документов: ${ok}` : 'Документ добавлен');
    else toast(ok ? `Добавлено ${ok} из ${files.length}. Остальные не подошли: неподходящий файл или больше 15 МБ` : 'Не удалось добавить: подходят фото, PDF и документы до 15 МБ');
  });

  /* ---------- избранные врачи ---------- */
  function renderFavs() {
    const list = [...FAV].map(i => DOCS[i]);
    $('favList').innerHTML = list.length ? list.map(d => `
      <div class="doc glass fav-row" role="button" tabindex="0" data-action="profile" data-doc="${d.id}">
        <span class="doc-ava">${avaHTML(d)}</span>
        <span class="doc-info">
          <b>${d.org ? d.full : d.short} ${badgeOf(d)}</b>
          <small>${subOf(d)}${d.org ? '' : ' · ' + d.city}</small>
          <span class="doc-rate"><em>★ ${d.rating.toFixed(1)}</em> · ${d.reviews.toLocaleString('en-US')} отзывов</span>
        </span>
        <button class="fav liked" data-unfav="${d.id}" aria-label="Убрать из избранного">${icon('heart')}</button>
      </div>`).join('')
      : `<div class="empty glass"><b>Пока никого нет</b><small>Нажмите на сердечко в профиле врача, чтобы сохранить его здесь</small><button class="appt-btn glass blue" data-action="search">Найти врача</button></div>`;
  }

  /* ---------- личные данные ---------- */
  const form = $('piForm');
  let draftPhoto = null, PEND = {};   // PEND: что уже отправлено на проверку, форма показывает эти значения
  const base = k => PEND[k] ?? PATIENT[k] ?? '';
  // Данные и фото любого аккаунта меняются только через модерацию. Дату рождения человек не меняет совсем:
  // поле не нажимается и без подсказок. Исправить её может только администрация HealKap в панели.
  const isPro = () => window.HK_ROLE === 'doctor' || window.HK_ROLE === 'clinic';
  const fmtBirth = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d.slice(8, 10) + '.' + d.slice(5, 7) + '.' + d.slice(0, 4) : '';
  function fillPersonal(fresh) {
    draftPhoto = PATIENT.photo; PEND = {};
    ['login', 'name', 'sex', 'email', 'city'].forEach(k => { form.elements[k].value = PATIENT[k] ?? ''; });
    // Почта на сервере зашифрована: показываем маску. Ввести новую — заменить. Телефона у аккаунта нет.
    form.elements.email.placeholder = PATIENT.emailMask || 'name@example.com';
    form.elements.login.closest('.pi-row').hidden = !PATIENT.login;
    form.elements.birth.value = fmtBirth(PATIENT.birth);
    $('piAva').innerHTML = patAva();
    const pro = isPro();
    form.elements.birth.closest('.pi-row').hidden = window.HK_ROLE === 'clinic' || !PATIENT.birth;
    form.elements.sex.closest('.pi-row').hidden = pro;
    form.elements.name.placeholder = window.HK_ROLE === 'clinic' ? 'Название медцентра' : 'Только латинские буквы';
    document.querySelector('#screen-personal .pi-save').textContent = 'Отправить на проверку';
    loadSpecs();
    loadChange();
    if (fresh !== false && window.hkRefreshMe) window.hkRefreshMe().then(() => { if (document.querySelector('#screen-personal.active,#screen-personal.on')) fillPersonal(false); });
  }
  /* ---------- специальности врача: основная + до 4 дополнительных, меняются через модерацию ---------- */
  let SPEC = { cur: [], draft: [], catalog: [] };
  const sameList = (a, b) => a.join('\n') === b.join('\n');
  /** На проверке уже есть новый список: показываем его, пока человек не начал менять сам. */
  function pendSpecs() { const p = PEND.specialties; if (p && SPEC.catalog.length && sameList(SPEC.draft, SPEC.cur)) { SPEC.cur = [...p]; SPEC.draft = [...p]; drawSpecs(); } }
  const specRows = () => document.querySelectorAll('#screen-personal .pi-spec');
  function drawSpecs() {
    const [main, ...extra] = SPEC.draft, opts = (list, sel) => list.map(n => `<option${n === sel ? ' selected' : ''}>${safe(n)}</option>`).join('');
    const mainList = SPEC.catalog.includes(main) || !main ? SPEC.catalog : [main, ...SPEC.catalog];
    $('piSpec0').innerHTML = (main ? '' : '<option value="" selected>Выберите специальность</option>') + opts(mainList, main);
    $('piSpecChips').innerHTML = extra.length ? extra.map((n, i) => `<button type="button" class="spec-chip" data-spec-rm="${i + 1}" aria-label="Убрать ${safe(n)}">${safe(n)}<i>×</i></button>`).join('') : '<small class="spec-none">Нет, можно добавить до 4</small>';
    const free = SPEC.catalog.filter(n => !SPEC.draft.includes(n));
    $('piSpecAdd').innerHTML = '<option value="" selected>Выберите</option>' + opts(free);
    $('piSpecAddL').hidden = extra.length >= 4 || !free.length || !main;
  }
  async function loadSpecs() {
    const doc = window.HK_ROLE === 'doctor';
    specRows().forEach(r => { r.hidden = !doc; });
    if (!doc) return;
    try {
      const r = await fetch('/api/app/me/specialties', { credentials: 'same-origin' }); if (!r.ok) throw 0;
      const j = await r.json(); SPEC = { cur: j.specialties || [], draft: [...(j.specialties || [])], catalog: j.catalog || [] };
    } catch { specRows().forEach(r => { r.hidden = true; }); return; }
    drawSpecs(); pendSpecs();
  }
  $('piSpec0').addEventListener('change', e => {
    const v = e.target.value; if (!v) return;
    SPEC.draft = [v, ...SPEC.draft.slice(1).filter(x => x !== v)]; drawSpecs(); window.hkHaptic && window.hkHaptic('select');
  });
  $('piSpecAdd').addEventListener('change', e => {
    const v = e.target.value; if (!v || SPEC.draft.includes(v) || SPEC.draft.length >= 5) return;
    SPEC.draft.push(v); drawSpecs(); window.hkHaptic && window.hkHaptic('select');
  });
  $('piSpecChips').addEventListener('click', e => {
    const b = e.target.closest('[data-spec-rm]'); if (!b) return;
    SPEC.draft.splice(+b.dataset.specRm, 1); drawSpecs(); window.hkHaptic && window.hkHaptic('light');
  });
  async function loadChange() {
    const note = $('piNote');
    let r = null; try { const res = await fetch('/api/app/me/profile-change', { credentials: 'same-origin' }); if (res.ok) r = (await res.json()).request; } catch { }
    const was = PEND; PEND = r && r.status === 'pending' ? r.data || {} : {};
    for (const k of ['login', 'name', 'sex', 'email', 'city']) if (k in PEND && form.elements[k].value === (was[k] ?? PATIENT[k] ?? '')) form.elements[k].value = PEND[k];
    pendSpecs();
    note.hidden = false; note.className = 'pi-note' + (r && r.status === 'pending' ? ' wait' : r && r.status === 'rejected' ? ' bad' : '');
    // Плашка: значок и заголовок строкой, под ними — каждое изменение отдельной строкой «что → на что».
    const LBL = { login: 'Логин', name: 'Имя', city: 'Город', phone: 'Телефон', email: 'Почта', sex: 'Пол', specialties: 'Специальности' };
    const rows = r ? Object.entries(r.data || {}).map(([k, v]) => [LBL[k] || k, Array.isArray(v) ? v.join(', ') : v]).concat(r.photo ? [['Фото', 'новое']] : r.removePhoto ? [['Фото', 'убрать']] : []) : [];
    const ICO_WAIT = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
    const ICO_BAD = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9 9l6 6M15 9l-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
    const ICO_INFO = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 11v5M12 8h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    const head = (ico, t, sub) => `<div class="pn-head"><span class="pn-ico">${ico}</span><span class="pn-t"><b>${t}</b>${sub ? `<small>${sub}</small>` : ''}</span></div>`;
    note.innerHTML = r && r.status === 'pending'
      ? head(ICO_WAIT, 'Изменения на проверке', 'Пока HealKap проверяет, везде видны прежние данные')
        + (rows.length ? `<div class="pn-rows">${rows.map(([k, v]) => `<div class="pn-row"><span>${safe(k)}</span><b>${safe(v)}</b></div>`).join('')}</div>` : '')
      : r && r.status === 'rejected' && Date.now() - new Date(r.decidedAt) < 7 * 864e5
        ? head(ICO_BAD, 'Изменения отклонены', r.note ? 'Причина: ' + safe(r.note) : '')
      : head(ICO_INFO, 'Изменения проверяет HealKap', 'Новые данные и фото появятся после проверки.');
  }
  /* ---------- просмотр и смена фото (кадрирование: crop.js) ---------- */
  const phone = document.getElementById('phone') || document.body;
  const ov = document.createElement('div');
  ov.className = 'pv'; ov.hidden = true;
  ov.innerHTML = `<div class="pv-top"><button class="icon-btn glass" id="pvBack" type="button" aria-label="Назад"><svg><use href="#i-back"/></svg></button><b id="pvTitle">Фото профиля</b></div>
    <div class="pv-stage view" id="pvStage"></div>
    <div class="pv-bar" id="pvBar"></div>`;
  phone.appendChild(ov);
  const pv = id => ov.querySelector('#' + id);
  const hideOv = () => { ov.hidden = true; pv('pvStage').innerHTML = ''; };
  pv('pvBack').addEventListener('click', hideOv);
  const bar = html => { pv('pvBar').innerHTML = html; };
  function showView() {
    pv('pvStage').innerHTML = (i => (PATIENT.photo ? phAva(PATIENT.photo, ' alt=""', i) : i))(`<div class="pv-ini">${safe(patIni())}</div>`);
    bar('<button class="au-cta" type="button" id="pvChange">Изменить фото</button>');
    ov.hidden = false;
    pv('pvChange').onclick = () => $('piFile').click();
  }
  $('setAva').addEventListener('click', showView);
  $('piAva').addEventListener('click', showView);
  $('piPhoto').addEventListener('click', () => $('piFile').click());
  $('piFile').addEventListener('change', async e => {
    const files = [...e.target.files]; e.target.value = '';
    const [photo] = await hkCrop(files, { circle: true, size: 800, bad: () => toast('Это не похоже на фото. Подойдёт JPG, PNG или WebP') });
    if (!photo) return;
    // Новое фото видно всем только после проверки модератором (у всех аккаунтов).
    draftPhoto = PATIENT.photo;
    hideOv(); if (window.show) show('personal');
    if (!window.hkUploadAvatar) return toast('Нет связи с сервером');
    toast(await window.hkUploadAvatar(photo) === 'pending' ? 'Фото отправлено на проверку в HealKap' : 'Не удалось отправить фото. Проверьте интернет');
    loadChange();
  });
  form.elements.login.addEventListener('input', e => { const c = e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''); if (c !== e.target.value) e.target.value = c; });
  form.elements.name.addEventListener('input', e => { const c = e.target.value.replace(/[^A-Za-z '\-]/g, ''); if (c !== e.target.value) e.target.value = c; });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const v = k => form.elements[k].value.trim();
    const body = {}, role = window.HK_ROLE || 'patient';
    if (PATIENT.login && v('login') && v('login').toLowerCase() !== base('login')) {
      const l = v('login').toLowerCase();
      if (!/^[a-z0-9][a-z0-9_]{2,15}$/.test(l)) { toast('Логин: от 3 до 16 символов, латиница, цифры и _, начинается с буквы или цифры'); form.elements.login.focus(); return; }
      if (l !== PATIENT.login) try { const a = await (await fetch('/api/app/auth/login-available?login=' + encodeURIComponent(l), { credentials: 'same-origin' })).json(); if (a && a.available === false) { toast('Этот логин уже занят'); form.elements.login.focus(); return; } } catch { }
      body.login = l;
    }
    if (v('name') && v('name') !== base('name')) {
      if (role === 'patient' && v('name') !== PATIENT.name && v('name').split(/\s+/).length < 2) { toast('Укажите фамилию и имя'); form.elements.name.focus(); return; }
      if (role !== 'clinic' && v('name') !== PATIENT.name && !/^[A-Za-z]+(?:[ '\-][A-Za-z]+)*$/.test(v('name'))) { toast('ФИО: только латинские буквы, без цифр и символов'); form.elements.name.focus(); return; }
      body.name = v('name');
    }
    if (v('city') && v('city') !== base('city')) body.city = v('city');
    if (role === 'patient' && v('sex') && v('sex') !== base('sex')) body.sex = v('sex');
    if (!v('email') && PEND.email) body.email = '';   // стёрли новую почту из заявки: остаётся прежняя
    if (v('email') && v('email') !== base('email')) { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v('email'))) { toast('Проверьте адрес почты'); form.elements.email.focus(); return; } body.email = v('email'); }
    if (window.HK_ROLE === 'doctor' && SPEC.draft.length && SPEC.draft.join('\n') !== SPEC.cur.join('\n')) body.specialties = [...SPEC.draft];
    if (!Object.keys(body).length) { toast('Вы ничего не изменили'); return; }
    try {
      const r = await window.hkJson('POST', '/app/me/profile-change', body);
      if (!r.ok) { const j = await r.json().catch(() => ({})); if (j.error === 'fresh_required') return;   // человек сам закрыл «Подтвердите, что это вы»
        toast(r.status === 429 ? 'Слишком часто. Попробуйте позже' : j.error === 'login_taken' ? 'Этот логин уже занят' : j.error === 'login_reserved' ? 'Этот логин нельзя занять' : j.error === 'bad_specialty' ? 'Выберите специальность из списка' : 'Проверьте данные'); return; }
      toast((await r.json()).pending ? 'Изменения отправлены на проверку в HealKap' : 'Изменения отменены'); fillPersonal(false);
    } catch { toast('Нет связи с сервером'); }
  });


  /* ---------- мои заказы (покупатель): с сервера ----------
     Заказ получает продавец; статусы ведёт он, о каждом изменении приходит уведомление. Отменить можно, пока продавец не принял заказ. */
  let ORDERS = window.ORDERS = [];
  const ORD_ST = { new: ['Ждёт продавца', 'wait'], accepted: ['Принят', 'ok'], sent: ['Отправлен', 'ok'], ready: ['Готов к получению', 'ok'], done: ['Выполнен', 'done'], cancelled: ['Отменён', 'off'] };
  const ordApi = async (method, url) => {
    const r = await fetch('/api' + url, { method, credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'http'), { code: j.error, status: r.status });
    return j;
  };
  const signedIn = () => { try { return String(JSON.parse(localStorage.getItem('hk_session')) || '').startsWith('@'); } catch { return false; } };
  async function loadOrders() {
    if (!signedIn()) { ORDERS = window.ORDERS = []; sync(); return; }
    try { ORDERS = window.ORDERS = (await ordApi('GET', '/app/orders')).orders; } catch { if (current === 'orders') $('ordList').innerHTML = '<div class="empty glass"><b>Не удалось загрузить заказы</b><small>Проверьте интернет</small></div>'; return; }
    sync();
  }
  window.addEventListener('hk-orders', loadOrders);
  window.addEventListener('screen', e => { if (e.detail === 'orders' || e.detail === 'settings') loadOrders(); });
  window.addEventListener('hk-role', loadOrders);
  let ordOpen = null, ordCancel = null;
  const thumb = it => { const p = typeof pById === 'function' ? pById(it.id) : null; return p ? `<img src="${pImg(p)}" alt="${safe(it.title)}">` : `<span class="ord-ph">${icon(it.kind === 'checkup' ? 'calendar' : 'bag')}</span>`; };
  // Где забрать заказ: название филиала нужно, только если их у продавца несколько.
  const placeLine = p => (p ? [p.only ? '' : p.name, p.address].filter(Boolean).map(t => `<span class="ord-place">${safe(t)}</span>`).join('') : '');
  function renderOrders() {
    $('ordList').innerHTML = ORDERS.length ? ORDERS.map(o => {
      const [st, cls] = ORD_ST[o.status] || ['', ''], n = o.items.reduce((s, x) => s + x.qty, 0), open = ordOpen === o.id, when = new Date(o.createdAt);
      return `
      <article class="review ord frost" data-ord="${o.id}">
        <div class="ord-head"><span><b>Заказ HK-${o.no}</b><small>${fmtDay(when)} · ${hm(when)}${o.peer ? ' · ' + safe(o.peer.name) : ''}</small></span><span class="appt-st ${cls}">${st}</span></div>
        <div class="ord-thumbs">${o.items.map(x => `<span>${thumb(x)}${x.qty > 1 ? `<i>${x.qty}</i>` : ''}</span>`).join('')}
          <em>${n} ${plural(n, 'товар', 'товара', 'товаров')}<b>${rub(o.total, o.currency)}</b></em></div>
        ${open ? `<div class="ord-det">
          ${o.items.map(x => `<p><span data-no-i18n>${safe(x.title)}${x.qty > 1 ? ` × ${x.qty}` : ''}</span><b>${rub(x.price * x.qty, o.currency)}</b></p>`).join('')}
          <p class="ord-meta">${icon('pinf')}<span>${o.ship === 'pickup' ? 'Самовывоз у продавца' + placeLine(o.place) : 'Доставка: ' + safe(o.addr || '')}</span></p>
          <p class="ord-meta">${icon('wallet')}<span>Оплата при получении</span></p>
          ${o.comment ? `<p class="ord-meta">${icon('chat')}<span data-no-i18n>${safe(o.comment)}</span></p>` : ''}
          ${o.status === 'cancelled' ? `<p class="ord-meta">${icon('end')}<span>${o.cancelledBy === 'buyer' ? 'Вы отменили заказ' : 'Отменён продавцом' + (o.cancelReason ? ': ' + safe(o.cancelReason) : '')}</span></p>` : ''}
        </div>` : ''}
        <div class="appt-acts">
          <button class="appt-btn glass" data-ord-act="toggle">${open ? 'Свернуть' : 'Подробнее'}</button>
          ${o.peer ? `<button class="appt-btn glass blue" data-ord-act="chat">Написать продавцу</button>` : ''}
          ${o.status === 'new' ? `<button class="appt-btn glass danger" data-ord-act="cancel">${ordCancel === o.id ? 'Точно отменить?' : 'Отменить'}</button>`
            : ['done', 'cancelled'].includes(o.status) ? `<button class="appt-btn glass" data-ord-act="repeat">Повторить</button>` : ''}
          ${o.status === 'done' && o.review ? `<span class="appt-rated">${o.review.status === 'pending' ? 'На проверке' : 'Ваша оценка'}: ${icon('star').repeat(o.review.rating)}${icon('star', 'off').repeat(5 - o.review.rating)}</span>`
            : o.status === 'done' && o.peer ? `<button class="appt-btn glass blue" data-ord-act="review">Оставить отзыв</button>` : ''}
        </div>
      </article>`;
    }).join('') : `<div class="empty glass"><b>Заказов пока нет</b><small>${signedIn() ? 'Оформите первый заказ в HealMarket' : 'Войдите в аккаунт, чтобы видеть заказы'}</small></div>`;
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-ord-act]'); if (!b) return;
    const o = ORDERS.find(x => x.id === b.closest('[data-ord]').dataset.ord), act = b.dataset.ordAct; if (!o) return;
    if (act === 'toggle') { ordOpen = ordOpen === o.id ? null : o.id; ordCancel = null; }
    else if (act === 'chat') { if (window.hkChatWithUser) hkChatWithUser(o.peer.uid, o.peer.name, o.peer.avatar); return; }
    else if (act === 'review') { if (window.hkReviewGate) window.hkReviewGate.check(o.id); return; }
    else if (act === 'cancel') {
      if (ordCancel !== o.id) ordCancel = o.id;
      else {
        ordCancel = null;
        try { await ordApi('POST', `/app/orders/${o.id}/cancel`); toast('Заказ отменён'); }
        catch (err) { toast(err.code === 'cannot_cancel' ? 'Продавец уже принял заказ. Напишите ему в чат' : 'Не удалось отменить'); }
        return loadOrders();
      }
    } else if (act === 'repeat') {
      let added = 0;
      o.items.forEach(x => { const p = pById(x.id); if (p && p.inStock) { CART.set(x.id, Math.min(9, (CART.get(x.id) || 0) + x.qty)); added++; } });
      cartSync();
      if (!added) { toast('Этих товаров сейчас нет в продаже'); return; }
      show('market'); toast(added < o.items.length ? 'Часть товаров больше не продаётся. Остальные в корзине' : 'Товары добавлены в корзину');
      setTimeout(() => window.hkOpenCart && hkOpenCart(), 300); return;
    }
    renderOrders();
  });

  /* ---------- шапка аккаунта и счётчики ---------- */
  function renderHead() {
    // Шапка «Настроек» — как верх своей страницы: большое фото в золотой рамке, точка «в сети»,
    // имя со значком проверки, ник и строка «специальность, рейтинг» (у пациента — город).
    let me = null;
    try { me = window.HK_UID && typeof DOCS !== 'undefined' ? DOCS.find(d => d.uid === window.HK_UID) : null; } catch { }
    if (!me && PATIENT.login) try { me = DOCS.find(d => d.uid && d.nick === PATIENT.login); } catch { }
    const ava = $('setAva'); ava.classList.add('avatar-xl');
    if (me && typeof avaHTML === 'function') {
      ava.innerHTML = avaHTML(me) + '<i class="dot-online"></i>';
      const badge = tickOf(me) && `<use href="#i-verified-${tickOf(me)}"/>`;
      // Длинное ФИО переносится по словам, а галочка «приклеена» к последнему слову, как на странице профиля.
      const words = String(me.full).trim().split(/\s+/), last = words.pop();   // уже экранировано при загрузке справочника
      $('setName').innerHTML = (words.length ? words.join(' ') + ' ' : '') + `<span class="nm-last">${last}${badge ? `<svg class="badge">${badge}</svg>` : ''}</span>`;
      $('setNick').textContent = me.nick ? '@' + me.nick : '';
      $('setShare').hidden = !me.nick;   // поделиться своей страницей healk.site/ник
      $('setSub').textContent = subOf(me);
      $('setRate').innerHTML = rateLine(me);
    } else {
      ava.innerHTML = patAva() + '<i class="dot-online"></i>';
      $('setName').textContent = PATIENT.name;
      $('setShare').hidden = true;   // у пациента нет открытой страницы
      $('setNick').textContent = PATIENT.login ? '@' + PATIENT.login : '';
      $('setSub').textContent = PATIENT.city || '';
      $('setRate').innerHTML = '';
    }
    const n = upcoming().length;
    $('cntAppt').textContent = n ? `${n} ${plural(n, 'предстоящая', 'предстоящие', 'предстоящих')}` : 'Нет предстоящих';
    $('cntDocs').textContent = MYDOCS.length + (window.hkResults ? hkResults.count() : 0);
    $('cntFav').textContent = FAV.size;
    $('cntOrd').textContent = ORDERS.length ? `${ORDERS.length} ${plural(ORDERS.length, 'заказ', 'заказа', 'заказов')}` : 'Пока нет';
  }
  function sync() {
    renderHead();
    if (current === 'appointments') renderAppts();
    if (current === 'mydocs') renderDocs();
    if (current === 'favorites') renderFavs();
    if (current === 'orders') renderOrders();
    if (current === 'profile' && curDoc) $('pFav').classList.toggle('liked', FAV.has(curDoc.id));
  }
  /* ---------- дипломы и сертификаты врача (то, что видят пациенты на странице) ----------
     Врач сам добавляет диплом: «+» → фото или PDF → название, где выдан, год → «Отправить на проверку».
     HealKap проверяет; одобренный диплом появляется на странице врача. Записи, которые внёс HealKap, — тоже здесь. */
  const DST = { pending: ['На проверке', 'wait'], approved: ['Одобрен, виден пациентам', 'ok'], rejected: ['Отклонён', 'bad'] };
  let MYDIPL = [];
  async function loadDiplomas() {
    const box = $('diplList'); if (!box) return;
    const get = u => fetch(u, { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).catch(() => null);
    const [d, m] = await Promise.all([get('/api/app/me/education'), get('/api/app/me/diplomas')]);
    if (!d || !m) { box.innerHTML = '<div class="empty glass"><b>Нет связи с сервером</b><small>Проверьте интернет и откройте снова</small></div>'; return; }
    MYDIPL = m.items || [];
    const hk = d.education || [];
    const mine = MYDIPL.map((x, i) => `<div class="row frost dipl-row" data-dipl="${i}">
        <span class="row-ico dipl-ph">${x.mime === 'application/pdf' ? '<svg><use href="#i-file"/></svg>' : `<img src="${x.url}" alt="" loading="lazy">`}</span>
        <span class="row-text"><b>${safe(x.title)}</b><small>${safe([x.place, x.year].filter(Boolean).join(' · '))}</small>
          <em class="dipl-st ${DST[x.status][1]}">${DST[x.status][0]}</em>${x.status === 'rejected' && x.note ? `<small class="dipl-note">Причина: ${safe(x.note)}</small>` : ''}</span>
        <button class="dipl-del" data-dipl-del="${i}" aria-label="Удалить"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg></button></div>`).join('');
    const fromHk = hk.map(x => `<div class="row frost"><span class="row-ico"><svg><use href="#i-folder"/></svg></span><span class="row-text"><b>${safe(x.title)}</b><small>${safe([x.place, x.year].filter(Boolean).join(' · '))}</small><em class="dipl-st ok">Добавлено HealKap</em></span></div>`).join('');
    box.innerHTML = (mine || fromHk ? mine + fromHk
      : '<div class="empty glass"><b>Пока ничего нет</b><small>Нажмите «+» вверху, чтобы добавить фото диплома или сертификата. После проверки HealKap он появится на вашей странице</small></div>')
      + `<p class="sh-note${d.verified ? ' ok' : ''}">${d.verified ? 'Документы проверены HealKap' : 'Документы ещё не проверены HealKap'}</p>`;
    const c = $('cntDipl'); if (c) c.textContent = (hk.length + MYDIPL.filter(x => x.status === 'approved').length) || '';
  }
  // Новый диплом: файл выбран — показываем карточку с полями.
  let diplPick = null;
  function diplForm(f) {
    diplPick = f;
    const img = f.type.startsWith('image/'), url = img ? URL.createObjectURL(f) : '';
    const box = $('diplNew'); box.hidden = false;
    box.innerHTML = `<form class="pi frost dipl-form" id="diplForm" novalidate>
        <div class="dipl-prev">${img ? `<img src="${url}" alt="">` : `<span class="row-ico"><svg><use href="#i-file"/></svg></span><b>${safe(f.name)}</b>`}</div>
        <label class="pi-row"><span>Название</span><input name="title" maxlength="160" placeholder="Например, диплом терапевта" required></label>
        <label class="pi-row"><span>Где выдан</span><input name="place" maxlength="160" placeholder="Университет, центр, курс"></label>
        <label class="pi-row"><span>Год</span><input name="year" inputmode="numeric" maxlength="4" placeholder="Например, 2015"></label>
      </form>
      <div class="dipl-btns"><button class="pill glass" type="button" id="diplCancel">Отмена</button><button class="pill glass primary" type="submit" form="diplForm">Отправить</button></div>
      <p class="sh-note">Диплом проверит HealKap. После одобрения он появится на вашей странице вместе с фото.</p>`;
    const list = box.closest('.scroll'); list.scrollTop += box.getBoundingClientRect().top - list.getBoundingClientRect().top;   // не scrollIntoView: он сдвигает и сам экран
  }
  const diplClose = () => { const b = $('diplNew'); b.hidden = true; b.innerHTML = ''; diplPick = null; };
  $('diplAdd')?.addEventListener('click', () => $('diplFile').click());
  $('diplFile')?.addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) diplForm(f); });
  document.addEventListener('click', async e => {
    if (e.target.closest('#diplCancel')) return diplClose();
    const del = e.target.closest('[data-dipl-del]');
    if (del) {
      const x = MYDIPL[+del.dataset.diplDel]; if (!x) return;
      const T = window.HK_T || String;
      if (!confirm(T('Удалить этот документ?') + (x.status === 'approved' ? ' ' + T('Он пропадёт с вашей страницы.') : ''))) return;
      const r = await fetch(x.url, { method: 'DELETE', credentials: 'same-origin', headers: { 'x-hk-csrf': '1' } }).catch(() => null);
      toast(r && r.ok ? 'Удалено' : 'Не удалось удалить'); return loadDiplomas();
    }
    const row = e.target.closest('[data-dipl]');
    if (row) { const x = MYDIPL[+row.dataset.dipl]; if (!x) return; if (x.mime === 'application/pdf') window.open(x.url, '_blank'); else openViewer({ src: x.url, cap: x.title }); }
  });
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'diplForm') return;
    e.preventDefault();
    const fd = new FormData(e.target), title = String(fd.get('title') || '').trim(), place = String(fd.get('place') || '').trim(), year = String(fd.get('year') || '').trim();
    if (!title) return toast('Напишите название диплома');
    if (year && !/^\d{4}$/.test(year)) return toast('Укажите год четырьмя цифрами, например 2015');
    if (!diplPick) return;
    const btn = document.querySelector('[form=diplForm]'); btn.disabled = true;
    const q = new URLSearchParams({ title, place, year });
    const r = await fetch('/api/app/me/diplomas?' + q, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/octet-stream', 'x-hk-csrf': '1' }, body: diplPick }).catch(() => null);
    btn.disabled = false;
    if (r && r.ok) { diplClose(); toast('Отправлено на проверку HealKap'); return loadDiplomas(); }
    const err = r ? (await r.json().catch(() => ({}))).error : '';
    toast({ bad_media: 'Подходит фото или PDF до 10 МБ', too_many_diplomas: 'Слишком много дипломов: не больше 30', bad_year: 'Проверьте год' }[err] || 'Не удалось отправить. Попробуйте ещё раз');
  });
  window.cabSync = sync;
  window.addEventListener('screen', e => {
    confirmCancel = rating = 0; ordCancel = null;
    if (e.detail === 'personal') fillPersonal();
    if (e.detail === 'diplomas') loadDiplomas();
    closeBooking(); closeDoc(); sync();
  });

  document.addEventListener('click', e => {
    const s = e.target.closest('[data-seg]');
    if (s) { seg = s.dataset.seg; confirmCancel = rating = 0; renderAppts(); return; }
    const card = e.target.closest('[data-appt]');
    const a = card && APPTS.find(x => String(x.id) === card.dataset.appt);
    const rate = e.target.closest('[data-rate]');

    const act = e.target.closest('[data-appt-act]');
    if (a && act) {
      const k = act.dataset.apptAct;
      if (k === 'move') openBooking({ doc: DOCS[a.doc], service: a.service, id: a.id });
      if (k === 'again') openBooking({ doc: DOCS[a.doc], service: a.service, tests: a.tests && a.tests.map(t => t.name) });
      if (k === 'review') { if (window.hkReviewGate) window.hkReviewGate.check(a.id); }
      if (k === 'cancel') {
        if (confirmCancel === a.id && a.srv) {
          confirmCancel = 0;
          window.hkJson('POST', `/app/appointments/${a.id}/cancel`, {}).then(r => { toast(r.ok ? 'Запись отменена' : r.status === 409 ? 'Приём уже начался, отменить его нельзя' : 'Не удалось отменить запись'); if (r.ok || r.status === 409) loadAppts(); }).catch(() => toast('Нет связи с сервером'));
        }
        else if (confirmCancel === a.id) { a.status = 'cancelled'; confirmCancel = 0; sync(); toast('Запись отменена'); }
        else { confirmCancel = a.id; renderAppts(); }
      }
      return;
    }
    const f = e.target.closest('[data-cdocf]');
    if (f) { docF = f.dataset.cdocf; renderDocs(); return; }
    const d = e.target.closest('[data-cdoc]');
    if (d) { openDoc(MYDOCS[+d.dataset.cdoc]); return; }
    const u = e.target.closest('[data-unfav]');
    if (u) toggleFav(+u.dataset.unfav);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeBooking(); closeDoc(); }
    if (e.key === 'Enter' && e.target.matches && e.target.matches('.fav-row')) e.target.click();
  });

  /* ---------- обязательный отзыв по окончании приёма или заказа ----------
     Пока у человека есть завершённый приём или выполненный заказ без отзыва, поверх приложения открывается окно:
     звёзды и текст обязательны, закрыть окно нельзя. Отзыв уходит на модерацию; удалить его автор не может. */
  const RV_WORD = ['', 'Ужасно', 'Плохо', 'Нормально', 'Хорошо', 'Отлично'];
  const gate = document.createElement('div');
  gate.className = 'rvg'; gate.id = 'rvGate'; gate.hidden = true;
  gate.setAttribute('role', 'dialog'); gate.setAttribute('aria-modal', 'true'); gate.setAttribute('aria-labelledby', 'rvgT');
  gate.innerHTML = `<div class="bk sheet open rvg-card" id="rvgSheet">
      <div class="att-grip"></div>
      <div class="sh-head"><button class="att-x" id="rvgX" type="button" aria-label="Закрыть"><svg class="x-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M7.5 7.5l9 9M16.5 7.5l-9 9"/></svg></button><b id="rvgT"></b></div>
      <div class="sh-body">
      <span class="rvg-ava" id="rvgAva"></span>
      <p class="rvg-sub" id="rvgSub"></p>
      <div class="rvg-stars" id="rvgStars" role="radiogroup" aria-label="Оценка">${[1, 2, 3, 4, 5].map(n => `<button type="button" role="radio" aria-checked="false" data-rvs="${n}" aria-label="${n} из 5, ${RV_WORD[n]}">${icon('star')}</button>`).join('')}</div>
      <b class="rvg-word" id="rvgWord">Нажмите на звезду</b>
      <textarea id="rvgText" maxlength="3000" rows="4" placeholder="Расскажите, что понравилось и что можно улучшить"></textarea>
      <small class="rvg-count" id="rvgCount">Минимум 10 символов</small>
      <p class="rvg-note">Перед публикацией отзыв проверит HealKap.</p>
      </div>
      <div class="sh-foot"><button class="pill glass" id="rvgLater" type="button">Позже</button><button class="au-cta rvg-send" id="rvgSend" type="button" disabled>Отправить отзыв</button></div>
    </div>`;
  (document.getElementById('phone') || document.body).appendChild(gate);
  let rvQ = [], rvCur = null, rvStars = 0, rvBusy = false, rvLast = 0;
  // «Позже»: окно само не появляется сутки. Отзыв можно оставить раньше кнопкой в «Моих записях» и «Моих заказах».
  const LATER_KEY = 'hk_rv_later', LATER_MS = 864e5;
  const rvLater = () => { try { return Date.now() - Number(localStorage.getItem(LATER_KEY) || 0) < LATER_MS; } catch { return false; } };
  const rvValid = () => rvStars > 0 && $('rvgText').value.trim().length >= 10;
  const rvSync = () => {
    gate.querySelectorAll('[data-rvs]').forEach(b => { const on = +b.dataset.rvs <= rvStars; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(+b.dataset.rvs === rvStars)); });
    $('rvgWord').textContent = rvStars ? RV_WORD[rvStars] : 'Нажмите на звезду';
    const n = $('rvgText').value.trim().length;
    $('rvgCount').textContent = n >= 10 ? `${n} / 3000` : `Минимум 10 символов · ещё ${10 - n}`;
    $('rvgCount').classList.toggle('ok', n >= 10);
    $('rvgSend').disabled = !rvValid() || rvBusy;
  };
  const busyElsewhere = () => !!document.querySelector('.call.open, section.au:not([hidden])');
  function rvShow() {
    rvCur = rvQ[0] || null;
    if (!rvCur) { gate.hidden = true; document.documentElement.classList.remove('rvg-on'); return; }
    if (busyElsewhere()) { setTimeout(rvShow, 4000); return; }
    const d = typeof DOCS !== 'undefined' ? DOCS.find(x => x.uid === rvCur.profileId) : null;
    $('rvgAva').innerHTML = d && typeof avaHTML === 'function' ? avaHTML(d) : (i => (rvCur.avatar ? phAva(safe(rvCur.avatar), ' alt=""', i) : i))(`<i>${safe((rvCur.name || '?').trim()[0] || '?')}</i>`);
    const when = new Date(rvCur.at);
    if (rvCur.type === 'order') {
      $('rvgT').textContent = 'Оцените заказ';
      $('rvgSub').innerHTML = `<b>${safe(rvCur.name)}</b><span>Заказ HK-${rvCur.no}${rvCur.what ? ' · ' + safe(rvCur.what) : ''}</span>`;
    } else {
      $('rvgT').textContent = rvCur.clinic ? 'Как прошёл визит?' : 'Как прошёл приём?';
      $('rvgSub').innerHTML = `<b>${safe(rvCur.name)}</b><span>${apptWhen({ day: rvCur.day, t: rvCur.t, when })}${rvCur.what ? ' · ' + safe(rvCur.what) : ''}</span>`;
    }
    rvStars = 0; $('rvgText').value = ''; rvBusy = false; rvSync();
    gate.hidden = false; document.documentElement.classList.add('rvg-on');
  }
  async function rvCheck(focusId) {
    if (!signedIn()) { rvQ = []; rvShow(); return; }
    if (!focusId && rvLater()) return;
    try {
      const r = await fetch('/api/app/reviews/due', { credentials: 'same-origin' }); if (!r.ok) return;
      rvQ = (await r.json()).items || []; rvLast = Date.now();
    } catch { return; }
    if (focusId) { const i = rvQ.findIndex(x => x.id === focusId); if (i > 0) rvQ.unshift(...rvQ.splice(i, 1)); }
    if (!rvCur || !rvQ.some(x => x.id === rvCur.id) || focusId) rvShow();
  }
  window.hkReviewGate = { check: rvCheck };
  gate.addEventListener('click', e => {
    const s = e.target.closest('[data-rvs]'); if (!s) return;
    rvStars = +s.dataset.rvs; rvSync(); window.hkHaptic && window.hkHaptic('select');
  });
  const rvPostpone = () => {
    try { localStorage.setItem(LATER_KEY, String(Date.now())); } catch { /* без хранилища окно закроется до следующей проверки */ }
    rvQ = []; rvCur = null; rvShow();
  };
  $('rvgLater').addEventListener('click', rvPostpone);
  $('rvgX').addEventListener('click', rvPostpone);
  $('rvgText').addEventListener('input', rvSync);
  $('rvgSend').addEventListener('click', async () => {
    if (!rvCur || !rvValid() || rvBusy) return;
    rvBusy = true; rvSync();
    const it = rvCur, body = { rating: rvStars, body: $('rvgText').value.trim(), [it.type === 'order' ? 'orderId' : 'appointmentId']: it.id };
    try {
      const r = await window.hkJson('POST', '/app/reviews', body);
      const j = await r.json().catch(() => ({}));
      if (r.ok || j.error === 'already_reviewed' || j.error === 'not_finished') {
        if (r.ok) { toast('Спасибо! Отзыв отправлен на проверку'); window.hkHaptic && window.hkHaptic('success'); }
        rvQ = rvQ.filter(x => x.id !== it.id); rvCur = null; rvShow();
        loadAppts(); loadOrders();
        return;
      }
      toast(r.status === 429 ? 'Слишком часто. Попробуйте через минуту' : j.error === 'review_too_short' ? 'Напишите хотя бы пару слов, от 10 символов' : 'Не удалось отправить. Попробуйте ещё раз');
    } catch { toast('Нет связи с сервером'); }
    rvBusy = false; rvSync();
  });
  /* ---------- отзыв о приёме вне HealKap ----------
     Был у врача или в медцентре не через приложение — можно оставить отзыв, приложив консультативный лист или другой
     документ о приёме. Отзыв проверяется; документы видит только HealKap при проверке, публично они не показываются. */
  const off = document.createElement('div');
  off.className = 'rvg rvo'; off.id = 'rvOff'; off.hidden = true;
  off.setAttribute('role', 'dialog'); off.setAttribute('aria-modal', 'true'); off.setAttribute('aria-labelledby', 'rvoT');
  const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
  off.innerHTML = `<div class="bk sheet open rvg-card" id="rvoSheet">
      <div class="att-grip"></div>
      <div class="sh-head"><button class="att-x" id="rvoX" type="button" aria-label="Закрыть"><svg class="x-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M7.5 7.5l9 9M16.5 7.5l-9 9"/></svg></button><b id="rvoT">Отзыв о приёме</b></div>
      <div class="sh-body">
      <span class="rvg-ava" id="rvoAva"></span>
      <p class="rvg-sub" id="rvoSub"></p>
      <div class="rvg-stars" id="rvoStars" role="radiogroup" aria-label="Оценка">${[1, 2, 3, 4, 5].map(n => `<button type="button" role="radio" aria-checked="false" data-rvo="${n}" aria-label="${n} из 5, ${RV_WORD[n]}">${icon('star')}</button>`).join('')}</div>
      <b class="rvg-word" id="rvoWord">Нажмите на звезду</b>
      <label class="rvo-date"><span>Дата приёма</span><input type="date" id="rvoDate"></label>
      <textarea id="rvoText" maxlength="3000" rows="4" placeholder="Расскажите, как прошёл приём"></textarea>
      <small class="rvg-count" id="rvoCount">Минимум 10 символов</small>
      <div class="rvo-docs">
        <b>Подтверждение приёма</b>
        <small>Консультативный лист, заключение, чек или направление: фото или PDF, до 5 файлов. Документы увидит только HealKap при проверке, публично они не показываются.</small>
        <div id="rvoFiles"></div>
        <label class="rvo-add"><input type="file" id="rvoFile" accept="image/jpeg,image/png,image/webp,application/pdf" multiple hidden>${icon('plus')}<span>Прикрепить документ</span></label>
      </div>
      <p class="rvg-note">Отзыв появится после проверки документов. Удалить отправленный отзыв нельзя.</p>
      </div>
      <div class="sh-foot"><button class="au-cta rvg-send" id="rvoSend" type="button" disabled>Отправить на проверку</button></div>
    </div>`;
  (document.getElementById('phone') || document.body).appendChild(off);
  let offTo = null, offStars = 0, offFiles = [], offBusy = false;
  const offValid = () => offStars > 0 && $('rvoText').value.trim().length >= 10 && offFiles.length > 0 && !!$('rvoDate').value && $('rvoDate').value <= today();
  const offSync = () => {
    off.querySelectorAll('[data-rvo]').forEach(b => { const on = +b.dataset.rvo <= offStars; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(+b.dataset.rvo === offStars)); });
    $('rvoWord').textContent = offStars ? RV_WORD[offStars] : 'Нажмите на звезду';
    const n = $('rvoText').value.trim().length;
    $('rvoCount').textContent = n >= 10 ? `${n} / 3000` : `Минимум 10 символов · ещё ${10 - n}`;
    $('rvoCount').classList.toggle('ok', n >= 10);
    $('rvoFiles').innerHTML = offFiles.map((f, i) => `<div class="rvo-file"><span class="rvo-ic">${/pdf$/i.test(f.type) ? 'PDF' : 'IMG'}</span><span class="rvo-fn">${safe(f.name)}</span><small>${f.size < 1048576 ? Math.max(1, Math.round(f.size / 1024)) + " КБ" : (f.size / 1048576).toFixed(1) + " МБ"}</small><button type="button" data-rvo-rm="${i}" aria-label="Убрать">×</button></div>`).join('');
    $('rvoFile').closest('label').hidden = offFiles.length >= 5;
    $('rvoSend').disabled = !offValid() || offBusy;
    $('rvoSend').textContent = offBusy ? 'Отправляем…' : 'Отправить на проверку';
  };
  const offClose = () => { off.hidden = true; offTo = null; document.documentElement.classList.remove('rvg-on'); };
  window.hkOfflineReview = {
    // Можно ли оставить отзыв: вошёл, это врач или медцентр и это не своя страница.
    can(d) {
      if (!d || !d.uid || d.demo || (d.org && !isCenter(d)) || !signedIn()) return false;
      try { const a = JSON.parse(localStorage.getItem('hk_accts') || '{}')[JSON.parse(localStorage.getItem('hk_session'))]; return !a || a.uid !== d.uid; } catch { return true; }
    },
    open(d) {
      if (!this.can(d)) { toast('Войдите в аккаунт, чтобы оставить отзыв'); return; }
      offTo = d; offStars = 0; offFiles = []; offBusy = false; $('rvoText').value = '';
      $('rvoDate').max = today(); $('rvoDate').min = new Date(Date.now() - 3 * 365 * 864e5).toISOString().slice(0, 10); $('rvoDate').value = '';
      $('rvoAva').innerHTML = typeof avaHTML === 'function' ? avaHTML(d) : `<i>${safe((d.full || d.name || '?')[0])}</i>`;
      $('rvoT').textContent = d.org ? 'Отзыв о визите в медцентр' : 'Отзыв о приёме у врача';
      $("rvoSub").innerHTML = `<b>${d.org ? d.full : d.short}</b><span>Приём был вне HealKap</span>`;
      offSync(); off.hidden = false; document.documentElement.classList.add('rvg-on');
    },
  };
  off.addEventListener('click', e => {
    if (e.target === off || e.target.closest('#rvoX')) { if (!offBusy) offClose(); return; }
    const s = e.target.closest('[data-rvo]'); if (s) { offStars = +s.dataset.rvo; offSync(); window.hkHaptic && window.hkHaptic('select'); return; }
    const rm = e.target.closest('[data-rvo-rm]'); if (rm && !offBusy) { offFiles.splice(+rm.dataset.rvoRm, 1); offSync(); }
  });
  $('rvoText').addEventListener('input', offSync);
  $('rvoDate').addEventListener('input', offSync);
  $('rvoFile').addEventListener('change', e => {
    for (const f of e.target.files) {
      if (offFiles.length >= 5) break;
      if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(f.type)) { toast('Подходят фото (JPG, PNG) или PDF'); continue; }
      if (f.size > 10 * 1048576) { toast('Файл больше 10 МБ'); continue; }
      offFiles.push(f);
    }
    e.target.value = ''; offSync();
  });
  $('rvoSend').addEventListener('click', async () => {
    if (!offTo || !offValid() || offBusy) return;
    offBusy = true; offSync();
    try {
      const docIds = [];
      for (const f of offFiles) {
        const r = await fetch('/api/app/reviews/docs?name=' + encodeURIComponent(f.name), { method: 'POST', credentials: 'same-origin', headers: { 'x-hk-csrf': '1', 'content-type': 'application/octet-stream' }, body: f });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw Object.assign(new Error(), { code: j.error || r.status, file: f.name });
        docIds.push(j.id);
      }
      const r = await window.hkJson('POST', '/app/reviews', { profileId: offTo.uid, visitDate: $('rvoDate').value, rating: offStars, body: $('rvoText').value.trim(), docIds });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(), { code: j.error || r.status });
      window.hkHaptic && window.hkHaptic('success'); toast('Спасибо! Отзыв и документы отправлены на проверку');
      offBusy = false; offClose(); return;
    } catch (err) {
      window.hkHaptic && window.hkHaptic('error');
      toast({ bad_doc: `Файл «${err.file || ''}» не подходит: нужен JPG, PNG или PDF`, already_reviewed: 'Вы уже оставили отзыв об этом приёме. Он на проверке или опубликован', bad_visit_date: 'Проверьте дату приёма', too_many_docs: 'Слишком много файлов. Попробуйте завтра', 429: 'Слишком часто. Попробуйте через минуту' }[err.code] || 'Не удалось отправить. Попробуйте ещё раз');
    }
    offBusy = false; offSync();
  });

  // Проверяем при входе, при возвращении в приложение и время от времени при переходах между экранами.
  window.addEventListener('hk-role', () => rvCheck());
  document.addEventListener('visibilitychange', () => { if (!document.hidden) rvCheck(); });
  window.addEventListener('screen', () => { if (Date.now() - rvLast > 60000) rvCheck(); });
  setTimeout(() => rvCheck(), 1500);

  renderHead();
})();
