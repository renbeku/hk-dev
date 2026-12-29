// Будущие записи не должны теряться, когда врач уходит из медцентра, а врача, пациента или медцентр блокируют или удаляют.
// Уход врача: записи сначала показываем, затем их переносят или отменяют. Удаление аккаунта: записи отменяются, время свободно, вторая сторона и медцентр узнают.
// Блокировка бывает временной, поэтому записи остаются и всех предупреждаем. Запись вне кабинета медцентра перенести некому:
// если врач не вернулся за сутки до приёма, она отменяется сама (apptCareTick).
import { audit, tx, HttpError } from './lib.js';
import { ACTIVE_SQL, apptLog, lockAppts, unconfirmed } from './clinic-book.js';
import { clinicAudit } from './clinic.js';
import { endDoctors } from './clinic-acting.js';
import { when } from './booking.js';
import { careName } from './names.js';
import { notify } from './notify.js';
import { localDay, localTime, TZ } from './zone.js';

const FUTURE = `a.status IN ${ACTIVE_SQL} AND a.starts_at > now()`;
const MINE = '$1::uuid IN (a.doctor_id, a.patient_id, a.clinic_id)';
const DAY = 864e5;

const list = async (q, where, args) => (await q.query(`SELECT a.id, a.number, a.ver, a.status, a.starts_at, a.minutes, a.service, a.clinic_id, a.member_id, a.branch_id, a.doctor_id, a.patient_id,
    coalesce(b.timezone, c.timezone, '${TZ}') AS tz, d.display_name AS doctor, d.role AS doctor_role, coalesce(cp.name, p.display_name, 'Пациент') AS patient, o.display_name AS clinic
  FROM appointments a JOIN users d ON d.id = a.doctor_id LEFT JOIN users p ON p.id = a.patient_id LEFT JOIN users o ON o.id = a.clinic_id LEFT JOIN clinic_patients cp ON cp.id = a.clinic_patient_id
  LEFT JOIN clinic_branches b ON b.id = a.branch_id LEFT JOIN clinics c ON c.user_id = coalesce(a.clinic_id, a.doctor_id)
  WHERE ${FUTURE} AND ${where} ORDER BY a.starts_at, a.id FOR UPDATE OF a`, args)).rows;
const doctorOf = (a) => careName(a.doctor, a.doctor_role) || 'Врач';
// Медцентр без кабинета сотрудников принимает сам: в записи он стоит на месте врача.
const lab = (a) => !!a.clinic_id && a.doctor_id === a.clinic_id;   // запись на анализы: лаборатория стоит на месте врача
const side = (a) => (lab(a) ? 'Лаборатория' : a.doctor_role === 'clinic' ? 'Медцентр' : 'Врач');
const time = (a) => when(a.starts_at, a.tz);
const docTime = (a) => when(a.starts_at, TZ);   // врачу время в поясе его графика, а не филиала

/** Замки на всё, что связано с будущими записями человека. Брать до изменения его строки в users. */
export async function lockUserAppts(q, id) {
  // Медцентры врача нужны все, где есть его записи: при стирании меняются и прошлые.
  const rows = (await q.query(`SELECT a.clinic_id, a.doctor_id FROM appointments a WHERE (${FUTURE} AND ${MINE}) OR (a.doctor_id = $1 AND a.clinic_id IS NOT NULL) UNION SELECT clinic_id, doctor_id FROM clinic_staff WHERE doctor_id = $1`, [id])).rows;
  await lockAppts(q, rows.map((r) => r.clinic_id), [id, ...rows.map((r) => r.doctor_id)]);
  await list(q, MINE, [id]);   // и сами записи: их отмена из приложения идёт в том же порядке
}

/** Отменить записи. titles: кому и с каким заголовком сообщить ({ patient, doctor, clinic }), без заголовка молчим. by: кто отменил. */
async function cancel(q, app, rows, { who, reason, titles, by = null, req, journal = false }) {
  for (const a of rows) {
    await q.query(`UPDATE appointments SET status = 'cancelled', cancelled_by = $2, ver = ver + 1 WHERE id = $1`, [a.id, by]);
    if (a.clinic_id) await apptLog(q, app?.cfg, a.id, { who, action: 'status', before: { status: a.status }, after: { status: 'cancelled' }, reason: app?.cfg?.fileKey ? reason : null });
    if (a.clinic_id && req?.auth?.member) await clinicAudit(q, { req, action: 'appt.cancel', target: '№ ' + a.number, doctor: a.doctor_id, branch: a.branch_id });
    if (journal) await audit(q, { req, action: 'record.cancel', targetType: 'appointment', targetId: a.id, before: { status: a.status, startsAt: a.starts_at }, after: { status: 'cancelled' }, reason });
    const kind = 'appt_cancelled';
    if (titles.patient && a.patient_id) await notify(q, app, a.patient_id, { kind, title: typeof titles.patient === 'function' ? titles.patient(a) : titles.patient, body: `${doctorOf(a)} · ${time(a)}`, open: 'appointments', actor: a.doctor_id, who: doctorOf(a) });
    if (titles.doctor && !unconfirmed(a) && !lab(a)) await notify(q, app, a.doctor_id, { kind, title: titles.doctor, body: `${a.patient} · ${docTime(a)}`, open: 'schedule', actor: a.patient_id, who: a.patient });
    if (titles.clinic && a.clinic_id) await notify(q, app, a.clinic_id, { kind, title: titles.clinic, body: `№ ${a.number} · ${time(a)}`, open: 'board' });
  }
  return rows.length;
}

