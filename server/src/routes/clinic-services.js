// Кабинет медцентра: каталог услуг, цены, их история и отложенные изменения.
// На страницу медцентра каталог попадает заявкой, которую проверяет модератор (profile_change_requests, как и остальные данные страницы).
import { tx, HttpError } from '../lib.js';
import { clinicAudit } from '../clinic.js';
import { localDay, validDay } from '../zone.js';
import { notify } from '../notify.js';
import { upsertChange } from './profile-changes.js';

const uuid = { type: 'string', format: 'uuid' };
const text = (max, min = 0) => ({ type: 'string', minLength: min, maxLength: max, pattern: '^[^<>{}\\[\\]\\\\]*$' });
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const money = { type: 'integer', minimum: 0, maximum: 10000000000 };   // в сотых долях
const ids = (max) => ({ type: 'array', maxItems: max, uniqueItems: true, items: uuid });
// Именно список типов: с anyOf пустое значение превратилось бы в 0 или пустую строку.
const orNull = (s) => ({ ...s, type: [s.type, 'null'] });
const byId = { params: obj({ id: uuid }) };
const LIMIT = 1000;

const FIELDS = { category: text(120, 1), subcategory: text(120), name: text(120, 1), descr: text(200), minutes: { type: 'integer', minimum: 5, maximum: 240 }, price: money, sale: orNull(money),
  doctors: ids(300), branches: ids(100), parts: ids(30), public: { type: 'boolean' }, online: { type: 'boolean' }, confirm: { type: 'boolean' },
  prices: { type: 'array', maxItems: 200, items: obj({ doctorId: orNull(uuid), branchId: orNull(uuid), price: money }, ['price']) } };
const ROW = `SELECT s.*, coalesce((SELECT json_agg(json_build_object('doctorId', p.doctor_id, 'branchId', p.branch_id, 'price', p.price)) FROM clinic_service_prices p WHERE p.service_id = s.id), '[]') AS prices FROM clinic_services s`;
const shape = (s) => ({ id: s.id, category: s.category, subcategory: s.subcategory, name: s.name, descr: s.descr, minutes: s.minutes, price: Number(s.price), sale: s.sale == null ? null : Number(s.sale),
  doctors: s.doctors, branches: s.branches, parts: s.parts, public: s.public, online: s.online, confirm: s.confirm, archived: !!s.archived_at, prices: s.prices });
const costOf = (s) => ({ price: Number(s.price), sale: s.sale == null ? null : Number(s.sale), prices: s.prices });
/** Список своих цен в одном порядке: иначе та же цена выглядела бы как изменение. */
const canon = (c) => JSON.stringify([c.price, c.sale, c.prices.map((p) => [p.doctorId || '', p.branchId || '', p.price].join('|')).sort()]);

/** Новая цена по правилу: проценты или сумма, затем округление до шага. */
export function applyRule(rule, v) {
  if (v == null) return null;
  const x = rule.percent != null ? v * (1 + rule.percent / 100) : v + rule.amount, step = rule.round || 1;
  return Math.max(0, Math.round(x / step) * step);
}

/** Каталог в том виде, в каком его показывает страница медцентра. */
export async function publicServices(q, clinic) {
  const cur = (await q.query('SELECT currency FROM clinics WHERE user_id = $1', [clinic])).rows[0]?.currency;
  const rows = (await q.query(`${ROW} WHERE s.clinic_id = $1 AND s.public AND s.archived_at IS NULL ORDER BY s.category, s.subcategory, s.name, s.id`, [clinic])).rows, groups = new Map();
  for (const s of rows) {
    const title = s.subcategory ? `${s.category}: ${s.subcategory}` : s.category, c = costOf(s), all = [c.sale ?? c.price, ...c.prices.map((p) => p.price)], min = Math.min(...all);
    const item = { id: s.id, name: s.name, note: s.descr, price: min / 100, cur };
    if (all.some((x) => x !== min)) item.from = true;   // у врачей или филиалов цены разные: показываем «от»
    else if (c.sale != null) item.old = c.price / 100;
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title).push(item);
  }
  return [...groups].map(([title, items]) => ({ title, items }));
}
const same = (a, b) => { const n = (x) => JSON.stringify((x || []).map((g) => [g.title, g.items.map((i) => [i.id, i.name, i.note || '', i.price, i.cur, !!i.from, i.old ?? null])])); return n(a) === n(b); };

