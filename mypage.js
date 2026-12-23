/* «Моя страница» врача или медцентра.
   Описание, стаж, адрес, телефон, график, языки, услуги и цены человек заполняет сам — изменения проверяет модератор,
   до одобрения пациенты видят прежнее. Место работы: врач указывает медцентр (или медцентр приглашает врача),
   вторая сторона подтверждает, затем проверяет модератор. */
(() => {
  const $ = id => document.getElementById(id);
  const E = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toastMsg = t => (typeof toast === 'function' ? toast(t) : null);
  const tap = k => window.hkHaptic && window.hkHaptic(k);
  const isPro = () => window.HK_ROLE === 'doctor' || window.HK_ROLE === 'clinic';
  const api = async (method, url, body) => {
    const r = method === 'GET' ? await fetch('/api' + url, { credentials: 'same-origin' }) : await window.hkJson(method, url, body || {});
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'http'), { code: j.error, status: r.status });
    return j;
  };
  const form = $('mpForm');
  let PAGE = null, SVC = [], WORK = null, searchT = 0;

  /* ---------- услуги и цены: разделы, в каждом — услуги с ценой ---------- */
  function drawSvc() {
    $('mpSvc').innerHTML = SVC.map((c, ci) => `
      <div class="pi frost mp-cat" data-cat="${ci}">
        <div class="mp-cat-h"><input class="mp-cat-t" data-f="title" value="${E(c.title)}" maxlength="120" placeholder="Раздел, например «Консультации»" aria-label="Название раздела">
          <button type="button" class="mp-x" data-rm-cat="${ci}" aria-label="Убрать раздел">×</button></div>
        ${c.items.map((it, ii) => `<div class="mp-item" data-item="${ii}">
          <input data-f="name" value="${E(it.name)}" maxlength="160" placeholder="Услуга" aria-label="Название услуги">
          <input data-f="price" value="${it.price == null ? '' : it.price}" type="number" inputmode="numeric" min="0" placeholder="Цена" aria-label="Цена">
          <button type="button" class="mp-x" data-rm-item="${ii}" aria-label="Убрать услугу">×</button></div>`).join('')}
        <button type="button" class="mp-add" data-add-item="${ci}"><svg><use href="#i-plus"/></svg>Добавить услугу</button>
      </div>`).join('') + `<button type="button" class="mp-add mp-add-cat" data-add-cat><svg><use href="#i-plus"/></svg>${SVC.length ? 'Добавить раздел' : 'Добавить услуги и цены'}</button>`;
  }
  $('mpSvc').addEventListener('input', e => {
    const cat = e.target.closest('[data-cat]'); if (!cat) return;
    const c = SVC[+cat.dataset.cat], item = e.target.closest('[data-item]'), f = e.target.dataset.f;
    if (!item && f === 'title') c.title = e.target.value;
    else if (item) { const it = c.items[+item.dataset.item]; if (f === 'price') it.price = e.target.value === '' ? null : Math.max(0, Math.round(+e.target.value)); else it.name = e.target.value; }
  });
  $('mpSvc').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const cat = b.closest('[data-cat]'), c = cat && SVC[+cat.dataset.cat];
    if (b.hasAttribute('data-add-cat')) SVC.push({ title: '', items: [{ name: '', price: null }] });
    else if (b.dataset.addItem != null) c.items.push({ name: '', price: null });
    else if (b.dataset.rmCat != null) SVC.splice(+b.dataset.rmCat, 1);
    else if (b.dataset.rmItem != null) { c.items.splice(+b.dataset.rmItem, 1); if (!c.items.length) SVC.splice(+cat.dataset.cat, 1); }
    else return;
    tap('light'); drawSvc();
  });

  /* ---------- форма страницы ---------- */
  function fill(p) {
    form.elements.bio.value = p.bio || '';
    form.elements.experienceYears.value = p.experienceYears ?? '';
    form.elements.address.value = p.address || '';
    form.elements.publicPhone.value = p.publicPhone || '';
    form.elements.hours.value = p.hours || '';
    form.elements.languages.value = (p.languages || []).join(', ');
    SVC = JSON.parse(JSON.stringify(p.services || [])).map(c => ({ title: c.title, items: c.items.map(i => ({ name: i.name, note: i.note || '', price: i.price ?? null })) }));
    drawSvc();
  }
  function collect() {
    const v = k => form.elements[k].value.trim(), exp = v('experienceYears');
    const page = { bio: v('bio'), address: v('address'), hours: v('hours'),
      languages: [...new Set(v('languages').split(',').map(x => x.trim()).filter(Boolean))].slice(0, 10),
      services: SVC.map(c => ({ title: c.title.trim(), items: c.items.filter(i => i.name.trim()).map(i => ({ name: i.name.trim(), note: i.note || '', price: i.price ?? null })) })).filter(c => c.title && c.items.length) };
    if (window.HK_ROLE === 'clinic') page.publicPhone = v('publicPhone');
    if (window.HK_ROLE === 'doctor') page.experienceYears = exp === '' ? null : Math.min(80, Math.max(0, Math.round(+exp)));
    return page;
  }
  function note(pending) {
    const n = $('mpNote'); n.hidden = false;
    n.className = 'pi-note' + (pending ? ' wait' : '');
    const L = { bio: 'Описание', experienceYears: 'Стаж', address: 'Адрес', publicPhone: 'Телефон', hours: 'График', languages: 'Языки', services: 'Услуги и цены' };
    n.innerHTML = pending
      ? `<div class="pn-head"><span class="pn-ico"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></span><span class="pn-t"><b>Изменения на проверке</b><small>${E(Object.keys(pending).map(k => L[k] || k).join(', '))}. Пока модератор проверяет, пациенты видят прежнее.</small></span></div>`
      : `<div class="pn-head"><span class="pn-ico"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 11v5M12 8h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span><span class="pn-t"><b>Эту страницу видят пациенты</b><small>Изменения появятся после проверки модератором HealKap.</small></span></div>`;
  }
  async function load() {
    if (!isPro()) return;
    const clinic = window.HK_ROLE === 'clinic';
    document.querySelectorAll('#screen-mypage .mp-doc').forEach(el => { el.hidden = clinic; });
    // Номер для связи на странице есть только у медцентра: у врача всё общение внутри платформы.
    document.querySelectorAll('#screen-mypage .mp-clinic').forEach(el => { el.hidden = !clinic; });
    $('mpBioL').textContent = clinic ? 'О медцентре' : 'О себе';
    form.elements.bio.placeholder = clinic ? 'Расскажите о медцентре: направления, оборудование, врачи' : 'Расскажите пациентам о себе: опыт, подход, чем помогаете';
    $('mpWorkH').textContent = clinic ? 'Врачи медцентра' : 'Место работы';
    try { const r = await api('GET', '/app/me/page'); PAGE = r; fill({ ...r.page, ...(r.pending || {}) }); note(r.pending); } catch { toastMsg('Не удалось загрузить страницу'); }
    loadWork();
  }
  $('mpSave').addEventListener('click', async () => {
    const b = $('mpSave'); if (b.disabled) return;
    const page = collect();
    if (page.services.some(c => c.items.some(i => i.name.length > 160))) return toastMsg('Слишком длинное название услуги');
    b.disabled = true;
    try {
      await api('POST', '/app/me/profile-change', { page });
      tap('success'); toastMsg('Изменения отправлены на проверку модератору'); load();
    } catch (e) {
      toastMsg(e.code === 'nothing_to_change' ? 'Вы ничего не изменили' : e.status === 429 ? 'Слишком часто. Попробуйте позже' : e.status === 400 ? 'Проверьте поля: некоторые заполнены неверно' : 'Не удалось отправить');
    } finally { b.disabled = false; }
  });

  /* ---------- место работы / врачи медцентра ---------- */
  const ava = p => p.avatar ? `<img src="${E(p.avatar)}" alt="">` : `<i>${E((p.name || '?').trim()[0] || '?')}</i>`;
  const ST = { awaiting: ['Ждёт ответа', 'wait'], moderation: ['На проверке HealKap', 'wait'], declined: ['Отклонено', 'off'], rejected: ['Не подтверждено модератором', 'off'] };
  function drawWork() {
    const w = WORK; if (!w) return;
    const clinic = w.role === 'clinic', peerWord = clinic ? 'врача' : 'медцентр';
    const incoming = w.links.filter(l => !l.mine && l.status === 'awaiting'), other = w.links.filter(l => !(l.status === 'awaiting' && !l.mine));
    const row = (p, right, sub, cls = '') => `<div class="mp-peer${cls}"><span class="mp-ava">${ava(p)}</span><span class="mp-pt"><b>${E(p.name)}</b><small>${sub}</small></span>${right}</div>`;
    $('mpWork').innerHTML =
      (incoming.length ? `<div class="pi frost mp-grp"><p class="mp-cap">${clinic ? 'Врачи указали ваш медцентр местом работы' : 'Вас приглашают в медцентр'}</p>${incoming.map(l => row(l.peer,
        `<span class="mp-acts"><button type="button" class="mp-btn ok" data-wk-acc="${l.id}">Принять</button><button type="button" class="mp-btn" data-wk-dec="${l.id}">Отклонить</button></span>`, E(l.peer.city || ''), ' inc')).join('')}</div>` : '') +
      (w.current.length || other.length ? `<div class="pi frost mp-grp">${w.current.length ? w.current.map(p => row(p, `<button type="button" class="mp-btn" data-wk-rm="${p.id}" data-name="${E(p.name)}">Убрать</button>`, E(p.city || ''))).join('')
        : ''}
        ${other.map(l => row(l.peer, l.mine && ['awaiting', 'moderation'].includes(l.status) ? `<button type="button" class="mp-btn" data-wk-cancel="${l.id}">Отозвать</button>` : '',
          `<em class="mp-st ${ST[l.status][1]}">${ST[l.status][0]}</em>${l.note ? ' · ' + E(l.note) : ''}`)).join('')}
      </div>` : '') +
      `<div class="pi frost mp-grp mp-find">
        <label class="pi-row"><span>${clinic ? 'Пригласить врача' : 'Указать медцентр'}</span><input id="mpFind" type="search" maxlength="80" placeholder="Название, имя или ник ${peerWord === 'врача' ? 'врача' : 'медцентра'}" autocomplete="off"></label>
        <div id="mpFound"></div>
      </div>`;
  }
  async function loadWork() {
    try { WORK = await api('GET', '/app/workplaces'); drawWork(); } catch { $('mpWork').innerHTML = ''; }
  }
  $('mpWork').addEventListener('input', e => {
    if (e.target.id !== 'mpFind') return;
    clearTimeout(searchT); const q = e.target.value.trim();
    searchT = setTimeout(async () => {
      if (q.length < 2) { $('mpFound').innerHTML = ''; return; }
      let items = []; try { items = (await api('GET', '/app/workplaces/search?q=' + encodeURIComponent(q))).items; } catch { }
      const busy = new Map(WORK.links.filter(l => ['awaiting', 'moderation'].includes(l.status)).map(l => [l.peer.id, l.status === 'moderation' ? 'На проверке' : l.mine ? 'Запрос отправлен' : 'Ждёт вашего ответа']));
      WORK.current.forEach(p => busy.set(p.id, WORK.role === 'clinic' ? 'Уже в вашем медцентре' : 'Уже место работы'));
      $('mpFound').innerHTML = items.length ? items.map(p => `<div class="mp-peer"><span class="mp-ava">${ava(p)}</span><span class="mp-pt"><b>${E(p.name)}</b><small>${E([p.specialty, p.city].filter(Boolean).join(' · '))}</small></span>
        ${busy.has(p.id) ? `<em class="mp-st wait">${busy.get(p.id)}</em>` : `<button type="button" class="mp-btn ok" data-wk-add="${p.id}">${WORK.role === 'clinic' ? 'Пригласить' : 'Выбрать'}</button>`}</div>`).join('')
        : '<p class="mp-empty">Никого не нашли</p>';
    }, 300);
  });
  $('mpWork').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    const run = async (fn, ok) => { b.disabled = true; try { await fn(); tap('success'); toastMsg(ok); } catch (err) { toastMsg({ already_requested: 'Предложение уже отправлено', already_linked: 'Вы уже связаны', bad_state: 'Уже неактуально' }[err.code] || 'Не получилось. Попробуйте ещё раз'); } loadWork(); };
    if (b.dataset.wkAdd) run(() => api('POST', '/app/workplaces', { peerId: b.dataset.wkAdd }), WORK.role === 'clinic' ? 'Приглашение отправлено врачу' : 'Запрос отправлен медцентру');
    else if (b.dataset.wkAcc) run(() => api('POST', `/app/workplaces/${b.dataset.wkAcc}/accept`), 'Принято. Осталась проверка модератором');
    else if (b.dataset.wkDec) run(() => api('POST', `/app/workplaces/${b.dataset.wkDec}/decline`), 'Отклонено');
    else if (b.dataset.wkCancel) run(() => api('POST', `/app/workplaces/${b.dataset.wkCancel}/cancel`), 'Отозвано');
    else if (b.dataset.wkRm) {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Точно убрать?'; b.classList.add('danger'); tap('warning'); return; }
      run(() => api('POST', '/app/workplaces/remove', { peerId: b.dataset.wkRm }), 'Связь убрана');
    }
  });

  window.addEventListener('screen', e => { if (e.detail === 'mypage') load(); });
})();
