// Посты медцентра в общей ленте HealKap. Каждый пост сначала проверяет модератор; право публикации даёт подписка.
import { $, confirmDialog, dialog, draw, empty, errText, fileUrl, get, html, icon, loading, post, putJson, run, tag, toast, viewer, when } from '../core.mjs';
import { tr } from '../i18n.mjs';

const ST = { pending: [tr('На проверке'), 'blue'], published: [tr('В ленте'), 'green'], rejected: [tr('Отклонён'), 'red'], blocked: [tr('Снят модератором'), 'red'] };
const WHY = { not_in_plan: tr('Посты в ленте не входят в подписку медцентра. Подписку выбирает владелец в «Настройках».'), account_inactive: tr('Медцентр не активен, поэтому публиковать посты нельзя.') };

/** Фото уменьшаем до 1600 точек: сервер принимает файлы до 2 МБ. */
async function shrink(file) {
  const img = await createImageBitmap(file).catch(() => null); if (!img) return null;
  const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) }), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.86));
}
const own = (id) => fileUrl('/api/app/posts/photo/' + id);

export default async function (el, { alive }) {
  draw(el, loading);
  let d;
  const load = async () => { const r = await get('/app/posts/my'); if (!alive()) return; d = r; render(); };
  const pics = (p) => (p.media.length ? p.media.map((id) => fileUrl('/api/app/hk/media/' + id)) : p.photos.map(own));
  const card = (p) => html`<article class="card order"><header><small>${when(p.publishedAt || p.submittedAt)}</small>${tag(...ST[p.status])}</header>
    ${p.body && html`<p class="post-text">${p.body}</p>`}${pics(p).length > 0 && html`<div class="shots">${pics(p).map((u) => html`<button type="button" data-view="${u}" aria-label="Посмотреть фото"><img src="${u}" alt="" loading="lazy"></button>`)}</div>`}
    ${p.note && html`<p class="muted">Причина: ${p.note}</p>`}
    <footer><span class="muted">${p.status === 'published' && html`Просмотров: ${p.views}, отметок «Нравится»: ${p.likes}, комментариев: ${p.comments}`}</span><button class="btn small" data-del="${p.id}">Удалить</button>${d.can && ['pending', 'rejected'].includes(p.status) && html`<button class="btn small" data-edit="${p.id}">Изменить</button>`}</footer></article>`;
  function render() {
    draw(el, html`<header class="head"><div><h1>Посты</h1><p class="muted">Их видят все пользователи HealKap в общей ленте и на странице медцентра</p></div>${d.can && html`<button class="btn primary" data-new>Написать пост</button>`}</header>
      ${!d.can && html`<div class="card banner"><span>${WHY[d.reason] || ''}</span></div>`}
      ${d.items.length ? html`<div class="orders">${d.items.map(card)}</div>` : html`<section class="card">${empty(tr('Постов пока нет'))}</section>`}`);
  }
  function form(p) {
    const ids = p ? [...p.photos] : []; let busy = false;
    const box = () => html`${ids.map((id) => html`<span class="shot"><img src="${own(id)}" alt=""><button type="button" class="round" data-k="rm" data-id="${id}" aria-label="Убрать фото">${icon('x')}</button></span>`)}${ids.length < d.maxPhotos && html`<label class="btn small file">${busy ? tr('Загружаем…') : tr('Добавить фото')}<input type="file" accept="image/jpeg,image/png,image/webp" multiple hidden></label>`}`;
    const dl = dialog(p ? tr('Изменить пост') : tr('Новый пост'), html`<label>Текст<textarea name="body" rows="8" maxlength="2000" autofocus>${p?.body || ''}</textarea></label><div class="shots" data-shots>${box()}</div>
      <p class="muted">Пост появится в ленте после проверки модератором. Не публикуйте данные пациентов без их согласия.</p><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="ok">Отправить на проверку</button></div>`,
      { onClick: async (b, close, dd) => {
        if (b.dataset.k === 'rm') { ids.splice(ids.indexOf(b.dataset.id), 1); return draw($('[data-shots]', dd), box()); }
        const body = $('textarea', dd).value.trim();
        if (busy) return toast(tr('Дождитесь загрузки фото'));
        if (!body && !ids.length) return toast(tr('Напишите текст или добавьте фото'));
        if (await run(b, async () => { const v = { body, photos: ids }; await (p ? putJson('/app/posts/' + p.id, v) : post('/app/posts', v)); })) { close(); toast(tr('Пост отправлен на проверку')); run(null, load); }
      } });
    const shots = $('[data-shots]', dl);
    shots.onchange = async (e) => {
      const files = [...e.target.files].slice(0, d.maxPhotos - ids.length); busy = true; draw(shots, box());
      for (const f of files) {
        try { const pic = await shrink(f); if (!pic) { toast(tr('Это не похоже на фото. Подойдёт JPG, PNG или WebP')); continue; } ids.push((await post('/app/posts/photos', pic)).id); } catch (x) { toast(errText(x)); }
        if (shots.isConnected) draw(shots, box());
      }
      busy = false; if (shots.isConnected) draw(shots, box());
    };
  }
  el.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const { view, del, edit } = b.dataset;
    if ('new' in b.dataset) form(null);
    if (edit) form(d.items.find((p) => p.id === edit));
    if (view) viewer(view);
    if (del) confirmDialog(tr('Удалить пост?'), tr('Он пропадёт из ленты вместе с отметками «Нравится» и комментариями. Вернуть его нельзя.'), tr('Удалить'), async () => { await post(`/app/posts/${del}/delete`); toast(tr('Пост удалён')); await load(); });
  };
  await load();
}