/** Сколько стоит услуга у врача в филиале: сначала самая точная своя цена, затем общая со скидкой. То же правило в кабинете: clinic/appts.mjs, costOf. */
export function priceFor(s, doctor, branch) {
  const p = (d, b) => s.prices.find((x) => (x.doctorId || null) === d && (x.branchId || null) === b), own = p(doctor, branch) || p(doctor, null) || p(null, branch);
  return own ? { price: own.price, discount: 0 } : { price: Number(s.price), discount: s.sale == null ? 0 : Number(s.price) - Number(s.sale) };
}
/**
 * Услуги, которые пациент может выбрать при записи к врачу в этом медцентре: только те, что прошли проверку и есть на странице.
 * checked: на странице то же, что в каталоге. Пока новая цена на проверке, пациенту её не показываем.
 */
export async function onlineServices(q, clinic, doctor, id = null) {
  const page = (await q.query('SELECT services FROM profiles WHERE user_id = $1', [clinic])).rows[0]?.services || [], shown = new Map(page.flatMap((g) => g.items).filter((i) => i.id).map((i) => [i.id, i]));
  if (!shown.size) return [];
  const now = new Map((await publicServices(q, clinic)).flatMap((g) => g.items).map((i) => [i.id, i])), cut = (i) => i && JSON.stringify([i.price, i.cur, !!i.from, i.old ?? null]);
  const rows = (await q.query(`${ROW} WHERE s.clinic_id = $1 AND s.public AND s.online AND s.archived_at IS NULL AND (s.doctors = '{}' OR $2 = ANY(s.doctors)) AND ($3::uuid IS NULL OR s.id = $3) ORDER BY s.category, s.subcategory, s.name, s.id`, [clinic, doctor, id])).rows;
  return rows.filter((s) => shown.has(s.id)).map((s) => ({ ...s, title: shown.get(s.id).name, cur: shown.get(s.id).cur, checked: cut(shown.get(s.id)) === cut(now.get(s.id)) }));
}

/** Отправить каталог на проверку. Возвращает false, если на странице уже то же самое. */
async function publish(q, clinic) {
  const now = await publicServices(q, clinic);
  const cur = (await q.query('SELECT services FROM profiles WHERE user_id = $1 FOR UPDATE', [clinic])).rows[0];
  if (!cur) throw new HttpError(404, 'not_found');
  const wait = (await q.query(`SELECT data->'page' AS page FROM profile_change_requests WHERE user_id = $1 AND status = 'pending' FOR UPDATE`, [clinic])).rows[0]?.page || {};
  if (same(now, wait.services || cur.services)) return false;
  await upsertChange(q, clinic, { page: { ...wait, services: now } });
  return true;
}

