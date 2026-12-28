// Демо данные HealKap: кто есть, что написали, что продают. Всё вымышлено: фамилии составлены из слогов, таких медцентров, улиц и марок нет.
// Набор всегда один и тот же (случайные числа с постоянным зерном), меняются только даты, валюта и занятые ники.
// Запись в базу и удаление: src/demo.js. Тексты: texts.mjs. Картинки: draw.mjs, готовые лежат в media/.
import { createHash } from 'node:crypto';
import { DEMO } from '../src/names.js';
import { roundTo } from '../src/currency.js';
import { ANSWERS, BIO, BIO2, BRANDS, CLINIC_TOPICS, CLOSE, COMMENTS, GENERAL, GOODS, OPEN, REVIEWS, SPECS } from './texts.mjs';

export function rng(seed) {
  let a = createHash('sha256').update(String(seed)).digest().readUInt32LE(0);
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const pick = (r, a) => a[Math.floor(r() * a.length)];
const shuffle = (r, a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const int = (r, a, b) => a + Math.floor(r() * (b - a + 1));
/** Постоянный номер строки: один и тот же при каждом создании. */
export const uid = (s) => { const h = createHash('sha256').update('healkap-demo:' + s).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };

/* ---------- медцентры ---------- */
const S = Object.keys(SPECS);
/** Ник, название, город, улица, цвет, знак эмблемы, тариф, чем занимается (номера специальностей из SPECS), о себе. */
export const CLINICS = [
  ['arevashen_clinic', 'Arevashen Clinic', 'Yerevan', 'Садовая аллея 14', '#2f7fc1', 'sun', 'pro', [0, 2, 3, 10, 7], 'Медцентр для всей семьи: от первого осмотра до полного обследования.'],
  ['lusadzor_med', 'Lusadzor Med', 'Yerevan', 'Светлый проезд 5', '#1f9a8a', 'plus', 'pro', [0, 8, 6, 5, 2], 'Приём по предварительной записи, понятные цены и спокойная обстановка.'],
  ['tsovasar_dental', 'Tsovasar Dental', 'Yerevan', 'Озёрный переулок 9', '#2aa3c9', 'tooth', 'pro', [9], 'Лечим зубы без спешки и боли. Взрослые и дети от трёх лет.'],
  ['astghavan_kids', 'Astghavan Kids', 'Yerevan', 'улица Звёздная 21', '#e2875a', 'star', 'pro', [1, 8, 7, 3], 'Детский медцентр, где не страшно. Все врачи работают только с детьми.'],
  ['vardasar_health', 'Vardasar Health', 'Yerevan', 'улица Розовая 33', '#c7566b', 'heart', 'pro', [2, 0, 10], 'Сердце, сосуды и профилактика для тех, кто хочет долго жить активно.'],
  ['nairashat_clinic', 'Nairashat Clinic', 'Yerevan', 'Каменный спуск 7', '#5a6fc0', 'plus', 'light', [0, 3, 11, 4], 'Небольшой медцентр рядом с домом. Знаем своих пациентов по именам.'],
  ['leradzor_ortho', 'Leradzor Ortho', 'Yerevan', 'Горная улица 18', '#8a7a55', 'bone', 'pro', [11, 3], 'Суставы, спина, восстановление после травм.'],
  ['hasmasar_women', 'Hasmasar Women', 'Yerevan', 'Жасминовая улица 4', '#b0679b', 'leaf', 'pro', [5, 10, 4], 'Женское здоровье в любом возрасте: осмотры, беременность, консультации.'],
  ['aygashen_family', 'Aygashen Family', 'Gyumri', 'улица Виноградная 12', '#5b9b62', 'leaf', 'pro', [0, 1, 5, 9], 'Семейные врачи Гюмри. Принимаем и бабушек, и малышей.'],
  ['getashat_vision', 'Getashat Vision', 'Gyumri', 'Речная набережная 3', '#2f98a5', 'eye', 'light', [7], 'Проверка зрения, подбор очков и линз, осмотр детей перед школой.'],
  ['sevanaber_med', 'Sevanaber Med', 'Vanadzor', 'улица Сосновая 27', '#3b78b5', 'drop', 'pro', [0, 2, 6, 8], 'Современный медцентр в зелёном районе. Анализы и приём в один день.'],
  ['narekavan_heart', 'Narekavan Heart', 'Abovyan', 'Липовая аллея 8', '#c44f55', 'heart', 'light', [2, 0], 'Кардиологи с большим опытом. Помогаем держать давление под контролем.'],
  ['shushasar_skin', 'Shushasar Skin', 'Dilijan', 'Лесная тропа 2', '#cf839b', 'drop', 'pro', [4, 10], 'Дерматология среди леса. Лечение кожи без лишних обещаний.'],
  ['meghrashat_neuro', 'Meghrashat Neuro', 'Kapan', 'Медовая улица 16', '#7666b4', 'wave', 'light', [3, 11, 0], 'Неврология и восстановление. Возвращаем к привычной жизни шаг за шагом.'],
  ['oskavan_diagnostic', 'Oskavan Diagnostics', 'Hrazdan', 'Золотой проезд 11', '#b08a3c', 'star', 'light', [0, 10, 6, 5], 'Диагностика и консультации. Результаты объясняем простыми словами.'],
  ['anushasar_clinic', 'Anushasar Clinic', 'Ijevan', 'Ореховая улица 6', '#4f9d7c', 'plus', 'light', [0, 1, 9, 8], 'Помогаем жителям Иджевана и соседних сёл. По субботам тоже открыты.'],
].map(([login, name, city, address, color, sign, plan, specs, bio], i) => ({ i, id: uid('clinic:' + i), role: 'clinic', login, name, city, address: `${city}, ${address}`, color, sign, plan, specs: specs.map((n) => S[n]), bio, pic: login + '_logo' }));

/* ---------- люди ---------- */
const SUR = ['Arev', 'Lus', 'Astgh', 'Tsov', 'Ler', 'Ayg', 'Hovt', 'Vard', 'Nair', 'Get', 'Dzyun', 'Amp', 'Karmr', 'Zart', 'Lor', 'Masy', 'Sevan', 'Hasm', 'Narek', 'Shush', 'Meghr', 'Nur', 'Anush', 'Tsagh', 'Kam', 'Erk', 'Osk']
  .flatMap((a) => ['ashen', 'aber', 'asar', 'adzor', 'ashat', 'avan'].map((b) => a + b + 'yan'));
const NAMES = {
  'Женский': 'Anna Ani Mariam Lilit Nare Gayane Hasmik Karine Narine Lusine Astghik Sona Milena Tatev Elen Arpine Armine Hripsime Ruzanna Naira Susanna Marine Diana Emma Maria Irina Elena Alina Anahit Varduhi Mane Yana Victoria Sofia Kristine Nune Satenik Shushan Syuzanna Araksya'.split(' '),
  'Мужской': 'Armen Aram Davit Tigran Hayk Narek Gevorg Arman Karen Vahe Artur Samvel Hovhannes Sargis Ruben Levon Vardan Ashot Suren Mher Garik Erik Alex Mikael Daniel Robert Edgar Norayr Hrant Martin Arsen Gagik Artak Harutyun Rafael Vahagn Aren Mark Andranik Grigor'.split(' '),
};
const CITY = ['Yerevan', 'Yerevan', 'Yerevan', 'Yerevan', 'Yerevan', 'Gyumri', 'Gyumri', 'Vanadzor', 'Vanadzor', 'Vagharshapat', 'Abovyan', 'Kapan', 'Hrazdan', 'Armavir', 'Gavar', 'Artik', 'Charentsavan', 'Sevan', 'Masis', 'Artashat', 'Ijevan', 'Goris', 'Ashtarak', 'Dilijan', 'Jermuk'];

function people() {
  const r = rng('people'), full = new Set(), logins = new Set(CLINICS.map((c) => c.login)), out = [];
  const add = (o) => {
    let f, s; do { f = pick(r, NAMES[o.sex]); s = pick(r, SUR); } while (full.has(f + s) || (f + s).length > 17);   // короче, чтобы метка «Демо» помещалась в строку списка
    full.add(f + s);
    const F = f.toLowerCase(), L = s.toLowerCase(), k = r();
    const wants = k < .35 ? [`${F}_${L}`, `${F[0]}.${L}`] : k < .6 ? [`${F}.${L}`, `${F[0]}_${L}`] : k < .8 ? [`${F}${o.birthYear % 100}`.padEnd(3, '0'), `${F}.${L.slice(0, 5)}`] : [`${F}.${L.slice(0, 6)}`, `${F}_${L.slice(0, 4)}`];
    let login = [...wants, `${F[0]}.${L}`].find((x) => x.length <= 20 && !logins.has(x));
    for (let n = 2; !login; n++) { const x = `${F}.${L.slice(0, 5)}${n}`; if (!logins.has(x)) login = x; }
    logins.add(login);
    out.push({ i: out.length, id: uid(`${o.role}:${out.length}`), name: `${s} ${f}`, first: f, login, ...o });
  };
  // Врачи: по девять в медцентре, остальные принимают сами.
  for (let n = 0; n < 160; n++) {
    const clinic = n < 144 ? CLINICS[Math.floor(n / 9)] : null, specialty = clinic ? clinic.specs[(n % 9) % clinic.specs.length] : S[n % 12];
    const sex = r() < (specialty === 'Гинеколог' || specialty === 'Педиатр' ? .8 : specialty === 'Уролог' ? .05 : .52) ? 'Женский' : 'Мужской', exp = int(r, 3, 34), birthYear = 2026 - 25 - exp - int(r, 0, 3);
    add({ role: 'doctor', sex, birthYear, age: 2026 - birthYear, exp, specialty, clinic, city: clinic?.city || pick(r, CITY), plan: n % 4 === 3 ? 'pro' : n % 16 < 7 || n % 16 === 8 ? 'light' : n % 16 === 9 ? 'light' : 'free', pic: `d${n}` });
  }
  for (let n = 0; n < 600; n++) {
    const birthYear = 2026 - (r() < .12 ? int(r, 60, 78) : r() < .5 ? int(r, 18, 32) : int(r, 33, 59)), k = r();
    add({ role: 'patient', sex: r() < .6 ? 'Женский' : 'Мужской', birthYear, age: 2026 - birthYear, city: pick(r, CITY), plan: 'free', pic: k < .55 ? `p${n}` : k < .75 ? `v${n % 60}` : null });
  }
  return out;
}
export const PEOPLE = people();

/* ---------- товары ---------- */
const COLORS = ['#2f8fd0', '#38a37a', '#d1648a', '#7c6bc4', '#e08a4a', '#2aa7a7', '#c9565c', '#5b7fb0', '#8aa04a', '#b98a3e'];
const BRAND = { 'Уход за зубами': [1, 3, 0], 'Отбеливание': [3, 4], 'Гигиена': [9, 2], 'Уход за кожей': [2, 4, 9], 'Витамины': [5, 8], 'Ортопедия': [6], 'Приборы': [7, 0], 'Медтехника': [7, 8], 'Чекапы': [0], 'Другое': [8, 0] };   // номера марок из BRANDS
const SIGNS = { 'Уход за зубами': 'tooth', 'Отбеливание': 'sun', 'Гигиена': 'drop', 'Уход за кожей': 'leaf', 'Витамины': 'sun', 'Ортопедия': 'bone', 'Приборы': 'wave', 'Медтехника': 'heart', 'Чекапы': 'heart', 'Другое': 'star' };
/** Все виды товаров: каждый вариант со своей маркой и рисунком. */
export const PRODUCTS = GOODS.flatMap(([title, category, shape, price, descr, specs, variants], g) => variants.map(([v, k], j) => {
  const own = BRAND[category], brand = BRANDS[own[(g + j) % own.length]], r = rng(`good${g}:${j}`), sys = int(r, 112, 128);
  return { pic: `t${g}_${j}`, shape, category, brand, color: COLORS[(g + j * 3) % COLORS.length], sign: SIGNS[category], price: price * k, descr,
    num: shape === 'device' ? String(sys) : shape === 'gun' || shape === 'thermo' ? '36.6' : title === 'Пульсоксиметр' ? '98' : '5.' + int(r, 0, 6), num2: String(int(r, 70, 84)),
    title: category === 'Чекапы' ? `${title}, ${v}` : `${title} ${brand}, ${v}`, specs: [...(category === 'Чекапы' ? [] : [['Марка', brand]]), ['Вариант', v], ...specs] };
}));
const SELLS = { 'Стоматолог': ['Уход за зубами', 'Отбеливание'], 'Дерматолог': ['Уход за кожей'], 'Ортопед': ['Ортопедия'], 'Кардиолог': ['Приборы', 'Медтехника'], 'Эндокринолог': ['Приборы', 'Витамины'], 'Педиатр': ['Гигиена', 'Приборы'] };

/* ---------- обложки постов ---------- */
const topics = [...Object.entries(SPECS).flatMap(([s, v]) => v.topics.map((t, j) => ({ key: `s${S.indexOf(s)}_${j}`, color: v.color, sign: v.sign, title: t[0], points: t.slice(1), spec: s }))),
  ...CLINIC_TOPICS.map((t, j) => ({ key: `c${j}`, sign: t[0], color: COLORS[(j * 3 + 1) % 10], title: t[1], points: t.slice(2), spec: 'clinic' })),
  ...GENERAL.map((t, j) => ({ key: `g${j}`, sign: t[0], color: COLORS[(j * 7) % 10], title: t[1], points: t.slice(2), spec: 'all' }))];
export const COVERS = topics;

/* ---------- сборка ---------- */
const DAY = 86400000;
/**
 * Все строки для базы. now: дата создания; currency: валюта платформы; taken: занятые ники (к демо нику добавится цифра).
 * Возвращает { users, profiles, staff, subscriptions, avatars, media, products, photos, posts, comments, commentLikes, likes, views, reviews }; у картинок вместо данных имя файла (pic).
 */
export function build({ now = new Date(), currency = 'USD', taken = new Set() } = {}) {
  const T = now.getTime(), at = (t) => new Date(Math.min(t, T - 60000)).toISOString(), usd = { USD: 1, EUR: 1, RUB: 90, AMD: 390 }[currency] || 1;
  const nice = (n) => { const v = n * usd, step = currency === 'AMD' ? 100 : currency === 'RUB' ? 10 : v > 30 ? 1 : .5; return Math.max(step, roundTo(Math.round(v / step) * step, currency)); };
  const used = new Set(taken), nick = (l) => { let x = l; for (let n = 2; used.has(x); n++) x = l.slice(0, 20 - String(n).length) + n; used.add(x); return x; };
  const all = [...CLINICS, ...PEOPLE], r0 = rng('accounts'), byId = new Map();
  const d = { users: [], profiles: [], staff: [], subscriptions: [], avatars: [], media: [], products: [], photos: [], posts: [], comments: [], commentLikes: [], likes: [], views: [], reviews: [] };
  for (const a of all) {
    const login = nick(a.login), created = T - (75 + r0() * 40) * DAY, birth = a.birthYear ? `${a.birthYear}-${String(int(r0, 1, 12)).padStart(2, '0')}-${String(int(r0, 1, 28)).padStart(2, '0')}` : null;
    const u = { ...a, login, created }; byId.set(a.id, u);
    d.users.push({ id: a.id, role: a.role, status: 'active', display_name: a.name + DEMO, login, city: a.city, birth, sex: a.sex || null, lang: 'ru', dm_policy: 'none', calls_policy: 'none', demo: true, created_at: at(created) });
    if (a.plan !== 'free') d.subscriptions.push({ id: uid('sub:' + a.id), user_id: a.id, plan_id: a.plan, effective_at: at(created), created_at: at(created), source: 'panel' });
    if (a.role === 'patient') { if (a.pic) d.avatars.push({ user_id: a.id, pic: a.pic }); continue; }
    d.media.push({ id: uid('ava:' + a.id), profile_id: a.id, kind: 'avatar', pos: 0, pic: a.pic });
    const r = rng('profile:' + a.id);
    const price = (specialty) => ({ title: specialty, items: SPECS[specialty].services.map(([name, p]) => ({ name, note: '', price: Math.max(1, Math.round(nice(p * (.85 + r() * .4)))) })) });
    if (a.role === 'clinic') {
      for (const k of [0, 1, 2]) d.media.push({ id: uid(`gal:${a.id}:${k}`), profile_id: a.id, kind: 'gallery', pos: k, pic: `${a.login}_${k}` });
      d.profiles.push({ user_id: a.id, kind: 'clinic', nick: login, bio: a.bio, address: a.address, hours: pick(r, ['Пн, Вт, Ср, Чт, Пт: с 9:00 до 19:00. Сб: с 10:00 до 16:00', 'Ежедневно с 9:00 до 20:00', 'Пн, Вт, Ср, Чт, Пт, Сб: с 9:00 до 18:00']),
        languages: ['Армянский', 'Русский', 'Английский'], services: a.specs.map(price), education: [], specialty: '', experience_years: null, published: true, created_at: at(created) });
    } else {
      const grad = 2026 - a.exp;
      d.profiles.push({ user_id: a.id, kind: 'doctor', nick: login, bio: `${pick(r, BIO)} ${pick(r, BIO2)}`, address: a.clinic ? a.clinic.address : `${a.city}, ${pick(r, ['Тихая улица', 'Весенняя улица', 'Ясный переулок', 'Абрикосовая улица'])} ${int(r, 2, 40)}`,
        hours: pick(r, ['Пн, Ср, Пт: с 10:00 до 17:00', 'Вт, Чт: с 11:00 до 19:00. Сб: с 10:00 до 14:00', 'Пн, Вт, Чт, Пт: с 9:00 до 15:00', 'Ср, Чт, Пт: с 12:00 до 20:00']),
        languages: ['Армянский', 'Русский', ...(r() < .5 ? ['Английский'] : []), ...(r() < .12 ? ['Французский'] : [])], services: [price(a.specialty)], specialty: a.specialty, experience_years: a.exp, published: true, created_at: at(created),
        education: [{ title: a.specialty === 'Стоматолог' ? 'Стоматология' : a.specialty === 'Педиатр' ? 'Педиатрия' : 'Лечебное дело', place: 'Медицинский университет', year: grad - 2 }, { title: `Ординатура, ${a.specialty.toLowerCase().replace('(лор)', '(ЛОР)')}`, place: 'Медицинский университет', year: grad }] });
      if (a.clinic) d.staff.push({ clinic_id: a.clinic.id, doctor_id: a.id });
    }
  }
  const users = [...byId.values()], docs = users.filter((u) => u.role === 'doctor'), clinics = users.filter((u) => u.role === 'clinic'), patients = users.filter((u) => u.role === 'patient');

  // Товары: медцентр на Pro по 20, на Light по 8, врач на Pro по 3 (14 врачей).
  const rp = rng('products'), sellers = [...clinics.map((c) => [c, c.plan === 'pro' ? 20 : 8]), ...docs.filter((x) => x.plan === 'pro' && SELLS[x.specialty]).slice(0, 14).map((x) => [x, 3])];
  for (const [s, n] of sellers) {
    const own = s.role === 'doctor' ? PRODUCTS.filter((p) => SELLS[s.specialty].includes(p.category)) : PRODUCTS;
    for (const p of shuffle(rp, own).slice(0, n)) {
      const id = uid(`product:${s.id}:${p.pic}`), price = nice(p.price * (.9 + rp() * .25)), old = nice(price / usd * 1.25), when = T - rp() * 60 * DAY, check = p.category === 'Чекапы';
      d.products.push({ id, seller_id: s.id, kind: check ? 'checkup' : 'product', title: p.title + DEMO, category: p.category, price, old_price: rp() < .25 && old > price ? old : null, currency, descr: p.descr, specs: p.specs,
        in_stock: true, delivery: !check, pickup: true, status: 'published', hidden: false, created_at: at(when), updated_at: at(when), submitted_at: at(when), published_at: at(when) });
      d.photos.push({ id: uid('photo:' + id), owner_id: s.id, product_id: id, pos: 0, live: true, pic: p.pic });
    }
  }

  // Посты: врач на Light и Pro пишет о своём деле и иногда на общую тему, медцентр по пять.
  const rt = rng('posts'), pool = (spec) => topics.filter((t) => t.spec === spec), turn = {};
  const next = (spec) => { const q = (turn[spec] ||= shuffle(rt, pool(spec))); q.push(q.shift()); return q.at(-1); };
  const writers = [...docs.filter((x) => x.plan !== 'free').flatMap((x) => [[x, next(x.specialty)], ...(rt() < .75 ? [[x, next('all')]] : [])]), ...clinics.flatMap((c) => [[c, next('clinic')], [c, next('clinic')], [c, next('all')], [c, next('all')], [c, next(c.specs[0])]])];
  const crowd = [...patients, ...docs];
  shuffle(rt, writers).forEach(([a, t], n) => {
    const id = uid('post:' + n), when = T - (.1 + rt() * 44) * DAY, points = shuffle(rt, t.points.map((_, i) => i)).slice(0, Math.max(3, t.points.length - int(rt, 0, 2))).sort((x, y) => x - y).map((i) => '• ' + t.points[i]);
    d.posts.push({ id, author_id: a.id, body: `${t.title}. ${pick(rt, OPEN)}\n\n${points.join('\n')}\n\n${pick(rt, CLOSE)}`, title: t.title, pic: t.key, created_at: at(when) });
    // Просмотры, лайки и комментарии: у большинства постов немного, у нескольких заметно больше.
    const soon = () => when + Math.pow(rt(), 2) * (T - when), liked = Math.round(12 + Math.pow(rt(), 2.6) * 280), viewers = shuffle(rt, crowd.filter((x) => x.id !== a.id)).slice(0, Math.min(740, liked + Math.round(liked * (1.5 + rt() * 2.5)) + int(rt, 20, 60)));
    viewers.forEach((v, i) => { const s = at(soon()); d.views.push({ post_id: id, user_id: v.id, created_at: s }); if (i < liked) d.likes.push({ post_id: id, user_id: v.id, created_at: s }); });
    const fans = viewers.filter((v) => v.role === 'patient').slice(0, int(rt, 0, 4) + Math.round(liked / 90)), said = new Set();
    for (const f of fans) {
      const fit = COMMENTS.filter((c) => !said.has(c) && !(c.startsWith('f:') && f.sex !== 'Женский') && !(c.startsWith('m:') && f.sex !== 'Мужской')), text = pick(rt, fit), cid = uid(`comment:${id}:${f.id}`), s = soon();
      said.add(text);
      d.comments.push({ id: cid, post_id: id, user_id: f.id, body: text.replace(/^[fm]:/, ''), reply_to: null, created_at: at(s) });
      const ask = text.endsWith('?');
      if (ask || rt() < .15) d.comments.push({ id: uid('answer:' + cid), post_id: id, user_id: a.id, body: ask ? (text.includes('подробнее') ? ANSWERS[2] : text.includes('поздно') ? ANSWERS[3] : ANSWERS[1]) : pick(rt, [ANSWERS[0], ANSWERS[4]]), reply_to: cid, created_at: at(s + rt() * DAY / 2) });
      for (const l of shuffle(rt, viewers.slice(0, 60)).slice(0, int(rt, 0, 5))) if (l.id !== f.id) d.commentLikes.push({ comment_id: cid, user_id: l.id, from_hk: false, created_at: at(s + rt() * DAY) });
    }
  });

  // Отзывы: от пациентов, один человек об одном враче или медцентре пишет один раз.
  const rv = rng('reviews');
  for (const p of [...docs, ...clinics]) {
    const fit = patients.filter((x) => p.specialty === 'Гинеколог' ? x.sex === 'Женский' : p.specialty === 'Уролог' ? x.sex === 'Мужской' : true);
    for (const x of shuffle(rv, fit).slice(0, p.role === 'clinic' ? int(rv, 8, 20) : int(rv, 2, 14))) {
      const ok = (s) => !(s.startsWith('f:') && x.sex !== 'Женский') && !(s.startsWith('m:') && x.sex !== 'Мужской') && !(s.startsWith('k:') && (p.role !== 'clinic' && !['Педиатр', 'Стоматолог', 'Офтальмолог', 'Отоларинголог (ЛОР)'].includes(p.specialty) || x.age > 50));
      const mid = rv() < .13, src = mid ? REVIEWS.mid : p.role === 'clinic' ? REVIEWS.clinic : REVIEWS.good, lines = shuffle(rv, src.filter(ok)).slice(0, mid || rv() < .35 ? 1 : 2), when = T - rv() * 70 * DAY;
      d.reviews.push({ id: uid(`review:${p.id}:${x.id}`), profile_id: p.id, author_id: x.id, rating: mid ? int(rv, 3, 4) : rv() < .86 ? 5 : 4, body: lines.map((s) => s.replace(/^[fmk]:/, '')).join(' '), status: 'published', offline: false, created_at: at(when) });
    }
  }
  return d;
}