/**
 * Врачи уходят из медцентра. Есть будущие записи: без agreed отвечаем doctor_has_appts и списком, с agreed отменяем их.
 * names: можно ли показать имена пациентов. sees: какие записи видны сотруднику с доступом не ко всему медцентру: чужие только считаем (hidden),
 * и отменить их вместе со своими он не может (appts_other_scope). Возвращает число отменённых. Вызывать до удаления строк clinic_staff.
 */
export async function leaveClinic(q, app, { clinic, doctors, agreed, names = true, sees = () => true, ...how }) {
  await lockAppts(q, [clinic], doctors);
  const rows = await list(q, 'a.clinic_id = $1 AND a.doctor_id = ANY($2::uuid[])', [clinic, doctors]);
  const seen = rows.filter(sees), hidden = rows.length - seen.length;
  if (agreed && hidden) throw new HttpError(403, 'appts_other_scope');
  if (rows.length && !agreed) {
    throw new HttpError(409, 'doctor_has_appts', { count: rows.length, hidden, appts: seen.slice(0, 200).map((a) => ({ id: a.id, at: a.starts_at, day: localDay(a.starts_at, a.tz), t: localTime(a.starts_at, a.tz), minutes: a.minutes,
      branchId: a.branch_id, doctorId: a.doctor_id, ...(names ? { patient: a.patient, service: a.service } : {}) })) });
  }
  await endDoctors(q, { doctors, clinic, req: how.req, who: how.who });
  return cancel(q, app, rows, { reason: 'Врач больше не работает в медцентре', ...how });
}

/** Аккаунт удалён: все его будущие записи отменяются. Обратно они не возвращаются и после восстановления: время могли занять. */
export async function dropAppts(q, app, id, req) {
  await endDoctors(q, { doctors: [id], req });
  const rows = await list(q, MINE, [id]), of = (key) => rows.filter((a) => a[key] === id), how = { who: 'HealKap', req, journal: true };
  await cancel(q, app, of('doctor_id').filter((a) => !lab(a)), { ...how, reason: 'Аккаунт врача удалён', titles: { patient: (a) => `${side(a)} больше не принимает в HealKap, запись отменена`, clinic: 'Аккаунт врача удалён, запись отменена' } });
  await cancel(q, app, of('patient_id').filter((a) => a.doctor_id !== id), { ...how, reason: 'Аккаунт пациента удалён', titles: { doctor: 'Аккаунт пациента удалён, запись отменена', clinic: 'Аккаунт пациента удалён, запись отменена' } });
  await cancel(q, app, of('clinic_id'), { ...how, reason: 'Аккаунт учреждения удалён', titles: { patient: (a) => `${lab(a) ? 'Лаборатория' : 'Медцентр'} больше не принимает в HealKap, запись отменена`, doctor: 'Медцентр больше не принимает в HealKap, запись отменена' } });
  return rows.length;
}

