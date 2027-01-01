// Звонки между людьми в приложении: пациент звонит врачу или медцентру, тот перезванивает — в рамках их переписки.
// Сервер передаёт только описание соединения (SDP) и состояние. Голос и видео идут напрямую между устройствами
// (WebRTC, шифрование DTLS-SRTP) и нигде не записываются. Итог звонка остаётся сообщением в переписке.
import { tx, HttpError } from '../lib.js';
import { pushToUsers } from '../push.js';
import { word } from '../lang.js';
import { iceFor } from '../ice.js';
import { peerGate, replyAllowed, callsOff } from './chats.js';
import { AVATAR_URL } from './app-avatar.js';
import { careName, pubName } from '../names.js';
import { cannotRing, heard, logCall, isOrg, phonesOf, seatOf, seats, talking } from '../clinic-calls.js';

const uuid = { type: 'string', format: 'uuid' };
const sdp = { type: 'string', minLength: 10, maxLength: 20000, pattern: '^v=0' };
const RING_SEC = 60;   // сколько звонит вызов, пока не станет пропущенным
const LOST_SEC = 20;   // сколько можно не выходить на связь во время звонка
const MAX_SEC = 3600;  // самый долгий разговор: через час звонок завершается, нужно перезвонить
const idParams = { type: 'object', properties: { id: uuid } };

/** Завершает звонки (подходящие под условие и ещё не завершённые) и пишет итог в переписку. */
async function finish(q, where, args, reason) {
  const rows = (await q.query(`UPDATE chat_calls SET status = 'ended', ended_at = now(),
      end_reason = ${reason} WHERE status <> 'ended' AND (${where})
    RETURNING id, chat_id, caller_id, callee_id, answered_member, caller_member, caller_session, video, answered_at, end_reason, extract(epoch FROM (now() - answered_at))::int AS dur`, args)).rows;
  // Keep the chat-row lock order stable when several call records finish together.
  for (const c of rows.sort((a, b) => a.chat_id.localeCompare(b.chat_id))) {
    const m = (await q.query(`INSERT INTO chat_messages(chat_id, sender_id, type, duration, call, created_at) VALUES($1,$2,'call',$3,$4, now()) RETURNING id`,
      [c.chat_id, c.caller_id, c.answered_at ? c.dur : 0, { video: c.video, result: c.answered_at ? 'answered' : c.end_reason }])).rows[0];
    await q.query('UPDATE chat_calls SET message_id = $2 WHERE id = $1', [c.id, m.id]);
    await q.query('UPDATE chats SET last_at = now() WHERE id = $1', [c.chat_id]);
    const it = { video: c.video, seconds: c.answered_at ? c.dur : null, why: c.end_reason };
    await logCall(q, { ...it, org: c.callee_id, patient: c.caller_id, member: c.answered_member });
    if (c.caller_session) await logCall(q, { ...it, org: c.caller_id, patient: c.callee_id, member: c.caller_member, out: true });
  }
  return rows;
}
/** Человек вышел из аккаунта во время звонка: кладём трубку сразу. Входящий, на который здесь не ответили, звонит дальше на других его устройствах. */
export async function endOnLogout(q, uid, sid, id) {
  await finish(q, `id = $1 AND ((caller_id = $2 AND coalesce(caller_session = $3, true)) OR (callee_id = $2 AND status = 'active' AND answered_session = $3))`, [id, uid, sid],
    "CASE WHEN status = 'active' THEN 'hangup' ELSE 'cancelled' END");
  await q.query(`UPDATE hk_calls SET status = 'ended', end_reason = 'hangup', ended_at = now() WHERE id = $1 AND user_id = $2 AND status = 'active' AND answered_session = $3`, [id, uid, sid]);
}

/** HealKap закрыл доступ: разговор и вызов заканчиваются сразу у обоих. Звонок от HealKap не трогаем, он закрытому можно. */
export const endOnClose = (q, uid) => finish(q, '$1 IN (caller_id, callee_id)', [uid], "CASE WHEN status = 'active' THEN 'hangup' ELSE 'cancelled' END");

