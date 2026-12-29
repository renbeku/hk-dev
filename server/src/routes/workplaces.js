// Место работы врача — только по взаимному согласию и после модерации.
// Врач указывает медцентр → медцентру уведомление → медцентр принимает или отклоняет → принятое проверяет модератор → врач на странице медцентра.
// Медцентр приглашает врача → врачу уведомление → врач подтверждает или отклоняет → модератор → то же.
// Убрать связь может любая из сторон без модерации (вторая сторона получает уведомление).
import { audit, tx, HttpError, nameHas, nameWords, validateReason } from '../lib.js';
import { notify } from '../notify.js';
import { leaveClinic } from '../appt-care.js';
import { AWAY_SQL } from '../clinic-book.js';
import { branchScope, seesDoctor } from '../clinic.js';
import { withoutDoctors } from '../catalog.js';
import { AVATAR_URL } from './app-avatar.js';
import { notDemo } from '../demo.js';

const uuid = { type: 'string', format: 'uuid' };
const idParams = { type: 'object', properties: { id: uuid } };

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();
  const pro = (req) => { const r = req.auth.user.role; if (r !== 'doctor' && r !== 'clinic') throw new HttpError(403, 'pro_only'); return r; };
  const nameOf = async (q, id) => (await q.query('SELECT hk_pub_name(display_name, role) AS n FROM users WHERE id = $1', [id])).rows[0]?.n || '';
  const OPEN = 'mypage', NO_DOCTORS = (id) => `EXISTS (SELECT 1 FROM clinics k WHERE k.user_id = ${id} AND k.kind <> 'clinic')`;   // аптека и лаборатория местом работы врача не бывают

  // Мои связи: текущие места работы (или врачи медцентра), входящие предложения и мои ожидающие.
  app.get('/app/workplaces', { preHandler: auth() }, async (req) => {
    const role = pro(req), me = req.auth.user.id, other = role === 'doctor' ? 'clinic_id' : 'doctor_id', mine = role === 'doctor' ? 'doctor_id' : 'clinic_id';
    const current = (await db.query(`SELECT u.id, hk_pub_name(u.display_name, u.role) AS name, u.city, ${AVATAR_URL('u')} AS avatar FROM clinic_staff s JOIN users u ON u.id = s.${other}
      WHERE s.${mine} = $1 ORDER BY u.display_name`, [me])).rows;
    const links = (await db.query(`SELECT l.id, l.status, l.initiated_by, l.note, l.created_at, u.id AS peer_id, hk_pub_name(u.display_name, u.role) AS peer_name, u.city AS peer_city, ${AVATAR_URL('u')} AS peer_avatar
      FROM clinic_links l JOIN users u ON u.id = l.${other} WHERE l.${mine} = $1 AND (l.status IN ('awaiting', 'moderation') OR (l.status IN ('declined', 'rejected') AND l.decided_at > now() - interval '7 days'))
      ORDER BY l.created_at DESC`, [me])).rows.map((l) => ({ id: l.id, status: l.status, mine: l.initiated_by === role, note: l.note, createdAt: l.created_at, peer: { id: l.peer_id, name: l.peer_name, city: l.peer_city, avatar: l.peer_avatar } }));
    return { role, current, links };
  });

  // Поиск второй стороны: врачу — медцентры, медцентру — врачи.
  app.get('/app/workplaces/search', { preHandler: auth(), schema: { querystring: { type: 'object', properties: { q: { type: 'string', maxLength: 80 } } } } }, async (req) => {
    const role = pro(req), want = role === 'doctor' ? 'clinic' : 'doctor', q = String(req.query.q || '').trim();
    if (q.length < 2) return { items: [] };
    return { items: (await db.query(`SELECT u.id, hk_pub_name(u.display_name, u.role) AS name, u.city, p.specialty, ${AVATAR_URL('u')} AS avatar FROM users u JOIN profiles p ON p.user_id = u.id
      WHERE u.role = $1 AND u.status = 'active' AND u.is_open AND NOT u.demo AND NOT ${NO_DOCTORS('u.id')} AND u.id <> $2 AND (${nameHas('u.display_name', '$4')} OR p.nick ILIKE $3 || '%' OR u.login ILIKE $3 || '%')
      ORDER BY u.display_name LIMIT 20`, [want, req.auth.user.id, q.replace(/^@/, '').replace(/[%_\\]/g, ''), nameWords(q)])).rows };
  });

  // Предложить связь.
  app.post('/app/workplaces', { preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['peerId'], additionalProperties: false, properties: { peerId: uuid } } } }, async (req) => {
    const role = pro(req), me = req.auth.user.id, peer = req.body.peerId;
    return tx(db, async (q) => {
      const p = (await q.query(`SELECT u.role FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.id = $1 AND u.status = 'active' AND u.is_open AND NOT ${NO_DOCTORS('u.id')} AND NOT ${NO_DOCTORS('$2')}`, [peer, me])).rows[0];
      if (!p || p.role === role || !['doctor', 'clinic'].includes(p.role)) throw new HttpError(400, 'bad_peer');
      await notDemo(q, peer);
      const clinic = role === 'clinic' ? me : peer, doctor = role === 'doctor' ? me : peer;
      if ((await q.query('SELECT 1 FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [clinic, doctor])).rowCount) throw new HttpError(409, 'already_linked');
      let id;
      try { id = (await q.query(`INSERT INTO clinic_links(clinic_id, doctor_id, initiated_by) VALUES($1,$2,$3) RETURNING id`, [clinic, doctor, role])).rows[0].id; }
      catch (e) { if (e.code === '23505') throw new HttpError(409, 'already_requested'); throw e; }
      const who = await nameOf(q, me);
      await notify(q, app, peer, role === 'doctor'
        ? { kind: 'workplace_request', title: 'Врач указал ваш медцентр местом работы', body: `${who}. Подтвердите или отклоните в разделе «Моя страница».`, open: OPEN, actor: me, who }
        : { kind: 'workplace_invite', title: 'Медцентр приглашает вас в свои врачи', body: `${who}. Подтвердите или отклоните в разделе «Моя страница».`, open: OPEN, actor: me, who });
      await audit(q, { req, action: 'workplace.request', targetType: 'user', targetId: peer, after: { clinic, doctor, by: role } });
      return { id, status: 'awaiting' };
    });
  });

  const myLink = async (q, req, id) => {
    const role = pro(req), me = req.auth.user.id;
    const l = (await q.query('SELECT * FROM clinic_links WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!l || (role === 'doctor' ? l.doctor_id : l.clinic_id) !== me) throw new HttpError(404, 'not_found');
    return { l, role, me, peer: role === 'doctor' ? l.clinic_id : l.doctor_id };
  };
  // Вторая сторона отвечает: принять (уходит модератору) или отклонить.
  const answer = (accept) => async (req) => tx(db, async (q) => {
    const { l, role, me, peer } = await myLink(q, req, req.params.id);
    if (l.status !== 'awaiting' || l.initiated_by === role) throw new HttpError(409, 'bad_state');
    await q.query(`UPDATE clinic_links SET status = $2, responded_at = now(), decided_at = CASE WHEN $2 = 'declined' THEN now() ELSE NULL END WHERE id = $1`, [l.id, accept ? 'moderation' : 'declined']);
    const who = await nameOf(q, me);
    await notify(q, app, peer, accept
      ? { kind: 'workplace_accepted', title: role === 'clinic' ? 'Медцентр подтвердил место работы' : 'Врач принял приглашение', body: `${who}. Осталась проверка HealKap.`, open: OPEN, actor: me, who }
      : { kind: 'workplace_declined', title: role === 'clinic' ? 'Медцентр отклонил место работы' : 'Врач отклонил приглашение', body: who, open: OPEN, actor: me, who });
    await audit(q, { req, action: accept ? 'workplace.accept' : 'workplace.decline', targetType: 'user', targetId: peer });
    return { ok: true, status: accept ? 'moderation' : 'declined' };
  });
  app.post('/app/workplaces/:id/accept', { preHandler: auth(), schema: { params: idParams } }, answer(true));
  app.post('/app/workplaces/:id/decline', { preHandler: auth(), schema: { params: idParams } }, answer(false));
  // Отозвать своё предложение, пока его не одобрили.
  app.post('/app/workplaces/:id/cancel', { preHandler: auth(), schema: { params: idParams } }, async (req) => tx(db, async (q) => {
    const { l, role } = await myLink(q, req, req.params.id);
    if (!['awaiting', 'moderation'].includes(l.status) || l.initiated_by !== role) throw new HttpError(409, 'bad_state');
    await q.query(`UPDATE clinic_links SET status = 'cancelled', decided_at = now() WHERE id = $1`, [l.id]);
    return { ok: true };
  }));
  // Убрать действующую связь (любая сторона).
  app.post('/app/workplaces/remove', { preHandler: auth(), schema: { body: { type: 'object', required: ['peerId'], additionalProperties: false, properties: { peerId: uuid, appts: { enum: ['cancel'] } } } } }, async (req) => tx(db, async (q) => {
    const role = pro(req), me = req.auth.user.id, peer = req.body.peerId;
    const clinic = role === 'clinic' ? me : peer, doctor = role === 'doctor' ? me : peer;
    if (!(await q.query('SELECT 1 FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [clinic, doctor])).rowCount) throw new HttpError(404, 'not_found');
    // Записи пациентов не должны потеряться: сначала показываем их, отменяем только с согласия (appts: 'cancel').
    const m = req.auth.member, who = await nameOf(q, me);
    if (m && req.body.appts && !m.permissions.includes('appts.manage')) throw new HttpError(403, 'no_appts_right');
    const allowed = m && branchScope(req);
    // Связь с медцентром одна на все филиалы: врача, который работает и в чужом филиале, руководитель филиала не убирает.
    if (allowed && (await q.query(`SELECT 1 FROM clinic_doctor_hours WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id <> ALL($3) UNION ALL SELECT 1 FROM clinic_shifts WHERE clinic_id = $1 AND doctor_id = $2 AND branch_id <> ALL($3) AND day >= current_date
      UNION ALL SELECT 1 FROM clinic_staff_departments x JOIN clinic_departments d ON d.id = x.department_id AND d.archived_at IS NULL WHERE x.clinic_id = $1 AND x.doctor_id = $2 AND d.branch_id <> ALL($3) LIMIT 1`, [clinic, doctor, allowed])).rowCount) throw new HttpError(403, 'doctor_elsewhere');
    const sees = (a) => !m || (seesDoctor(req, a.doctor_id) && (!allowed || allowed.includes(a.branch_id)));
    const cancelled = await leaveClinic(q, app, { clinic, doctors: [doctor], agreed: req.body.appts === 'cancel', names: !m || m.permissions.includes('appts.view'), sees, req, by: me,
      who: m ? m.full_name : `${role === 'doctor' ? 'Врач' : 'Медцентр'} ${req.auth.user.display_name || ''}`.trim(), titles: { patient: role === 'doctor' ? 'Запись отменена врачом' : 'Запись отменена медцентром' } });
    const r = await withoutDoctors(q, app, clinic, () => q.query('DELETE FROM clinic_staff WHERE clinic_id = $1 AND doctor_id = $2', [clinic, doctor]));
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    await q.query(`UPDATE clinic_links SET status = 'removed', decided_at = now() WHERE clinic_id = $1 AND doctor_id = $2 AND status = 'approved'`, [clinic, doctor]);
    await notify(q, app, peer, { kind: 'workplace_removed', title: role === 'doctor' ? 'Врач больше не работает в вашем медцентре' : 'Медцентр убрал вас из своих врачей', body: cancelled ? `${who}. Отменено записей: ${cancelled}` : who, open: OPEN, actor: me, who });
    await audit(q, { req, action: 'workplace.remove', targetType: 'user', targetId: peer, ...(cancelled ? { after: { cancelled } } : {}) });
    return { ok: true, cancelled };
  }));

  // ---- Панель: модератор проверяет достоверность ----
  const mod = () => app.panel({ perm: 'verify_review', noCooldown: true });
  app.get('/panel/workplaces', { preHandler: mod() }, async () => (await db.query(
    `SELECT l.id, l.initiated_by, l.created_at, l.responded_at, l.clinic_id, c.display_name AS clinic_name, c.city AS clinic_city, cp.address AS clinic_address,
            l.doctor_id, d.display_name AS doctor_name, dp.specialty AS doctor_specialty, dp.verified AS doctor_verified, cp.verified AS clinic_verified
       FROM clinic_links l JOIN users c ON c.id = l.clinic_id JOIN profiles cp ON cp.user_id = l.clinic_id JOIN users d ON d.id = l.doctor_id JOIN profiles dp ON dp.user_id = l.doctor_id
      WHERE l.status = 'moderation' ORDER BY l.responded_at LIMIT 200`)).rows);
  const decide = (ok) => async (req) => {
    const reason = ok ? null : validateReason(req.body?.reason);
    return tx(db, async (q) => {
      // Сначала люди, затем заявка: блокировка и удаление аккаунта берут строки в том же порядке.
      if (ok) await q.query('SELECT 1 FROM users WHERE id IN (SELECT unnest(ARRAY[doctor_id, clinic_id]) FROM clinic_links WHERE id = $1) ORDER BY id FOR SHARE', [req.params.id]);
      const l = (await q.query(`SELECT * FROM clinic_links WHERE id = $1 AND status = 'moderation' FOR UPDATE`, [req.params.id])).rows[0];
      if (!l) throw new HttpError(409, 'not_pending');
      // Пока заявка ждала, аккаунт могли заблокировать или удалить. Отклонить такую заявку можно, одобрить нет.
      const off = ok && (await q.query(`SELECT id FROM users WHERE id IN ($1, $2) AND status IN ${AWAY_SQL}`, [l.doctor_id, l.clinic_id])).rows[0];
      if (off) throw new HttpError(409, off.id === l.doctor_id ? 'workplace_doctor_off' : 'workplace_clinic_off');
      await q.query(`UPDATE clinic_links SET status = $2, note = $3, decided_at = now(), decided_by = $4 WHERE id = $1`, [l.id, ok ? 'approved' : 'rejected', reason, req.auth.user.id]);
      if (ok) await q.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [l.clinic_id, l.doctor_id]);
      const [cn, dn] = [await nameOf(q, l.clinic_id), await nameOf(q, l.doctor_id)];
      if (ok) {
        await notify(q, app, l.doctor_id, { kind: 'workplace_approved', title: 'Место работы подтверждено', body: `${cn} теперь на вашей странице, а вы на странице медцентра.`, open: OPEN, actor: l.clinic_id });
        await notify(q, app, l.clinic_id, { kind: 'workplace_approved', title: 'Врач добавлен в медцентр', body: `${dn} теперь на странице медцентра.`, open: OPEN, actor: l.doctor_id });
      } else {
        for (const u of [l.doctor_id, l.clinic_id]) await notify(q, app, u, { kind: 'workplace_rejected', title: 'HealKap не подтвердил место работы', body: `${dn} и ${cn}. Причина: ${reason}`, open: OPEN });
      }
      await audit(q, { req, action: ok ? 'workplace.approve' : 'workplace.reject', targetType: 'user', targetId: l.doctor_id, after: { clinic: l.clinic_id, doctor: l.doctor_id }, reason });
      return { ok: true };
    });
  };
  const decSchema = { params: idParams, body: { type: 'object', properties: { reason: { type: 'string', maxLength: 1000 } } } };
  app.post('/panel/workplaces/:id/approve', { preHandler: mod(), schema: decSchema }, decide(true));
  app.post('/panel/workplaces/:id/reject', { preHandler: mod(), schema: decSchema }, decide(false));
}
