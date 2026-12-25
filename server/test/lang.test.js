// Уведомления и письма на языке человека: перевод каждого текста из notify(…), список, push и письма.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { localize, whenLong } from '../src/lang.js';
import { MAIL } from '../src/mail-texts.js';
import { setup, Client } from './helpers.js';

const CYR = /[А-Яа-яЁё]/;
let app, db;
before(async () => { ({ app, db } = await setup()); });
after(async () => { await app.close(); await db.end(); });

/** Строки '…' и `…` из кода; вместо ${…} стоит X. */
function strings(src) {
  const out = [];
  for (let i = 0; i < src.length; i++) {
    const q = src[i]; if (q !== "'" && q !== '`') continue;
    let s = ''; const from = i++;
    while (src[i] !== q) {
      if (src[i] === '\\') { s += src[i + 1]; i += 2; continue; }
      if (q === '`' && src[i] === '$' && src[i + 1] === '{') { let d = 1; i += 2; while (d) { if (src[i] === '{') d++; else if (src[i] === '}') d--; i++; } s += 'X'; continue; }
      s += src[i++];
    }
    out.push({ s, from, to: i });
  }
  return out;
}
/** Вызовы notify(…) и tell(…): аргументы целиком. */
function calls(src) {
  const out = [];
  for (const m of src.matchAll(/await (?:notify|tell)\(/g)) { let d = 1, i = m.index + m[0].length; const from = i; while (d) { if (src[i] === '(') d++; else if (src[i] === ')') d--; i++; } out.push(src.slice(from, i - 1)); }
  return out;
}

test('у каждого текста уведомления есть перевод', () => {
  const dir = new URL('../src/routes/', import.meta.url), titles = new Set(); let bodies = 0;
  for (const f of [...readdirSync(dir), '../booking.js', '../appt-care.js']) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const c of calls(src)) for (const part of c.split(/(?=\{ kind)/)) {
      const kinds = strings(part).map((x) => x.s).filter((s) => /^[a-z]+_[a-z0-9_]+$|^(verified|unverified|twofa_reset)$/.test(s));
      for (const { s, from } of strings(part)) {
        if (!CYR.test(s) || /^(Пациент|Врач|Пользователь)$/.test(s)) continue;
        const before = part.slice(0, from), isBody = /body:/.test(before) && !/title:/.test(before.slice(before.lastIndexOf('body:')));
        if (!isBody) { titles.add(s); continue; }
        // Куски, из которых тело собирается в коде.
        const whole = s === 'Ваш тариф: «X»' ? s + '.' : s === ' с X.' ? 'Ваш тариф: «X» с X.' : s === '. Напишите отзыв заново.' ? 'Причина: X' + s : s === 'Причина: ' && kinds.includes('review_rejected') ? 'Причина: X. Напишите отзыв заново.' : s.replace(/: $/, ': X');
        bodies++;
        assert.ok(kinds.some((kind) => ['en', 'hy'].every((l) => !CYR.test(localize({ kind, title: '', body: whole }, l).body))), `${f}: нет перевода в lang.js: «${whole}» (${kinds})`);
      }
    }
  }
  // Заголовки, которые собираются из таблиц.
  for (const { s } of strings(readFileSync(new URL('../appt-care.js', dir), 'utf8')).filter((x) => /(запись отменена|отменил запись)$/.test(x.s))) for (const who of ['Врач', 'Медцентр']) titles.add(s.replace(/^X/, who));
  for (const s of [...titles].filter((x) => x.startsWith('X временно'))) { titles.delete(s); for (const who of ['Врач', 'Медцентр']) titles.add(s.replace('X', who)); }
  for (const s of ['Пост опубликован в ленте', 'Пост не прошёл проверку', 'HealKap снял пост', 'Пост снова в ленте', ...['принят продавцом', 'отправлен', 'готов к получению', 'выполнен', 'отменён продавцом'].map((x) => `Заказ HK-12 ${x}`)]) titles.add(s);
  titles.delete('Заказ HK-X X');
  for (const title of titles) for (const l of ['en', 'hy']) assert.ok(!CYR.test(localize({ kind: 'x', title }, l).title), `нет перевода заголовка в lang.js: «${title}»`);
  assert.ok(titles.size > 55 && bodies > 25, `найдено заголовков ${titles.size}, текстов ${bodies}`);
});

test('прежние уведомления: HealKap вместо модератора', () => {
  assert.equal(localize({ kind: 'product_blocked', title: 'Товар снят модератором', body: '' }, 'ru').title, 'HealKap снял товар');
  assert.equal(localize({ kind: 'product_blocked', title: 'Товар снят модератором', body: '' }, 'en').title, 'Product removed by HealKap');
  assert.equal(localize({ kind: 'profile_approved', title: 'Изменения одобрены', body: 'Модератор проверил и применил новое фото.' }, 'ru').body, 'HealKap проверил и применил новое фото.');
  assert.equal(localize({ kind: 'workplace_accepted', title: 'x', body: 'Лев. Осталась проверка модератором HealKap.' }, 'en').body, 'Лев. The HealKap check is the last step.');
  assert.equal(localize({ kind: 'system', title: 'Модератор проверил и применил ', body: '' }, 'ru').title, 'Модератор проверил и применил ');
});