export default async function (app) {
  const { db, cfg } = app;
  const auth = () => app.appAuth();

  // Не взяли трубку за минуту — пропущенный; участник пропал во время разговора — звонок прерван;
  // разговор длится час — звонок завершается (нужно перезвонить).
  const EXPIRED = `((status = 'ringing' AND created_at <= clock_timestamp() - make_interval(secs => ${RING_SEC}))
      OR (status = 'active' AND least(caller_seen, callee_seen) <= clock_timestamp() - make_interval(secs => ${LOST_SEC}))
      OR (status = 'active' AND answered_at <= clock_timestamp() - make_interval(secs => ${MAX_SEC}))
      OR (status = 'ringing' AND caller_seen <= clock_timestamp() - make_interval(secs => ${LOST_SEC})))`;
  const expire = (q, uid) => finish(q, `($1 IN (caller_id, callee_id)) AND ${EXPIRED}`,
    [uid], `CASE WHEN status = 'ringing' AND created_at <= clock_timestamp() - make_interval(secs => ${RING_SEC}) THEN 'missed' WHEN status = 'ringing' THEN 'cancelled'
      WHEN answered_at <= clock_timestamp() - make_interval(secs => ${MAX_SEC}) THEN 'limit' ELSE 'lost' END`);
  const busy = async (q, uid) => (await q.query(`SELECT 1 FROM chat_calls WHERE status <> 'ended' AND $1 IN (caller_id, callee_id)
      UNION ALL SELECT 1 FROM hk_calls WHERE status <> 'ended' AND user_id = $1 LIMIT 1`, [uid])).rowCount > 0;

  app.get('/app/ice', { preHandler: auth() }, async (req) => ({ iceServers: iceFor(cfg, req.auth.user.id) }));

  // Позвонить собеседнику по переписке. Врач или медцентр — если ему доступна «Переписка с пациентами».
  app.post('/app/chats/:id/calls', {
    preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { params: idParams, body: { type: 'object', required: ['offer'], additionalProperties: false, properties: { video: { type: 'boolean' }, offer: sdp } } },
  }, async (req) => {
    // Из учреждения звонит человек, а не всё учреждение: чужие звонки его вызов не трогает.
    const me = req.auth.user.id, seat = req.auth.user.role === 'clinic' ? seatOf(req.auth) : null;
    const out = await tx(db, async (q) => {
      const c = (await q.query('SELECT * FROM chats WHERE id = $1 AND $2 IN (starter_id, pro_id)', [req.params.id, me])).rows[0];
      if (!c) throw new HttpError(404, 'not_found');
      const peer = c.starter_id === me ? c.pro_id : c.starter_id;
      if ((await q.query(`SELECT status FROM users WHERE id = $1`, [peer])).rows[0]?.status !== 'active') throw new HttpError(409, 'peer_unavailable');
      await replyAllowed(q, c, me);
      await peerGate(q, c, me, 'call');
      if (await callsOff(q, c, me)) throw new HttpError(403, 'calls_off');
      // Свои «зависшие» вызовы закрываем, прежде чем звонить снова.
      await finish(q, 'caller_id = $1 AND ($2::uuid IS NULL OR coalesce(caller_member, caller_session) = $2)', [me, seat], `CASE WHEN status = 'ringing' THEN 'cancelled' ELSE 'hangup' END`);
      await expire(q, peer);
      if (seat && await talking(q, me, seat)) throw new HttpError(409, 'call_active');
      // Занято: вызов не создаётся, а в переписке остаётся отметка (ошибку отдаём после записи, иначе запись откатится).
      // В учреждении отвечает любой свободный сотрудник. Если ответить некому, пациент сразу видит это и номер телефона.
      const org = await isOrg(q, peer), no = org ? await cannotRing(q, peer) : (await busy(q, peer)) && 'busy';
      if (no) {
        const mark = (await q.query(`INSERT INTO chat_messages(chat_id, sender_id, type, duration, call) VALUES($1,$2,'call',0,$3) RETURNING id`, [c.id, me, { video: !!req.body.video, result: no === 'busy' ? 'busy' : 'missed' }])).rows[0];
        // Учреждению важно, кто из сотрудников звонил, поэтому и несостоявшийся вызов остаётся у него записанным.
        if (seat) await q.query(`INSERT INTO chat_calls(chat_id, caller_id, callee_id, video, offer, status, end_reason, ended_at, caller_member, caller_session, message_id) VALUES($1,$2,$3,$4,'','ended',$5,now(),$6,$7,$8)`,
          [c.id, me, peer, !!req.body.video, no, req.auth.member?.id, req.auth.session.id, mark.id]);
        await q.query('UPDATE chats SET last_at = now() WHERE id = $1', [c.id]);
        if (org) await logCall(q, { org: peer, patient: me, video: !!req.body.video, seconds: null, why: no });
        if (seat) await logCall(q, { org: me, patient: peer, video: !!req.body.video, member: req.auth.member?.id, seconds: null, why: no, out: true });
        return { no, phones: org ? await phonesOf(q, peer, me) : undefined };
      }
      const r = (await q.query(`INSERT INTO chat_calls(chat_id, caller_id, callee_id, video, offer, caller_member, caller_session) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [c.id, me, peer, !!req.body.video, req.body.offer, seat && req.auth.member?.id, seat && req.auth.session.id])).rows[0];
      return { id: r.id, peer };
    });
    if (out.no) throw new HttpError(409, out.no, out.phones ? { phones: out.phones } : {});
    pushToUsers(app, [out.peer], (lang) => ({ title: careName(req.auth.user.display_name, req.auth.user.role) || 'HealKap', body: word(req.body.video ? 'Входящий видеозвонок' : 'Входящий звонок', lang), tag: 'call-' + out.id, open: 'call' }))
      .catch((e) => app.log.warn({ err: e.message }, 'call push'));
    return { id: out.id, ringSeconds: RING_SEC, maxSeconds: MAX_SEC, iceServers: iceFor(cfg, req.auth.user.id) };
  });

  // Есть ли входящий звонок: приложение спрашивает раз в несколько секунд и сразу после push.
  app.get('/app/calls/incoming', { preHandler: auth(), config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const me = req.auth.user.id, seat = req.auth.user.role === 'clinic' ? seatOf(req.auth) : null;
    if (seat) await heard(db, req.auth);
    await tx(db, (q) => expire(q, me));
    if (seat && await talking(db, me, seat)) return {};
    const c = (await db.query(
      `SELECT k.id, k.chat_id, k.video, k.offer, u.id AS from_id, hk_care_name(u.display_name, u.role) AS from_name,
              ${AVATAR_URL('u')} AS avatar
         FROM chat_calls k JOIN users u ON u.id = k.caller_id
        WHERE k.callee_id = $1 AND k.status = 'ringing' AND ($2::uuid IS NULL OR $2 <> ALL(k.declined_by)) ORDER BY CASE WHEN $2::uuid IS NULL THEN k.created_at END DESC, k.created_at LIMIT 1`, [me, seat])).rows[0];
    // Экран кабинета закрыт: звонок слышен, но кто звонит, видно только после входа.
    if (c && req.auth.session.locked) return { id: c.id, video: c.video, locked: true };
    return c ? { id: c.id, chatId: c.chat_id, video: c.video, offer: c.offer, ringSeconds: RING_SEC, maxSeconds: MAX_SEC, iceServers: iceFor(cfg, req.auth.user.id),
      from: { id: c.from_id, name: c.from_name || 'Пользователь', avatar: c.avatar || null } } : {};
  });

  // История звонков для вкладки «Звонки»: последние 200 по всем перепискам. Отклонённый запрос на переписку скрыт, как и в списке чатов.
  app.get('/app/calls', { preHandler: auth() }, async (req) => {
    const me = req.auth.user.id;
    return (await db.query(`SELECT m.id, m.chat_id AS "chatId", m.sender_id = $1 AS me, m.duration, m.call, m.created_at
        FROM chat_messages m JOIN chats c ON c.id = m.chat_id
       WHERE m.type = 'call' AND $1 IN (c.starter_id, c.pro_id) AND NOT (c.kind = 'peer' AND c.declined_at IS NOT NULL AND c.pro_id = $1)
       ORDER BY m.created_at DESC LIMIT 200`, [me])).rows;
  });

  // Состояние звонка; заодно отмечает, что этот участник на связи.
  app.get('/app/calls/:id', { preHandler: auth(), config: { rateLimit: { max: 90, timeWindow: '1 minute' } }, schema: { params: idParams } }, async (req) => {
    const me = req.auth.user.id, args = [req.params.id, me, req.auth.session.id];
    const found = await tx(db, async (q) => {
      const c = (await q.query(`SELECT caller_id, callee_id, coalesce(caller_session = $3, true) AS mine FROM chat_calls WHERE id = $1 AND $2 IN (caller_id, callee_id)`, args)).rows[0];
      if (!c) return null;
      // Проверяем прежнее время связи до записи нового, иначе поздний GET оживляет истёкший звонок.
      await expire(q, me);
      const beat = await q.query(`UPDATE chat_calls SET caller_seen = CASE WHEN caller_id = $2 AND (caller_session IS NULL OR caller_session = $3) THEN now() ELSE caller_seen END,
          callee_seen = CASE WHEN callee_id = $2 AND (answered_session IS NULL OR answered_session = $3) THEN now() ELSE callee_seen END
        WHERE id = $1 AND $2 IN (caller_id, callee_id) AND status <> 'ended' AND NOT ${EXPIRED}`, args);
      if (!beat.rowCount) await expire(q, me);   // мог истечь во время ожидания блокировки
      const s = (await q.query('SELECT status, answer, end_reason, answered_at FROM chat_calls WHERE id = $1', [req.params.id])).rows[0];
      return s ? { c, s } : null;
    });
    if (!found) throw new HttpError(404, 'not_found');
    const { c, s } = found;
    return { status: s.status, answer: s.status === 'active' && c.caller_id === me && c.mine ? s.answer : null, endReason: s.end_reason, answeredAt: s.answered_at,
      ...(s.status === 'ended' && !s.answered_at && c.caller_id === me && await isOrg(db, c.callee_id) ? { phones: await phonesOf(db, c.callee_id, me) } : {}) };
  });

  app.post('/app/calls/:id/answer', { preHandler: auth(), schema: { params: idParams, body: { type: 'object', required: ['answer'], additionalProperties: false, properties: { answer: sdp } } } }, async (req) => {
    const member = req.auth.member?.id || null, args = [req.params.id, req.auth.user.id];
    const result = await tx(db, async (q) => {
      // Ответ — самостоятельное действие: не полагаемся на предварительный опрос GET.
      const timedOut = `created_at <= clock_timestamp() - make_interval(secs => ${RING_SEC})`;
      const lost = `caller_seen <= clock_timestamp() - make_interval(secs => ${LOST_SEC})`;
      const endExpired = () => finish(q, `id = $1 AND callee_id = $2 AND status = 'ringing' AND (${timedOut} OR ${lost})`, args,
        `CASE WHEN ${timedOut} THEN 'missed' ELSE 'cancelled' END`);
      if ((await endExpired()).length) return 'ended';
      // Один человек не ведёт два разговора: второй звонок возьмёт свободный.
      if (req.auth.user.role === 'clinic' && await talking(q, req.auth.user.id, seatOf(req.auth))) return 'busy';
      const r = await q.query(`UPDATE chat_calls SET status = 'active', answer = $3, answered_session = $4, answered_member = $5, answered_at = now(), callee_seen = now(), caller_seen = now()
        WHERE id = $1 AND callee_id = $2 AND status = 'ringing' AND NOT (${timedOut} OR ${lost}) RETURNING id`, [...args, req.body.answer, req.auth.session.id, member]);
      if (r.rowCount) return 'ok';
      // Если срок вышел во время ожидания замка, итог всё равно сохраняется ровно один раз.
      await endExpired(); return 'ended';
    });
    // Ошибку возвращаем после commit, иначе завершение просроченного звонка откатилось бы.
    if (result !== 'ok') throw new HttpError(409, result === 'busy' ? 'busy' : 'call_ended');
    return { ok: true };
  });

  // Завершить: звонящий отменяет, принимающий отклоняет, любой кладёт трубку.
  // Звонят все устройства принимающего. Когда одно ответило, остальные разговор не завершают: их запрос ничего не меняет.
  app.post('/app/calls/:id/end', { preHandler: auth(), schema: { params: idParams, body: { type: 'object', additionalProperties: false, properties: { reason: { enum: ['declined', 'hangup', 'failed', 'cancelled', 'limit'] } } } } }, async (req) => {
    const me = req.auth.user.id, reason = req.body?.reason || 'hangup';
    const rows = await tx(db, async (q) => {
      // Сотрудник отклонил: звонок умолкает только у него. Для пациента он закончится, когда отклонят все, кто его слышит.
      if (req.auth.user.role === 'clinic') {
        const k = (await q.query(`UPDATE chat_calls SET declined_by = CASE WHEN $3 = ANY(declined_by) THEN declined_by ELSE declined_by || $3::uuid END WHERE id = $1 AND callee_id = $2 AND status = 'ringing' RETURNING declined_by`, [req.params.id, me, seatOf(req.auth)])).rows[0];
        if (k && (await seats(q, me, k.declined_by)).free) return [1];
      }
      return finish(q,
        `id = $1 AND ((caller_id = $2 AND coalesce(caller_session = $4, true)) OR (callee_id = $2 AND (status = 'ringing' OR ($3 <> 'declined' AND coalesce(answered_session = $4, true)))))`,
        [req.params.id, me, reason, req.auth.session.id],
        `CASE WHEN status = 'active' AND $3 = 'limit' AND answered_at < now() - make_interval(secs => ${MAX_SEC - 30}) THEN 'limit'
        WHEN status = 'active' THEN 'hangup' WHEN callee_id = $2 AND $3 = 'declined' THEN 'declined' WHEN caller_id = $2 THEN 'cancelled' ELSE $3 END`);
    });
    if (!rows.length && !(await db.query('SELECT 1 FROM chat_calls WHERE id = $1 AND $2 IN (caller_id, callee_id)', [req.params.id, me])).rowCount) throw new HttpError(404, 'not_found');
    return { ok: true };
  });
}
