/* Посты врача и медцентра: экран «Мои посты» (написать, исправить, удалить) и вкладка «Посты» на странице автора.
   Правила те же, что на сервере: публиковать можно, если это позволяет подписка; каждый пост сначала проверяет модератор. */
(() => {
  const $ = id => document.getElementById(id);
  if (!$('ptBody')) return;
  const H = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const say = t => (window.toast ? window.toast(t) : alert(t));
  const hap = k => { try { window.hkHaptic && window.hkHaptic(k); } catch (_) {} };
  const isPro = () => window.HK_ROLE === 'doctor' || window.HK_ROLE === 'clinic';
  const api = async (method, url, data) => {
    const bin = data instanceof Blob;
    const r = await fetch('/api' + url, { method, credentials: 'same-origin',
      headers: { 'x-hk-csrf': '1', ...(data ? { 'content-type': bin ? 'application/octet-stream' : 'application/json' } : {}) }, body: bin ? data : data ? JSON.stringify(data) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'http_' + r.status), { code: j.error, status: r.status });
    return j;
  };
  const ERR = {
    not_in_plan: 'Посты в ленте не входят в вашу подписку', account_inactive: 'Аккаунт не активен, публикация недоступна', empty_post: 'Напишите текст или добавьте фото',
    bad_media: 'Это не фото (подойдут JPG, PNG, WebP до 2 МБ)', too_many_waiting: 'На проверке уже 5 постов. Дождитесь решения модератора', already_published: 'Пост уже опубликован, изменить его нельзя',
  };
  const errText = e => ERR[e.code] || (e.status === 413 ? 'Фото слишком большое' : e.status === 429 ? 'Слишком много попыток, попробуйте позже' : 'Нет связи с сервером');
  const ST = {
    pending: ['На проверке', 'wait', 'Модератор проверит пост. О решении придёт уведомление.'], published: ['В ленте', 'done', ''],
    rejected: ['Не прошёл проверку', 'off', 'Исправьте пост, и он снова уйдёт на проверку.'], blocked: ['Снят модератором', 'off', ''],
  };

  let MY = null, delArm = null, loadedAt = 0, seq = 0;
  // Плюс в ленте и строка «Мои посты» в настройках видны только тому, кто сейчас может публиковать (.post-only в стилях).
  const access = () => document.documentElement.classList.toggle('can-post', isPro() && !!(MY && MY.can));
  async function load() {
    const uid = window.HK_UID, my = ++seq;
    if (MY && MY.uid !== uid) { MY = null; $('ptBody').innerHTML = ''; }
    if (!isPro()) { retry.good(); return access(); }
    access(); loadedAt = Date.now();
    try { const r = await api('GET', '/app/posts/my'); if (my !== seq || window.HK_UID !== uid) return; MY = Object.assign(r, { uid }); access(); }
    catch (e) { if (my !== seq) return; if (e.status !== 403) retry.bad(); if (!MY) $('ptBody').innerHTML = `<div class="empty glass"><b>Не удалось загрузить посты</b><small>${errText(e)}</small></div>`; return; }
    retry.good(); render(); $('cntPosts').textContent = MY.items.length || (MY.can ? 'Написать' : '');
  }
  const retry = window.hkRetry(load);
  const src = (p, i) => (p.media.length ? '/api/app/hk/media/' + p.media[i] : '/api/app/posts/photo/' + p.photos[i]);
  const pics = p => p.media.length || p.photos.length;
  function render() {
    // Сюда без права на посты можно попасть из уведомления о прежнем посте: тогда вверху причина.
    const head = MY.can ? '' : `<div class="mp-head glass off"><div><b>Публикация недоступна</b><small>${ERR[MY.reason] || ''}</small></div></div>`;
    $('ptBody').innerHTML = head + (MY.items.map(p => {
      const [st, cls, sub] = ST[p.status], n = pics(p);
      return `<article class="review mp-item frost" data-pt-id="${p.id}">
        <div class="mp-row">${n ? `<img src="${src(p, 0)}" alt="">` : `<span class="ord-ph"><svg><use href="#i-docs"/></svg></span>`}
          <div><b class="pt-text" data-no-i18n>${H(p.body.slice(0, 160))}</b><small>${new Date(p.publishedAt || p.submittedAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}</small><span class="appt-st ${cls}">${st}</span></div></div>
        ${p.note ? `<p class="mp-sub"><span>Причина:</span> <span data-no-i18n>${H(p.note)}</span></p>` : ''}${sub ? `<p class="mp-sub">${sub}</p>` : ''}
        ${p.status === 'published' ? `<div class="post-meta"><span>${icon('heart')} ${p.likes}</span><span>${icon('comment')} ${p.comments}</span><span>${icon('eye')} ${p.views}</span></div>` : ''}
        <div class="appt-acts">${MY.can && (p.status === 'pending' || p.status === 'rejected') ? '<button class="appt-btn glass" data-pt="edit">Изменить</button>' : ''}
          <button class="appt-btn glass danger" data-pt="del">${delArm === p.id ? 'Точно удалить?' : 'Удалить'}</button></div></article>`;
    }).join('') || (MY.can ? '<div class="pt-none"><b>Постов пока нет</b><small>Расскажите пациентам о себе, акции или новости</small></div>' : ''));
    $('ptAdd').hidden = !MY.can;
  }

  let F = null;
  const photos = () => F.photos.map(id => `<span class="mf-ph"><img src="/api/app/posts/photo/${id}" alt=""><button type="button" class="mf-x" data-pt-rm="${id}" aria-label="Убрать фото">×</button></span>`).join('')
    + (F.photos.length < MY.maxPhotos ? `<label class="mf-ph add${F.busy ? ' busy' : ''}">${F.busy ? '<i class="mf-spin"></i>' : '<svg><use href="#i-camera"/></svg>'}<input type="file" accept="image/jpeg,image/png,image/webp" multiple id="ptFile" hidden></label>` : '');
  function openForm(p) {
    if (!MY || !MY.can) return say(ERR.not_in_plan);
    F = { id: p ? p.id : null, photos: p ? [...p.photos] : [], busy: false };
    window.openSheet(p ? 'Изменить' : 'Новый пост', `<form class="mf" id="ptForm" autocomplete="off" novalidate>
      <p class="mf-note">Пост появится в ленте после проверки модератором. Не публикуйте данные пациентов без их согласия.</p>
      <textarea class="mf-in" id="ptText" maxlength="2000" rows="8" placeholder="О чём хотите рассказать?">${p ? H(p.body) : ''}</textarea>
      <h4 class="st-h">Фото</h4><div class="mf-photos" id="ptPhotos">${photos()}</div>
      <p class="st-err" id="ptErr"></p><button class="st-btn st-blue" type="submit" id="ptSave">Отправить на проверку</button></form>`, 'pform');
    $('sheet').classList.add('tall');
  }
  // Фото уменьшаем на устройстве до 1600 точек: быстрее загрузка и меньше 2 МБ.
  const shrink = file => new Promise(res => {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); c.toBlob(b => res(b || file), 'image/jpeg', 0.86);
    };
    img.onerror = () => { URL.revokeObjectURL(url); res(file); };
    img.src = url;
  });
  document.addEventListener('change', async e => {
    if (e.target.id !== 'ptFile' || !F) return;
    const f0 = F, draw = () => { if (F === f0 && $('ptPhotos')) $('ptPhotos').innerHTML = photos(); }, files = [...e.target.files].slice(0, MY.maxPhotos - F.photos.length);
    f0.busy = true; $('ptErr').textContent = ''; draw();
    for (const f of files) { try { f0.photos.push((await api('POST', '/app/posts/photos', await shrink(f))).id); } catch (err) { say(errText(err)); } draw(); }
    f0.busy = false; draw();
  });
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'ptForm') return;
    e.preventDefault();
    const body = $('ptText').value.trim(), err = t => { $('ptErr').textContent = t; hap('error'); };
    if (F.busy) return err('Дождитесь загрузки фото');
    if (!body && !F.photos.length) return err(ERR.empty_post);
    $('ptSave').disabled = true; $('ptErr').textContent = '';
    try {
      await api(F.id ? 'PUT' : 'POST', '/app/posts' + (F.id ? '/' + F.id : ''), { body, photos: F.photos });
      hap('success'); $('shClose').click(); say('Пост отправлен на проверку'); load();
    } catch (x) { $('ptSave').disabled = false; err(errText(x)); }
  });
  for (const id of ['ptAdd', 'feedAdd']) $(id).addEventListener('click', () => openForm(null));
  document.addEventListener('click', async e => {
    const rm = e.target.closest('[data-pt-rm]');
    if (rm) { F.photos = F.photos.filter(x => x !== rm.dataset.ptRm); $('ptPhotos').innerHTML = photos(); return; }
    const by = e.target.closest('[data-post-by]');
    if (by) { const d = DOCS.find(x => x.uid === by.dataset.postBy); if (d) openProfile(d); return; }
    if (e.target.closest('[data-pt-more]')) return more();
    const b = e.target.closest('[data-pt]'); if (!b) return;
    const act = b.dataset.pt, card = b.closest('[data-pt-id]'), p = card && MY.items.find(x => x.id === card.dataset.ptId);
    if (act === 'edit') return openForm(p);
    if (delArm !== p.id) { delArm = p.id; return render(); }
    delArm = null;
    try { await api('POST', `/app/posts/${p.id}/delete`, {}); hap('medium'); say('Пост удалён'); } catch (err) { say(errText(err)); }
    load();
  });

  /* ---------- вкладка «Посты» на странице врача или медцентра ---------- */
  let of = null, last = null;
  async function more() {
    const d = of, box = $('profilePosts');
    const r = await fetch(`/api/app/hk/feed?author=${d.uid}${last ? '&before=' + encodeURIComponent(last) : ''}`, { credentials: 'same-origin' }).then(x => (x.ok ? x.json() : [])).catch(() => []);
    if (of !== d) return;
    const btn = box.querySelector('[data-pt-more]'); if (btn) btn.remove();
    if (!last) box.innerHTML = r.length ? '' : '<div class="empty glass"><b>Постов пока нет</b></div>';
    if (r.length) last = r[r.length - 1].created_at;
    box.insertAdjacentHTML('beforeend', r.map(window.hkPostHTML).join('') + (r.length === 20 ? '<button class="appt-btn glass" data-pt-more>Показать ещё</button>' : ''));
    window.hkWatchPosts && window.hkWatchPosts(box);
  }
  window.hkProfilePosts = d => { of = d; last = null; $('profilePosts').innerHTML = ''; if (d.uid && d.hasPosts) more(); };

  /* ---------- один пост: из уведомления о лайке или комментарии ---------- */
  let one = 0;
  window.hkOpenPost = async (id, comment) => {
    const box = $('onePost'), my = ++one, note = (b, s) => `<div class="empty glass"><b>${b}</b>${s ? `<small>${s}</small>` : ''}</div>`;
    if (current !== 'post') window.hkPostFrom = ['profile', 'chat', 'post'].includes(current) ? 'feed' : current;
    box.innerHTML = note('Загрузка…'); show('post'); box.closest('.scroll').scrollTop = 0;
    let p, status = 0;
    try { p = await api('GET', '/app/hk/posts/' + id); } catch (e) { status = e.status; }
    if (my !== one || current !== 'post') return;
    if (!p) { box.innerHTML = status === 404 ? note('Пост недоступен', 'Его удалили или сняли с публикации') : note('Не удалось загрузить. Проверьте интернет.'); return; }
    box.innerHTML = window.hkPostHTML(p); window.hkWatchPosts(box);
    if (comment) window.hkOpenComments(id, comment);
  };

  addEventListener('screen', e => { if (e.detail === 'myposts' || (e.detail === 'settings' && isPro())) { delArm = null; load(); } });
  // Подписку могли поменять, пока приложение открыто: в ленте право перепроверяем не чаще раза в минуту.
  const recheck = () => { if (isPro() && Date.now() - loadedAt > 60000) load(); };
  addEventListener('screen', e => { if (e.detail === 'feed') recheck(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') recheck(); });
  addEventListener('hk-role', load);
  addEventListener('hk-plan', load);
})();
