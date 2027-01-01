import { copyBlobIfEnabled, reserveExternalBlob, confirmExternalBlob, readMirroredBlob } from '../blob-storage.js';
import { messengerPartReader } from '../messenger-storage.js';
// Переписка в приложении: человек пишет врачу или медцентру, тот отвечает.
// Это клиническая переписка: читают её только два участника. У панели (включая владельца) маршрутов сюда нет.
// Уведомление на телефон не содержит текста сообщения: только имя отправителя.
import { tx, HttpError, ONLINE } from '../lib.js';
import { sendStored } from '../media.js';
import { pushToUsers } from '../push.js';
import { entitlements } from './billing.js';
import { ORG } from '../org.js';
import { AVATAR_URL } from './app-avatar.js';
import { careName, pubName } from '../names.js';
import { notDemo } from '../demo.js';
import { openPeer } from '../read-only.js';

const uuid = { type: 'string', format: 'uuid' };
const APP_ROLES = ['patient', 'doctor', 'clinic'];
const MAX = { image: 10, video: 25, audio: 15, document: 15 }; // МБ
const INLINE = new Set(['image', 'video', 'audio']);
// Какие вложения подходят к какому типу сообщения. Голосовое записывается браузером в audio/* или в контейнер видео (webm/mp4).
const MEDIA_FOR = { photo: ['image'], video: ['video'], voice: ['audio', 'video'], doc: ['document', 'image', 'video', 'audio'] };

const PEER = (me) => `CASE WHEN c.starter_id = ${me} THEN c.pro_id ELSE c.starter_id END`;
const MSG_COLS = `m.id, m.sender_id, m.type, m.body, m.reply, m.location, m.duration, m.call, m.forwarded, m.created_at, m.read_at, m.delivered_at, m.listened_at, m.enc, m.stream_seq,
  md.id AS media_id, md.kind AS media_kind, md.name AS media_name, md.size AS media_size, md.enc AS media_enc`;
// Кто в учреждении ответил на звонок: видит только само учреждение ($3: кто читает). Пусто: ответили через общий вход.
// Кто из учреждения звонил: так же, только для него самого.
const CALLED_BY = `(SELECT coalesce(cm.full_name, '') FROM chat_calls k LEFT JOIN clinic_members cm ON cm.id = k.caller_member WHERE m.type = 'call' AND k.message_id = m.id AND k.caller_id = $3 AND k.caller_session IS NOT NULL)`;
const ANSWERED_BY = `(SELECT coalesce(cm.full_name, '') FROM chat_calls k JOIN users ku ON ku.id = k.callee_id AND ku.role = 'clinic' LEFT JOIN clinic_members cm ON cm.id = k.answered_member WHERE m.type = 'call' AND k.message_id = m.id AND k.callee_id = $3 AND k.answered_at IS NOT NULL)`;
// Сквозное шифрование (E2EE): у зашифрованного сообщения текст, ответ, геолокация и ключ вложения лежат в enc — сервер их не видит.
const ENC = { type: 'string', minLength: 40, maxLength: 32000 };

/** Сообщения переписки с ❤️: кто поставил — я, собеседник или оба. */
/** Заблокировал ли кто-то из двоих другого. */
export const blockedBetween = async (q, a, b) => !!(await q.query(
  'SELECT 1 FROM user_blocks WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1) LIMIT 1', [a, b])).rows[0];

/** Переписка пациентов: можно ли сейчас отправить сообщение (what — тип) или позвонить (what = 'call').
    Пока запрос не принят, начавший может прислать только одно текстовое сообщение; ответ получателя принимает запрос.
    Возвращает true, если это действие принимает запрос. */
export async function peerGate(q, c, me, what) {
  const peerId = c.starter_id === me ? c.pro_id : c.starter_id;
  if (await blockedBetween(q, me, peerId)) throw new HttpError(403, 'blocked');
  await openPeer(q, peerId);   // собеседник только читает: ему не пишут и не звонят
  if (c.kind !== 'peer' || c.accepted_at) return false;
  if (c.pro_id === me) {
    if (what === 'call') throw new HttpError(403, 'request_pending');
    return true;
  }
  if (what !== 'text') throw new HttpError(403, 'request_pending');
  const sent = (await q.query('SELECT 1 FROM chat_messages WHERE chat_id = $1 AND sender_id = $2 LIMIT 1', [c.id, me])).rows[0];
  if (sent) throw new HttpError(403, 'request_pending');
  return false;
}
/** Звонки в переписке пациентов: собеседник запретил все входящие звонки или звонки именно от меня.
    Переписку с врачом и медцентром это не касается. */
export const callsOff = async (q, c, me) => {
  if (c.kind !== 'peer') return false;
  const peerId = c.starter_id === me ? c.pro_id : c.starter_id;
  return !!(await q.query(`SELECT 1 FROM users u WHERE u.id = $1 AND (u.calls_policy = 'none'
    OR EXISTS (SELECT 1 FROM call_mutes m WHERE m.user_id = $1 AND m.muted_id = $2))`, [peerId, me])).rows[0];
};
/** Тариф врача или медцентра: «Переписка с пациентами». В переписке пациентов между собой не проверяется. */
export async function replyAllowed(q, c, me) {
  if (c.kind === 'peer' || c.pro_id !== me) return;
  const e = await entitlements(q, me);
  if (e.features['chat.reply'] === false || e.disabledByPlatform.includes('chat.reply')) throw new HttpError(403, 'reply_not_in_plan');
}
const accept = (q, chatId) => q.query('UPDATE chats SET accepted_at = now(), declined_at = NULL WHERE id = $1 AND accepted_at IS NULL', [chatId]);
// Запрос ещё не принят: имя, «в сети» и время посещения собеседника скрыты, видны ник и фото.
const HIDDEN = `(c.kind = 'peer' AND c.accepted_at IS NULL)`;

