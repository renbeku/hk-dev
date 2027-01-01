// Кабинет медцентра: зарплаты и расходы. Владелец видит всё, управляющий только свои филиалы и без окладов владельца, других управляющих и своего.
// Суммы не попадают ни в историю действий, ни в панель HealKap.
import { randomUUID } from 'node:crypto';
import { tx, HttpError, validateReason } from '../lib.js';
import { clinicAudit, needStepup } from '../clinic.js';
import { KEY, keepPerson, loadPeople, payScope, paysPerson } from '../clinic-people.js';
import { addPay, addRate, cost, loadPay, loadRates, monthOf, plus, rateOn, salary, shift, valid } from '../clinic-pay.js';
import { addDays, localDay, validDay, zoneOf } from '../zone.js';

const uuid = { type: 'string', format: 'uuid' };
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const MONTH = { type: 'string', pattern: '^20\\d{2}-(0[1-9]|1[0-2])$' }, CUR = { type: 'string', pattern: '^[A-Z]{3}$' };
const sum = (minimum) => ({ type: 'integer', minimum, maximum: 1e12 });
const note = { type: 'string', maxLength: 300 };
const BACK = 12;   // на сколько месяцев назад можно начислить и записать

export default async function (app) {
  const { db, cfg } = app;
  const guard = [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }];
  const staff = (extra = {}) => ({ ...extra, preHandler: guard }), critical = (extra = {}) => ({ ...extra, preHandler: [...guard, async (req) => needStepup(req)] });
  const cid = (req) => req.auth.member.clinic_id, who = (req) => req.auth.member;
  const lock = (q, req) => q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['clinic:' + cid(req)]);
  const totals = (o) => Object.entries(o).map(([currency, amount]) => ({ currency, amount })).sort((a, b) => a.currency.localeCompare(b.currency));

  /** Всё, что нужно любому запросу: видимые филиалы, люди, валюта и сегодняшний день медцентра. branch сужает до одного филиала. */
  async function ground(q, req, branch = null) {
    if (!cfg.fileKey) throw new HttpError(503, 'file_key_missing');
    const all = await payScope(q, req);
    if (branch && all && !all.includes(branch)) throw new HttpError(404, 'branch_not_found');
    const paid = new Set(all ? (await q.query('SELECT person_id AS id FROM clinic_rates WHERE clinic_id = $1 AND branch_id = ANY($2) UNION SELECT person_id FROM clinic_pay WHERE clinic_id = $1 AND branch_id = ANY($2)', [cid(req), all])).rows.map((r) => r.id) : []);
    const people = (await loadPeople(q, cid(req))).filter((p) => paysPerson(req, p, all, paid));
    const c = (await q.query('SELECT currency FROM clinics WHERE user_id = $1', [cid(req)])).rows[0], tz = await zoneOf(q, cid(req));
    const branches = new Map((await q.query(`SELECT id, name, archived_at IS NOT NULL AS closed, to_char(archived_at AT TIME ZONE $2, 'YYYY-MM-DD') AS until FROM clinic_branches WHERE clinic_id = $1`, [cid(req), tz])).rows.map((b) => [b.id, b]));
    return { all, scope: branch ? [branch] : all, people, byRow: new Map(people.filter((p) => p.row).map((p) => [p.row.id, p])), currency: c.currency, today: localDay(new Date(), tz), branches };
  }
  const person = (g, key) => { const p = g.people.find((x) => x.key === key || (x.member && 'm:' + x.member.id === key) || (x.doctor && 'd:' + x.doctor.id === key)); if (!p) throw new HttpError(404, 'not_found'); return p; };
  const checkMonth = (g, m) => { const now = monthOf(g.today); if (m > now || m < shift(now, -BACK)) throw new HttpError(400, 'bad_month'); };
  const group = (list, f) => { const m = new Map(); for (const x of list) { const k = f(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; };

  /**
   * Что осталось начислить за месяц: человек, филиал, валюта, сумма. stale: оклад уже начислен, но после этого сменилась ставка или день увольнения.
   */
  function due(g, rates, pay, month) {
    const out = [], stale = [], done = group(valid(pay).filter((e) => e.kind === 'accrual' && e.month === month), (e) => e.person_id + e.branch_id);
    for (const [k, list] of group(rates.filter((r) => g.byRow.has(r.person_id)), (r) => r.person_id + r.branch_id)) {
      const p = g.byRow.get(list[0].person_id), b = g.branches.get(list[0].branch_id), to = [p.endedOn, b.until].filter(Boolean).sort()[0];
      if (p.over && !p.endedOn) continue;
      const want = salary(list, month, p.startedOn, to), was = done.get(k);
      if (!was) for (const [currency, amount] of Object.entries(want)) out.push({ p, branch_id: b.id, currency, amount });
      else if (JSON.stringify(totals(want)) !== JSON.stringify(totals(was.reduce((o, e) => plus(o, e.currency, e.amount), {})))) stale.push({ p, branch_id: b.id });
    }
    return { out, stale };
  }
  const about = (p) => ({ key: p.key, name: p.name, kind: p.kind, post: p.post === 'owner' ? null : p.post, role: p.member?.role ?? null, position: p.position, specialty: p.specialty, departments: p.departments, over: p.over });
  /** Итог по записям одного человека: по каждой валюте начислено, выплачено, остаток и долг прошлых месяцев. */
  function sums(list, month) {
    const by = {};
    for (const e of list) {
      const s = by[e.currency] ??= { currency: e.currency, base: 0, bonus: 0, deduction: 0, paid: 0, before: 0 };
      if (e.month < month) s.before += e.kind === 'payout' ? -e.amount : cost(e);
      else s[{ accrual: 'base', payout: 'paid' }[e.kind] || e.kind] += e.amount;
    }
    return Object.values(by).map((s) => ({ ...s, accrued: s.base + s.bonus - s.deduction, left: s.before + s.base + s.bonus - s.deduction - s.paid })).filter((s) => s.base || s.bonus || s.deduction || s.paid || s.before);
  }
  const rateNow = (rates, day) => [...group(rates, (r) => r.branch_id).values()].map((l) => rateOn(l, day)).filter((r) => r?.amount).map((r) => ({ branchId: r.branch_id, amount: r.amount, currency: r.currency }));

  app.get('/pay', staff({ schema: { querystring: obj({ month: MONTH, branch: uuid }) } }), async (req) => {
    const g = await ground(db, req, req.query.branch), now = monthOf(g.today), month = req.query.month || now;
    if (month > now) throw new HttpError(400, 'bad_month');
    const [rates, pay] = [await loadRates(db, cfg, cid(req), g.scope), await loadPay(db, cfg, cid(req), g.scope, { till: month })];
    const d = month >= shift(now, -BACK) ? due(g, rates, pay, month) : { out: [], stale: [] }, mine = group(valid(pay), (e) => e.person_id), byRate = group(rates, (r) => r.person_id);
    const day = month === now ? g.today : addDays(shift(month, 1) + '-01', -1);
    const list = g.people.filter((p) => !g.scope || !p.branchIds || p.branchIds.some((b) => g.scope.includes(b)) || mine.has(p.row?.id) || byRate.has(p.row?.id)).map((p) => ({
      ...about(p), rates: p.over ? [] : rateNow(byRate.get(p.row?.id) || [], day), sums: sums(mine.get(p.row?.id) || [], month),
      due: d.out.filter((x) => x.p === p).map((x) => ({ branchId: x.branch_id, currency: x.currency, amount: x.amount })), stale: d.stale.filter((x) => x.p === p).map((x) => x.branch_id),
    })).filter((p) => !p.over || p.sums.length || p.due.length).sort((a, b) => a.over - b.over || a.name.localeCompare(b.name));
    return { month, now, first: shift(now, -BACK), currency: g.currency, whole: who(req).role === 'owner', people: list, due: totals(d.out.reduce((o, x) => plus(o, x.currency, x.amount), {})), count: new Set(d.out.map((x) => x.p)).size };
  });

  app.get('/pay/person/:key', staff({ schema: { params: obj({ key: KEY }, ['key']) } }), async (req) => {
    const g = await ground(db, req), p = person(g, req.params.key), id = p.row?.id;
    const rates = id ? await loadRates(db, cfg, cid(req), g.scope, id) : [], pay = id ? await loadPay(db, cfg, cid(req), g.scope, { person: id }) : [];
    const mine = p.branchIds || [...g.branches.keys()], open = [...g.branches.values()].filter((b) => !b.closed && (!g.all || g.all.includes(b.id)));
    return { ...about(p), startedOn: p.startedOn, endedOn: p.endedOn, currency: g.currency, month: monthOf(g.today), first: shift(monthOf(g.today), -BACK), today: g.today,
      branches: [...open.filter((b) => mine.includes(b.id)), ...open.filter((b) => !mine.includes(b.id))].map((b) => b.id), rates: rateNow(rates, g.today), sums: sums(valid(pay), ''),
      log: rates.map((r) => ({ id: r.id, branchId: r.branch_id, from: r.from, amount: r.amount, currency: r.currency, who: r.member_name, ts: r.created_at })).reverse(),
      entries: pay.map((e) => ({ id: e.id, kind: e.kind, branchId: e.branch_id, month: e.month, amount: e.amount, currency: e.currency, note: e.note, who: e.member_name, ts: e.created_at, reversed: e.reversed, reverses: e.reverses, ...(e.op && e.member_id === who(req).id ? { op: e.op } : {}) })).reverse() };
  });

  const place = (g, b) => { const x = g.branches.get(b); if (!x || (g.all && !g.all.includes(b))) throw new HttpError(404, 'branch_not_found'); return x; };
  /** Строка истории без суммы. lead: касается управляющего или владельца, другим управляющим она не видна. */
  const trace = (q, req, action, p, branch, after) => clinicAudit(q, { req, action: 'pay.' + action, target: p.name, branch, after: { ...after, ...(p.lead ? { lead: true } : {}) } });

  app.post('/pay/rates', critical({ schema: { body: obj({ key: KEY, branchId: uuid, amount: sum(0), from: { type: 'string', format: 'date' } }, ['key', 'branchId', 'amount', 'from']) } }), (req) => tx(db, async (q) => {
    await lock(q, req);
    const b = req.body, g = await ground(q, req), p = person(g, b.key);
    if (p.over) throw new HttpError(409, 'bad_state');
    if (place(g, b.branchId).closed) throw new HttpError(404, 'branch_not_found');
    if (!validDay(b.from) || b.from < addDays(g.today, -366) || b.from > addDays(g.today, 366)) throw new HttpError(400, 'bad_date');
    const person_id = await keepPerson(q, cid(req), p);
    await addRate(q, cfg, { id: randomUUID(), clinic_id: cid(req), person_id, branch_id: b.branchId, from: b.from, currency: g.currency, amount: b.amount, who: who(req) });
    await trace(q, req, 'rate', p, b.branchId, { since: b.from });
    return { key: 'p:' + person_id };
  }));

  /** Начислить оклады за месяц всем, кому они ещё не начислены. expect: итог, который человек видел перед нажатием. Если он уже другой, ничего не записывается. */
  app.post('/pay/accrue', critical({ schema: { body: obj({ month: MONTH, branch: uuid, key: KEY, expect: { type: 'array', maxItems: 20, items: obj({ currency: CUR, amount: sum(1) }, ['currency', 'amount']) } }, ['month', 'expect']) } }), (req) => tx(db, async (q) => {
    await lock(q, req);
    const b = req.body, g = await ground(q, req, b.branch); checkMonth(g, b.month);
    let { out } = due(g, await loadRates(q, cfg, cid(req), g.scope), await loadPay(q, cfg, cid(req), g.scope, { till: b.month }), b.month);
    if (b.key) { const p = person(g, b.key); out = out.filter((x) => x.p === p); }
    if (!out.length) throw new HttpError(409, 'nothing_due');
    const key = (l) => JSON.stringify(l.map((x) => [x.currency, x.amount]).sort());
    if (key(totals(out.reduce((o, x) => plus(o, x.currency, x.amount), {}))) !== key(b.expect)) throw new HttpError(409, 'pay_changed');
    for (const x of out) await addPay(q, cfg, { id: randomUUID(), clinic_id: cid(req), person_id: await keepPerson(q, cid(req), x.p), branch_id: x.branch_id, department_id: x.p.deptBranch.get(x.branch_id), position: x.p.job, kind: 'accrual', month: b.month, currency: x.currency, amount: x.amount, who: who(req) });
    for (const [branch, list] of group(out, (x) => x.branch_id)) {
      const n = new Set(list.map((x) => x.p)).size;
      if (n === 1) await trace(q, req, 'accrue', list[0].p, branch, { month: b.month });
      else await clinicAudit(q, { req, action: 'pay.accrue', branch, after: { month: b.month, count: n } });
    }
    return { count: new Set(out.map((x) => x.p)).size };
  }));

  /** Премия, удержание или выплата. Выплатить можно и до начисления: это аванс. Валюта по умолчанию та, что выбрана в медцентре, или та, в которой уже есть записи. */
  app.post('/pay/entries', critical({ schema: { body: obj({ op: uuid, key: KEY, branchId: uuid, kind: { enum: ['bonus', 'deduction', 'payout'] }, month: MONTH, amount: sum(1), currency: CUR, note }, ['op', 'key', 'branchId', 'kind', 'month', 'amount']) } }), (req) => tx(db, async (q) => {
    await lock(q, req);
    const b = req.body, g = await ground(q, req), p = person(g, b.key), currency = b.currency || g.currency;
    checkMonth(g, b.month); place(g, b.branchId);
    if (currency !== g.currency && !(p.row && (await loadPay(q, cfg, cid(req), g.scope, { person: p.row.id })).some((e) => e.currency === currency))) throw new HttpError(400, 'bad_currency');
    const person_id = await keepPerson(q, cid(req), p);
    if (await addPay(q, cfg, { id: randomUUID(), clinic_id: cid(req), person_id, branch_id: b.branchId, department_id: p.deptBranch.get(b.branchId), position: p.job, kind: b.kind, month: b.month, currency, amount: b.amount, note: (b.note || '').trim(), op: b.op, who: who(req) })) await trace(q, req, b.kind, p, b.branchId, { month: b.month });
    return { key: 'p:' + person_id };
  }));

  /** Обратная запись: ошибочное начисление или выплата перестают действовать, обе строки остаются видны. */
  app.post('/pay/entries/:id/reverse', critical({ schema: { params: obj({ id: uuid }, ['id']), body: obj({ reason: note }, ['reason']) } }), (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      await lock(q, req);
      const g = await ground(q, req), e = (await q.query('SELECT person_id FROM clinic_pay WHERE id = $1 AND clinic_id = $2', [req.params.id, cid(req)])).rows[0], p = e && g.byRow.get(e.person_id);
      const x = p && (await loadPay(q, cfg, cid(req), g.scope, { person: e.person_id })).find((y) => y.id === req.params.id);
      if (!x) throw new HttpError(404, 'not_found');
      if (x.kind === 'reversal' || x.reversed) throw new HttpError(409, 'bad_state');
      await addPay(q, cfg, { id: randomUUID(), clinic_id: cid(req), person_id: x.person_id, branch_id: x.branch_id, department_id: x.department_id, position: x.position, kind: 'reversal', month: x.month, currency: x.currency, amount: x.amount, note: reason, reverses: x.id, who: who(req) });
      await trace(q, req, 'reverse', p, x.branch_id, { month: x.month });
      return { ok: true };
    });
  });

  /** Расходы за месяц и за прошлый: по филиалам, отделениям и должностям. Расход это начисленное: оклад и премии без удержаний. */
  app.get('/pay/report', staff({ schema: { querystring: obj({ month: MONTH, branch: uuid }) } }), async (req) => {
    const g = await ground(db, req, req.query.branch), now = monthOf(g.today), month = req.query.month || now, prev = shift(month, -1);
    if (month > now) throw new HttpError(400, 'bad_month');
    const list = valid(await loadPay(db, cfg, cid(req), g.scope, { till: month })).filter((e) => e.month >= prev && g.byRow.has(e.person_id));
    const names = new Map((await db.query('SELECT id, name, branch_id FROM clinic_departments WHERE clinic_id = $1', [cid(req)])).rows.map((d) => [d.id, d]));
    const cut = (f, v = cost) => [...group(list.filter((e) => v(e)), (e) => JSON.stringify([f(e), e.currency]))].map(([k, l]) => { const [id, currency] = JSON.parse(k), of = (m) => l.filter((e) => e.month === m).reduce((s, e) => s + v(e), 0); return { id, currency, amount: of(month), before: of(prev) }; }).sort((a, b) => b.amount - a.amount || b.before - a.before);
    return { month, now, whole: who(req).role === 'owner', total: cut(() => null), paid: cut(() => null, (e) => (e.kind === 'payout' ? e.amount : 0)),
      branches: cut((e) => e.branch_id).map((x) => ({ ...x, name: g.branches.get(x.id).name })), departments: cut((e) => e.department_id).map((x) => ({ ...x, name: names.get(x.id)?.name ?? null, branchId: names.get(x.id)?.branch_id ?? null })), positions: cut((e) => e.position) };
  });
}
