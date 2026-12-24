// Страница медцентра: текст, контакты и услуги. Изменения проверяет модератор.
import { $, $$, avatar, confirmDialog, dialog, draw, fileUrl, get, html, icon, loading, post, run, toast, viewer } from '../core.mjs';
import { tr } from '../i18n.mjs';

const item = (i = {}) => html`<div class="svc"><input name="n" placeholder="Услуга" maxlength="160" value="${i.name || ''}" aria-label="Услуга"><input name="c" placeholder="Пояснение" maxlength="200" value="${i.note || ''}" aria-label="Пояснение"><input name="p" type="number" min="0" max="100000000" placeholder="Цена" value="${i.price ?? ''}" aria-label="Цена"><button type="button" class="round" data-del=".svc" aria-label="Убрать услугу">${icon('x')}</button></div>`;
const group = (g = { items: [{}] }) => html`<div class="svc-group"><div class="svc-head"><input name="t" placeholder="Раздел услуг" maxlength="120" value="${g.title || ''}" aria-label="Раздел услуг"><button type="button" class="btn small" data-add-item>Добавить услугу</button><button type="button" class="round" data-del=".svc-group" aria-label="Убрать раздел">${icon('x')}</button></div><div class="svc-items">${g.items.map(item)}</div></div>`;
const append = (box, raw) => { const t = document.createElement('template'); draw(t, raw); box.append(t.content); box.lastElementChild.querySelector('input').focus(); };

/** Фото с телефона весит много: оставляем квадрат из середины и уменьшаем, чтобы сервер принял файл. */
async function square(file) {
  const img = await createImageBitmap(file).catch(() => null); if (!img) return null;
  const s = Math.min(img.width, img.height), size = Math.min(s, 800), c = Object.assign(document.createElement('canvas'), { width: size, height: size }), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);   // у прозрачного логотипа фон белый, а не чёрный
  g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
}

export default async function (el, { me, alive, go }) {
  draw(el, loading);
  const [d, req] = await Promise.all([get('/app/me/page'), get('/app/me/profile-change')]);
  if (!alive()) return;
  const p = { ...d.page, ...(d.pending || {}) }, wait = req.request?.status === 'pending', no = req.request?.status === 'rejected';
  const inp = (k, label, max) => html`<label>${label}<input name="${k}" maxlength="${max}" value="${p[k]}"></label>`;
  draw(el, html`<header class="head"><div><h1>Страница</h1><p class="muted">Так медцентр видят пациенты${me.login && ': healk.site/' + me.login}</p></div><div class="tools">${me.login && html`<button class="btn" data-open>Открыть страницу</button>`}<button class="btn primary" form="pg">Отправить на проверку</button></div></header>
    ${wait && html`<div class="card banner"><span>${d.pending ? tr('Изменения на проверке у модератора. Ниже новая версия, пациенты пока видят прежнюю.') : tr('Изменения профиля на проверке у модератора.')}</span><button class="btn small" data-undo>Отозвать</button></div>`}
    ${no && html`<div class="card banner"><span>Прошлые изменения отклонены${req.request.note ? ': ' + req.request.note : ''}</span></div>`}
    <section class="card photo"><button type="button" data-view aria-label="Посмотреть фото" ${me.photo ? '' : 'disabled'}>${avatar(me.name, me.photo)}</button><div><h2>Фото медцентра</h2><p class="muted">${wait && req.request.photo ? tr('Новое фото на проверке у модератора.') : tr('Его видят пациенты в поиске, на странице и в чатах. Новое фото появится после проверки модератором.')}</p></div><label class="btn">${me.photo ? tr('Заменить фото') : tr('Добавить фото')}<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label></section>
    <form id="pg"><section class="card form"><h2>О нас</h2><label>Описание<textarea name="bio" rows="6" maxlength="3000">${p.bio}</textarea></label>
      <div class="two">${inp('address', tr('Адрес'), 200)}${inp('publicPhone', tr('Телефон для пациентов'), 40)}${inp('hours', tr('Часы работы (текстом)'), 120)}<label>Языки через запятую<input name="languages" maxlength="300" value="${p.languages.join(', ')}"></label></div></section>
    <section class="card"><h2>Услуги и цены</h2>${me.member ? html`<p class="muted">Услуги и цены ведутся в своём разделе. Оттуда они после проверки попадают на эту страницу.</p><button type="button" class="btn" data-services>Открыть «Услуги и цены»</button></section></form>` : html`<div id="svcs">${p.services.map(group)}</div><button type="button" class="btn" data-add-group>Добавить раздел</button></section></form>`}`);
  const form = $('#pg', el);
  $('[name=photo]', el).onchange = (e) => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    run(null, async () => {
      const pic = await square(file); if (!alive()) return; if (!pic) return toast(tr('Это не похоже на фото. Подойдёт JPG, PNG или WebP'));
      const src = URL.createObjectURL(pic);
      dialog(tr('Новое фото медцентра'), html`<img class="crop" src="${src}" alt="Новое фото"><p class="muted">Так фото увидят пациенты после проверки модератором.</p><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="ok">Отправить на проверку</button></div>`,
        { onClose: () => URL.revokeObjectURL(src), onClick: (b, close) => run(b, async () => { await post('/app/me/avatar', pic); close(); toast(tr('Фото отправлено на проверку')); go('page'); }) });
    });
  };
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.del) b.closest(b.dataset.del).remove();
    if ('addItem' in b.dataset) append($('.svc-items', b.closest('.svc-group')), item());
    if ('addGroup' in b.dataset) append($('#svcs', el), group());
    if ('services' in b.dataset) go('services');
    if ('view' in b.dataset) viewer(fileUrl(me.photo));
    if ('open' in b.dataset) window.hkDesktop ? window.hkDesktop.publicPage(me.login) : window.open('/' + me.login, '_blank', 'noopener');
    if ('undo' in b.dataset) confirmDialog(tr('Отозвать изменения?'), tr('Новая версия не сохранится, на странице останется прежняя. Если на проверке есть и другие данные профиля, они тоже отзовутся.'), tr('Отозвать'), async () => { await post('/app/me/profile-change/cancel'); go('page'); });
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const v = (n, root = form) => $(`[name=${n}]`, root).value.trim();
    const services = $$('.svc-group', form).map((g) => ({ title: v('t', g), items: $$('.svc', g).map((s) => ({ name: v('n', s), note: v('c', s), price: v('p', s) === '' ? null : Math.round(+v('p', s)) })).filter((i) => i.name) }));
    // Сервер молча отбрасывает раздел без названия или без услуг, поэтому говорим об этом заранее.
    if (services.some((s) => !s.title || !s.items.length)) return toast(tr('В каждом разделе нужны название и хотя бы одна услуга'));
    const page = { bio: v('bio'), address: v('address'), publicPhone: v('publicPhone'), hours: v('hours'), languages: v('languages').split(',').map((x) => x.trim().slice(0, 30)).filter(Boolean).slice(0, 10), ...(me.member ? {} : { services }) };
    run($('.head .primary', el), async () => { await post('/app/me/profile-change', { page }); toast(tr('Отправлено на проверку')); go('page'); });
  };
}
