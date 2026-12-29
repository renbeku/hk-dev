// Виды учреждений: медцентр, аптека и лаборатория. Один список для сервера, кабинета и панели (docs/CLINIC_PLAN.md, «Аптеки и лаборатории»).
// Кабинет у всех один, роль аккаунта у всех clinic. Вид выбирают при создании в панели, потом он не меняется.
// В лаборатории запись на анализы, без врача: на его месте стоит сама лаборатория (server/src/lab-book.js). Листа ожидания в ней нет.
export const KINDS = ['clinic', 'pharmacy', 'lab'];
export const KIND_NAME = { clinic: 'Медцентр', pharmacy: 'Аптека', lab: 'Лаборатория' };

/** Возможности: врачи (приглашения, смены, отделения, график врача), запись на приём (календарь, лист ожидания, кабинеты), пациенты (база и поздравления), услуги с ценами, результаты анализов. */
const HAS = { clinic: ['doctors', 'booking', 'patients', 'services'], pharmacy: [], lab: ['booking', 'patients', 'services', 'results'] };
export const has = (kind, what) => HAS[kind || 'clinic'].includes(what);

/** Какой возможности нужен раздел кабинета. Остальные разделы есть у всех. */
export const PAGE_NEEDS = { board: 'booking', rooms: 'booking', waits: 'doctors', shifts: 'doctors', doctors: 'doctors', patients: 'patients', greetings: 'patients', services: 'services' };
/** Права, у которых без этой возможности нет смысла. */
const RIGHT_NEEDS = { 'appts.view': 'patients', 'appts.manage': 'booking', patients: 'patients', greet: 'patients', results: 'results', 'doctors.manage': 'doctors', 'departments.manage': 'doctors' };
export const fitKind = (perms, kind) => perms.filter((p) => !RIGHT_NEEDS[p] || has(kind, RIGHT_NEEDS[p]));

/** Должности. В аптеке и лаборатории управляющий и один администратор на филиал: врачей там нет, поэтому нет и главврача, заведующих и регистраторов. */
export const POSTS_OF = { clinic: ['manager', 'chief', 'head', 'admin', 'reception', 'other'], pharmacy: ['manager', 'admin'], lab: ['manager', 'admin'] };
/** Права должностей в аптеке и лаборатории. Страницу, услуги и посты открывает владелец, товары и цены без его разрешения меняет только управляющий, заказы ведёт и администратор. */
export const KIND_RIGHTS = {
  pharmacy: { manager: ['schedule.edit', 'notices', 'goods', 'orders', 'audit.view', 'staff.view', 'staff.manage', 'pay'], admin: ['notices', 'orders'] },
  lab: { manager: ['appts.view', 'appts.manage', 'patients', 'schedule.edit', 'notices', 'goods', 'orders', 'audit.view', 'staff.view', 'staff.manage', 'pay'], admin: ['appts.view', 'appts.manage', 'patients', 'greet', 'notices', 'orders'] },
};
export const isClinic = (kind) => (kind || 'clinic') === 'clinic';

