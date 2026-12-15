const A = 'assets/';
const icon = (id, cls = '') => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;
const $id = id => document.getElementById(id);
let toastTimer;
function toast(t) { const el = $id('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2200); }

/* directory: doctors + organisations (ids are indexes) */
const DOCS = [
  { id: 0, g: 'm', full: 'Барханов Алексей Викторович', short: 'Алексей Барханов', spec: 'Стоматолог', city: 'Ереван', age: 32, exp: 9, rating: 5.5, reviews: 2512, img: 'avatar_man.jpg' },
  { id: 1, g: 'f', full: 'Смирнова Анна Ивановна', short: 'Анна Ивановна', spec: 'Стоматолог', city: 'Ереван', age: 32, exp: 9, rating: 8.2, reviews: 1840, img: 'avatar_woman.jpg' },
  { id: 2, g: 'm', full: 'Саркисян Давид Арменович', short: 'Давид Саркисян', spec: 'Кардиолог', city: 'Ереван', age: 41, exp: 14, rating: 5.8, reviews: 976, img: 'd2.jpg' },
  { id: 3, g: 'f', full: 'Петрова Мария Олеговна', short: 'Мария Петрова', spec: 'Терапевт', city: 'Москва', age: 33, exp: 6, rating: 5.1, reviews: 431, img: 'd3.jpg' },
  { id: 4, g: 'm', full: 'Ковалёв Игорь Андреевич', short: 'Игорь Ковалёв', spec: 'Хирург', city: 'Санкт-Петербург', age: 46, exp: 18, rating: 6.0, reviews: 2105, img: 'd4.jpg' },
  { id: 5, g: 'f', full: 'Акопян Лилит Ашотовна', short: 'Лилит Акопян', spec: 'Дерматолог', city: 'Ереван', age: 34, exp: 7, rating: 5.6, reviews: 688, img: 'd5.jpg' },
  { id: 6, g: 'm', full: 'Смирнов Павел Дмитриевич', short: 'Павел Смирнов', spec: 'Невролог', city: 'Москва', age: 38, exp: 11, rating: 5.3, reviews: 512, img: 'd6.jpg' },
  { id: 7, g: 'f', full: 'Григорян Нарине Вагановна', short: 'Нарине Григорян', spec: 'Педиатр', city: 'Ереван', age: 39, exp: 12, rating: 5.9, reviews: 1327, img: 'd7.jpg' },
  { id: 8, g: 'f', full: 'Орлова Екатерина Павловна', short: 'Екатерина Орлова', spec: 'Офтальмолог', city: 'Рига', age: 35, exp: 8, rating: 5.4, reviews: 390, img: 'd8.jpg', address: 'Рига, ул. Бривибас, д. 85, каб. 12' },
  { id: 9, g: 'm', full: 'Мартиросян Арам Гагикович', short: 'Арам Мартиросян', spec: 'Стоматолог', city: 'Ереван', age: 29, exp: 5, rating: 5.0, reviews: 214, img: 'd9.jpg' },
  { id: 10, org: true, kind: 'dental', full: 'Клиника «Медпрайм»', short: 'Медпрайм', spec: 'Стоматология', city: 'Ереван', rating: 9.7, reviews: 715, logo: 'medprime.png',
    phone: '+7 495 023-28-53', hours: 'Открыто до 21:00', address: 'ул. Шаболовка, д. 10, корп. 1', staff: [1, 0, 2, 5, 7, 9] },
  { id: 11, g: 'm', full: 'Овсепян Тигран Гарникович', short: 'Тигран Овсепян', spec: 'Ортодонт', city: 'Ереван', age: 44, exp: 19, rating: 9.1, reviews: 1204, img: 'd11.jpg' },
  { id: 12, g: 'f', full: 'Белова Ольга Николаевна', short: 'Ольга Белова', spec: 'Гинеколог', city: 'Санкт-Петербург', age: 37, exp: 12, rating: 8.7, reviews: 864, img: 'd12.jpg' },
  { id: 13, g: 'm', full: 'Соколов Артём Игоревич', short: 'Артём Соколов', spec: 'Стоматолог', city: 'Ереван', age: 36, exp: 10, rating: 7.9, reviews: 540, img: 'd13.jpg' },
  { id: 14, g: 'f', full: 'Манукян Ани Суреновна', short: 'Ани Манукян', spec: 'Эндокринолог', city: 'Ереван', age: 31, exp: 6, rating: 8.4, reviews: 312, img: 'd14.jpg' },
  { id: 15, g: 'm', full: 'Волков Сергей Петрович', short: 'Сергей Волков', spec: 'Кардиолог', city: 'Москва', age: 50, exp: 25, rating: 9.4, reviews: 3120, img: 'd15.jpg' },
  { id: 16, g: 'f', full: 'Арутюнян Диана Левоновна', short: 'Диана Арутюнян', spec: 'Косметолог', city: 'Ереван', age: 28, exp: 4, rating: 8.9, reviews: 455, img: 'd16.jpg', address: 'Ереван, ул. Туманяна, д. 21, каб. 5' },
  { id: 17, org: true, kind: 'dental', full: 'Стоматология «Дента Люкс»', short: 'Дента Люкс', spec: 'Стоматология', city: 'Ереван', rating: 9.2, reviews: 1380, logo: 'logo17.svg',
    phone: '+374 10 555-017', hours: 'Открыто до 20:00', address: 'пр. Маштоца, д. 14', staff: [11, 13] },
  { id: 18, org: true, kind: 'cardio', full: 'Кардиоцентр «КардиоМед»', short: 'КардиоМед', spec: 'Кардиология', city: 'Москва', rating: 9.5, reviews: 2240, logo: 'logo18.svg',
    phone: '+7 495 555-01-18', hours: 'Открыто до 22:00', address: 'Ленинский пр-т, д. 32', staff: [15, 6, 3] },
  { id: 19, org: true, kind: 'multi', full: 'Клиника «Здоровье»', short: 'Здоровье', spec: 'Многопрофильная клиника', city: 'Санкт-Петербург', rating: 8.8, reviews: 1675, logo: 'logo19.svg',
    phone: '+7 812 555-01-19', hours: 'Круглосуточно', address: 'Невский пр-т, д. 88', staff: [4, 12] },
];

/* подписки врачей и центров: чем выше тариф, тем выше и чаще показ в лентах */
const PLANS = {
  free:     { name: 'Бронза',    w: 0, promo: 0,  ring: null },
  standard: { name: 'Серебро',  w: 1, promo: 1,  ring: null },
  pro:      { name: 'Золото',   w: 2, promo: 3,  ring: null },
  premium:  { name: 'Платина',  w: 3, promo: 99, ring: null },
};
const PLAN_OF = { 0: 'pro', 1: 'premium', 10: 'premium', 2: 'standard', 17: 'pro', 7: 'standard', 15: 'premium', 18: 'pro', 5: 'standard', 11: 'pro', 19: 'standard', 16: 'standard' };
const NICKS = ['alexey_barkhanov', 'anna_ivanovna', 'david_sarkisyan', 'maria_petrova', 'igor_kovalev', 'lilit_akopyan', 'pavel_smirnov', 'narine_grigoryan', 'ekaterina_orlova', 'aram_martirosyan', 'medprime', 'tigran_ovsepyan', 'olga_belova', 'artem_sokolov', 'ani_manukyan', 'sergey_volkov', 'diana_arutyunyan', 'denta_lux', 'cardiomed', 'zdorovie_spb'];
DOCS.forEach(d => { d.plan = PLAN_OF[d.id] || 'free'; d.nick = NICKS[d.id]; });
const planW = d => PLANS[d.plan].w;

/* уникальные ники — те же правила, что на сервере (server/src/routes/profiles.js, nickAllowed):
   3–30 символов, строчная латиница, цифры, «_» и «.», первый символ — буква или цифра;
   служебные слова и имена файлов заняты адресами сайта */
const NICK_RE = /^[a-z0-9][a-z0-9_.]{2,29}$/;
const NICK_RESERVED = new Set(['api', 'garant', 'master', 'admin', 'assets', 'p', 'index', 'sw', 'app', 'login', 'static', 'robots', 'favicon', 'manifest', 'healkap', 'support', 'help', 'www', 'root', 'null', 'undefined']);
const NICK_FILE_LIKE = /\.(js|css|html?|json|png|jpe?g|gif|webp|svg|ico|txt|xml|map|webmanifest|woff2?)$/i;
function nickCheck(nick, selfId) {
  const n = String(nick || '').trim().toLowerCase();
  if (n.length < 3) return { ok: false, error: 'Ник — не короче 3 символов' };
  if (n.length > 30) return { ok: false, error: 'Ник — не длиннее 30 символов' };
  if (!NICK_RE.test(n)) return { ok: false, error: 'Только латинские буквы, цифры, «_» и «.»; начинается с буквы или цифры' };
  if (NICK_RESERVED.has(n) || NICK_FILE_LIKE.test(n)) return { ok: false, error: 'Этот ник недоступен' };
  if (DOCS.some(d => d.id !== selfId && d.nick === n)) return { ok: false, error: 'Этот ник уже занят' };
  return { ok: true, nick: n };
}
function setNick(id, nick) {
  const r = nickCheck(nick, id);
  if (r.ok) DOCS.find(d => d.id === id).nick = r.nick;
  return r;
}
window.nickCheck = nickCheck; window.setNick = setNick;
const ORGS = DOCS.filter(d => d.org);
const clinicOf = d => ORGS.find(c => c.staff.includes(d.id));
const pad2 = n => String(n % 100).padStart(2, '0');
const phoneOf = d => d.phone || `+7 9${pad2(d.id + 16)} 555-${pad2(d.id * 7 + 11)}-${pad2(d.id * 13 + 20)}`;
const rate = d => `<em class="rate">${d.rating} ${icon('star')}</em>`;
/* пациенты: авторы отзывов и комментариев */
const PEOPLE = [
  { n: 'Анна Ивановна', img: 'u1.jpg', from: 'Ереван, 32 года' }, { n: 'Мария Олеговна', img: 'u2.jpg', from: 'Москва, 33 года' },
  { n: 'Давид Арменович', img: 'u3.jpg', from: 'Ереван, 41 год' }, { n: 'Лилит Ашотовна', img: 'u4.jpg', from: 'Ереван, 34 года' },
  { n: 'Карен Григорян', h: 200 }, { n: 'Светлана Миронова', h: 330 }, { n: 'Гор Петросян', h: 140 }, { n: 'Ирина Котова', h: 24 },
];
const personAva = p => p.img ? `<img src="${A + p.img}" alt="${p.n}" loading="lazy">` : `<span class="ini" style="--h:${p.h}">${p.n.split(' ').map(w => w[0]).join('')}</span>`;
const CLINIC = DOCS[10];
/* данные пациента, общие для кабинета и мессенджера */
const MYDOCS = [
  { kind: 'xray', src: A + 'x1.jpg', name: 'Панорамный снимок зубов (ОПТГ)', date: '28 нояб. 2026', size: 1840000 },
  { kind: 'xray', src: A + 'x3.jpg', name: 'Прицельный снимок, зуб 36', date: '28 нояб. 2026', size: 620000 },
  { kind: 'xray', src: A + 'x2.jpg', name: 'Флюорография', date: '12 окт. 2026', size: 2310000 },
  { kind: 'photo', src: A + 'x4.jpg', name: 'Фото анализа крови', date: '3 окт. 2026', size: 980000 },
  { kind: 'file', name: 'Общий_анализ_крови.pdf', date: '3 окт. 2026', size: 312000 },
  { kind: 'file', name: 'Выписка_из_медкарты.docx', date: '15 сент. 2026', size: 88000 },
  { kind: 'file', name: 'КТ_челюсти_2026.dcm', date: '2 сент. 2026', size: 14600000 },
];
const kindLabel = { xray: 'Рентген', photo: 'Фото', file: 'Файл' };
const FAV = new Set([1, 2]);
const CAB = ['appointments', 'mydocs', 'orders', 'favorites', 'personal'];
function toggleFav(id) {
  const on = !FAV.has(id);
  on ? FAV.add(id) : FAV.delete(id);
  toast(on ? 'Добавлено в избранное' : 'Удалено из избранного');
  window.cabSync && cabSync();
  return on;
}
const initials = d => d.short.split(' ').map(w => w[0]).join('');
const hue = d => [24, 200, 280, 140, 340, 45, 260, 170, 10, 220][d.id % 10];
const ONLINE_IDS = new Set([0, 1, 3, 4, 6, 9, 13, 16]);
const isOnline = d => { const i = DOCS.indexOf(d); return i < 0 ? false : ONLINE_IDS.has(i); };
const avaHTML = d => {
  const pl = (d.plan ? ` data-plan="${d.plan}"` : '');
  return d.logo ? `<span class="logo-ava"${pl}><img src="${A + d.logo}" alt="${d.full}"></span>`
    : d.img ? `<img${pl} src="${A + d.img}" alt="${d.short}">`
    : `<span class="ini"${pl} style="--h:${hue(d)}">${initials(d)}</span>`;
};
const yrs = n => n % 10 === 1 && n % 100 !== 11 ? 'год' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'года' : 'лет');
const subOf = d => d.org ? `${d.spec}, г.${d.city}` : `${d.spec}, стаж ${d.exp} ${yrs(d.exp)}`;
const badgeOf = d => icon('verified-' + (d && d.plan ? d.plan : 'media'), 'badge');
const badge = badgeOf(null);
const stars = (n, label) => `<span class="stars"><span class="lbl">${label}</span>${icon('star').repeat(n)}${icon('star', 'off').repeat(5 - n)}</span>`;
/* text clipped to n chars with the blue «... ещё» that expands it */
const esc = t => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const clip = (t, n) => t.length <= n ? t : `<span data-full="${esc(t)}">${t.slice(0, n).trim()} <span class="more-link">... ещё</span></span>`;

/* stories */
$id('stories').innerHTML = DOCS.filter(d => planW(d) > 0).sort((x, y) => planW(y) - planW(x) || x.id - y.id).map(d => `
  <button class="story glass" data-action="profile" data-doc="${d.id}">
    <span class="s-ava">${avaHTML(d)}</span>
    <span><b>${d.org ? d.full : d.short}</b><small>${d.org ? `${d.spec}<br>г. ${d.city}` : `${d.spec}, ${d.age} ${yrs(d.age)}<br>стаж ${d.exp} ${yrs(d.exp)}`}<br>рейтинг ${rate(d)}</small></span>
  </button>`).join('');



/* posts */
const POST_TEXTS = {
  'Стоматолог': [
    'Чистить зубы сразу после кофе — плохая идея: кислота размягчает эмаль. Подождите 30 минут или просто прополощите рот водой.',
    'Профессиональная гигиена раз в полгода обходится дешевле, чем лечение одного запущенного кариеса. Проверено сотнями пациентов.'],
  'Ортодонт': [
    'Брекеты или элайнеры? Зависит не от моды, а от клинической ситуации: сложные случаи по-прежнему лучше решают брекеты.',
    'Ретейнер после брекетов — не «по желанию». Без него зубы за год могут вернуться туда, откуда мы их два года уводили.'],
  'Кардиолог': [
    'Давление 135/85 «на нервах» — тоже повод измерять его дома неделю подряд, утром и вечером. Дневник давления скажет врачу больше одного визита.',
    'ЭКГ в покое — хороший старт, но не приговор и не гарантия. Если есть жалобы при нагрузке, обсуждаем нагрузочные пробы.'],
  'Терапевт': [
    'Антибиотик при ОРВИ не ускоряет выздоровление и не «страхует от осложнений». Зато побочные эффекты получает каждый десятый.',
    'Чек-ап — это не «сдать всё». Набор анализов зависит от возраста, пола и семейной истории. Приходите — составим ваш список.'],
  'Хирург': [
    'Грыжа сама не проходит и бандажом не лечится. Плановая операция — это 40 минут и домой на следующий день.',
    'После лапароскопии вставать можно уже вечером в день операции. Ранняя активность — лучшая профилактика осложнений.'],
  'Дерматолог': [
    'Солнцезащитный крем нужен и в ноябре: ультрафиолет спектра А проходит через облака и оконное стекло.',
    'Родинку стоит показать врачу, если она изменила цвет, форму или размер. Дерматоскопия занимает десять минут и ничего не режет.'],
  'Косметолог': [
    'Уход из трёх шагов работает лучше, чем из десяти: очищение, увлажнение, защита от солнца. Остальное — по показаниям.',
    'Кислотные пилинги делаем в сезон низкого солнца. Сейчас как раз подходящее время начать курс.'],
  'Невролог': [
    'Головная боль чаще 15 дней в месяц — повод не для очередной таблетки, а для визита к неврологу. Часто причина в самих обезболивающих.',
    'При боли в спине постельный режим вреден. Двигайтесь в комфортном темпе — так восстановление идёт быстрее.'],
  'Педиатр': [
    'Температура 38,5 у активного ребёнка — не повод для паники. Сбивать нужно не цифру на градуснике, а плохое самочувствие.',
    'Прикорм начинаем не «по календарю», а по признакам готовности: малыш сидит с поддержкой и тянется к еде взрослых.'],
  'Офтальмолог': [
    'Правило 20–20–20 для тех, кто весь день за экраном: каждые 20 минут смотрим 20 секунд на объект в шести метрах.',
    'Проверка зрения раз в год нужна даже тем, кто «видит отлично»: глаукома долго не даёт никаких симптомов.'],
  'Гинеколог': [
    'Плановый осмотр раз в год — это спокойствие, а не поиск проблем. Цитологический мазок занимает пару минут.',
    'Болезненные месячные — не «норма, которую надо терпеть». С этим можно и нужно работать.'],
  'Эндокринолог': [
    'Постоянная усталость — не всегда «щитовидка». Начинаем с простого: ТТГ, ферритин, витамин D и честный разговор о сне.',
    'Сахар натощак 5,8 — ещё не диабет, но уже сигнал. На этом этапе всё можно развернуть питанием и движением.'],
  dental: [
    'Открыли запись на профессиональную гигиену — до конца месяца консультация бесплатно.',
    'Новый кабинет детской стоматологии уже принимает маленьких пациентов.',
    'Установили компьютерный томограф: снимок за 20 секунд, результат сразу у врача на экране.'],
  cardio: [
    'Запустили программу «Здоровое сердце»: ЭКГ, эхокардиография и приём кардиолога за один визит.',
    'По субботам проводим бесплатную школу для пациентов с гипертонией. Запись — в профиле.',
    'Суточный мониторинг давления и ЭКГ теперь можно пройти без очереди.'],
  multi: [
    'Работаем круглосуточно: дежурный терапевт и хирург принимают без записи.',
    'Открыли семейное отделение — взрослые и дети могут пройти обследование в один день.',
    'Чек-ап «Перед отпуском»: анализы, УЗИ и заключение терапевта за два часа.'],
};
const PERSONAL = [
  'Выходные — лучшее время перезагрузиться. Возвращаюсь к пациентам с новыми силами.',
  'Вернулся с профильной конференции: много нового, уже внедряем в практику.',
  'Иногда нужно просто выдохнуть и посмотреть вокруг. Берегите себя и отдыхайте вовремя.'];
const POST_IMGS = {
  'Стоматолог': ['m1', 'm2'], 'Ортодонт': ['m2', 'm1'], 'Кардиолог': ['m3', 'm9'], 'Терапевт': ['m4', 'm9'], 'Хирург': ['m5', 'm9'], 'Дерматолог': ['m7', 'm4'],
  'Косметолог': ['m7', 'm4'], 'Невролог': ['m9', 'm4'], 'Педиатр': ['m6', 'm4'], 'Офтальмолог': ['m8', 'm9'], 'Гинеколог': ['m5', 'm9'], 'Эндокринолог': ['m4', 'm9'],
  dental: ['m5', 'm1', 'm2'], cardio: ['m5', 'm3', 'm9'], multi: ['m5', 'm6', 'm9'],
};
const SCENIC = ['mountain', 'g7', 'g11', 'g12', 'g10', 'g1', 'g5', 'g8', 'g9', 'g2', 'g4', 'g6'];
const IMG_ALT = { m1: 'Стоматологический кабинет', m2: 'Модель зуба и инструменты', m3: 'Стетоскоп и лента ЭКГ', m4: 'Полезная еда', m5: 'Холл клиники', m6: 'Игрушки в детском кабинете',
  m7: 'Средства для ухода за кожей', m8: 'Кабинет офтальмолога', m9: 'Рабочее место врача' };
const COMMENT_TEXTS = [
  'Спасибо, очень полезно!', 'А как записаться на приём? Есть окна на этой неделе?', 'Была у вас в прошлом месяце — всё прошло отлично 🙌',
  'Подскажите, а детям это тоже подходит?', 'Сохранила себе, спасибо за понятное объяснение.', 'Давно искал такую информацию, благодарю.',
  'А сколько стоит консультация?', 'Лучший врач, рекомендую всем знакомым!', 'Очень актуально, как раз собирался спросить.',
  'Спасибо за вашу работу ❤️', 'Интересно, а есть противопоказания?', 'Подписалась, жду новых постов.'];
const AGO = ['12 мин', '1 ч', '3 ч', '5 ч', 'вчера', '2 дн.', '3 дн.', '5 дн.'];
const kfmt = n => n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(n);
const POSTS = [];
function addPost(by, imgs, text, days) {
  const id = POSTS.length, seed = id * 37 + (by ?? 3) * 11 + 5;
  const comments = Array.from({ length: 3 + seed % 5 }, (_, k) => ({
    who: PEOPLE[(seed + k * 3) % PEOPLE.length], text: COMMENT_TEXTS[(seed * 5 + k * 7) % COMMENT_TEXTS.length], ago: AGO[Math.min(AGO.length - 1, k + days)], likes: (seed + k * 13) % 24 }));
  POSTS.push({ id, by, imgs, text, days, likes: 140 + seed * 53 % 4800, views: 9000 + seed * 7919 % 940000, liked: false, comments });
}
addPost(null, ['mountain', 'g7', 'g11', 'g12', 'g10'], '😂 может еще совсем немного и всё получится, главное не останавливаться', 0);
DOCS.forEach(d => {
  const key = d.org ? d.kind : d.spec, texts = POST_TEXTS[key], imgs = POST_IMGS[key];
  texts.forEach((t, k) => addPost(d.id, imgs.slice(k % imgs.length).concat(imgs.slice(0, k % imgs.length)), t, (d.id * 3 + k * 4) % 9));
  if (!d.org) addPost(d.id, [0, 1, 2].map(k => SCENIC[(d.id * 5 + k) % SCENIC.length]), PERSONAL[d.id % PERSONAL.length], 6 + d.id % 9);
});
addPost(null, ['m5', 'm9'], 'В HealKap появились новые клиники и врачи. Загляните в поиск — возможно, ваш доктор уже здесь.', 2);
const agoLabel = n => n === 0 ? 'сегодня' : n === 1 ? 'вчера' : `${n} дн. назад`;
function post(p) {
  const by = p.by == null ? null : DOCS[p.by];
  const author = by ? by.short : 'HealKap';
  return `
  <article class="post glass" data-post="${p.id}">
    <div class="media">
      <div class="slides">${p.imgs.map(f => `<img src="${A + f}.jpg" alt="${IMG_ALT[f] || 'Фото из поста'}" loading="lazy">`).join('')}</div>
      <div class="media-head" ${by ? `data-action="profile" data-doc="${by.id}"` : ''}>
        <span class="ava${by ? '' : ' brand'}">${by ? avaHTML(by) : 'H'}</span>
        <span class="who"><b>${by ? (by.org ? by.full : by.short) : 'HealKap'} ${badgeOf(by)}</b><small${by ? '' : ' class="blue"'}>${by ? subOf(by) : 'Официальный аккаунт'}</small></span>
        
      </div>
    </div>
    <div class="dots">${p.imgs.length > 1 ? p.imgs.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('') : ''}</div>
    <div class="post-bar">
      <button class="like${p.liked ? ' liked' : ''}" data-likes="${p.likes}" aria-label="Нравится">${icon('heart')}<span>${(p.likes + (p.liked ? 1 : 0)).toLocaleString('en-US')}</span></button>
      <button data-comments="${p.id}" aria-label="Комментарии">${icon('comment')}<span>${p.comments.length}</span></button>
      <button class="share" data-action="share" aria-label="Поделиться">${icon('share')}</button>
    </div>
    <p class="caption" data-full="${esc(p.text)}"><b>${author}</b><span class="cap-text">${p.text}</span><span class="more-link">... ещё</span></p>
    <div class="post-meta"><span>${icon('eye')} ${kfmt(p.views)}</span><span>${agoLabel(p.days)}</span></div>
  </article>`;
}
/* лента: официальные посты + по одному свежему посту от каждого аккаунта */
const feedPool = DOCS.map(d => { const own = POSTS.filter(p => p.by === d.id); return own[d.id % own.length]; }).sort((x, y) => x.days - y.days);
const feedPosts = [POSTS[0]];
/* не ставим подряд два поста с одинаковой первой фотографией */
while (feedPool.length) {
  const recent = feedPosts.slice(-3).map(p => p.imgs[0]), last = recent[recent.length - 1];
  let i = feedPool.findIndex(p => !recent.includes(p.imgs[0]));
  if (i < 0) i = Math.max(0, feedPool.findIndex(p => p.imgs[0] !== last));
  feedPosts.push(...feedPool.splice(i, 1));
  if (feedPosts.length === 4) feedPosts.push(POSTS[POSTS.length - 1]);
}
$id('feed').innerHTML = feedPosts.map(post).join('');

const GALLERY = [
  { i: 'g1' }, { i: 'g2' }, { i: 'g3', v: '351K' },
  { i: 'g4', v: '158K' }, { i: 'g5' }, { i: 'g6' },
  { i: 'g7' }, { i: 'g8' }, { i: 'g9', v: '512M' },
  { i: 'g10' }, { i: 'g11' }, { i: 'g12', v: '512M' },
];
$id('gallery').innerHTML = GALLERY.map(g => `
  <div class="g-item${g.v ? ' vid' : ''}">
    <img src="${A + g.i}.jpg" alt="" loading="lazy">
    ${g.v ? `<span class="play">${icon('playf')}</span><span class="views">${icon('eye')} ${g.v}</span>` : ''}
  </div>`).join('');

const REVIEWS = [
  'Всё здорово, была на приёме — врач всё сделал действительно профессионально. Может, ещё совсем немного, и я перестану бояться стоматологов. Подробно объяснил план лечения и ответил на все вопросы.',
  'Очень внимательный специалист. Приём начался вовремя, лечение прошло без боли, после процедуры дали понятные рекомендации. Обязательно вернусь на профилактический осмотр.',
  'Обратился с острой болью, приняли в тот же день. Спокойно, аккуратно и по делу — без навязывания лишних услуг. Спасибо за работу!',
  'Хожу всей семьёй уже второй год. Нравится, что всё объясняют простым языком и показывают снимки до и после лечения.',
];
const DESC = "Родился в семье потомственных врачей. Медицинская династия Мясниковых берёт начало в XIX веке (в городе Красный Холм Тверской области существует семейный музей)[4][5]. Является внуком А. Л. Мясникова (1899—1965), советского учёного, председателя Всероссийского общества терапевтов, и сыном кандидата медицинских наук Леонида Александровича Мясникова (1928—1973) и Ольги Халиловны Алиевой (17 апреля 1927— 27 января 2020) — геронтолога[6] (отчим — Иван Дорбат)[7]. В 1976 году окончил 2-й Московский медицинский институт имени Н. И. Пирогова, после чего по 1981 года проходил ординатуру и аспирантуру в Институте клинической кардиологии[4]. В 1981 году в Институте кардиологии им. А. Л. Мясникова защитил диссертацию на соискание учёной степени кандидата медицинских наук по теме «Радионуклидная вентрикулография в оценке общей и локальной сократимости миокарда у больных ИБС»[4]. Работал врачом группы геологов в Африке, в Народной Республике Мозамбик. В 1983 году трудился в провинции.";
const ORG_DESC = 'Клиника «Медпрайм», Москва: 44 врача, 715 отзывов о клинике и ее врачах, цены от 284 до 50000 руб., запись на приём (495) 023-28-53, официальный сайт, адрес - Москва, ул. Шаболовка, д. 10, корп. 1.<br>Открыто сегодня!';
const DOC_REVIEW = 'Отличный доктор. Хорошие знакомые порекомендовали мне доктора Горбунова Алексея Эдуардовича, так как я больше года с переменным успехом лечила гипертонию у других докторов, но не получала стабильного результата. Здесь подобрали терапию с первого приёма, давление пришло в норму уже через две недели.';
const SERVICES = [
  { title: 'Гигиена зубов и полости рта', items: [
    ['Био-гигиена полости рта', 'С использованием натурального комплекса солей Мертвого моря', 9260],
    ['Гигиена полости рта «Скоро мама»', 'Комплексная процедура для беременных женщин. На швейцарском оборудовании, без ультразвука и абразивов', 9260],
    ['Комплексная гигиена полости рта', 'Ультразвук + Air Flow + полировка', 9260],
    ['Профессиональная чистка зубов Анти-табак (удаление налета курильщика, полировка, фторирование)', '', 9260] ] },
  { title: 'Детская стоматология', items: [
    ['Био-гигиена полости рта', 'С использованием натурального комплекса солей Мертвого моря', 9260],
    ['Лечение кариеса молочного зуба', 'Без боли, с цветной пломбой на выбор ребёнка', 6400],
    ['Герметизация фиссур', 'Защита жевательных зубов от кариеса', 3900],
    ['Адаптационный приём', 'Знакомство ребёнка с врачом и кабинетом в игровой форме', 1500] ] },
];
const rub = n => n.toLocaleString('ru-RU').replace(/\u00a0|\u202f/g, ' ') + ' ₽';

const SERVICES_BY = {
  cardio: [
    { title: 'Диагностика сердца', items: [
      ['ЭКГ с расшифровкой', 'Результат в день обращения', 1800], ['Эхокардиография', 'УЗИ сердца на аппарате экспертного класса', 5400],
      ['Суточный мониторинг ЭКГ (Холтер)', 'Установка, снятие и заключение врача', 6900], ['Суточный мониторинг давления', '', 4200]] },
    { title: 'Приём специалистов', items: [
      ['Первичный приём кардиолога', 'Осмотр, план обследования и лечения', 4500], ['Приём невролога', '', 3900], ['Приём терапевта', 'С оформлением заключения', 3200]] }],
  multi: [
    { title: 'Приём врачей', items: [
      ['Приём терапевта', 'Круглосуточно, без записи', 2900], ['Приём хирурга', 'Осмотр и перевязки', 3600], ['Приём гинеколога', 'С УЗИ в день обращения', 4100]] },
    { title: 'Обследования', items: [
      ['Чек-ап «Базовый»', 'Анализы, ЭКГ, УЗИ и заключение терапевта', 14900], ['УЗИ органов брюшной полости', '', 3300], ['Общий анализ крови', 'Результат за два часа', 890]] }],
};
const UNI = { 'Ереван': 'Ереванский государственный медицинский университет им. М. Гераци', 'Москва': 'Первый МГМУ им. И. М. Сеченова',
  'Санкт-Петербург': 'ПСПбГМУ им. акад. И. П. Павлова', 'Рига': 'Рижский университет им. П. Страдыня' };
const FIELD = { 'Стоматолог': 'Стоматология общей практики', 'Ортодонт': 'Ортодонтия', 'Кардиолог': 'Кардиология', 'Терапевт': 'Терапия', 'Хирург': 'Хирургия', 'Дерматолог': 'Дерматовенерология',
  'Косметолог': 'Косметология', 'Невролог': 'Неврология', 'Педиатр': 'Педиатрия', 'Офтальмолог': 'Офтальмология', 'Гинеколог': 'Акушерство и гинекология', 'Эндокринолог': 'Эндокринология' };
const gradYear = d => 2026 - d.exp - 2;
const orgDesc = d => `${d.full}, ${d.city}: врачей в HealKap — ${d.staff.length}, ${d.reviews.toLocaleString('ru-RU')} отзывов о клинике и её врачах, запись на приём ${d.phone}, адрес — ${d.city}, ${d.address}.<br>${d.hours}!`;
function bioOf(d) {
  const f = d.g === 'f', c = clinicOf(d);
  return `${d.full} — ${d.spec.toLowerCase()} с опытом работы ${d.exp} ${yrs(d.exp)}. ${f ? 'Окончила' : 'Окончил'} ${UNI[d.city]} в ${gradYear(d)} году, затем ${f ? 'прошла' : 'прошёл'} клиническую ординатуру по специальности «${FIELD[d.spec]}». ` +
    `${c ? `Место работы — ${c.full}, ${c.city}.` : d.address ? `Ведёт приём в частном кабинете: ${d.address}.` : 'Ведёт онлайн-консультации.'} ` +
    `Регулярно ${f ? 'проходит' : 'проходит'} курсы повышения квалификации и участвует в профильных конференциях. На приёме подробно объясняет диагноз и план лечения, придерживается принципов доказательной медицины.`;
}

/* search */
const specs = ['Все', 'Клиники', ...new Set(DOCS.filter(d => !d.org).map(d => d.spec))];
let activeSpec = 'Все';
const chipsEl = $id('specChips');
$id('chips').innerHTML = $id('stories').innerHTML;
const input = $id('searchInput');
function renderChips() {
  chipsEl.innerHTML = specs.map(s => `<button class="chip glass${s === activeSpec ? ' on' : ''}" data-spec="${s}">${s}</button>`).join('');
}
function renderDoctors() {
  const q = input.value.trim().toLowerCase();
  const list = [...ORGS, ...DOCS.filter(d => !d.org)].filter(d =>
    (activeSpec === 'Все' || (activeSpec === 'Клиники' ? d.org : d.spec === activeSpec)) &&
    (!q || `${d.full} ${d.spec} ${d.city} @${d.nick}`.toLowerCase().includes(q.replace(/^@/, q.length > 1 ? '@' : ''))));
  $id('searchCount').textContent = list.length ? `Найдено: ${list.length}` : '';
  $id('searchClear').style.visibility = input.value ? 'visible' : 'hidden';
  $id('doctorList').innerHTML = list.length ? list.map(d => `
    <button class="doc glass" data-action="profile" data-doc="${d.id}">
      <span class="doc-ava">${avaHTML(d)}</span>
      <span class="doc-info">
        <b>${d.full} ${badgeOf(d)}</b>
        <small class="nick">@${d.nick}</small>
        <small>${subOf(d)}${d.org ? '' : ' · ' + d.city}</small>
        <span class="doc-rate"><em>★ ${d.rating.toFixed(1)}</em> · ${d.reviews.toLocaleString('en-US')} отзывов</span>
      </span>
      ${icon('chev', 'row-chev')}
    </button>`).join('')
    : `<div class="empty glass"><b>Никого не нашли</b><small>Попробуйте изменить запрос или специальность</small></div>`;
}
renderChips(); renderDoctors();
input.addEventListener('input', renderDoctors);
$id('searchClear').addEventListener('click', e => { e.preventDefault(); input.value = ''; renderDoctors(); input.focus(); });

/* profile: doctor or organisation */
const row = (ico, title, sub, cls = '', attrs = '') => `
  <button class="row frost" ${attrs}>
    <span class="row-ico">${icon(ico)}</span>
    <span class="row-text"><b>${title}</b><small class="${cls}">${sub}</small></span>
    ${icon('chev', 'row-chev')}
  </button>`;
let curDoc = null, staffQ = '', staffSpec = '';
const pStack = [];
function renderStaff() {
  const list = (curDoc && curDoc.org ? curDoc : CLINIC).staff.map(i => DOCS[i]).filter(d => (!staffSpec || d.spec === staffSpec) && (!staffQ || `${d.full} ${d.spec}`.toLowerCase().includes(staffQ)));
  $id('staffCount').textContent = list.length;
  $id('staffList').innerHTML = list.length ? list.map((d, i) => `
    <article class="review cdoc glass">
      <div class="review-head" data-action="profile" data-doc="${d.id}">
        <span class="ava">${avaHTML(d)}</span>
        <span class="who"><b>${d.short} ${badgeOf(d)}</b><small>${icon('shield')} ${d.spec}, ${d.city}, стаж ${d.exp} ${yrs(d.exp)}</small></span>
        <button class="more" aria-label="Ещё">${icon('more')}</button>
      </div>
      <p>${clip(DOC_REVIEW, 196)}</p>
      <div class="review-foot">
        <span class="cdoc-acts"><button class="like${FAV.has(d.id) ? ' liked' : ''}" data-fav="${d.id}" aria-label="В избранное">${icon('heart')}</button><button data-action="share" aria-label="Поделиться">${icon('share')}</button></span>
        ${stars(4, `Отзывы ${d.reviews.toLocaleString('ru-RU')}:`)}
      </div>
    </article>`).join('')
    : `<div class="empty glass"><b>Никого не нашли</b><small>Измените запрос или специальность</small></div>`;
}
function setTab(name) {
  document.querySelectorAll('#pTabs .tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === name));
  moveThumb();
}
function moveThumb(instant) {
  const nav = $id('pTabs'); if (!nav) return;
  let th = nav.querySelector('.tab-thumb');
  if (!th) { th = document.createElement('i'); th.className = 'tab-thumb'; nav.prepend(th); }
  const a = nav.querySelector('.tab.active'); if (!a || !a.offsetWidth) return;
  if (instant) th.style.transition = 'none';
  th.style.width = a.offsetWidth + 'px';
  th.style.transform = `translateX(${a.offsetLeft}px)`;
  if (instant) { void th.offsetWidth; th.style.transition = ''; }
}
window.addEventListener('resize', () => moveThumb(true));
function fillProfile(d) {
  $id('pFav').classList.toggle('liked', FAV.has(d.id));
  curDoc = d;
  $id('pAvatar').innerHTML = avaHTML(d);
  $id('pName').textContent = d.full;
  $id('pBadge').innerHTML = `<use href="#i-verified-${d.plan}"/>`;
  $id('pNick').innerHTML = `@${d.nick} <em class="plan plan-${d.plan}">${PLANS[d.plan].name}</em>`;
  $id('pSub').innerHTML = `${subOf(d)}, рейтинг ${rate(d)}`;
  $id('pVerified').textContent = d.org ? 'Лицензия проверена!' : 'Документы проверены!';
  $id('pRating').innerHTML = `<b>${d.reviews.toLocaleString('en-US')} отзывов</b><small>Средний рейтинг: <em>${d.rating} ${icon('star')}</em></small>`;

  const tabs = d.org ? [['posts', 'Посты'], ['gallery', 'Галерея'], ['about', 'О нас'], ['services', 'Услуги'], ['reviews', 'Отзывы']]
    : [['posts', 'Посты'], ['gallery', 'Галерея'], ['about', 'О враче'], ['reviews', 'Отзывы']];
  const nav = $id('pTabs');
  nav.querySelectorAll('.tab').forEach(t => t.remove());
  nav.insertAdjacentHTML('beforeend', tabs.map(([k, l]) => `<button class="tab" data-tab="${k}" role="tab">${l}</button>`).join(''));
  setTab('posts');
  requestAnimationFrame(() => { window.dispatchEvent(new Event('resize')); moveThumb(true); });

  $id('profilePosts').innerHTML = POSTS.filter(p => p.by === d.id).sort((x, y) => x.days - y.days).map(post).join('');

  $id('reviews').innerHTML = REVIEWS.map((t, i) => `
    <article class="review glass">
      <div class="review-head">
        <span class="ava">${personAva(PEOPLE[i])}</span>
        <span class="who"><b>${PEOPLE[i].n}</b><small>${PEOPLE[i].from}</small></span>
        <button class="more" aria-label="Ещё">${icon('more')}</button>
      </div>
      <p>${clip(t, 104)}</p>
      <div class="review-foot"><span>${[3, 5, 8, 12][i]} дн. назад</span>${stars(i === 2 ? 5 : 4, 'Оценка:')}</div>
    </article>`).join('');

  if (d.org) {
    staffQ = staffSpec = '';
    const sp = [...new Set(d.staff.map(i => DOCS[i].spec))];
    $id('aboutPanel').innerHTML =
      row('phone', 'Номер телефона', d.phone, 'blue', `data-action="call-profile"`) +
      row('clock', 'График работы', d.hours, 'green', `data-info="Пн–Вс: 9:00–21:00, без выходных"`) +
      row('pinf', 'Адрес', d.address, 'blue', `data-info="${d.address}"`) +
      `<h3 class="desc-title">Описание</h3><p class="desc">${d.id === 10 ? ORG_DESC : orgDesc(d)}</p>
      <div class="org-docs frost">
        <b>Врачи клиники «${d.short}»</b><small>Врачей: <em id="staffCount"></em></small>
        <label class="field glass"><input id="staffSearch" type="search" placeholder="Поиск" autocomplete="off" aria-label="Поиск врача">${icon('search')}</label>
        <label class="field glass"><select id="staffSpec" class="empty-val" aria-label="Специальность"><option value="">Специальность</option>${sp.map(s => `<option>${s}</option>`).join('')}</select>${icon('chevd')}</label>
      </div>
      <div id="staffList"></div>`;
    renderStaff();
    $id('servicesPanel').innerHTML = (SERVICES_BY[d.kind] || SERVICES).map(c => `
      <section class="svc frost">
        <h3>${c.title}</h3>
        ${c.items.map(([t, s, p]) => `<div class="svc-item"><span><b>${t}</b>${s ? `<small>${s}</small>` : ''}</span><em>${rub(p)}</em></div>`).join('')}
        <button class="svc-book glass" data-action="book">Записаться</button>
      </section>`).join('');
  } else {
    $id('aboutPanel').innerHTML =
      row('card', 'Контакты', 'Телефон, адрес, место работы', '', `data-sheet="contacts"`) +
      row('docs', 'Образование и сертификаты', 'Подробнее', '', `data-sheet="edu"`) +
      `<h3 class="desc-title">Описание</h3><p class="desc">${d.id === 0 ? DESC : bioOf(d)}</p>`;
    $id('servicesPanel').innerHTML = '';
  }
}
document.addEventListener('input', e => {
  if (e.target.id === 'staffSearch') { staffQ = e.target.value.trim().toLowerCase(); renderStaff(); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'staffSpec') { staffSpec = e.target.value; e.target.classList.toggle('empty-val', !staffSpec); renderStaff(); }
});

/* navigation */
const screens = {};
document.querySelectorAll('.screen').forEach(el => { screens[el.dataset.screen] = el; });
const OVER = ['profile', 'chat'];
let current = 'feed', prev = 'feed';
const scrollMem = {};
const scrollEl = n => screens[n] && screens[n].querySelector('.scroll');
function show(name) {
  if (name === current) return;
  { const se = scrollEl(current); if (se) scrollMem[current] = se.scrollTop; }
  if (!OVER.includes(current)) prev = current;
  Object.entries(screens).forEach(([k, el]) => {
    el.classList.toggle('active', k === name);
    el.classList.toggle('behind', k !== name && OVER.includes(name));
  });
  current = name;
  $id('phone').classList.toggle('in-chat', name === 'chat');
  window.dispatchEvent(new CustomEvent('screen', { detail: name }));
  document.querySelectorAll('.bottom-nav [data-action]').forEach(b =>
    b.classList.toggle('on', b.dataset.action === name || (name === 'feed' && b.dataset.action === 'home') || (CAB.includes(name) && b.dataset.action === 'settings')));
  if (name !== 'profile') pStack.length = 0;
  if (name === 'search') setTimeout(() => input.focus({ preventScroll: true }), 320);
  if (name !== 'profile' && name !== 'chat' && scrollMem[name]) {
    const se = scrollEl(name), y = scrollMem[name];
    if (se) { const fix = () => { if (Math.abs(se.scrollTop - y) > 2) se.scrollTop = y; }; fix(); requestAnimationFrame(() => { fix(); requestAnimationFrame(fix); }); setTimeout(fix, 120); }
  }
}
function openProfile(d) {
  if (current === 'profile' && curDoc && curDoc !== d) pStack.push(curDoc);
  fillProfile(d); show('profile');
  $id('profileScroll').scrollTop = 0;
}

document.addEventListener('click', e => {
  const more = e.target.closest('.more-link');
  if (more) {
    const box = more.closest('[data-full]');
    if (box.classList.contains('caption')) { box.classList.add('open'); box.querySelector('.cap-text').textContent = box.dataset.full; more.remove(); }
    else box.textContent = box.dataset.full;
    return;
  }
  const pf = e.target.closest('[data-pfav]');
  if (pf) { const k = +pf.dataset.pfav; FAVP.has(k) ? FAVP.delete(k) : FAVP.add(k); pf.classList.toggle('on', FAVP.has(k)); favSync(); return; }
  const like = e.target.closest('.like');
  if (like) {
    if (like.dataset.fav) { like.classList.toggle('liked', toggleFav(+like.dataset.fav)); return; }
    const on = like.classList.toggle('liked'), n = like.querySelector('span');
    if (n) n.textContent = (+like.dataset.likes + (on ? 1 : 0)).toLocaleString('en-US');
    const pEl = like.closest('[data-post]');
    if (pEl) {
      POSTS[+pEl.dataset.post].liked = on;
      document.querySelectorAll(`[data-post="${pEl.dataset.post}"] .post-bar .like`).forEach(b => { b.classList.toggle('liked', on); b.querySelector('span').textContent = n.textContent; });
    }
    return;
  }
  const info = e.target.closest('[data-info]');
  if (info) { toast(info.dataset.info); return; }

  const act = e.target.closest('[data-action]');
  if (act && !e.target.closest('.more, [data-unfav]')) {
    const a = act.dataset.action;
    if (a === 'profile') openProfile(DOCS[act.dataset.doc ?? 0] || DOCS[0]);
    if (a === 'search') show('search');
    if (a === 'market') show('market');
    if (a === 'chats') show('chats');
    if (a === 'settings') show('settings');
    if (a === 'cab') show(act.dataset.cab);
    if (a === 'fav' && curDoc) act.classList.toggle('liked', toggleFav(curDoc.id));
    if (a === 'home') show('feed');
    if (a === 'back') {
      if (current === 'profile' && pStack.length) { fillProfile(pStack.pop()); $id('profileScroll').scrollTop = 0; }
      else show(CAB.includes(current) ? 'settings' : current === 'settings' ? 'feed' : prev);
    }
    if (a === 'book') openBooking({ doc: curDoc || DOCS[0], service: act.closest('.svc')?.querySelector('h3')?.textContent });
    if (a === 'share') {
      const data = { title: 'HealKap', text: curDoc && current === 'profile' ? curDoc.full : 'HealKap', url: location.href };
      if (navigator.share) navigator.share(data).catch(() => {});
      else if (navigator.clipboard) navigator.clipboard.writeText(location.href).then(() => toast('Ссылка скопирована'), () => toast('Не удалось скопировать ссылку'));
    }
  }

  const set = e.target.closest('[data-set]');
  if (set && ['lang', 'security', 'devices'].includes(set.dataset.set)) return;
  if (set) {
    const k = set.dataset.set;
    toast(k === 'logout' ? 'Вы вышли бы из аккаунта — это демо-профиль' : k === 'delete' ? 'Удаление недоступно в демо-профиле' : `«${k}» — раздел в разработке`);
    return;
  }
  const sw = e.target.closest('#setNotify');
  if (sw) {
    const on = sw.querySelector('.switch').classList.toggle('on');
    sw.setAttribute('aria-checked', on);
    toast(on ? 'Уведомления включены' : 'Уведомления выключены');
    return;
  }

  const mchip = e.target.closest('.mchip');
  if (mchip) { activeCat = mchip.dataset.cat; renderMarket(); return; }
  const add = e.target.closest('.add-cart');
  if (add) {
    const pid = +add.dataset.pid;
    if (CART.has(pid)) CART.delete(pid); else CART.set(pid, 1);
    cartSync();
    return;
  }

  const chip = e.target.closest('.chip[data-spec]');
  if (chip) { activeSpec = chip.dataset.spec; renderChips(); renderDoctors(); }

  const tab = e.target.closest('.tab');
  if (tab) setTab(tab.dataset.tab);
});

/* slider dots (scroll does not bubble → capture) */
document.addEventListener('scroll', e => {
  const s = e.target;
  if (!s.classList || !s.classList.contains('slides')) return;
  const idx = Math.round(s.scrollLeft / s.clientWidth);
  s.closest('.post').querySelectorAll('.dots i').forEach((d, i) => d.classList.toggle('on', i === idx));
}, { capture: true, passive: true });

fillProfile(DOCS[0]);

/* marketplace */
const PRODUCTS = [
  { img: 'p1', title: 'Электрическая зубная щётка SonicPro', price: 12990, old: 15990, cat: 'Уход за зубами', seller: 0, likes: 842, views: '24K' },
  { img: 'p2', title: 'Ирригатор полости рта AquaJet', price: 8490, cat: 'Уход за зубами', seller: 1, likes: 517, views: '12K' },
  { img: 'p3', title: 'Набор для отбеливания с LED-капой', price: 4990, old: 6490, cat: 'Отбеливание', seller: 0, likes: 1204, views: '58K' },
  { img: 'p4', title: 'Ополаскиватель Mint Fresh, 500 мл', price: 690, cat: 'Уход за зубами', seller: 9, likes: 211, views: '6K' },
  { img: 'p5', title: 'Автоматический тонометр на плечо', price: 5790, cat: 'Приборы', seller: 2, likes: 389, views: '9K' },
  { img: 'p6', title: 'Комплекс витаминов D3 + K2, 90 капсул', price: 1290, cat: 'Витамины', seller: 3, likes: 655, views: '17K' },
  { img: 'p7', title: 'Ортопедическая подушка с памятью формы', price: 3490, old: 4290, cat: 'Ортопедия', seller: 4, likes: 298, views: '7K' },
  { img: 'p8', title: 'Набор флоссов и ёршиков в футляре', price: 990, cat: 'Уход за зубами', seller: 1, likes: 176, views: '4K' },
];
/* бегущая строка маркетплейса: товары продавцов с подпиской (лимит товаров зависит от тарифа) */
function renderPromo() {
  const used = {};
  const list = PRODUCTS.map((p, pid) => ({ p, pid, s: DOCS[p.seller] }))
    .filter(x => planW(x.s) > 0)
    .sort((x, y) => planW(y.s) - planW(x.s) || x.pid - y.pid)
    .filter(x => { used[x.s.id] = (used[x.s.id] || 0) + 1; return used[x.s.id] <= PLANS[x.s.plan].promo; });
  $id('marketStories').innerHTML = list.map(({ p, pid, s }) => `
  <button class="story glass promo" data-promo="${pid}">
    <span class="s-ava"><img src="${A + p.img}.jpg" alt=""></span>
    <span><b>${p.title.length > 26 ? p.title.slice(0, 25).trim() + '…' : p.title}</b><small>${s.short}<br><em>${rub(p.price)}</em>${p.old ? ` <s>${rub(p.old)}</s>` : ''}</small></span>
  </button>`).join('');
}
const cats = ['Все', ...new Set(PRODUCTS.map(p => p.cat))];
let activeCat = 'Все';
const CART = new Map();   /* индекс товара -> количество */
function cartSync() {
  const n = [...CART.values()].reduce((a, b) => a + b, 0);
  const c = $id('cartCount');
  c.textContent = n; $id('cartFab').classList.toggle('show', n > 0);
  document.querySelectorAll('.add-cart').forEach(b => {
    const on = CART.has(+b.dataset.pid);
    b.classList.toggle('added', on);
    b.innerHTML = on ? '✓' : icon('bag');
    b.setAttribute('aria-label', on ? 'Убрать из корзины' : 'В корзину');
  });
}
const FAVP = new Set();
function favSync() { const c = $id('favCount'); c.textContent = FAVP.size; c.classList.toggle('show', FAVP.size > 0); }
function renderMarket() {
  { const d = $id('mFilterDot'); if (d) d.classList.toggle('show', activeCat !== 'Все'); }
  document.getElementById('products').innerHTML = PRODUCTS.map((p, pid) => ({ p, pid })).filter(({ p }) => activeCat === 'Все' || p.cat === activeCat).map(({ p, pid }) => {
    const s = DOCS[p.seller];
    return `
    <article class="product glass">
      <div class="p-media">
        <img src="${A + p.img}.jpg" alt="${p.title}" loading="lazy">
        <div class="p-head" data-action="profile" data-doc="${s.id}">
          <span class="ava">${avaHTML(s)}</span><b>${s.short.split(' ')[0]}</b>${badgeOf(s)}
        </div>
        ${p.old ? `<span class="p-sale">−${Math.round((1 - p.price / p.old) * 100)}%</span>` : ''}
      </div>
      <div class="p-body">
        <div class="p-price"><b>${rub(p.price)}</b>${p.old ? `<s>${rub(p.old)}</s>` : ''}</div>
        <p class="p-title">${p.title}</p>
        <div class="p-foot">
          <button class="p-fav${FAVP.has(pid) ? ' on' : ''}" data-pfav="${pid}" aria-label="В избранное">${icon('heart')}</button>
          <button class="add-cart" data-pid="${pid}" aria-label="В корзину">${icon('bag')}</button>
        </div>
      </div>
    </article>`;
  }).join('');
  cartSync();
}
renderPromo();
renderMarket();
document.querySelector('.bottom-nav [data-action=home]').classList.add('on');

/* закреплённые шапки: заголовок + истории/чипсы не прокручиваются */
document.querySelectorAll('.scroll > .topbar').forEach(tb => {
  const wrap = document.createElement('div'); wrap.className = 'fixhead';
  tb.before(wrap); wrap.appendChild(tb);
  while (wrap.nextElementSibling && wrap.nextElementSibling.matches('.stories,.chips,.search-field,.online-row')) wrap.appendChild(wrap.nextElementSibling);
});

/* свайп от левого края вправо = назад */
(() => {
  let sx = 0, sy = 0, on = false;
  const ph = document.getElementById('phone');
  ph.addEventListener('touchstart', e => { const t = e.touches[0]; on = t.clientX < 44 && e.touches.length === 1; sx = t.clientX; sy = t.clientY; }, { passive: true });
  ph.addEventListener('touchend', e => {
    if (!on) return; on = false;
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = Math.abs(t.clientY - sy);
    if (dx < 70 || dy > dx * 0.6) return;
    const pvEl = document.querySelector('.pv:not([hidden])'); if (pvEl) { pvEl.querySelector('#pvBack').click(); return; }
    for (const [box, btn] of [['docView', 'dvClose'], ['sheet', 'shClose'], ['bookSheet', 'bkClose'], ['attachSheet', 'attClose']]) {
      const el = document.getElementById(box) || (btn === 'bkClose' && document.getElementById('bkClose').closest('.bk'));
      if (el && el.classList.contains('open')) { document.getElementById(btn).click(); return; }
    }
    if (document.getElementById('phone').classList.contains('in-chat')) {
      const t = document.createElement('button'); t.dataset.action = 'chats'; t.hidden = true; ph.appendChild(t); t.click(); t.remove(); return;
    }
    const b = document.querySelector('.screen.active [data-action="back"]');
    if (b) b.click();
  }, { passive: true });
})();

/* клавиатура: шапка стоит на месте, строка ввода поднимается над клавиатурой */
(() => {
  const vv = window.visualViewport; if (!vv) return;
  const ph = document.getElementById('phone'), msgs = document.getElementById('messages');
  const isField = el => el && /INPUT|TEXTAREA/.test(el.tagName);
  let raf = 0, last = '';
  const apply = () => {
    const kb = isField(document.activeElement) && (window.innerHeight - vv.height > 100);
    if (kb) {
      const key = vv.height + '|' + vv.offsetTop;
      if (key !== last) {
        last = key;
        ph.style.setProperty('--vvh', vv.height + 'px'); ph.style.setProperty('--vvt', vv.offsetTop + 'px');
        if (!ph.classList.contains('kb')) ph.classList.add('kb');
        if (ph.classList.contains('in-chat') && msgs) msgs.scrollTop = msgs.scrollHeight;
      }
      if (window.scrollY) window.scrollTo(0, 0);
    } else if (ph.classList.contains('kb')) { last = ''; ph.classList.remove('kb'); ph.style.removeProperty('--vvh'); ph.style.removeProperty('--vvt'); }
  };
  const loop = () => { apply(); raf = requestAnimationFrame(loop); };
  document.addEventListener('focusin', e => { if (isField(e.target) && !raf) loop(); });
  document.addEventListener('focusout', () => setTimeout(() => { if (!isField(document.activeElement)) { cancelAnimationFrame(raf); raf = 0; apply(); } }, 200));
  vv.addEventListener('resize', apply); vv.addEventListener('scroll', apply);
})();

/* авто-прокрутка капсул справа налево (бесконечная лента) */
(function(){
  const ids=['stories','chips','marketStories'];
  const SPEED=36; // px/сек
  const st=[];
  ids.forEach(id=>{
    const el=document.getElementById(id); if(!el) return;
    const s={el,pos:0,paused:false,loop:0,busy:false};
    st.push(s);
    function build(){
      s.busy=true;
      el.querySelectorAll('[data-clone]').forEach(n=>n.remove());
      const orig=[...el.children];
      s.n=orig.length; s.loop=0;
      if(orig.length>1){
        orig.forEach(n=>{const c=n.cloneNode(true);c.setAttribute('data-clone','1');c.setAttribute('aria-hidden','true');el.appendChild(c)});
        const gap=parseFloat(getComputedStyle(el).columnGap)||0;
        const last=orig[orig.length-1];
        s.loop=last.offsetLeft+last.offsetWidth+gap-orig[0].offsetLeft;
        if(s.loop<=el.clientWidth){ // слишком короткий ряд — не зацикливаем
          el.querySelectorAll('[data-clone]').forEach(n=>n.remove()); s.loop=0;
        }
      }
      setTimeout(()=>{s.busy=false},0);
    }
    new MutationObserver(()=>{ if(!s.busy) build(); }).observe(el,{childList:true});
    el.addEventListener('click',e=>{
      const c=e.target.closest('[data-clone]'); if(!c||e.__fwd) return;
      const idx=[...el.children].indexOf(c)%s.n, o=el.children[idx];
      if(o){e.stopPropagation(); o.click();}
    },true);
    const stop=()=>{s.paused=true;clearTimeout(s.t)};
    const go=(d)=>{clearTimeout(s.t);s.t=setTimeout(()=>{s.pos=el.scrollLeft;s.paused=false},d)};
    el.addEventListener('touchstart',stop,{passive:true});
    el.addEventListener('touchend',()=>go(900),{passive:true});
    el.addEventListener('touchcancel',()=>go(900),{passive:true});
    el.addEventListener('wheel',()=>{stop();go(900)},{passive:true});
    el.addEventListener('mouseenter',stop);
    el.addEventListener('mouseleave',()=>go(300));
    build();
    // на случай, если рендер был позже
    setTimeout(()=>{if(!el.querySelector('[data-clone]'))build()},800);
  });
  let last=performance.now();
  function tick(now){
    const dt=Math.min(.05,(now-last)/1000);last=now;
    for(const s of st){
      const el=s.el;
      if(!el.offsetParent||s.busy) continue;
      if(s.paused){ // во время ручной прокрутки держим бесшовность
        if(s.loop&&el.scrollLeft>=s.loop) el.scrollLeft-=s.loop;
        continue;
      }
      const max=el.scrollWidth-el.clientWidth;
      if(max<=4) continue;
      s.pos+=dt*SPEED;
      if(s.loop){ if(s.pos>=s.loop) s.pos-=s.loop; }
      else if(s.pos>=max) s.pos=0;
      el.scrollLeft=s.pos;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();

/* скользящий стеклянный ползунок для сегмент-переключателей */
window.segSync = function (box, itemSel, instant) {
  if (!box) return;
  const on = box.querySelector(itemSel + '.on'); if (!on || !on.offsetWidth) return;
  let th = box.querySelector(':scope > .seg-thumb');
  const fresh = !th;
  if (fresh) { th = document.createElement('i'); th.className = 'seg-thumb'; box.prepend(th); }
  const x = on.offsetLeft, w = on.offsetWidth;
  const prev = box._segPrev;
  if (fresh || instant) {
    th.style.transition = 'none';
    th.style.width = (prev && !instant ? prev.w : w) + 'px';
    th.style.transform = `translateX(${prev && !instant ? prev.x : x}px)`;
    void th.offsetWidth; th.style.transition = '';
  }
  th.style.width = w + 'px'; th.style.transform = `translateX(${x}px)`;
  box._segPrev = { x, w };
};
window.addEventListener('resize', () => {
  segSync(document.getElementById('apptSeg'), '.seg-btn', true);
  segSync(document.getElementById('cabDocChips'), '.chip', true);
  segSync(document.getElementById('docChips'), '.chip', true);
});
