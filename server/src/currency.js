// Валюта маркетплейса и зарплат персонала. Каждая сумма хранит свою валюту, суммы в разных валютах нигде не складываются.
// Валюта платформы нужна только новым товарам и окладам; у услуг медцентра (clinics.currency) и подписок она своя.
export const CURRENCIES = ['USD', 'EUR', 'RUB', 'AMD'];
const SIGN = { USD: '$', EUR: '€', RUB: '₽', AMD: '֏' };
export const decimals = (cur) => (cur === 'USD' || cur === 'EUR' ? 2 : 0);
/** Округление до сотых для доллара и евро, до целого для рубля и драма. toPrecision убирает хвост дробных чисел: ровно половина (2,175) идёт вверх. */
export const roundTo = (n, cur) => { const k = 10 ** decimals(cur); return Math.round(+(n * k).toPrecision(13)) / k; };
/** Перевод по курсу в целых числах, без дробей с плавающей точкой: ровно половина всегда идёт вверх.
 *  cents: сумма в сотых долях прежней валюты, rate: сколько прежней валюты в единице новой. Возвращает сумму в новой валюте. */
export function convert(cents, rate, to) {
  const [mantissa, exponent = '0'] = String(rate).toLowerCase().split('e'), [int, frac = ''] = mantissa.split('.'), k = 10 ** decimals(to);
  const exp = Number(exponent) - frac.length;
  // Не округляем малые положительные курсы до нуля, иначе BigInt делит на ноль вместо проверки диапазона результата.
  const a = BigInt(cents) * BigInt(k) * 10n ** BigInt(Math.max(0, -exp)), b = 100n * BigInt(int + frac) * 10n ** BigInt(Math.max(0, exp));
  return Number((2n * a + b) / (2n * b)) / k;
}
export const fmtMoney = (n, cur) => Number(n).toLocaleString('ru-RU', { minimumFractionDigits: Number.isInteger(+n) ? 0 : 2, maximumFractionDigits: 2 }).replace(/[\u00a0\u202f]/g, ' ') + ' ' + SIGN[cur];
export const platformCurrency = async (q) => (await q.query(`SELECT value->>'code' AS c FROM platform_settings WHERE key = 'currency'`)).rows[0]?.c || 'USD';
export const byCur = (first) => (a, b) => (b.currency === first) - (a.currency === first) || a.currency.localeCompare(b.currency);   // валюта платформы первой
