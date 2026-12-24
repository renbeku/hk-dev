// Валюта маркетплейса и зарплат персонала. Каждая сумма хранит свою валюту, суммы в разных валютах нигде не складываются.
// Валюта платформы нужна только новым товарам и окладам; у услуг медцентра (clinics.currency) и подписок она своя.
export const CURRENCIES = ['USD', 'EUR', 'RUB', 'AMD'];
const SIGN = { USD: '$', EUR: '€', RUB: '₽', AMD: '֏' };
export const decimals = (cur) => (cur === 'USD' || cur === 'EUR' ? 2 : 0);
/** Округление до сотых для доллара и евро, до целого для рубля и драма. */
export const roundTo = (n, cur) => { const k = 10 ** decimals(cur); return Math.round((n + Number.EPSILON) * k) / k; };
export const fmtMoney = (n, cur) => Number(n).toLocaleString('ru-RU', { minimumFractionDigits: Number.isInteger(+n) ? 0 : 2, maximumFractionDigits: 2 }).replace(/[\u00a0\u202f]/g, ' ') + ' ' + SIGN[cur];
export const platformCurrency = async (q) => (await q.query(`SELECT value->>'code' AS c FROM platform_settings WHERE key = 'currency'`)).rows[0]?.c || 'USD';
