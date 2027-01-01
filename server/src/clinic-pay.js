// Расчёт окладов и выплат медцентра. Суммы в сотых долях, в базе только зашифрованными, поэтому складывает их сервер, а не база.
import { HttpError } from './lib.js';
import { secret } from './clinic-book.js';
import { addDays } from './zone.js';

const rateAad = (r) => ['clinic_rate', r.id, r.person_id, r.branch_id, r.from, r.currency].join('|');
const payAad = (e, f) => ['clinic_pay', e.id, e.person_id, e.branch_id, e.kind, e.month, e.currency, f].join('|');
/** Нечитаемая сумма останавливает расчёт: ноль вместо неё незаметно испортил бы итог. */
function read(cfg, s, aad) {
  const v = secret(cfg).open(s, aad);
  if (!/^\d{1,13}$/.test(v)) throw new HttpError(503, 'pay_unreadable');
  return Number(v);
}

export const monthOf = (day) => day.slice(0, 7);
export const shift = (month, n) => { const d = new Date(month + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
export const lastDay = (month) => addDays(shift(month, 1) + '-01', -1);

/** Ставки и записи медцентра. scope: филиалы, которые видны (null значит все). till: записи до этого месяца включительно. */
export async function loadRates(q, cfg, clinic, scope, person = null) {
  return (await q.query(`SELECT *, to_char(from_day, 'YYYY-MM-DD') AS from FROM clinic_rates WHERE clinic_id = $1 AND ($2::uuid[] IS NULL OR branch_id = ANY($2)) AND ($3::uuid IS NULL OR person_id = $3) ORDER BY from_day, seq`, [clinic, scope, person])).rows
    .map((r) => ({ ...r, amount: read(cfg, r.amount_enc, rateAad(r)) }));
}
export async function loadPay(q, cfg, clinic, scope, { till = null, person = null } = {}) {
  const list = (await q.query(`SELECT *, to_char(month, 'YYYY-MM') AS month FROM clinic_pay WHERE clinic_id = $1 AND ($2::uuid[] IS NULL OR branch_id = ANY($2)) AND ($3::text IS NULL OR month <= to_date($3, 'YYYY-MM')) AND ($4::uuid IS NULL OR person_id = $4) ORDER BY seq`, [clinic, scope, till, person])).rows;
  const back = new Set(list.map((e) => e.reverses).filter(Boolean));
  return list.map((e) => ({ ...e, amount: read(cfg, e.amount_enc, payAad(e, 'amount')), note: secret(cfg).open(e.note_enc, payAad(e, 'note')), reversed: back.has(e.id) }));
}
/** Записи, которые действуют: без отменённых и без самих отмен. */
export const valid = (list) => list.filter((e) => e.kind !== 'reversal' && !e.reversed);

export async function addRate(q, cfg, r) {
  await q.query('INSERT INTO clinic_rates(id, clinic_id, person_id, branch_id, from_day, currency, amount_enc, member_id, member_name) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [r.id, r.clinic_id, r.person_id, r.branch_id, r.from, r.currency, secret(cfg).seal(String(r.amount), rateAad(r)), r.who.id, r.who.full_name]);
}
/** Новая запись. Точный повтор (op) идемпотентен; иное действие с тем же номером не подтверждаем. */
export async function addPay(q, cfg, e) {
  const inserted = (await q.query(`INSERT INTO clinic_pay(id, clinic_id, person_id, branch_id, department_id, position, kind, month, currency, amount_enc, note_enc, reverses, op, member_id, member_name)
      VALUES($1,$2,$3,$4,$5,$6,$7,to_date($8, 'YYYY-MM'),$9,$10,$11,$12,$13,$14,$15) ON CONFLICT (clinic_id, op) WHERE op IS NOT NULL DO NOTHING`,
    [e.id, e.clinic_id, e.person_id, e.branch_id, e.department_id ?? null, e.position, e.kind, e.month, e.currency, secret(cfg).seal(String(e.amount), payAad(e, 'amount')), secret(cfg).seal(e.note || '', payAad(e, 'note')), e.reverses ?? null, e.op ?? null, e.who.id, e.who.full_name])).rowCount > 0;
  if (inserted) return true;
  // Маршруты держат транзакционный замок медцентра. Даже при повторе не раскрываем чужую запись или сумму.
  const prior = (await q.query(`SELECT *, to_char(month, 'YYYY-MM') AS month FROM clinic_pay WHERE clinic_id = $1 AND op = $2`, [e.clinic_id, e.op])).rows[0];
  if (!prior || prior.member_id !== e.who.id || prior.person_id !== e.person_id || prior.branch_id !== e.branch_id || prior.kind !== e.kind || prior.month !== e.month || prior.currency !== e.currency || prior.reverses !== (e.reverses ?? null)) throw new HttpError(409, 'pay_changed');
  const note = secret(cfg).open(prior.note_enc, payAad(prior, 'note'));
  if (prior.note_enc && !note) throw new HttpError(503, 'pay_unreadable');
  if (read(cfg, prior.amount_enc, payAad(prior, 'amount')) !== e.amount || note !== (e.note || '')) throw new HttpError(409, 'pay_changed');
  return false;
}

/** Ставка, действующая в этот день: последняя по дате начала, из двух с одной датой та, что задана позже. rates: ставки одного человека в одном филиале по порядку. */
export const rateOn = (rates, day) => { let r = null; for (const x of rates) if (x.from <= day) r = x; return r; };
/** Оклад за месяц по дням: приём, увольнение и смена ставки посреди месяца считаются пропорционально. Возвращает { валюта: сумма }. */
export function salary(rates, month, from, to) {
  const first = month + '-01', last = lastDay(month), days = +last.slice(8), sum = {};
  for (let d = from && from > first ? from : first; d <= last && (!to || d <= to); d = addDays(d, 1)) {
    const r = rateOn(rates, d);
    if (r?.amount) sum[r.currency] = (sum[r.currency] || 0) + r.amount;
  }
  return Object.fromEntries(Object.entries(sum).map(([c, v]) => [c, Math.round(v / days)]).filter(([, v]) => v > 0));
}
export const plus = (o, k, v) => { o[k] = (o[k] || 0) + v; return o; };
/** Знак записи в расходах: удержание их уменьшает, выплата не меняет. */
export const cost = (e) => ({ accrual: e.amount, bonus: e.amount, deduction: -e.amount }[e.kind] ?? 0);