// ---- Слова. Тексты кабинета написаны про медцентр, у аптеки и лаборатории в них меняется само слово вместе с теми, что с ним согласованы. ----
const RU = {
  pharmacy: ['аптека', 'аптеки', 'аптеке', 'аптеку', 'аптекой', 'аптек'],
  lab: ['лаборатория', 'лаборатории', 'лаборатории', 'лабораторию', 'лабораторией', 'лабораторий'],
};
const EN = { pharmacy: ['pharmacy', 'pharmacies'], lab: ['laboratory', 'laboratories'] };
const HY = {
  pharmacy: { '': 'դեղատուն', 'ը': 'դեղատունը', 'ն': 'դեղատունն', 'ի': 'դեղատան', 'ին': 'դեղատանը', 'ում': 'դեղատանը', 'ից': 'դեղատնից', 'ներ': 'դեղատներ', 'ները': 'դեղատները', 'ների': 'դեղատների', 'ներին': 'դեղատներին', 'ինը': 'դեղատանը' },
  lab: { '': 'լաբորատորիա', 'ը': 'լաբորատորիան', 'ն': 'լաբորատորիան', 'ի': 'լաբորատորիայի', 'ին': 'լաբորատորիային', 'ում': 'լաբորատորիայում', 'ից': 'լաբորատորիայից', 'ներ': 'լաբորատորիաներ', 'ները': 'լաբորատորիաները', 'ների': 'լաբորատորիաների', 'ներին': 'լաբորատորիաներին', 'ինը': 'լաբորատորիայինը' },
};
/** В аптеке не пациенты, а покупатели. Тексты, где рядом названы врачи, говорят о других аккаунтах HealKap, их не меняем. */
const BUYER = { '': 'ь', а: 'я', у: 'ю', ом: 'ем', е: 'е', ы: 'и', ов: 'ей', ам: 'ям', ами: 'ями', ах: 'ях' };
const buyers = (s) => (/врач|doctor|բժիշկ/i.test(s) ? s : s.replace(/пациент(ами|ам|ах|ов|ом|а|у|е|ы)?(?!\p{L})/giu, (w, end = '') => big('покупател' + BUYER[end.toLowerCase()], w))
  .replace(/\bpatient(?=s?\b)/gi, (w) => big('customer', w)).replace(/պացիենտ/gi, (w) => big('գնորդ', w)));
const big = (to, was) => (was[0] === was[0].toUpperCase() ? to[0].toUpperCase() + to.slice(1) : to);
/** Текст для вида учреждения: на русском, английском и армянском. У медцентра без изменений. */
export function kindText(s, kind) {
  if (isClinic(kind) || !s) return s;
  if (kind === 'pharmacy') s = buyers(s);
  const f = RU[kind], e = EN[kind], h = HY[kind];
  if (/медцентр/i.test(s)) {
    s = s.replace(/(Медцентр) не активен/gi, (w, m) => `${m} не активна`).replace(/(медцентр) (закрыт|создан)(?!\p{L})/giu, '$1 $2а')
      .replace(/эт(ом|ого) медцентр(е|а)/gi, (w, a, b) => big(`этой ${b === 'е' ? f[2] : f[1]}`, w)).replace(/(сам|вс|ваш)(?:ого|его|ему|ем) медцентр(а|у|е)/gi, (w, a, b) => big(`${a.toLowerCase()}${/^вс$/i.test(a) ? 'ей' : /^ваш$/i.test(a) ? 'ей' : 'ой'} ${b === 'а' ? f[1] : f[2]}`, w))
      .replace(/на весь медцентр/gi, (w) => big(`на всю ${f[3]}`, w)).replace(/весь медцентр/gi, (w) => big(`вся ${f[0]}`, w))
      .replace(/(?<!\p{L})(видят|увидят|подтвердит|так|в|на) медцентр(?!\p{L})/giu, (w, a) => `${a} ${f[3]}`).replace(/ваш медцентр/gi, (w) => big(`вашу ${f[3]}`, w))   // кого и что
      .replace(/медцентр(ами|ам|ах|ов|ом|а|у|е|ы)?(?!\p{L})/giu, (w, end = '') => big({ '': f[0], а: f[1], у: f[2], е: f[2], ы: f[1], ом: f[4], ов: f[5], ам: kind === 'lab' ? 'лабораториям' : 'аптекам', ами: kind === 'lab' ? 'лабораториями' : 'аптеками', ах: kind === 'lab' ? 'лабораториях' : 'аптеках' }[end.toLowerCase()], w));
  }
  s = s.replace(/medical centers?/gi, (w) => big(/s$/i.test(w) ? e[1] : e[0], w)).replace(/\b(the|the whole|shared|clinic’s|clinic's) ?(center|clinic)\b/gi, (w, a) => `${a} ${e[0]}`);
  s = s.replace(/\b(clinic|center)(?=[’']s)/gi, (w) => big(e[0], w)).replace(/(?<=\p{L} )center\b/gu, e[0]).replace(/^Center/, big(e[0], 'C'));
  return s.replace(/(?:(բժշկական) )?(կենտրոն)(ներին|ների|ները|ներ|ինը|ին|ում|ից|ի|ը|ն)?(?!\p{L})/giu, (w, a, b, end = '') => big(h[end.toLowerCase()], w));
}
