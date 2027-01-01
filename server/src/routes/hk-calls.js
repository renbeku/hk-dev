// Звонки от имени HealKap: владелец звонит пользователю из панели, пользователь отвечает в приложении.
// Сервер только передаёт описание соединения (SDP) и состояние звонка. Голос и видео идут напрямую между
// устройствами (WebRTC, шифрование DTLS-SRTP) и нигде не записываются. В журнал пишется только факт звонка.
import { audit, tx, HttpError } from '../lib.js';
import { pushToUsers } from '../push.js';
import { word } from '../lang.js';
import { iceFor } from '../ice.js';

const uuid = { type: 'string', format: 'uuid' };
const sdp = { type: 'string', minLength: 10, maxLength: 20000, pattern: '^v=0' };
const RING_SEC = 60; // сколько звонит вызов, пока не станет пропущенным
const MAX_SEC = 3600; // самый долгий разговор: через час звонок завершается

export default async function (app) {
  const { db, cfg } = app;
  const owner = (o = {}) => app.panel({ owner: true, ...o });
  const auth = () => app.appAuth();
  const idParams = { type: 'object', properties: { id: uuid } };

  // Звонок, который никто не взял за минуту, становится пропущенным; разговор дольше часа завершается.
  const expire = (q, where, args) => q.query(`UPDATE hk_calls SET status = 'ended',
      end_reason = CASE WHEN status = 'ringing' THEN 'missed' ELSE 'limit' END, ended_at = now()
    WHERE ((status = 'ringing' AND created_at < now() - make_interval(secs => ${RING_SEC}))
        OR (status = 'active' AND answered_at < now() - make_interval(secs => ${MAX_SEC}))) AND ${where}`, args);

  // ---- Панель (владелец) ----
  app.get('/panel/hk/ice', { preHandler: owner() }, async (req) => ({ iceServers: iceFor(cfg, req.auth.user.id) }));
  app.post('/panel/hk/calls', { preHandler: owner(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['userId', 'offer'], additionalProperties: false, properties: { userId: uuid, video: { type: 'boolean' }, offer: sdp } } } }, async (req) => {
    const call = await tx(db, async (q) => {
      const u = (await q.query(`SELECT id FROM users WHERE id = $1 AND status = 'active' AND role IN ('patient','doctor','clinic')`, [req.body.userId])).rows[0];
      if (!u) throw new HttpError(404, 'not_found');
      await q.query(`UPDATE hk_calls SET status = 'ended', end_reason = 'replaced', ended_at = now() WHERE user_id = $1 AND status <> 'ended'`, [u.id]);
      const c = (await q.query('INSERT INTO hk_calls(user_id, created_by, video, offer) VALUES($1,$2,$3,$4) RETURNING id', [u.id, req.auth.user.id, !!req.body.video, req.body.offer])).rows[0];
      await audit(q, { req, action: 'hk.call.start', targetType: 'user', targetId: u.id, after: { call: c.id, video: !!req.body.video }, reason: 'hk_call' });
      return c;
    });
    pushToUsers(app, [req.body.userId], (lang) => ({ title: 'HealKap', body: word(req.body.video ? 'Входящий видеозвонок' : 'Входящий звонок', lang), tag: 'hk-call-' + call.id, open: 'call' }))
      .catch((e) => app.log.warn({ err: e.message }, 'call push'));
    return { id: call.id, ringSeconds: RING_SEC, maxSeconds: MAX_SEC };
  });
  app.get('/panel/hk/calls/:id', { preHandler: owner(), config: { rateLimit: { max: 120, timeWindow: '1 minute' } }, schema: { params: idParams } }, async (req) => {
    await expire(db, 'id = $1', [req.params.id]);
    const c = (await db.query('SELECT status, answer, end_reason FROM hk_calls WHERE id = $1', [req.params.id])).rows[0];
    if (!c) throw new HttpError(404, 'not_found');
    return { status: c.status, answer: c.status === 'active' ? c.answer : null, endReason: c.end_reason };
  });
  app.post('/panel/hk/calls/:id/end', { preHandler: owner(), schema: { params: idParams } }, async (req) => {
    const c = (await db.query(`UPDATE hk_calls SET status = 'ended', end_reason = coalesce(end_reason, CASE WHEN status = 'ringing' THEN 'cancelled' ELSE 'hangup' END), ended_at = coalesce(ended_at, now())
      WHERE id = $1 RETURNING user_id, extract(epoch FROM (ended_at - answered_at))::int AS dur, end_reason`, [req.params.id])).rows[0];
    if (!c) throw new HttpError(404, 'not_found');
    await audit(db, { req, action: 'hk.call.end', targetType: 'user', targetId: c.user_id, after: { call: req.params.id, seconds: c.dur ?? 0, result: c.end_reason }, reason: 'hk_call' });
    return { ok: true };
  });

  // ---- Приложение ----
  // Есть ли сейчас входящий звонок. Приложение спрашивает раз в несколько секунд, пока открыто, и сразу после push.
  app.get('/app/hk/call', { preHandler: auth(), config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const uid = req.auth.user.id;
    await expire(db, 'user_id = $1', [uid]);
    const c = (await db.query(`SELECT id, video, offer FROM hk_calls WHERE user_id = $1 AND status = 'ringing' ORDER BY created_at DESC LIMIT 1`, [uid])).rows[0];
    return c ? { id: c.id, video: c.video, offer: c.offer, iceServers: iceFor(cfg, req.auth.user.id) } : {};
  });
  app.get('/app/hk/call/:id', { preHandler: auth(), config: { rateLimit: { max: 60, timeWindow: '1 minute' } }, schema: { params: idParams } }, async (req) => {
    await expire(db, 'id = $1 AND user_id = $2', [req.params.id, req.auth.user.id]);
    const c = (await db.query('SELECT status, end_reason FROM hk_calls WHERE id = $1 AND user_id = $2', [req.params.id, req.auth.user.id])).rows[0];
    if (!c) throw new HttpError(404, 'not_found');
    return { status: c.status, endReason: c.end_reason };
  });
  app.post('/app/hk/call/:id/answer', { preHandler: auth(), schema: { params: idParams, body: { type: 'object', required: ['answer'], additionalProperties: false, properties: { answer: sdp } } } }, async (req) => {
    const args = [req.params.id, req.auth.user.id];
    const answered = await tx(db, async (q) => {
      const r = await q.query(`UPDATE hk_calls SET status = 'active', answer = $3, answered_session = $4, answered_at = now()
        WHERE id = $1 AND user_id = $2 AND status = 'ringing' AND created_at > clock_timestamp() - make_interval(secs => ${RING_SEC}) RETURNING id`, [...args, req.body.answer, req.auth.session.id]);
      if (r.rowCount) return true;
      await q.query(`UPDATE hk_calls SET status = 'ended', end_reason = 'missed', ended_at = now()
        WHERE id = $1 AND user_id = $2 AND status = 'ringing' AND created_at <= clock_timestamp() - make_interval(secs => ${RING_SEC})`, args);
      return false;
    });
    if (!answered) throw new HttpError(409, 'call_ended');
    return { ok: true };
  });
  // После ответа завершить разговор может только устройство, которое ответило (см. chat-calls.js).
  app.post('/app/hk/call/:id/end', { preHandler: auth(), schema: { params: idParams, body: { type: 'object', additionalProperties: false, properties: { reason: { enum: ['declined', 'hangup', 'failed', 'limit'] } } } } }, async (req) => {
    await db.query(`UPDATE hk_calls SET status = 'ended', end_reason = $3, ended_at = now() WHERE id = $1 AND user_id = $2
      AND (status = 'ringing' OR (status = 'active' AND $3 <> 'declined' AND coalesce(answered_session = $4, true)))`, [req.params.id, req.auth.user.id, req.body?.reason || 'hangup', req.auth.session.id]);
    return { ok: true };
  });
}