const lock = (q, clinic) => q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['services:' + clinic]);
const log = (q, id, by, before, after) => q.query('INSERT INTO clinic_service_log(service_id, who, before, after) VALUES($1,$2,$3,$4)', [id, by, before ? JSON.stringify(before) : null, JSON.stringify(after)]);
/** Меняет цены услуг по правилу. Прежние записи пациентов хранят свою цену и не меняются. */
async function run(q, clinic, by, rule) {
  let n = 0;
  for (const s of (await q.query(`${ROW} WHERE s.clinic_id = $1 AND s.id = ANY($2) AND s.archived_at IS NULL`, [clinic, rule.ids])).rows) {
    const was = costOf(s), price = applyRule(rule, was.price), sale = applyRule(rule, was.sale), now = { price, sale: sale != null && sale < price ? sale : null, prices: was.prices.map((p) => ({ ...p, price: applyRule(rule, p.price) })) };
    if (canon(was) === canon(now)) continue;
    await q.query('UPDATE clinic_services SET price = $2, sale = $3, updated_at = now() WHERE id = $1', [s.id, now.price, now.sale]);
    for (const p of now.prices) await q.query('UPDATE clinic_service_prices SET price = $4 WHERE service_id = $1 AND doctor_id IS NOT DISTINCT FROM $2 AND branch_id IS NOT DISTINCT FROM $3', [s.id, p.doctorId, p.branchId, p.price]);
    await log(q, s.id, by, was, now); n++;
  }
  return n;
}

/** Наступил день отложенного изменения: меняем цены и сразу отправляем их на проверку для страницы. */
export async function pricePlansTick(app, now = new Date()) {
  const { db } = app;
  const due = (await db.query(`SELECT p.id, p.clinic_id, to_char(p.day, 'YYYY-MM-DD') AS day, c.timezone FROM clinic_price_plans p JOIN clinics c ON c.user_id = p.clinic_id WHERE p.done_at IS NULL AND p.day <= ($1::timestamptz + interval '1 day')::date ORDER BY p.day, p.created_at`, [now])).rows;
  let n = 0;
  for (const p of due.filter((x) => localDay(now, x.timezone) >= x.day)) await tx(db, async (q) => {
    await lock(q, p.clinic_id);
    const r = (await q.query('UPDATE clinic_price_plans SET done_at = now() WHERE id = $1 AND done_at IS NULL RETURNING rule, who', [p.id])).rows[0]; if (!r) return;
    await run(q, p.clinic_id, r.who, r.rule);
    await publish(q, p.clinic_id);
    await notify(q, app, p.clinic_id, { kind: 'clinic_prices', title: 'Цены изменены по плану', body: 'Новые цены уже действуют в записях. На странице медцентра они появятся после проверки.', open: 'services' });
    n++;
  }).catch((e) => app.log.error({ err: e.message, id: p.id }, 'price plan failed'));
  return n;
}