const cancelStale = (q, app, rows, req) => cancel(q, app, rows, { who: 'HealKap', req, journal: true, reason: 'Врач недоступен за сутки до приёма', titles: { patient: (a) => `${side(a)} недоступен, запись отменена`, doctor: 'Аккаунт заблокирован, запись отменена' } });
/** Аккаунт заблокирован: записи остаются, вторую сторону и медцентр предупреждаем. Возвращает, сколько записей осталось и сколько отменено. */
export async function pauseAppts(q, app, id, req) {
  await endDoctors(q, { doctors: [id], req });
  const rows = await list(q, MINE, [id]), soon = rows.filter((a) => a.doctor_id === id && !a.clinic_id && a.starts_at - Date.now() < DAY);
  await cancelStale(q, app, soon, req);
  for (const a of rows) {
    if (soon.includes(a)) continue;
    const t = time(a);
    if (a.doctor_id === id && !lab(a)) {
      await notify(q, app, a.patient_id, { kind: 'appt_paused', title: `${side(a)} временно недоступен в HealKap`, body: a.clinic_id ? `${doctorOf(a)} · ${t}. Запись пока в силе. Если время или врач изменятся, медцентр сообщит.` : `${doctorOf(a)} · ${t}. Запись пока в силе. Если доступ не вернётся за сутки до приёма, она отменится сама.`, open: 'appointments', actor: a.doctor_id, who: doctorOf(a) });
      await notify(q, app, a.clinic_id, { kind: 'appt_paused', title: 'Врач временно недоступен в HealKap', body: `№ ${a.number} · ${t}. Запись в силе. Перенесите её к другому врачу или отмените, если приёма не будет.`, open: 'board' });
    } else if (a.patient_id === id) {
      if (!unconfirmed(a) && !lab(a)) await notify(q, app, a.doctor_id, { kind: 'appt_paused', title: 'Аккаунт пациента временно недоступен', body: `${a.patient} · ${docTime(a)}. Запись остаётся в силе.`, open: 'schedule', actor: a.patient_id, who: a.patient });
      await notify(q, app, a.clinic_id, { kind: 'appt_paused', title: 'Аккаунт пациента временно недоступен', body: `№ ${a.number} · ${t}. Запись остаётся в силе.`, open: 'board' });
    } else {
      await notify(q, app, a.patient_id, { kind: 'appt_paused', title: lab(a) ? 'Лаборатория временно недоступна в HealKap' : 'Медцентр временно недоступен в HealKap', body: lab(a) ? `${a.clinic} · ${t}. Уточните приём в лаборатории.` : `${a.clinic} · ${t}. Уточните приём в медцентре.`, open: 'appointments', actor: a.clinic_id, who: a.clinic });
      if (!unconfirmed(a) && !lab(a)) await notify(q, app, a.doctor_id, { kind: 'appt_paused', title: 'Медцентр временно недоступен в HealKap', body: `${a.patient} · ${docTime(a)}. Уточните приём в медцентре.`, open: 'schedule' });
    }
  }
  return { kept: rows.length - soon.length, cancelled: soon.length };
}
/** Аккаунт снова работает: тем, кого предупреждали, говорим, что запись в силе. */
export async function resumeAppts(q, app, id) {
  for (const a of await list(q, MINE, [id])) {
    const n = { kind: 'appt_resumed', title: 'Запись остаётся в силе' }, t = time(a);
    if (a.patient_id !== id) await notify(q, app, a.patient_id, { ...n, body: `${doctorOf(a)} · ${t}`, open: 'appointments', actor: a.doctor_id, who: doctorOf(a) });
    if (a.doctor_id !== id && !unconfirmed(a) && !lab(a)) await notify(q, app, a.doctor_id, { ...n, body: `${a.patient} · ${docTime(a)}`, open: 'schedule', actor: a.patient_id, who: a.patient });
    if (a.clinic_id !== id) await notify(q, app, a.clinic_id, { ...n, body: `№ ${a.number} · ${t}`, open: 'board' });
  }
}

/** Раз в 10 минут: записи к удалённым (в том числе удалённым раньше, чем появилось это правило) и к заблокированным врачам за сутки до приёма. */
export async function apptCareTick(app) {
  const gone = (await app.db.query(`SELECT DISTINCT u.id FROM appointments a JOIN users u ON u.id IN (a.doctor_id, a.patient_id, a.clinic_id) WHERE ${FUTURE} AND u.status = 'deleted' LIMIT 50`)).rows;
  for (const { id } of gone) await tx(app.db, async (q) => { await lockUserAppts(q, id); if ((await q.query(`SELECT 1 FROM users WHERE id = $1 AND status = 'deleted'`, [id])).rowCount) await dropAppts(q, app, id); }).catch((e) => app.log.error({ err: e.message }, 'appointments of a deleted account'));
  const stale = `a.clinic_id IS NULL AND a.starts_at < now() + interval '24 hours' AND d.status = 'suspended'`;
  const away = (await app.db.query(`SELECT DISTINCT a.doctor_id AS id FROM appointments a JOIN users d ON d.id = a.doctor_id WHERE ${FUTURE} AND ${stale} LIMIT 50`)).rows;
  for (const { id } of away) await tx(app.db, async (q) => { await lockUserAppts(q, id); await cancelStale(q, app, await list(q, `a.doctor_id = $1 AND ${stale}`, [id])); }).catch((e) => app.log.error({ err: e.message }, 'appointments of a blocked doctor'));
}