test('подстановки, даты и чужой текст', () => {
  const en = (kind, body, title = 'Новая запись') => localize({ kind, title, body }, 'en').body;
  assert.equal(en('appt_moved', 'Анна Петрова · 5 мая, 09:30 → 24 дек., 14:30'), 'Анна Петрова · 5 May, 09:30 → 24 Dec, 14:30');
  for (let m = 0; m < 12; m++) {
    const d = new Date(Date.UTC(2027, m, 9, 10, 5)), ru = d.toLocaleString('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    for (const l of ['en', 'hy']) assert.ok(!CYR.test(localize({ kind: 'appt_new', title: '', body: ru }, l).body), ru);
  }
  assert.equal(en('plan_changed', 'Ваш тариф: «Pro» с 01.02.2027.'), 'Your plan: “Pro” from 1 February 2027.');
  assert.equal(en('product_rejected', '«A и B». Причина: Фото.\nИ цена'), '“A и B”. Reason: Фото.\nИ цена');
  assert.equal(en('product_blocked', '«A». Причина: x. Исправьте товар, и он снова уйдёт на проверку.'), '“A”. Reason: x. Fix the product and it will be checked again.');
  assert.equal(en('post_approved', 'Причина: мой текст'), 'Причина: мой текст', 'текст поста не наш');
  const own = { kind: 'system', title: 'Новая запись', body: 'Причина: x' };
  assert.deepEqual(localize(own, 'en'), own, 'текст от HealKap не переводится');
  const ru = { kind: 'verified', title: 'Профиль проверен HealKap', body: '' };
  assert.equal(localize(ru, 'ru'), ru);
});

test('письма на трёх языках', () => {
  const a = { doctor: 'Dr A B', at: '2027-01-05T10:00:00Z', tz: 'Asia/Yerevan', clinic: 'C', service: 'S', address: 'Q' }, d = { device: 'iPhone', ip: '1.1.1.1' };
  const args = { notice: [{ title: 'T', body: 'B' }], remind: [a], booked: [a], newDevice: [d], pwChanged: [d], pwReset: [d], emailChanged: ['a@b'], resetLink: ['nick', 'https://x'], important: [''] };
  for (const l of ['ru', 'en', 'hy']) {
    assert.deepEqual(Object.keys(MAIL[l]).sort(), Object.keys(MAIL.ru).sort());
    for (const [k, v] of Object.entries(args)) { const m = MAIL[l][k](...v); assert.ok(m.subject && m.text && !/undefined|false/.test(m.text), `${l} ${k}`); assert.equal(CYR.test(m.subject + m.text), l === 'ru', `${l} ${k}`); }
  }
  assert.match(MAIL.ru.booked(a).text, /^Вы записаны к Dr A B на 5 января в 14:00\.\nМедцентр: C\.\nУслуга: S\.\nАдрес: Q\.\n\n/);
  assert.match(whenLong(a.at, a.tz, 'en'), /5 January.*14:00/);
});

test('язык аккаунта и список уведомлений', async () => {
  const pat = new Client(app);
  const r = await pat.post('/api/app/auth/register', { login: 'lang_user', password: 'Secret12', last: 'Lang', first: 'User', mid: '', birth: '1990-01-01', sex: 'Мужской', city: 'Ереван', email: 'lang@example.com', phone: '+37477100103' });
  assert.equal(r.status, 200);
  const id = (await db.query(`SELECT id FROM users WHERE login = 'lang_user'`)).rows[0].id;
  await db.query(`INSERT INTO notifications(user_id, kind, title, body) VALUES($1, 'appt_confirmed', 'Запись подтверждена', 'Dr A · 24 дек., 14:30')`, [id]);
  const title = async (q = '') => (await pat.get('/api/app/notifications' + q)).json.items[0].title;
  assert.equal(await title(), 'Запись подтверждена', 'язык неизвестен: по-русски');
  assert.equal((await new Client(app).post('/api/app/me/lang', { lang: 'en' })).status, 401);
  assert.equal((await pat.post('/api/app/me/lang', { lang: 'xx1' })).status, 400);
  assert.equal((await pat.post('/api/app/me/lang', { lang: 'fr' })).status, 200);
  assert.equal(await title(), 'Appointment confirmed', 'для остальных языков английский');
  assert.equal(await title('?lang=hy'), 'Գրանցումը հաստատված է', 'язык экрана важнее');
  assert.equal(await title('?lang=ru'), 'Запись подтверждена');
});

test('название приёма, которое подставило приложение, на языке человека', async () => {
  const { serviceText } = await import('../src/lang.js');
  assert.equal(serviceText('Консультация: терапевт', 'en'), 'Consultation: general practitioner');
  assert.equal(serviceText('Консультация: терапевт', 'hy'), 'Խորհրդատվություն: թերապևտ');
  assert.equal(serviceText('Первичный приём', 'en'), 'First visit'); assert.equal(serviceText('Чистка по акции', 'en'), 'Чистка по акции'); assert.equal(serviceText('Приём', 'ru'), 'Приём');
  assert.equal(localize({ kind: 'appt_new', title: 'Новая запись', body: 'Gor A · 24 дек., 09:00 · Консультация: терапевт' }, 'en').body, 'Gor A · 24 Dec, 09:00 · Consultation: general practitioner');
});