export default async function (app) {
  const { db } = app;
  const staff = (extra = {}) => ({ ...extra, preHandler: [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }] });
  const cid = (req) => req.auth.member.clinic_id, who = (req) => req.auth.member.full_name;
  const one = async (q, clinic, id) => { const s = (await q.query(`${ROW} WHERE s.id = $1 AND s.clinic_id = $2`, [id, clinic])).rows[0]; if (!s) throw new HttpError(404, 'service_not_found'); return s; };

  app.get('/services', staff(), async (req) => {
    const c = cid(req);
    const [items, plans, org, now, page, change, docs] = await Promise.all([
      db.query(`${ROW} WHERE s.clinic_id = $1 ORDER BY s.category, s.subcategory, s.name, s.id`, [c]),
      db.query(`SELECT id, to_char(day, 'YYYY-MM-DD') AS day, rule, who FROM clinic_price_plans WHERE clinic_id = $1 AND done_at IS NULL ORDER BY day, created_at`, [c]),
      db.query('SELECT currency FROM clinics WHERE user_id = $1', [c]), publicServices(db, c),
      db.query('SELECT services FROM profiles WHERE user_id = $1', [c]),
      db.query(`SELECT status, note, data->'page'->'services' AS services FROM profile_change_requests WHERE user_id = $1 AND data->'page' ? 'services' ORDER BY created_at DESC LIMIT 1`, [c]),
      db.query('SELECT u.id, hk_pub_name(u.display_name, u.role) AS name FROM clinic_staff s JOIN users u ON u.id = s.doctor_id WHERE s.clinic_id = $1 ORDER BY u.display_name', [c]),
    ]);
    const onPage = page.rows[0]?.services || [], r = change.rows[0], wait = r?.status === 'pending' ? r.services : null;
    return { currency: org.rows[0].currency, items: items.rows.map(shape), doctors: docs.rows, plans: plans.rows,
      page: { waiting: !!wait, differs: !same(now, wait || onPage), rejected: r?.status === 'rejected' && same(now, r.services) ? r.note || '' : null, old: items.rows.length ? 0 : onPage.reduce((n, g) => n + g.items.length, 0) } };
  });

  /** Врачи, филиалы и составные части должны быть из этого медцентра. */
  async function check(q, clinic, b, id) {
    if (b.sale != null && b.sale >= b.price) throw new HttpError(400, 'bad_sale');
    const has = async (sql, list) => !list.length || (await q.query(sql, [clinic, [...new Set(list)]])).rows[0].n === new Set(list).size;
    const prices = b.prices || [], some = (k) => prices.map((p) => p[k]).filter(Boolean);
    if (prices.some((p) => !p.doctorId && !p.branchId) || new Set(prices.map((p) => (p.doctorId || '') + (p.branchId || ''))).size !== prices.length) throw new HttpError(400, 'bad_prices');
    if (!(await has('SELECT count(*)::int n FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = ANY($2)', [...(b.doctors || []), ...some('doctorId')]))) throw new HttpError(400, 'doctor_not_found');
    if (!(await has('SELECT count(*)::int n FROM clinic_branches WHERE clinic_id = $1 AND id = ANY($2)', [...(b.branches || []), ...some('branchId')]))) throw new HttpError(400, 'branch_not_found');
    // Комплексная услуга состоит из простых: сама в себя и в другой комплекс она не входит.
    if ((b.parts || []).includes(id) || !(await has(`SELECT count(*)::int n FROM clinic_services WHERE clinic_id = $1 AND id = ANY($2) AND parts = '{}'`, b.parts || []))) throw new HttpError(400, 'bad_parts');
    if (id && b.parts?.length && (await q.query('SELECT 1 FROM clinic_services WHERE clinic_id = $1 AND $2 = ANY(parts)', [clinic, id])).rowCount) throw new HttpError(400, 'bad_parts');
  }
  async function save(q, clinic, by, b, id) {
    await check(q, clinic, b, id);
    const old = id ? await one(q, clinic, id) : null;
    const v = [clinic, b.category.trim(), (b.subcategory || '').trim(), b.name.trim(), (b.descr || '').trim(), b.minutes, b.price, b.sale ?? null, b.doctors || [], b.branches || [], b.parts || [], b.public !== false, b.online !== false, b.confirm !== false];
    if (!v[1] || !v[3]) throw new HttpError(400, 'bad_request');
    if (id) await q.query(`UPDATE clinic_services SET category=$2, subcategory=$3, name=$4, descr=$5, minutes=$6, price=$7, sale=$8, doctors=$9, branches=$10, parts=$11, public=$12, online=$13, confirm=$14, updated_at=now() WHERE id=$15 AND clinic_id=$1`, [...v, id]);
    else id = (await q.query(`INSERT INTO clinic_services(clinic_id, category, subcategory, name, descr, minutes, price, sale, doctors, branches, parts, public, online, confirm) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`, v)).rows[0].id;
    await q.query('DELETE FROM clinic_service_prices WHERE service_id = $1', [id]);
    for (const p of b.prices || []) await q.query('INSERT INTO clinic_service_prices(service_id, doctor_id, branch_id, price) VALUES($1,$2,$3,$4)', [id, p.doctorId || null, p.branchId || null, p.price]);
    const now = costOf(await one(q, clinic, id)), was = old && costOf(old);
    if (!was || canon(was) !== canon(now)) await log(q, id, by, was, now);
    return id;
  }
  const full = async (q, clinic, add) => { if ((await q.query('SELECT count(*)::int n FROM clinic_services WHERE clinic_id = $1', [clinic])).rows[0].n + add > LIMIT) throw new HttpError(409, 'too_many_services'); };
  const body = obj(FIELDS, ['category', 'name', 'minutes', 'price']);
  app.post('/services', staff({ schema: { body } }), (req) => tx(db, async (q) => {
    await lock(q, cid(req)); await full(q, cid(req), 1);
    const id = await save(q, cid(req), who(req), req.body);
    await clinicAudit(q, { req, action: 'service.create', target: req.body.name.trim() });
    return { id };
  }));
  app.put('/services/:id', staff({ schema: { ...byId, body } }), (req) => tx(db, async (q) => {
    await lock(q, cid(req)); await save(q, cid(req), who(req), req.body, req.params.id);
    await clinicAudit(q, { req, action: 'service.edit', target: req.body.name.trim() });
    return { ok: true };
  }));
  // В архив, а не удалить: услуга нужна прежним записям и истории цен.
  app.post('/services/:id/archive', staff({ schema: { ...byId, body: obj({ on: { type: 'boolean' } }, ['on']) } }), (req) => tx(db, async (q) => {
    await lock(q, cid(req));
    const s = await one(q, cid(req), req.params.id), on = req.body.on;
    if (on && (await q.query('SELECT 1 FROM clinic_services WHERE clinic_id = $1 AND $2 = ANY(parts) AND archived_at IS NULL', [cid(req), s.id])).rowCount) throw new HttpError(409, 'service_in_complex');
    await q.query('UPDATE clinic_services SET archived_at = CASE WHEN $2 THEN coalesce(archived_at, now()) END, updated_at = now() WHERE id = $1', [s.id, on]);
    await clinicAudit(q, { req, action: on ? 'service.archive' : 'service.restore', target: s.name });
    return { ok: true };
  }));
  app.get('/services/:id/history', staff({ schema: byId }), async (req) => {
    const s = await one(db, cid(req), req.params.id);
    return (await db.query('SELECT ts, who, before, after FROM clinic_service_log WHERE service_id = $1 ORDER BY id DESC LIMIT 200', [s.id])).rows;
  });

  // Строки из файла Excel. Услуга узнаётся по категории, подкатегории и названию: известная обновляется, новая добавляется.
  // Чего в файле нет (врачи, филиалы, свои цены, состав комплекса), то остаётся как было. Всё или ничего.
  const fileRow = obj(Object.fromEntries(['category', 'subcategory', 'name', 'descr', 'minutes', 'price', 'sale', 'public'].map((k) => [k, FIELDS[k]])), ['category', 'name', 'price']);
  app.post('/services/import', staff({ bodyLimit: 2 * 1024 * 1024, schema: { body: obj({ items: { type: 'array', minItems: 1, maxItems: LIMIT, items: fileRow } }, ['items']) } }), (req) => tx(db, async (q) => {
    const c = cid(req), key = (s) => [s.category, s.subcategory || '', s.name].map((x) => x.trim().toLowerCase()).join('\n'); await lock(q, c);
    const known = new Map((await q.query(`${ROW} WHERE s.clinic_id = $1 AND s.archived_at IS NULL`, [c])).rows.map((s) => [key(s), shape(s)])), seen = new Set();
    let added = 0, changed = 0;
    await full(q, c, req.body.items.filter((i) => !known.has(key(i))).length);
    for (const i of req.body.items) {
      if (seen.has(key(i))) throw new HttpError(400, 'bad_file'); seen.add(key(i));
      const old = known.get(key(i));
      if (!old) { await save(q, c, who(req), { minutes: 30, ...i }); added++; continue; }
      const now = { ...old, ...i };
      if (i.sale === undefined && now.sale != null && now.sale >= now.price) now.sale = null;   // прежняя скидка потеряла смысл
      if (Object.keys(i).every((k) => (typeof i[k] === 'string' ? i[k].trim() : i[k]) === old[k])) continue;
      await save(q, c, who(req), now, old.id); changed++;
    }
    if (added || changed) await clinicAudit(q, { req, action: 'service.file', target: String(added + changed) });
    return { added, changed };
  }));

  // ---- Массовое изменение цен: сразу или в выбранный день ----
  const zone = async (q, clinic) => (await q.query('SELECT timezone FROM clinics WHERE user_id = $1', [clinic])).rows[0].timezone;
  app.post('/services/prices', staff({ schema: { body: obj({ ids: { ...ids(LIMIT), minItems: 1 }, percent: { type: 'number', minimum: -99, maximum: 1000 }, amount: { type: 'integer', minimum: -10000000000, maximum: 10000000000 }, round: { type: 'integer', minimum: 1, maximum: 10000000 }, day: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' } }, ['ids']) } }), (req) => tx(db, async (q) => {
    const { day, ...rule } = req.body, c = cid(req);
    if ((rule.percent == null) === (rule.amount == null) || !(rule.percent || rule.amount)) throw new HttpError(400, 'bad_rule');
    await lock(q, c);
    const names = `${rule.ids.length}`;
    if (day) {
      if (!validDay(day) || day <= localDay(new Date(), await zone(q, c))) throw new HttpError(400, 'bad_day');
      if ((await q.query('SELECT count(*)::int n FROM clinic_price_plans WHERE clinic_id = $1 AND done_at IS NULL', [c])).rows[0].n >= 20) throw new HttpError(409, 'too_many_plans');
      await q.query('INSERT INTO clinic_price_plans(clinic_id, day, rule, who) VALUES($1,$2,$3,$4)', [c, day, JSON.stringify(rule), who(req)]);
      await clinicAudit(q, { req, action: 'service.plan', target: day });
      return { planned: true };
    }
    const n = await run(q, c, who(req), rule);
    await clinicAudit(q, { req, action: 'service.prices', target: names });
    return { changed: n };
  }));
  app.post('/services/plans/:id/cancel', staff({ schema: byId }), (req) => tx(db, async (q) => {
    const r = await q.query('DELETE FROM clinic_price_plans WHERE id = $1 AND clinic_id = $2 AND done_at IS NULL', [req.params.id, cid(req)]);
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    await clinicAudit(q, { req, action: 'service.plan_cancel' });
    return { ok: true };
  }));

  // ---- Страница медцентра ----
  app.post('/services/publish', staff(), (req) => tx(db, async (q) => {
    await lock(q, cid(req));
    if (!(await q.query('SELECT 1 FROM clinic_services WHERE clinic_id = $1 LIMIT 1', [cid(req)])).rowCount || !(await publish(q, cid(req)))) throw new HttpError(400, 'nothing_to_change');
    await clinicAudit(q, { req, action: 'service.publish' });
    return { ok: true };
  }));
  // Услуги, которые раньше заполняли на странице, переносятся в каталог один раз, пока он пуст.
  app.post('/services/from-page', staff(), (req) => tx(db, async (q) => {
    const c = cid(req); await lock(q, c);
    if ((await q.query('SELECT 1 FROM clinic_services WHERE clinic_id = $1 LIMIT 1', [c])).rowCount) throw new HttpError(409, 'catalog_not_empty');
    const old = (await q.query('SELECT services FROM profiles WHERE user_id = $1', [c])).rows[0]?.services || []; let n = 0;
    for (const g of old) for (const i of g.items) { await save(q, c, who(req), { category: g.title, name: i.name.slice(0, 120), descr: i.note || '', minutes: 30, price: Math.round((i.price || 0) * 100) }); n++; }
    if (!n) throw new HttpError(400, 'nothing_to_change');
    await clinicAudit(q, { req, action: 'service.import', target: String(n) });
    return { added: n };
  }));
}
