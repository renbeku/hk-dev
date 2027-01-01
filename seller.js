/* HealMarket для медцентра: «Мои товары» (добавить, изменить, снять с продажи, удалить) и «Заказы покупателей».
   Врачи не продают: «Мои товары» у них нет, «Заказы покупателей» видны, только если остались прежние заказы.
   Правила те же, что на сервере: публикация — на тарифах Light и Pro в пределах лимита, каждый новый товар и каждое
   изменение проверяет HealKap; пока изменения на проверке, покупатели видят прежнюю версию товара. */
(() => {
  const $ = id => document.getElementById(id);
  if (!$('mpBody')) return;
  const H = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const say = t => (window.toast ? window.toast(t) : alert(t));
  const hap = k => { try { window.hkHaptic && window.hkHaptic(k); } catch (_) {} };
  const isPro = () => window.HK_ROLE === 'doctor' || window.HK_ROLE === 'clinic', sells = () => window.HK_ROLE === 'clinic';
  const api = async (method, url, data, raw) => {
    const r = await fetch('/api' + url, { method, credentials: 'same-origin',
      headers: { 'x-hk-csrf': '1', ...(raw ? { 'content-type': 'application/octet-stream' } : data ? { 'content-type': 'application/json' } : {}) },
      body: raw || (data ? JSON.stringify(data) : undefined) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'http_' + r.status), { code: j.error, status: r.status, data: j });
    return j;
  };
  const ERR = {
    not_pro: 'Публиковать товары могут только медцентры', account_inactive: 'Аккаунт заблокирован, публикация недоступна',
    not_in_plan: 'Публикация товаров не входит в ваш тариф', items_limit: 'Достигнут лимит товаров вашего тарифа',
    pharmacy_checkup: 'Аптеки не публикуют чекапы', checkup_category: 'Выберите тип «Чекап» или другую категорию',
    contacts_not_allowed: 'Уберите телефоны, ссылки и мессенджеры: покупатели пишут вам в чат HealKap', bad_old_price: '«Старая цена» должна быть больше цены',
    bad_photos: 'Фото не загрузились, добавьте их заново', bad_media: 'Это не фото (подойдут JPG, PNG, WebP до 2 МБ)', no_ship_option: 'Выберите доставку или самовывоз',
    too_many_photos: 'Слишком много фото без товара, попробуйте позже', bad_transition: 'Статус заказа уже изменился', reason_required: 'Укажите причину', bad_price: 'Укажите цену числом', currency_changed: 'Валюта изменилась. Откройте форму ещё раз',
  };
  const errText = e => ERR[e.code] || (e.status === 413 ? 'Фото слишком большое' : e.status === 400 ? 'Проверьте поля формы' : 'Нет связи с сервером');
  const rubF = (n, cur) => rub(n, cur);
  const ico = (id, cls = '') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;
  const ownImg = id => '/api/app/market/photo/' + id;

  /* ================= Мои товары ================= */
  let MY = null, seq = 0;
  async function loadMy() {
    if (!isPro()) return retry.good();
    const my = ++seq;   // ответ, запрошенный до смены подписки, не должен вернуть прежние права
    try { const r = await api('GET', '/app/market/my'); if (my !== seq) return; MY = r; retry.good(); } catch (e) { if (my !== seq) return; if (e.status !== 403) retry.bad(); $('mpBody').innerHTML = `<div class="empty glass"><b>Не удалось загрузить товары</b><small>${errText(e)}</small></div>`; return; }
    renderMy(); count();
  }
  const retry = window.hkRetry(loadMy);
  const ST = p => {
    if (p.policyBlocked) return ['Не виден покупателям','off','Тип товара запрещён правилами HealMarket'];
    if (!MY.can) return ['Не виден покупателям', 'off', 'Публикация недоступна на вашем тарифе. Товар сохранён и вернётся в витрину, когда она снова станет доступна.'];
    if (p.status === 'pending') return ['На проверке', 'wait', 'HealKap проверит товар. О решении придёт уведомление.'];
    if (p.status === 'rejected') return ['Не прошёл проверку', 'off', p.note ? 'Причина: ' + p.note + '. Исправьте товар, и он снова уйдёт на проверку.' : ''];
    if (p.status === 'blocked') return ['Снят HealKap', 'off', p.note ? 'Причина: ' + p.note + '. Исправьте товар, и он снова уйдёт на проверку.' : ''];
    if (p.hidden) return ['Снят с продажи', 'off', 'Покупатели его не видят. Верните в продажу, когда будете готовы.'];
    if (p.overLimit) return ['Сверх лимита тарифа', 'off', `Лимит витрины на вашем тарифе: ${MY.limit}. Этот товар не виден.`];
    if (p.draft) return ['В продаже · изменения на проверке', 'wait', 'Покупатели видят прежнюю версию, пока HealKap не одобрит изменения.'];
    if (p.note) return ['В продаже', 'done', 'Изменения отклонены: ' + p.note];
    return ['В продаже', 'done', ''];
  };
  let delArm = null;
  function renderMy() {
    const m = MY, left = m.limit - m.used;
    const head = m.can
      ? `<div class="mp-head glass"><div><b>${m.used} из ${m.limit}</b><small>товаров по вашему тарифу</small></div>
          <button class="appt-btn glass blue" data-mp="add"${left > 0 ? '' : ' disabled'}>${left > 0 ? 'Добавить товар' : 'Лимит исчерпан'}</button></div>`
      : `<div class="mp-head glass off"><div><b>Публикация недоступна</b><small>${m.reason === 'account_inactive' ? 'Аккаунт заблокирован.' : m.reason === 'not_pro' ? ERR.not_pro : 'Товары и чекапы публикуют медцентры, если это входит в их тариф. Тариф подключает HealKap.'}</small></div></div>`;
    const rules = `<details class="mp-rules glass"><summary>${ico('shield')} Правила публикации</summary><ol>${m.rules.map(r => `<li>${H(r)}</li>`).join('')}</ol></details>`;
    const list = m.products.map(p => {
      const [st, cls, sub] = ST(p), ph = (p.draft && p.draft.photos && p.draft.photos[0]) || p.photos[0];
      const title = p.draft ? p.draft.title : p.title, price = p.draft ? p.draft.price : p.price, cur = (p.draft && p.draft.currency) || p.currency;
      return `<article class="review mp-item frost" data-mp-id="${p.id}">
        <div class="mp-row">${ph ? `<img src="${ownImg(ph)}" alt="">` : `<span class="ord-ph">${ico('bag')}</span>`}
          <div><b>${H(title)}</b><small>${p.kind === 'checkup' ? 'Чекап' : H(p.category)} · ${rubF(price, cur)}</small><span class="appt-st ${cls}">${st}</span></div></div>
        ${sub ? `<p class="mp-sub">${H(sub)}</p>` : ''}${m.can && cur !== m.currency ? '<p class="mp-sub">Укажите цену в новой валюте</p>' : ''}
        <div class="appt-acts">
          ${m.can ? `<button class="appt-btn glass" data-mp="edit">Изменить</button>` : ''}
          ${p.draft ? `<button class="appt-btn glass" data-mp="undraft">Отменить изменения</button>` : ''}
          ${m.can && p.status === 'published' ? `<button class="appt-btn glass" data-mp="hide">${p.hidden ? 'Вернуть в продажу' : 'Снять с продажи'}</button>` : ''}
          <button class="appt-btn glass danger" data-mp="del">${delArm === p.id ? (p.openOrders ? 'Удалить? Заказы сохранятся' : 'Точно удалить?') : 'Удалить'}</button>
        </div></article>`;
    }).join('');
    $('mpBody').innerHTML = m.reason === 'not_pro' ? head : head + rules + (list || `<div class="empty glass"><b>Товаров пока нет</b><small>${m.can ? 'Добавьте первый товар или чекап. После проверки он появится в HealMarket' : 'Здесь будут ваши товары'}</small></div>`);
    $('mpAdd').hidden = !m.can || left <= 0;
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-mp]'); if (!b || !e.target.closest('#screen-myproducts')) return;
    const act = b.dataset.mp, card = b.closest('[data-mp-id]'), p = card && MY.products.find(x => x.id === card.dataset.mpId);
    if (act !== 'del') delArm = null;
    try {
      if (act === 'add') return openForm(null);
      if (act === 'edit') return openForm(p);
      if (act === 'hide') { await api('POST', `/app/market/products/${p.id}/hide`, { hidden: !p.hidden }); say(p.hidden ? 'Товар снова в продаже' : 'Товар снят с продажи'); }
      if (act === 'undraft') { await api('POST', `/app/market/products/${p.id}/draft/cancel`); say('Изменения отменены'); }
      if (act === 'del') {
        if (delArm !== p.id) { delArm = p.id; return renderMy(); }
        delArm = null; await api('POST', `/app/market/products/${p.id}/delete`); hap('medium'); say('Товар удалён');
      }
    } catch (err) { say(errText(err)); }
    loadMy(); window.hkLoadMarket && hkLoadMarket(true);
  });
  $('mpAdd').addEventListener('click', () => openForm(null));

  /* ---------- форма товара ---------- */
  let F = null;   // состояние формы
  const blank = () => ({ id: null, kind: 'product', title: '', category: '', price: '', oldPrice: '', descr: '', specs: [['', '']], inStock: true, delivery: true, pickup: true, photos: [], published: false });
  // Цена товара в прежней валюте в поле не подставляется: её нужно указать заново в валюте платформы.
  const priceOf = (d, cur) => { const s = n => (n == null ? '' : String(n).replace('.', ',')); return cur === MY.currency ? { price: s(d.price), oldPrice: s(d.old_price ?? d.oldPrice) } : { price: '', oldPrice: '', was: rubF(d.price, cur) }; };
  function openForm(p) {
    if (!MY || !MY.can) return say(ERR.not_in_plan);
    const d = p ? (p.draft || p) : null;
    F = p ? { id: p.id, kind: d.kind, title: d.title, category: d.category, ...priceOf(d, d.currency || p.currency), descr: d.descr || '',
      specs: (d.specs && d.specs.length ? d.specs : [['', '']]).map(x => [...x]), inStock: d.in_stock ?? d.inStock, delivery: d.delivery, pickup: d.pickup,
      photos: [...(d.photos || [])], published: p.status === 'published' } : blank();
    if (MY.canCheckups === false && F.kind === 'checkup') { F.kind = 'product'; F.category = ''; }
    window.openSheet(p ? 'Изменить товар' : 'Новый товар', formHTML(), 'pform');
    $('sheet').classList.add('tall');
  }
  const tg = (k, on, label, sub) => `<button type="button" class="st-row mf-tg" data-mf-tg="${k}"><div><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</div><i class="switch${on ? ' on' : ''}"></i></button>`;
  function formHTML() {
    const ch = F.kind === 'checkup';
    return `<form class="mf" id="mfForm" autocomplete="off" novalidate>
      ${F.published ? '<p class="mf-note">Изменения увидят покупатели после проверки HealKap. До этого в витрине остаётся текущая версия.</p>' : '<p class="mf-note">После отправки товар проверит HealKap. О решении придёт уведомление.</p>'}
      <div class="ct-seg mf-kind"><button type="button" class="${ch ? '' : 'on'}" data-mf-kind="product">Товар</button>${MY.canCheckups !== false ? `<button type="button" class="${ch ? 'on' : ''}" data-mf-kind="checkup">Чекап</button>` : ''}</div>
      <h4 class="st-h">Фото <small>до 6, первое станет обложкой</small></h4>
      <div class="mf-photos" id="mfPhotos">${photosHTML()}</div>
      <h4 class="st-h">Название</h4>
      <input class="mf-in" id="mfTitle" maxlength="120" placeholder="${ch ? 'Например, Чекап «Здоровое сердце»' : 'Например, Ирригатор для полости рта'}" value="${H(F.title)}">
      ${ch ? '' : `<h4 class="st-h">Категория</h4><select class="mf-in" id="mfCat"><option value="">Выберите категорию</option>${MY.categories.filter(c => c !== 'Чекапы').map(c => `<option${F.category === c ? ' selected' : ''}>${H(c)}</option>`).join('')}</select>`}
      <div class="mf-2">
        <label><h4 class="st-h">Цена, ${CUR[MY.currency]}</h4><input class="mf-in" id="mfPrice" inputmode="decimal" maxlength="12" placeholder="0" value="${H(F.price)}"></label>
        <label><h4 class="st-h">Старая цена</h4><input class="mf-in" id="mfOld" inputmode="decimal" maxlength="12" placeholder="необязательно" value="${H(F.oldPrice)}"></label>
      </div>${F.was ? `<p class="mf-note">Сейчас ${F.was}. Укажите цену в новой валюте</p>` : ''}
      <h4 class="st-h">Описание</h4>
      <textarea class="mf-in" id="mfDescr" maxlength="3000" rows="5" placeholder="${ch ? 'Что входит в обследование, как подготовиться, сколько длится' : 'Для чего, как пользоваться, состав'}">${H(F.descr)}</textarea>
      <h4 class="st-h">Характеристики</h4>
      <div id="mfSpecs">${specsHTML()}</div>
      <button type="button" class="st-eye" data-mf-spec-add="1">+ Добавить характеристику</button>
      <h4 class="st-h">Наличие и получение</h4>
      <div class="st-list">${tg('inStock', F.inStock, ch ? 'Можно записаться' : 'В наличии', ch ? '' : 'Без наличия товар виден, но заказать его нельзя')}
        ${ch ? '<div class="st-row"><div><b>Проходится у вас</b><small>Время покупатель согласует с вами в чате</small></div></div>'
          : tg('delivery', F.delivery, 'Доставка', 'Стоимость сообщаете покупателю в чате') + tg('pickup', F.pickup, 'Самовывоз', 'Покупатель забирает у вас')}</div>
      <p class="st-err" id="mfErr"></p>
      <button class="st-btn st-blue" type="submit" id="mfSave">${F.published ? 'Отправить изменения на проверку' : 'Отправить на проверку'}</button>
      <details class="mp-rules"><summary>${ico('shield')} Правила публикации</summary><ol>${MY.rules.map(r => `<li>${H(r)}</li>`).join('')}</ol></details>
    </form>`;
  }
  const photosHTML = () => F.photos.map((id, i) => `<span class="mf-ph${i ? '' : ' cover'}" data-mf-ph="${id}"><img src="${ownImg(id)}" alt="">${i ? '' : '<em>обложка</em>'}<button type="button" class="mf-x" data-mf-rm="${id}" aria-label="Убрать фото">×</button></span>`).join('')
    + (F.photos.length < 6 ? `<label class="mf-ph add${F.uploading ? ' busy' : ''}">${F.uploading ? '<i class="mf-spin"></i>' : ico('camera')}<input type="file" accept="image/jpeg,image/png,image/webp" multiple id="mfFile" hidden></label>` : '');
  const specsHTML = () => F.specs.map(([k, v], i) => `<div class="mf-spec"><input class="mf-in" data-mf-sk="${i}" maxlength="80" placeholder="Параметр" value="${H(k)}"><input class="mf-in" data-mf-sv="${i}" maxlength="80" placeholder="Значение" value="${H(v)}"><button type="button" class="mf-x" data-mf-spec-rm="${i}" aria-label="Убрать">×</button></div>`).join('');
  const formOpen = () => !!$('mfForm');
  const keepInputs = () => {
    if (!formOpen()) return;
    F.title = $('mfTitle').value; F.price = $('mfPrice').value; F.oldPrice = $('mfOld').value; F.descr = $('mfDescr').value;
    if ($('mfCat')) F.category = $('mfCat').value;
    document.querySelectorAll('[data-mf-sk]').forEach(el => { F.specs[+el.dataset.mfSk][0] = el.value; });
    document.querySelectorAll('[data-mf-sv]').forEach(el => { F.specs[+el.dataset.mfSv][1] = el.value; });
  };
  const rerender = () => { keepInputs(); const sc = $('shBody').scrollTop; $('shBody').innerHTML = formHTML(); $('shBody').scrollTop = sc; };
  document.addEventListener('change', async e => {
    if (e.target.id !== 'mfFile' || !F) return;
    keepInputs();
    const f0 = F, files = await hkCrop([...e.target.files].slice(0, 6 - F.photos.length), { size: 1200, bad: () => say('Это не похоже на фото. Подойдёт JPG, PNG или WebP') });
    if (e.target.isConnected) e.target.value = '';   // то же фото можно выбрать ещё раз
    if (!files.length || F !== f0) return;
    F.uploading = true; $('mfPhotos').innerHTML = photosHTML();
    for (const f of files) {
      try { const r = await api('POST', '/app/market/photos', null, f); F.photos.push(r.id); }
      catch (err) { say(errText(err)); }
      $('mfPhotos').innerHTML = photosHTML();
    }
    F.uploading = false; $('mfPhotos').innerHTML = photosHTML();
  });
  document.addEventListener('click', e => {
    if (!formOpen() || !e.target.closest('#mfForm')) return;
    const k = e.target.closest('[data-mf-kind]');
    if (k) { keepInputs(); F.kind = k.dataset.mfKind; rerender(); return; }
    const rm = e.target.closest('[data-mf-rm]');
    if (rm) { F.photos = F.photos.filter(x => x !== rm.dataset.mfRm); $('mfPhotos').innerHTML = photosHTML(); return; }
    const ph = e.target.closest('[data-mf-ph]');
    if (ph) { const id = ph.dataset.mfPh; F.photos = [id, ...F.photos.filter(x => x !== id)]; $('mfPhotos').innerHTML = photosHTML(); hap('select'); return; }
    if (e.target.closest('[data-mf-spec-add]')) { keepInputs(); if (F.specs.length < 12) F.specs.push(['', '']); $('mfSpecs').innerHTML = specsHTML(); return; }
    const sr = e.target.closest('[data-mf-spec-rm]');
    if (sr) { keepInputs(); F.specs.splice(+sr.dataset.mfSpecRm, 1); if (!F.specs.length) F.specs.push(['', '']); $('mfSpecs').innerHTML = specsHTML(); return; }
    const t = e.target.closest('[data-mf-tg]');
    if (t) { const key = t.dataset.mfTg; F[key] = !F[key]; t.querySelector('.switch').classList.toggle('on', F[key]); return; }
  });
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'mfForm') return;
    e.preventDefault(); keepInputs();
    const err = m => { $('mfErr').textContent = m; hap('error'); };
    const cents = MY.currency === 'USD' || MY.currency === 'EUR', NUM = cents ? /^\d{1,9}(\.\d{1,2})?$/ : /^\d{1,9}$/;   // сотые только у доллара и евро
    const num = v => String(v).replace(/\s/g, '').replace(',', '.');
    const ch = F.kind === 'checkup';
    if (!F.photos.length) return err('Добавьте хотя бы одно фото');
    if (F.uploading) return err('Дождитесь загрузки фото');
    if (F.title.trim().length < 3) return err('Название: от 3 символов');
    if (!ch && !F.category) return err('Выберите категорию');
    if (!NUM.test(num(F.price)) || !(+num(F.price) > 0)) return err('Укажите цену числом');
    if (num(F.oldPrice) && (!NUM.test(num(F.oldPrice)) || +num(F.oldPrice) <= +num(F.price))) return err('«Старая цена» должна быть больше цены');
    if (!ch && !F.delivery && !F.pickup) return err('Выберите доставку или самовывоз');
    const body = {
      kind: F.kind, title: F.title.trim(), category: ch ? 'Чекапы' : F.category, currency: MY.currency, price: +num(F.price), oldPrice: num(F.oldPrice) ? +num(F.oldPrice) : null,
      descr: F.descr.trim(), specs: F.specs.map(([a, b]) => [a.trim(), b.trim()]).filter(([a, b]) => a && b),
      inStock: F.inStock, delivery: ch ? false : F.delivery, pickup: ch ? true : F.pickup, photos: F.photos,
    };
    $('mfSave').disabled = true; $('mfErr').textContent = '';
    try {
      const r = F.id ? await api('PUT', `/app/market/products/${F.id}`, body) : await api('POST', '/app/market/products', body);
      hap('success'); $('shClose').click();
      say(r.draft ? 'Изменения отправлены на проверку' : 'Товар отправлен на проверку в HealKap');
      loadMy();
    } catch (x) { $('mfSave').disabled = false; err(errText(x)); }
  });

  /* ================= Заказы покупателей ================= */
  let SALES = [], slSeg = 'active', slCancel = null;
  const SL_ST = { new: ['Новый', 'wait'], accepted: ['Принят', 'ok'], sent: ['Отправлен', 'ok'], ready: ['Готов к получению', 'ok'], done: ['Выполнен', 'done'], cancelled: ['Отменён', 'off'] };
  async function loadSales() {
    if (!isPro()) { SALES = []; return; }
    try { SALES = (await api('GET', '/app/sales')).orders; } catch (e) { $('slBody').innerHTML = `<div class="empty glass"><b>Не удалось загрузить заказы</b><small>${errText(e)}</small></div>`; return; }
    renderSales(); count();
  }
  const when = s => { const d = new Date(s); return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }) + ', ' + d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }); };
  function renderSales() {
    const list = SALES.filter(o => (slSeg === 'active') === !['done', 'cancelled'].includes(o.status));
    $('slBody').innerHTML = list.map(o => {
      const [st, cls] = SL_ST[o.status], next = [];
      if (o.status === 'new') next.push(['accepted', 'Принять заказ', 'blue']);
      if (o.status === 'accepted') next.push(o.ship === 'delivery' ? ['sent', 'Отправлен', 'blue'] : ['ready', 'Готов к получению', 'blue']);
      if (o.status === 'sent' || o.status === 'ready') next.push(['done', 'Выполнен', 'blue']);
      const canCancel = !['done', 'cancelled'].includes(o.status);
      return `<article class="review ord frost" data-sl="${o.id}">
        <div class="ord-head"><span><b>Заказ HK-${o.no}</b><small>${when(o.createdAt)} · ${H(o.peer ? o.peer.name : 'Аккаунт удалён')}</small></span><span class="appt-st ${cls}">${st}</span></div>
        <div class="ord-det">
          ${o.items.map(x => `<p><span data-no-i18n>${H(x.title)}${x.qty > 1 ? ` × ${x.qty}` : ''}</span><b>${rubF(x.price * x.qty, o.currency)}</b></p>`).join('')}
          <p class="ord-total"><span>Итого</span><b>${rubF(o.total, o.currency)}</b></p>
          <p class="ord-meta">${ico('pinf')}<span>${o.ship === 'pickup' ? 'Самовывоз у вас' + (o.place && !o.place.only ? `<span class="ord-place">${H(o.place.name)}</span>` : '') : 'Доставка: ' + H(o.addr || '')}</span></p>
          <p class="ord-meta">${ico('docs')}<span>Оплата при получении</span></p>
          ${o.comment ? `<p class="ord-meta">${ico('chat')}<span>${H(o.comment)}</span></p>` : ''}
          ${o.status === 'cancelled' ? `<p class="ord-meta">${ico('end')}<span>${o.cancelledBy === 'buyer' ? 'Покупатель отменил заказ' : 'Вы отменили' + (o.cancelReason ? ': ' + H(o.cancelReason) : '')}</span></p>` : ''}
        </div>
        ${slCancel === o.id ? `<div class="sl-cancel"><input class="mf-in" id="slReason" maxlength="500" placeholder="Причина отмены, её увидит покупатель"><button class="appt-btn glass danger" data-sl-act="cancel-go">Отменить заказ</button></div>` : ''}
        <div class="appt-acts">
          ${next.map(([s, l, c]) => `<button class="appt-btn glass ${c}" data-sl-act="${s}">${l}</button>`).join('')}
          ${o.peer ? '<button class="appt-btn glass" data-sl-act="chat">Написать покупателю</button>' : ''}
          ${canCancel && slCancel !== o.id ? '<button class="appt-btn glass danger" data-sl-act="cancel">Отменить</button>' : ''}
        </div></article>`;
    }).join('') || `<div class="empty glass"><b>${slSeg === 'active' ? 'Активных заказов нет' : 'Завершённых заказов пока нет'}</b><small>Когда покупатель оформит заказ, придёт уведомление</small></div>`;
  }
  document.addEventListener('click', async e => {
    const sg = e.target.closest('[data-sl]');
    if (sg && sg.closest('#slSeg')) { slSeg = sg.dataset.sl; document.querySelectorAll('#slSeg .seg-btn').forEach(b => b.classList.toggle('on', b === sg)); slCancel = null; renderSales(); return; }
    const b = e.target.closest('[data-sl-act]'); if (!b) return;
    const o = SALES.find(x => x.id === b.closest('[data-sl]').dataset.sl), act = b.dataset.slAct; if (!o) return;
    if (act === 'chat') { window.hkChatWithUser && hkChatWithUser(o.peer.uid, o.peer.name, o.peer.avatar); return; }
    if (act === 'cancel') { slCancel = o.id; renderSales(); setTimeout(() => $('slReason') && $('slReason').focus(), 50); return; }
    try {
      if (act === 'cancel-go') {
        const reason = ($('slReason').value || '').trim();
        if (reason.length < 3) { say('Напишите причину отмены'); return; }
        await api('POST', `/app/sales/${o.id}/status`, { status: 'cancelled', reason }); slCancel = null; say('Заказ отменён, покупатель получит уведомление');
      } else { await api('POST', `/app/sales/${o.id}/status`, { status: act }); hap('success'); say('Покупатель получит уведомление'); }
    } catch (err) { say(errText(err)); }
    loadSales();
  });

  /* ---------- счётчики в «Настройках» и загрузка экранов ---------- */
  function count() {
    $('rowGoods').hidden = $('slGoods').hidden = !sells(); $('rowSales').hidden = !sells() && !SALES.length;
    if (MY) $('cntMyProd').textContent = MY.products.length ? `${MY.products.length} из ${MY.limit}` : (MY.can ? 'Добавить' : '');
    const n = SALES.filter(o => o.status === 'new').length;
    $('cntSales').textContent = n ? `${n}` : (SALES.length ? 'Нет новых' : '');
  }
  addEventListener('screen', e => {
    if (e.detail === 'myproducts') loadMy();
    if (e.detail === 'sales') loadSales();
    if (e.detail === 'settings' && isPro()) { if (sells()) loadMy(); loadSales(); }
  });
  addEventListener('hk-role', () => { MY = null; SALES = []; count(); if (sells()) loadMy(); if (isPro()) loadSales(); });
  addEventListener('hk-plan', () => { if (sells()) loadMy(); });
})();
