// Фото сотрудника: показать, поставить через общее окно кадрирования, убрать. Своё ставит сам сотрудник, чужое владелец, проверяет сервер.
import { $, api, avatar, crop, draw, html, post, run, toast } from './core.mjs';
import { drawMe } from './main.mjs';
import { tr } from './i18n.mjs';

/** box: куда рисовать; m: сотрудник с полями id, name, photo; done(): после замены, например перерисовать список. */
export function staffPhoto(box, m, { me, done = () => {} }) {
  const mine = m.id === me.id, url = mine ? '/app/clinic/me/photo' : `/app/clinic/members/${m.id}/photo`;
  const set = (r, text) => { m.photo = r.photo; if (mine) { me.photo = r.photo; drawMe(); } if (box.isConnected) show(); toast(text); done(); };
  // Чужое меняет только владелец, руководитель видит его без кнопок.
  if (!mine && me.role !== 'owner') { if (m.photo) draw(box, avatar(m.name, m.photo)); else box.remove(); return; }
  function show() {
    draw(box, html`${avatar(m.name, m.photo)}<div><p class="muted small">${mine ? tr('Ваше фото видят только сотрудники медцентра и HealKap.') : tr('Фото видят только сотрудники медцентра и HealKap.')}</p></div>
      <span class="btns"><label class="btn small">${m.photo ? tr('Заменить фото') : tr('Добавить фото')}<input type="file" accept="image/jpeg,image/png,image/webp"></label>${m.photo && html`<button type="button" class="btn small" data-off>Убрать</button>`}</span>`);
    $('input', box).onchange = (e) => {
      const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
      run(null, async () => { const [pic] = await crop(files, { circle: true, size: 800 }); if (pic && box.isConnected) set(await post(url, pic), tr('Фото сохранено')); });
    };
    const off = $('[data-off]', box); if (off) off.onclick = () => run(off, async () => set(await api('DELETE', url), tr('Фото убрано')));
  }
  show();
}
