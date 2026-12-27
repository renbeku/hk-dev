// Врачу: медцентр изменил его график. Правок подряд бывает много, поэтому уведомление одно, через пять минут после последней.
import { tx } from './lib.js';
import { notify } from './notify.js';

/** Отметить, что график этих врачей изменился. Вызывать в транзакции самой правки. */
export const scheduleChanged = async (q, clinic, doctors) => { if (doctors.length) await q.query('UPDATE clinic_staff SET schedule_changed_at = clock_timestamp() WHERE clinic_id = $1 AND doctor_id = ANY($2)', [clinic, doctors]); };

export async function scheduleTick(app) {
  await tx(app.db, async (q) => {
    const due = (await q.query(`UPDATE clinic_staff s SET schedule_changed_at = NULL FROM users c WHERE c.id = s.clinic_id AND s.schedule_changed_at < now() - interval '5 minutes' RETURNING s.doctor_id, s.clinic_id, c.display_name AS clinic`)).rows;
    for (const x of due) await notify(q, app, x.doctor_id, { kind: 'schedule_changed', title: 'Медцентр изменил ваш график', body: x.clinic, open: 'schedule', actor: x.clinic_id, who: x.clinic });
  });
}
