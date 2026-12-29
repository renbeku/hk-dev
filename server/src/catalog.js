// Каталог услуг медцентра: чтение и то, что с ним происходит, когда врач уходит. Правка каталога: routes/clinic-services.js.
import { notify } from './notify.js';

// here: врачи услуги, которые и сейчас работают в медцентре. Цены тех, кто ушёл, не отдаются.
const ROW = `SELECT s.*, ARRAY(SELECT x.id FROM unnest(s.doctors) WITH ORDINALITY x(id, n) JOIN clinic_staff t ON t.clinic_id = s.clinic_id AND t.doctor_id = x.id ORDER BY x.n) AS here, coalesce((SELECT json_agg(json_build_object('doctorId', p.doctor_id, 'branchId', p.branch_id, 'price', p.price)) FROM clinic_service_prices p WHERE p.service_id = s.id AND (p.doctor_id IS NULL OR EXISTS (SELECT 1 FROM clinic_staff t WHERE t.clinic_id = s.clinic_id AND t.doctor_id = p.doctor_id))), '[]') AS prices FROM clinic_services s`;
/**
 * Услуги с нынешними врачами. where: условие по s. Все врачи услуги ушли: lost, она скрыта от пациентов и из записи, пока ей не назначат новых,
 * а прежний список остаётся: пустой означал бы «оказывают все врачи».
 */
export const services = async (q, where, args) => (await q.query(`${ROW} WHERE ${where}`, args)).rows.map(({ here, ...s }) => { const lost = s.doctors.length > 0 && !here.length; return { ...s, lost, doctors: lost ? s.doctors : here }; });
export const costOf = (s) => ({ price: Number(s.price), sale: s.sale == null ? null : Number(s.sale), prices: s.prices });

/** Каталог в том виде, в каком его показывает страница медцентра. */
export async function publicServices(q, clinic) {
  const cur = (await q.query('SELECT currency FROM clinics WHERE user_id = $1', [clinic])).rows[0]?.currency;
  const rows = (await services(q, 's.clinic_id = $1 AND s.public AND s.archived_at IS NULL ORDER BY s.category, s.subcategory, s.name, s.id', [clinic])).filter((s) => !s.lost), groups = new Map();
  for (const s of rows) {
    const title = s.subcategory ? `${s.category}: ${s.subcategory}` : s.category, c = costOf(s), all = [c.sale ?? c.price, ...c.prices.map((p) => p.price)], min = Math.min(...all);
    const item = { id: s.id, name: s.name, note: s.descr, price: min / 100, cur };
    if (all.some((x) => x !== min)) item.from = true;   // у врачей или филиалов цены разные: показываем «от»
    else if (c.sale != null) item.old = c.price / 100;
    // Только у анализов: подготовка, срок результата и «можно без записи». Проверяются вместе со страницей.
    if (s.prep) item.prep = s.prep;
    if (s.ready_days != null) item.ready = s.ready_days;
    if (s.walk_in) item.walkIn = true;
    if (!groups.has(title)) groups.set(title, []);
    groups.get(title).push(item);
  }
  return [...groups].map(([title, items]) => ({ title, items }));
}
/** Одно ли и то же на странице и в каталоге. */
export const sameServices = (a, b) => { const n = (x) => JSON.stringify((x || []).map((g) => [g.title, g.items.map((i) => [i.id, i.name, i.note || '', i.price, i.cur, !!i.from, i.old ?? null, i.prep || '', i.ready ?? null, !!i.walkIn])])); return n(a) === n(b); };

const lines = (groups) => new Map((groups || []).flatMap((g) => g.items.map((i) => [i.id, i])));
/** То же на странице или в заявке: меняются только услуги, которых коснулся уход, и только если там стоит прежняя строка каталога. */
function patched(groups, before, after) {
  const eq = (a, b) => sameServices([{ title: '', items: [a] }], [{ title: '', items: [b] }]);
  return (groups || []).map((g) => ({ ...g, items: g.items.flatMap((i) => { const a = before.get(i.id), b = after.get(i.id); return !a || !eq(i, a) ? [i] : b ? [eq(a, b) ? i : b] : []; }) })).filter((g) => g.items.length);
}
/**
 * Врачи уходят из медцентра: act удаляет их из clinic_staff. Их цены и услуги, которые оказывали только они, сразу пропадают и со страницы:
 * нового там ничего не появляется, поэтому проверка не нужна. О скрытых услугах медцентр узнаёт. Возвращает ответ act.
 */
export async function withoutDoctors(q, app, clinic, act) {
  await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['services:' + clinic]);
  const open = () => services(q, 's.clinic_id = $1 AND s.archived_at IS NULL ORDER BY s.name, s.id', [clinic]);
  const had = new Set((await open()).filter((s) => !s.lost).map((s) => s.id)), before = lines(await publicServices(q, clinic));
  const r = await act(), after = lines(await publicServices(q, clinic)), hidden = (await open()).filter((s) => s.lost && had.has(s.id));
  const page = (await q.query('SELECT services FROM profiles WHERE user_id = $1 FOR UPDATE', [clinic])).rows[0]?.services, next = patched(page, before, after);
  if (page && !sameServices(page, next)) await q.query('UPDATE profiles SET services = $2, updated_at = now() WHERE user_id = $1', [clinic, JSON.stringify(next)]);
  const wait = (await q.query(`SELECT id, data->'page'->'services' AS services FROM profile_change_requests WHERE user_id = $1 AND status = 'pending' AND data->'page' ? 'services' FOR UPDATE`, [clinic])).rows[0];
  if (wait) { const w = patched(wait.services, before, after); if (!sameServices(wait.services, w)) await q.query(`UPDATE profile_change_requests SET data = jsonb_set(data, '{page,services}', $2::jsonb) WHERE id = $1`, [wait.id, JSON.stringify(w)]); }
  if (hidden.length) await notify(q, app, clinic, { kind: 'clinic_services', title: 'Услуги без врача скрыты', body: `${hidden.slice(0, 3).map((s) => s.name).join(', ')}. Всего услуг: ${hidden.length}. Врач, который их оказывал, больше не работает в медцентре. Назначьте другого в разделе «Услуги и цены».`, open: 'services' });
  return r;
}
