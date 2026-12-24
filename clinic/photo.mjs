// Выбор фото: квадрат из середины, окно с тем, как оно будет выглядеть, и отправка.
import { dialog, html, run, toast } from './core.mjs';
import { tr } from './i18n.mjs';

/** Фото с телефона весит много: оставляем квадрат из середины и уменьшаем, чтобы сервер принял файл. */
async function square(file) {
  const img = await createImageBitmap(file).catch(() => null); if (!img) return null;
  const s = Math.min(img.width, img.height), size = Math.min(s, 800), c = Object.assign(document.createElement('canvas'), { width: size, height: size }), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, size, size);   // у прозрачного логотипа фон белый, а не чёрный
  g.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
}
export const photoInput = html`<input type="file" name="photo" accept="image/jpeg,image/png,image/webp">`;
/** input: поле выбора файла; send(blob) отправляет и сам говорит о результате. */
export function pickPhoto(input, { title, note, ok, alive, send }) {
  input.onchange = () => {
    const file = input.files[0]; input.value = ''; if (!file) return;
    run(null, async () => {
      const pic = await square(file); if (!alive()) return; if (!pic) return toast(tr('Это не похоже на фото. Подойдёт JPG, PNG или WebP'));
      const src = URL.createObjectURL(pic);
      dialog(title, html`<img class="crop" src="${src}" alt="${title}"><p class="muted">${note}</p><div class="actions"><button type="button" class="btn" data-k="close">Назад</button><button type="button" class="btn primary" data-k="ok">${ok}</button></div>`,
        { onClose: () => URL.revokeObjectURL(src), onClick: (b, close) => run(b, async () => { await send(pic); close(); }) });
    });
  };
}