const hearts = async (q, chatId, me) => (await q.query(
  `SELECT r.message_id AS id, bool_or(r.user_id = $2) AS me, bool_or(r.user_id <> $2) AS peer
     FROM chat_reactions r JOIN chat_messages m ON m.id = r.message_id
    WHERE m.chat_id = $1 GROUP BY r.message_id ORDER BY max(r.created_at) DESC LIMIT 1000`, [chatId, me])).rows;

/** Файлы переписки, которые загрузили, но не отправили (закрыли приложение, пропал интернет), стираются через сутки. */
export const purgeUnsentMedia = async (db) => (await db.query(`DELETE FROM chat_media md
  WHERE md.created_at < now() - interval '1 day' AND NOT EXISTS (SELECT 1 FROM chat_messages m WHERE m.media_id = md.id)`)).rowCount;

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();

  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 26 * 1024 * 1024 }, (req, body, done) => done(null, body));

  /** Чат, в котором участвует текущий пользователь; иначе 404 (не выдаём, что чат существует). */
  async function myChat(q, chatId, me) {
    const c = (await q.query('SELECT * FROM chats WHERE id = $1 AND $2 IN (starter_id, pro_id)', [chatId, me])).rows[0];
    if (!c) throw new HttpError(404, 'not_found');
    return c;
  }
  const msgOut = (m, me) => ({
    id: m.id, me: m.sender_id === me, type: m.type, body: m.body, reply: m.reply, location: m.location, duration: m.duration, call: m.call || null, ...(m.answered_by != null ? { answeredBy: m.answered_by } : {}), ...(m.called_by != null ? { calledBy: m.called_by } : {}), fwd: !!m.forwarded,
    created_at: m.created_at, streamSeq: m.stream_seq, read_at: m.read_at, delivered_at: m.delivered_at || m.read_at || null, listened_at: m.listened_at || null, enc: m.enc || null,
    media: m.media_id ? { id: m.media_id, kind: m.media_kind, name: m.media_name, size: m.media_size, enc: !!m.media_enc } : null,
  });

  /** Уведомление о сообщении, как в iMessage со скрытым текстом: имя отправителя, под ним «1 сообщение HealKap»
      (сколько — считает телефон, уведомления одного чата собираются в одно). Текст переписки на телефон не уходит: она медицинская. */
  async function chatPush(req, peerId, chatId, m) {
    try {
      const r = (await db.query(`SELECT ${AVATAR_URL('u')} AS a, u.login, ${HIDDEN} AS hidden FROM users u, chats c WHERE u.id = $1 AND c.id = $2`, [req.auth.user.id, chatId])).rows[0] || {};
      const icon = r.a || null;
      const title = r.hidden ? '@' + (r.login || '') : careName(req.auth.user.display_name, req.auth.user.role) || 'HealKap';
      await pushToUsers(app, [peerId], { title, body: '', tag: 'chat-' + chatId + '-' + m.id, open: 'chat:' + chatId, icon, kind: 'chat', group: 'chat-' + chatId }, { pref: 'chat' });
    } catch (e) { app.log.warn({ err: e.message }, 'chat push'); }
  }

  /** Входящие сообщения дошли до устройства получателя: «Доставлено» (две серые галочки у отправителя). */
  const markDelivered = (me, chatId = null) => db.query(
    `UPDATE chat_messages m SET delivered_at = now() FROM chats c
      WHERE m.chat_id = c.id AND $1 IN (c.starter_id, c.pro_id) AND ($2::uuid IS NULL OR c.id = $2) AND m.sender_id <> $1 AND m.delivered_at IS NULL`, [me, chatId]);
  // Уведомление о сообщении пришло на телефон (служебный скрипт приложения сообщает об этом сам).
  app.post('/app/chats/delivered', { preHandler: auth(), config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const r = await markDelivered(req.auth.user.id); return { delivered: r.rowCount };
  });

  // Список переписок: собеседник, последнее сообщение, сколько непрочитанных.
  app.get('/app/chats', { preHandler: auth() }, async (req) => {
    const me = req.auth.user.id;
    await markDelivered(me);
    const rows = (await db.query(
      `SELECT c.id, c.last_at, c.pro_id = $1 AS i_am_pro, c.kind, c.accepted_at IS NOT NULL AS accepted, ${HIDDEN} AS hidden, u.id AS peer_id,
              CASE WHEN ${HIDDEN} THEN NULL ELSE hk_care_name(u.display_name, u.role) END AS peer_name, u.role AS peer_role, u.status = 'active' AND u.is_open AS peer_active,
              coalesce(p.nick, u.login) AS peer_nick, ${HIDDEN} = false AND ${ONLINE('u')} AS peer_online, CASE WHEN ${HIDDEN} THEN NULL ELSE u.last_seen_at END AS peer_seen,
              EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = $1 AND b.blocked_id = u.id) AS i_blocked,
              ${AVATAR_URL('u')} AS peer_avatar,
              (SELECT count(*)::int FROM chat_messages x WHERE x.chat_id = c.id AND x.sender_id <> $1 AND x.read_at IS NULL) AS unread,
              lm.id AS last_id, lm.sender_id AS last_sender, lm.type AS last_type, lm.body AS last_body, lm.enc AS last_enc, lm.created_at AS last_created, lm.stream_seq AS last_seq, lm.read_at AS last_read, lm.delivered_at AS last_delivered
         FROM chats c
         JOIN users u ON u.id = ${PEER('$1')}
         LEFT JOIN profiles p ON p.user_id = u.id
         LEFT JOIN LATERAL (SELECT * FROM chat_messages x WHERE x.chat_id = c.id ORDER BY x.stream_seq DESC LIMIT 1) lm ON true
        WHERE $1 IN (c.starter_id, c.pro_id) AND lm.id IS NOT NULL AND NOT (c.kind = 'peer' AND c.declined_at IS NOT NULL AND c.pro_id = $1)
        ORDER BY c.last_at DESC LIMIT 300`, [me])).rows;
    return rows.map((r) => ({
      id: r.id, last_at: r.last_at, unread: r.unread, iAmPro: r.i_am_pro && r.kind !== 'peer', kind: r.kind,
      // Запрос на переписку: request — мне написали и ждут ответа, pending — я написал(а), собеседник ещё не принял.
      request: r.hidden && r.i_am_pro, pending: r.hidden && !r.i_am_pro, blocked: r.i_blocked,
      peer: { id: r.peer_id, name: r.peer_name || (r.hidden && r.peer_nick ? '@' + r.peer_nick : 'Пользователь'), hidden: r.hidden, role: r.peer_role, nick: r.peer_nick || null, active: r.peer_active,
        avatar: r.peer_avatar || null, online: !!r.peer_online, lastSeen: r.peer_seen || null },
      last: { id: r.last_id, me: r.last_sender === me, type: r.last_type, body: r.last_body.slice(0, 200), enc: r.last_enc || null, created_at: r.last_created, streamSeq: r.last_seq, read_at: r.last_read, delivered_at: r.last_delivered || r.last_read || null },
    }));
  });

  // Найти любой аккаунт приложения (пациента, врача, медцентр) по точному нику, чтобы написать ему.
  // У врача и медцентра со страницей имя публичное, переписка с ним обычная. Остальным приходит запрос:
  // поиск отдаёт лишь ник и фото, имя видно, когда собеседник примет запрос.
  app.get('/app/users/by-nick', {
    preHandler: auth(), config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: { querystring: { type: 'object', required: ['nick'], properties: { nick: { type: 'string', minLength: 1, maxLength: 40 } } } },
  }, async (req) => {
    const me = req.auth.user;
    const nick = req.query.nick.trim().replace(/^@/, '').toLowerCase();
    if (!APP_ROLES.includes(me.role)) throw new HttpError(403, 'app_accounts_only');
    const u = (await db.query(`SELECT u.id, u.login, u.role, ${ORG('u')} AS org, ${AVATAR_URL('u')} AS avatar, hk_care_name(u.display_name, u.role) AS name,
        (u.role IN ('doctor','clinic') AND EXISTS (SELECT 1 FROM profiles p WHERE p.user_id = u.id)) AS pro
      FROM users u
      WHERE u.login = $1 AND u.id <> $2 AND u.role = ANY($3) AND u.status = 'active' AND u.is_open AND NOT u.demo
        AND (u.dm_policy = 'all' OR (u.role IN ('doctor','clinic') AND EXISTS (SELECT 1 FROM profiles p WHERE p.user_id = u.id)))
        AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE (b.blocker_id = $2 AND b.blocked_id = u.id) OR (b.blocker_id = u.id AND b.blocked_id = $2))`, [nick, me.id, APP_ROLES])).rows[0];
    if (!u) throw new HttpError(404, 'user_not_found');
    return { id: u.id, nick: u.login, avatar: u.avatar || null, role: u.role, ...(u.org ? { org: u.org } : {}), ...(u.pro ? { name: u.name, pro: true } : {}) };
  });

  // Принять запрос на переписку или отклонить его (отклонённая переписка скрывается у получателя; отправитель об этом не узнаёт).
  for (const [path, sql] of [['accept', 'accepted_at = now(), declined_at = NULL'], ['decline', 'declined_at = now()']]) {
    app.post(`/app/chats/:id/${path}`, { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => {
      const r = await db.query(`UPDATE chats SET ${sql} WHERE id = $1 AND pro_id = $2 AND kind = 'peer' AND accepted_at IS NULL`, [req.params.id, req.auth.user.id]);
      if (!r.rowCount) throw new HttpError(404, 'not_found');
      return { ok: true };
    });
  }

  // Начать переписку (или найти существующую): с врачом или медцентром со страницей — обычная переписка;
  // с любым другим аккаунтом приложения (пациентом, врачом без страницы) — запрос по нику.
  app.post('/app/chats', {
    preHandler: auth(), config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['to'], additionalProperties: false, properties: { to: uuid } } },
  }, async (req) => {
    const me = req.auth.user.id, to = req.body.to;
    if (to === me) throw new HttpError(400, 'self_chat');
    return tx(db, async (q) => {
      // Оба могут нажать «Написать» одновременно: замок на пару не даёт появиться двум перепискам.
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['chat:' + [me, to].sort().join('|')]);
      const ex = (await q.query('SELECT id FROM chats WHERE (starter_id = $1 AND pro_id = $2) OR (starter_id = $2 AND pro_id = $1) ORDER BY last_at DESC LIMIT 1', [me, to])).rows[0];
      if (ex) return { id: ex.id };
      if (await blockedBetween(q, me, to)) throw new HttpError(404, 'recipient_not_found');
      await notDemo(q, to);
      const t = (await q.query(`SELECT u.role, u.dm_policy, EXISTS (SELECT 1 FROM profiles p WHERE p.user_id = u.id) AS has_page FROM users u WHERE u.id = $1 AND u.status = 'active' AND u.is_open`, [to])).rows[0];
      const pro = t && ['doctor', 'clinic'].includes(t.role) && t.has_page;
      const peer = !pro && t && APP_ROLES.includes(t.role) && APP_ROLES.includes(req.auth.user.role) && t.dm_policy === 'all';
      if (!pro && !peer) throw new HttpError(404, 'recipient_not_found');
      const r = await q.query(`INSERT INTO chats(starter_id, pro_id, kind) VALUES($1,$2,$3) ON CONFLICT (starter_id, pro_id) DO UPDATE SET starter_id = EXCLUDED.starter_id RETURNING id`, [me, to, peer ? 'peer' : 'care']);
      return { id: r.rows[0].id };
    });
  });

  const idParams = { params: { type: 'object', properties: { id: uuid } } };

  // Блокировка: свой список, заблокировать, разблокировать. Блокировать можно любого собеседника.
  app.get('/app/blocks', { preHandler: auth() }, async (req) => (await db.query(
    `SELECT u.id, coalesce(p.nick, u.login) AS nick, ${AVATAR_URL('u')} AS avatar, b.created_at FROM user_blocks b JOIN users u ON u.id = b.blocked_id
       LEFT JOIN profiles p ON p.user_id = u.id WHERE b.blocker_id = $1 ORDER BY b.created_at DESC LIMIT 500`, [req.auth.user.id])).rows
    .map((r) => ({ id: r.id, nick: r.nick || null, avatar: r.avatar || null, created_at: r.created_at })));
  app.post('/app/blocks', {
    preHandler: auth(), config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['userId'], additionalProperties: false, properties: { userId: uuid } } },
  }, async (req) => {
    const me = req.auth.user.id, to = req.body.userId;
    if (to === me) throw new HttpError(400, 'self_block');
    if (!(await db.query('SELECT 1 FROM users WHERE id = $1', [to])).rowCount) throw new HttpError(404, 'not_found');
    await db.query('INSERT INTO user_blocks(blocker_id, blocked_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [me, to]);
    return { ok: true };
  });
  app.delete('/app/blocks/:id', { preHandler: auth(), schema: idParams }, async (req) => {
    await db.query('DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2', [req.auth.user.id, req.params.id]);
    return { ok: true };
  });

  // Звонки от этого собеседника: выключить или включить (по умолчанию включены). Только в переписке пациентов.
  app.put('/app/chats/:id/calls', {
    preHandler: auth(), schema: { ...idParams, body: { type: 'object', required: ['on'], additionalProperties: false, properties: { on: { type: 'boolean' } } } },
  }, async (req) => {
    const me = req.auth.user.id, c = await myChat(db, req.params.id, me);
    if (c.kind !== 'peer') throw new HttpError(400, 'not_peer_chat');
    const peerId = c.starter_id === me ? c.pro_id : c.starter_id;
    if (req.body.on) await db.query('DELETE FROM call_mutes WHERE user_id = $1 AND muted_id = $2', [me, peerId]);
    else await db.query('INSERT INTO call_mutes(user_id, muted_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [me, peerId]);
    return { on: req.body.on };
  });
  // Входящие звонки в переписке пациентов: all — звонить могут все собеседники, none — только писать.
  app.get('/app/me/calls-policy', { preHandler: auth() }, async (req) =>
    ({ policy: (await db.query('SELECT calls_policy FROM users WHERE id = $1', [req.auth.user.id])).rows[0]?.calls_policy || 'all' }));
  app.put('/app/me/calls-policy', {
    preHandler: auth(), schema: { body: { type: 'object', required: ['policy'], additionalProperties: false, properties: { policy: { enum: ['all', 'none'] } } } },
  }, async (req) => {
    await db.query('UPDATE users SET calls_policy = $2 WHERE id = $1', [req.auth.user.id, req.body.policy]);
    return { policy: req.body.policy };
  });

  // Кто может написать мне по нику: all — все пациенты, none — никто (пишут только врачи и медцентры).
  app.get('/app/me/dm-policy', { preHandler: auth() }, async (req) =>
    ({ policy: (await db.query('SELECT dm_policy FROM users WHERE id = $1', [req.auth.user.id])).rows[0]?.dm_policy || 'all' }));
  app.put('/app/me/dm-policy', {
    preHandler: auth(), schema: { body: { type: 'object', required: ['policy'], additionalProperties: false, properties: { policy: { enum: ['all', 'none'] } } } },
  }, async (req) => {
    await db.query('UPDATE users SET dm_policy = $2 WHERE id = $1', [req.auth.user.id, req.body.policy]);
    return { policy: req.body.policy };
  });

  // Сообщения переписки: последние 300, или только новее after (для обновления открытого чата).
  app.get('/app/chats/:id/messages', {
    preHandler: auth(),
    schema: { ...idParams, querystring: { type: 'object', properties: { after: { type: 'string', format: 'date-time' }, sync: { type: 'boolean' }, cursor: { type: 'string', pattern: '^[0-9]{1,18}$' } } } },
  }, async (req) => {
    const me = req.auth.user.id;
    const c = await myChat(db, req.params.id, me);
    const peerId = c.starter_id === me ? c.pro_id : c.starter_id;
    const after = req.query.after ? new Date(req.query.after) : null;
    await markDelivered(me, c.id);
    const cursor = req.query.cursor ?? null, sync = req.query.sync || cursor !== null;
    // Cursor mode: snapshot latest page, except when there are older unread messages;
    // then start at the earliest unread and allow subsequent pages to catch up without skipping.
    const rows = (await db.query(
      `WITH unread AS (SELECT min(stream_seq) AS first FROM chat_messages WHERE chat_id = $1 AND sender_id <> $3 AND read_at IS NULL),
            recent AS (SELECT stream_seq FROM chat_messages WHERE chat_id = $1 ORDER BY stream_seq DESC OFFSET 299 LIMIT 1),
            catchup AS (SELECT CASE WHEN $5::boolean AND $4::bigint IS NULL AND (SELECT stream_seq FROM recent) > (SELECT first FROM unread) THEN (SELECT first FROM unread) END AS first)
       SELECT * FROM (SELECT ${MSG_COLS}, ${ANSWERED_BY} AS answered_by, ${CALLED_BY} AS called_by FROM chat_messages m LEFT JOIN chat_media md ON md.id = m.media_id
         WHERE m.chat_id = $1
           AND ($4::bigint IS NULL OR m.stream_seq > $4)
           AND ($5::boolean OR $2::timestamptz IS NULL OR date_trunc('milliseconds', m.created_at) > $2)
           AND ((SELECT first FROM catchup) IS NULL OR m.stream_seq >= (SELECT first FROM catchup))
         ORDER BY CASE WHEN $4::bigint IS NOT NULL OR (SELECT first FROM catchup) IS NOT NULL OR (NOT $5 AND $2::timestamptz IS NOT NULL) THEN m.stream_seq END ASC, m.stream_seq DESC LIMIT 300) t ORDER BY stream_seq`,
      [c.id, after, me, cursor, sync])).rows;
    const nextCursor = rows.at(-1)?.stream_seq ?? cursor ?? '0';
    const receipts = sync ? (await db.query(`SELECT id, read_at, delivered_at FROM chat_messages WHERE chat_id = $1 AND sender_id = $2 ORDER BY stream_seq DESC LIMIT 300`, [c.id, me])).rows : undefined;
    // Когда собеседник последний раз прочитал мои сообщения: для отметки «Прочитано».
    const st = (await db.query(`SELECT max(m.read_at) AS rd, max(m.delivered_at) AS dl, (SELECT ${ONLINE('u')} FROM users u WHERE u.id = $3) AS online,
        (SELECT last_seen_at FROM users WHERE id = $3) AS last_seen FROM chat_messages m WHERE m.chat_id = $1 AND m.sender_id = $2`, [c.id, me, peerId])).rows[0];
    const hidden = c.kind === 'peer' && !c.accepted_at;
    if (hidden) { st.online = false; st.last_seen = null; }
    const iBlocked = !!(await db.query('SELECT 1 FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2', [me, peerId])).rows[0];
    // canCall — мне можно звонить собеседнику; callsFromPeer — я принимаю звонки от него (выключатель «Звонки» в меню переписки).
    const canCall = !hidden && !(await callsOff(db, c, me)) && !(await blockedBetween(db, me, peerId)) && (await db.query('SELECT 1 FROM users WHERE id = $1 AND is_open', [peerId])).rowCount > 0;
    const callsFromPeer = !(await db.query('SELECT 1 FROM call_mutes WHERE user_id = $1 AND muted_id = $2', [me, peerId])).rows[0];
    return { id: c.id, peerId, ...(sync ? { cursor: nextCursor, receipts } : {}), canCall, callsFromPeer, iAmPro: c.pro_id === me && c.kind !== 'peer', kind: c.kind, request: hidden && c.pro_id === me, pending: hidden && c.starter_id === me, blocked: iBlocked, peerReadAt: st.rd, peerDeliveredAt: st.dl || st.rd, peerOnline: !!st.online, peerLastSeen: st.last_seen, peerTyping: isTyping(c.id, peerId), peerTypingKind: typingKind(c.id, peerId), listened: await listened(c.id, me), messages: rows.map((m) => msgOut(m, me)), hearts: await hearts(db, c.id, me) };
  });

  // Отправка сообщения. Врач или медцентр отвечает, если ему доступна возможность «Переписка с пациентами».
  app.post('/app/chats/:id/messages', {
    preHandler: auth(), config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    schema: {
      ...idParams,
      body: {
        type: 'object', required: ['type'], additionalProperties: false,
        properties: {
          type: { enum: ['text', 'photo', 'video', 'voice', 'doc', 'geo'] },
          body: { type: 'string', maxLength: 4000 },
          reply: { type: 'object', additionalProperties: false, properties: { who: { type: 'string', maxLength: 80 }, text: { type: 'string', maxLength: 200 } } },
          location: { type: 'object', required: ['lat', 'lng'], additionalProperties: false, properties: { lat: { type: 'number', minimum: -90, maximum: 90 }, lng: { type: 'number', minimum: -180, maximum: 180 }, label: { type: 'string', maxLength: 200 }, live: { type: 'boolean' } } },
          mediaId: uuid,
          duration: { type: 'integer', minimum: 0, maximum: 3600 },
          enc: ENC,
        },
      },
    },
  }, async (req) => {
    const me = req.auth.user.id, b = req.body;
    // Новые сообщения только зашифрованные: всё содержимое внутри enc. Открытыми остаются лишь прежние, отправленные до шифрования.
    if (!b.enc) throw new HttpError(400, 'e2ee_required');
    if (b.body || b.reply || b.location) throw new HttpError(400, 'plain_with_enc');
    const needsMedia = !!MEDIA_FOR[b.type];
    if (needsMedia !== !!b.mediaId) throw new HttpError(400, needsMedia ? 'media_required' : 'unexpected_media');
    const out = await tx(db, async (q) => {
      const c = await myChat(q, req.params.id, me);
      const peerId = c.starter_id === me ? c.pro_id : c.starter_id;
      const peer = (await q.query('SELECT status FROM users WHERE id = $1', [peerId])).rows[0];
      if (peer?.status !== 'active') throw new HttpError(409, 'peer_unavailable');
      await replyAllowed(q, c, me);
      if (await peerGate(q, c, me, b.type)) await accept(q, c.id);
      if (b.mediaId) {
        const m = (await q.query(`SELECT kind, enc FROM chat_media WHERE id = $1 AND chat_id = $2 AND owner_id = $3
          AND NOT EXISTS (SELECT 1 FROM chat_messages x WHERE x.media_id = $1)`, [b.mediaId, c.id, me])).rows[0];
        if (!m || !MEDIA_FOR[b.type].includes(m.kind) || !m.enc) throw new HttpError(400, 'bad_media');
      }
      const r = (await q.query(
        `INSERT INTO chat_messages(chat_id, sender_id, type, duration, media_id, enc) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
        [c.id, me, b.type, b.duration ?? null, b.mediaId || null, b.enc])).rows[0];
      await q.query('UPDATE chats SET last_at = now() WHERE id = $1', [c.id]);
      const m = (await q.query(`SELECT ${MSG_COLS} FROM chat_messages m LEFT JOIN chat_media md ON md.id = m.media_id WHERE m.id = $1`, [r.id])).rows[0];
      return { msg: msgOut(m, me), peerId };
    });
    stopTyping(req.params.id, me);
    chatPush(req, out.peerId, req.params.id, out.msg);
    return out.msg;
  });

  // Переслать сообщение (текст, фото, видео, голосовое, документ, геолокацию) в другие свои переписки.
  // В каждую копируется и вложение: у каждой переписки свои файлы, доступные только её участникам. Звонки не пересылаются.
  // Сервер сообщение не читает: телефон присылает для каждой переписки своё enc (для её собеседника), и для прежних открытых сообщений тоже;
  // зашифрованное вложение копируется как есть (его ключ — внутри нового enc).
  app.post('/app/chats/:id/messages/:mid/forward', {
    preHandler: auth(), config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: { params: { type: 'object', properties: { id: uuid, mid: uuid } },
      body: { type: 'object', required: ['to'], additionalProperties: false, properties: { to: { type: 'array', minItems: 1, maxItems: 20, uniqueItems: true, items: uuid },
        enc: { type: 'object', maxProperties: 20, propertyNames: uuid, additionalProperties: ENC } } } },
  }, async (req) => {
    const me = req.auth.user.id;
    const c = await myChat(db, req.params.id, me);
    const src = (await db.query('SELECT * FROM chat_messages WHERE id = $1 AND chat_id = $2', [req.params.mid, c.id])).rows[0];
    if (!src) throw new HttpError(404, 'not_found');
    if (src.type === 'call') throw new HttpError(400, 'cannot_forward');
    let externalSource=null;
    if(src.media_id){
      const sourceLoad=async()=>(await db.query(`SELECT md.id,md.data,md.enc,md.storage_object_id FROM chat_media md JOIN chat_messages m ON m.media_id=md.id JOIN chats c ON c.id=m.chat_id
        WHERE md.id=$1 AND m.id=$2 AND m.chat_id=$3 AND md.chat_id=c.id AND $4 IN (c.starter_id,c.pro_id)`,[src.media_id,src.id,c.id,me])).rows[0];
      const raw=await sourceLoad();
      if(raw?.data===null){
        externalSource=await readMirroredBlob(db,app.objectStorage,'chat_media',sourceLoad);
        if(!externalSource||!Buffer.isBuffer(externalSource.data))throw new HttpError(404,'not_found');
      }
    }
    const results = [], pushTo = [];
    for (const to of req.body.to) {
      try {
        const out = await tx(db, async (q) => {
          const t = await myChat(q, to, me);
          const peerId = t.starter_id === me ? t.pro_id : t.starter_id;
          const peer = (await q.query('SELECT status FROM users WHERE id = $1', [peerId])).rows[0];
          if (peer?.status !== 'active') throw new HttpError(409, 'peer_unavailable');
          await replyAllowed(q, t, me);
          // Пересланное сообщение не может быть первым запросом: пересылать можно в принятую переписку.
          if (t.kind === 'peer' && !t.accepted_at && t.starter_id === me) throw new HttpError(403, 'request_pending');
          if (await peerGate(q, t, me, src.type)) await accept(q, t.id);
          const enc = (req.body.enc || {})[to];
          if (!enc) throw new HttpError(400, 'enc_required');
          if(externalSource&&!(await q.query(`SELECT 1 FROM chat_messages m JOIN chat_media md ON md.id=m.media_id JOIN chats c ON c.id=m.chat_id WHERE m.id=$1 AND m.chat_id=$2 AND md.id=$3 AND md.storage_object_id=$4 AND $5 IN (c.starter_id,c.pro_id)`,[src.id,c.id,externalSource.id,externalSource.storage_object_id,me])).rowCount)throw new HttpError(404,'not_found');
          // Forward stays DB-authoritative until its own mirror is independently verified.
          const media = src.media_id ? (await q.query(`INSERT INTO chat_media(chat_id, owner_id, kind, mime, name, size, data, enc)
              SELECT $2, $3, kind, mime, name, size, coalesce(data,$4::bytea), enc FROM chat_media WHERE id = $1 AND enc AND (data IS NOT NULL OR storage_object_id=$5) RETURNING id`, [src.media_id, t.id, me,externalSource?.data??null,externalSource?.storage_object_id??null])).rows[0] : null;
          if (src.media_id && !media) throw new HttpError(400, 'enc_required');   // прежний открытый файл сначала шифруют (seal)
          const r = (await q.query(`INSERT INTO chat_messages(chat_id, sender_id, type, duration, media_id, forwarded, enc)
              VALUES($1,$2,$3,$4,$5,true,$6) RETURNING id`, [t.id, me, src.type, src.duration, media ? media.id : null, enc])).rows[0];
          await q.query('UPDATE chats SET last_at = now() WHERE id = $1', [t.id]);
          const m = (await q.query(`SELECT ${MSG_COLS} FROM chat_messages m LEFT JOIN chat_media md ON md.id = m.media_id WHERE m.id = $1`, [r.id])).rows[0];
          return { msg: msgOut(m, me), peerId, copyId:media?.id };
        });
        if(out.copyId) await copyBlobIfEnabled(app,req,'chat_media',out.copyId);
        results.push({ chat: to, ok: true, message: out.msg }); pushTo.push([to, out.peerId, out.msg]);
      } catch (e) { results.push({ chat: to, ok: false, error: e instanceof HttpError ? e.code : 'failed' }); if (!(e instanceof HttpError)) app.log.warn({ err: e.message }, 'chat forward'); }
    }
    for (const [chat, peer, msg] of pushTo) chatPush(req, peer, chat, msg);
    return { sent: pushTo.length, results };
  });

  // Вложение: «сырое» тело. Сначала загружается файл, затем отправляется сообщение с его id.
  // Только зашифрованный на телефоне файл (enc=1): сервер не может узнать его тип, поэтому вид (kind) называет телефон, имя и тип — внутри сообщения.
  app.post('/app/chats/:id/media', {
    onRequest: auth(), bodyLimit: 26 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: { ...idParams, querystring: { type: 'object', properties: { name: { type: 'string', maxLength: 200 }, enc: { type: 'string', enum: ['1'] }, kind: { enum: ['image', 'video', 'audio', 'document'] } } } },
  }, async (req) => {
    const me = req.auth.user.id;
    const c = await myChat(db, req.params.id, me);
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'bad_media');
    // Пока запрос не принят, начавший переписку пациент вложения не отправляет; заблокированным — тоже нельзя.
    await peerGate(db, c, me, 'media');
    if (!req.query.enc) throw new HttpError(400, 'e2ee_required');
    const kind = req.query.kind;
    // AES-GCM добавляет к файлу 16 байт метки, допуск — 1 КБ.
    if (!kind || !req.body.length || req.body.length > MAX[kind] * 1024 * 1024 + 1024) throw new HttpError(400, 'bad_media');
    let id;
    if(app.cfg.messengerS3Only){
      const prepared=await reserveExternalBlob(db,app.objectStorage,'chat_media','messenger',req.body);
      id=await tx(db,async q=>{
        const current=await myChat(q,c.id,me);await peerGate(q,current,me,'media');
        await q.query(`INSERT INTO chat_media(id,chat_id,owner_id,kind,mime,name,size,data,enc,storage_object_id) VALUES($1,$2,$3,$4,'application/octet-stream','file',$5,NULL,true,$6)`,
          [prepared.id,c.id,me,kind,req.body.length,await confirmExternalBlob(q,prepared)]);
        return prepared.id;
      });
    }else{
      const r=await db.query(`INSERT INTO chat_media(chat_id,owner_id,kind,mime,name,size,data,enc) VALUES($1,$2,$3,'application/octet-stream','file',$4,$5,true) RETURNING id`,[c.id,me,kind,req.body.length,req.body]);
      id=r.rows[0].id;await copyBlobIfEnabled(app,req,'chat_media',id);
    }
    return { id, kind, name: 'file', size: req.body.length, enc: true };
  });

  // Файл из переписки: только участникам этой переписки.
  app.get('/app/chats/media/:id', { preHandler: auth(), schema: idParams }, async (req, reply) => {
    const loadAllowed=async ()=>(await db.query(`SELECT md.kind, md.mime, md.name, md.enc, md.storage_object_id,md.data IS NULL AS external_only,CASE WHEN md.data IS NULL AND o.size_bytes=md.size THEN o.size_bytes ELSE octet_length(md.data) END AS size FROM chat_media md JOIN chats c ON c.id = md.chat_id LEFT JOIN storage_objects o ON o.id=md.storage_object_id AND o.source_type='chat_media' AND o.source_id=md.id AND o.class='messenger' AND o.state='verified'
      WHERE md.id = $1 AND $2 IN (c.starter_id, c.pro_id)`, [req.params.id, req.auth.user.id])).rows[0];
    const m=await loadAllowed();
    if (!m) throw new HttpError(404, 'not_found');
    reply.header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', 'private, max-age=3600');
    if(m.enc){ const reader=await messengerPartReader(db,app.objectStorage,'chat_media',req.params.id,loadAllowed,m); if(m.external_only&&!reader)throw new HttpError(503,'object_storage_unavailable'); return sendStored(db,req,reply.header('Content-Type','application/octet-stream'),'chat_media',req.params.id,{...m,mime:'application/octet-stream'},reader); }
    reply.header('Content-Type', m.mime)
      .header('Content-Disposition', `${INLINE.has(m.kind) || m.mime === 'application/pdf' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(m.name)}`);
    return sendStored(db, req, reply, 'chat_media', req.params.id, m);
  });

  // Зашифровать старое сообщение (отправленное до включения E2EE). Это делает телефон любого из двух участников:
  // присылает enc и, если есть вложение, уже загруженную зашифрованную копию (mediaId, enc=1). Открытый текст и открытый
  // файл сервер сразу стирает. Звонки не шифруются: в них нет содержимого, только длительность.
  app.post('/app/chats/:id/messages/:mid/seal', {
    preHandler: auth(), config: { rateLimit: { max: 600, timeWindow: '1 minute' } },
    schema: { params: { type: 'object', properties: { id: uuid, mid: uuid } },
      body: { type: 'object', required: ['enc'], additionalProperties: false, properties: { enc: ENC, mediaId: uuid } } },
  }, async (req) => {
    const me = req.auth.user.id;
    try {
      return await tx(db, async (q) => {
        const c = await myChat(q, req.params.id, me);
        const m = (await q.query(`SELECT m.id, m.type, m.media_id, md.kind FROM chat_messages m LEFT JOIN chat_media md ON md.id = m.media_id
          WHERE m.id = $1 AND m.chat_id = $2 AND m.enc IS NULL AND m.type <> 'call' FOR UPDATE OF m`, [req.params.mid, c.id])).rows[0];
        if (!m) throw new HttpError(409, 'already_sealed');
        if (!!m.media_id !== !!req.body.mediaId) throw new HttpError(400, m.media_id ? 'media_required' : 'unexpected_media');
        if (m.media_id) {
          const nm = (await q.query(`SELECT kind FROM chat_media WHERE id = $1 AND chat_id = $2 AND owner_id = $3 AND enc
            AND NOT EXISTS (SELECT 1 FROM chat_messages x WHERE x.media_id = $1)`, [req.body.mediaId, c.id, me])).rows[0];
          if (!nm || nm.kind !== m.kind) throw new HttpError(400, 'bad_media');
        }
        await q.query(`UPDATE chat_messages SET enc = $2, body = '', reply = NULL, location = NULL, media_id = coalesce($3, media_id) WHERE id = $1`,
          [m.id, req.body.enc, req.body.mediaId || null]);
        if (m.media_id) await q.query('DELETE FROM chat_media WHERE id = $1', [m.media_id]);
        return { ok: true };
      });
    } catch (e) {
      // Не получилось (например, собеседник уже зашифровал это сообщение) — загруженная копия больше не нужна.
      if (req.body.mediaId) await db.query(`DELETE FROM chat_media md WHERE md.id = $1 AND md.owner_id = $2 AND NOT EXISTS (SELECT 1 FROM chat_messages x WHERE x.media_id = md.id)`, [req.body.mediaId, me]).catch(() => {});
      throw e;
    }
  });

  // Реакция ❤️ на сообщение: ставит и снимает любой из двух участников. Обновлённый список уходит при каждом опросе чата.
  app.post('/app/chats/:id/messages/:mid/heart', {
    preHandler: auth(), config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
    schema: { params: { type: 'object', properties: { id: uuid, mid: uuid } }, body: { type: 'object', required: ['on'], additionalProperties: false, properties: { on: { type: 'boolean' } } } },
  }, async (req) => {
    const me = req.auth.user.id;
    const c = await myChat(db, req.params.id, me);
    if (!(await db.query('SELECT 1 FROM chat_messages WHERE id = $1 AND chat_id = $2', [req.params.mid, c.id])).rowCount) throw new HttpError(404, 'not_found');
    if (req.body.on) await db.query('INSERT INTO chat_reactions(message_id, user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [req.params.mid, me]);
    else await db.query('DELETE FROM chat_reactions WHERE message_id = $1 AND user_id = $2', [req.params.mid, me]);
    const r = (await db.query('SELECT bool_or(user_id = $2) AS me, bool_or(user_id <> $2) AS peer FROM chat_reactions WHERE message_id = $1', [req.params.mid, me])).rows[0];
    return { id: req.params.mid, me: !!r.me, peer: !!r.peer };
  });

  // «Печатает…»: приложение сообщает раз в 2–3 секунды, пока человек набирает текст. Хранится в памяти несколько секунд.
  // kind: text — печатает, voice — записывает голосовое, stop — перестал (например, удалил запись).
  const typing = new Map();   // 'chatId:userId' -> { until, kind }
  app.post('/app/chats/:id/typing', {
    preHandler: auth(), config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    schema: { ...idParams, body: { type: ['object', 'null'], properties: { kind: { type: 'string', enum: ['text', 'voice', 'stop'] } } } },
  }, async (req) => {
    const me = req.auth.user.id, c = await myChat(db, req.params.id, me), kind = req.body?.kind || 'text';
    if (kind === 'stop') typing.delete(c.id + ':' + me);
    else typing.set(c.id + ':' + me, { until: Date.now() + 6000, kind });
    if (typing.size > 20000) for (const [k, t] of typing) if (t.until < Date.now()) typing.delete(k);
    return { ok: true };
  });
  const typingOf = (chatId, userId) => { const t = typing.get(chatId + ':' + userId); return t && t.until > Date.now() ? t : null; };
  const isTyping = (chatId, userId) => !!typingOf(chatId, userId);
  const typingKind = (chatId, userId) => typingOf(chatId, userId)?.kind || null;
  // Мои голосовые, которые собеседник уже прослушал (последние 300): для отметки «Прослушано».
  const listened = async (chatId, me) => (await db.query(
    `SELECT id FROM chat_messages WHERE chat_id = $1 AND sender_id = $2 AND type = 'voice' AND listened_at IS NOT NULL ORDER BY created_at DESC LIMIT 300`, [chatId, me])).rows.map((r) => r.id);

  // Прослушано: получатель включил голосовое. Отметить может только получатель, и только голосовое.
  app.post('/app/chats/:id/messages/:mid/listened', {
    preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid, mid: uuid } } },
  }, async (req) => {
    const me = req.auth.user.id, c = await myChat(db, req.params.id, me);
    const r = await db.query(
      `UPDATE chat_messages SET listened_at = coalesce(listened_at, now()), read_at = coalesce(read_at, now()), delivered_at = coalesce(delivered_at, now())
        WHERE id = $1 AND chat_id = $2 AND sender_id <> $3 AND type = 'voice' RETURNING listened_at`, [req.params.mid, c.id, me]);
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    return { ok: true, listened_at: r.rows[0].listened_at };
  });
  const stopTyping = (chatId, userId) => typing.delete(chatId + ':' + userId);

  // Новые клиенты подтверждают только сообщения, которые действительно получили; без ids — старый клиент.
  app.post('/app/chats/:id/read', { preHandler: auth(), schema: idParams }, async (req) => {
    const me = req.auth.user.id;
    const c = await myChat(db, req.params.id, me);
    const b = req.body;
    if (b !== undefined && (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => k !== 'ids'))) throw new HttpError(400, 'bad_request');
    const ids = b?.ids;
    if (ids !== undefined && (!Array.isArray(ids) || ids.length > 300 || ids.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)))) throw new HttpError(400, 'bad_request');
    const r = await db.query('UPDATE chat_messages SET read_at = now(), delivered_at = coalesce(delivered_at, now()) WHERE chat_id = $1 AND sender_id <> $2 AND read_at IS NULL AND ($3::uuid[] IS NULL OR id = ANY($3))', [c.id, me, ids ?? null]);
    return { ok: true, read: r.rowCount };
  });
}
