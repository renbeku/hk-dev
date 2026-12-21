// Переписка в приложении: человек пишет врачу или медцентру, тот отвечает.
// Это клиническая переписка: читают её только два участника. У панели (включая владельца) маршрутов сюда нет.
// Уведомление на телефон не содержит текста сообщения: только имя отправителя.
import { tx, HttpError, ONLINE } from '../lib.js';
import { sendStored } from '../media.js';
import { pushToUsers } from '../push.js';
import { entitlements } from './billing.js';
import { sniff } from './hk-messages.js';
import { AVATAR_URL } from './app-avatar.js';
import { careName, pubName } from '../names.js';

const uuid = { type: 'string', format: 'uuid' };
const MAX = { image: 10, video: 25, audio: 15, document: 15 }; // МБ
const INLINE = new Set(['image', 'video', 'audio']);
const cleanName = (n) => String(n || 'file').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '').trim().slice(0, 120) || 'file';
// Какие вложения подходят к какому типу сообщения. Голосовое записывается браузером в audio/* или в контейнер видео (webm/mp4).
const MEDIA_FOR = { photo: ['image'], video: ['video'], voice: ['audio', 'video'], doc: ['document', 'image', 'video', 'audio'] };

const PEER = (me) => `CASE WHEN c.starter_id = ${me} THEN c.pro_id ELSE c.starter_id END`;
const MSG_COLS = `m.id, m.sender_id, m.type, m.body, m.reply, m.location, m.duration, m.call, m.forwarded, m.created_at, m.read_at, m.listened_at, m.enc,
  md.id AS media_id, md.kind AS media_kind, md.name AS media_name, md.size AS media_size, md.enc AS media_enc`;
// Сквозное шифрование (E2EE): у зашифрованного сообщения текст, ответ, геолокация и ключ вложения лежат в enc — сервер их не видит.
const ENC = { type: 'string', minLength: 40, maxLength: 32000 };

/** Сообщения переписки с ❤️: кто поставил — я, собеседник или оба. */
const hearts = async (q, chatId, me) => (await q.query(
  `SELECT r.message_id AS id, bool_or(r.user_id = $2) AS me, bool_or(r.user_id <> $2) AS peer
     FROM chat_reactions r JOIN chat_messages m ON m.id = r.message_id
    WHERE m.chat_id = $1 GROUP BY r.message_id ORDER BY max(r.created_at) DESC LIMIT 1000`, [chatId, me])).rows;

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
    id: m.id, me: m.sender_id === me, type: m.type, body: m.body, reply: m.reply, location: m.location, duration: m.duration, call: m.call || null, fwd: !!m.forwarded,
    created_at: m.created_at, read_at: m.read_at, listened_at: m.listened_at || null, enc: m.enc || null,
    media: m.media_id ? { id: m.media_id, kind: m.media_kind, name: m.media_name, size: m.media_size, enc: !!m.media_enc } : null,
  });

  /** Уведомление о сообщении, как в iMessage со скрытым текстом: имя отправителя, под ним «1 сообщение HealKap»
      (сколько — считает телефон, уведомления одного чата собираются в одно). Текст переписки на телефон не уходит: она медицинская. */
  async function chatPush(req, peerId, chatId, m) {
    try {
      const icon = (await db.query(`SELECT ${AVATAR_URL('u')} AS a FROM users u WHERE u.id = $1`, [req.auth.user.id])).rows[0]?.a || null;
      await pushToUsers(app, [peerId], { title: careName(req.auth.user.display_name, req.auth.user.role) || 'HealKap', body: '', tag: 'chat-' + chatId + '-' + m.id, open: 'chat:' + chatId, icon, kind: 'chat', group: 'chat-' + chatId }, { pref: 'chat' });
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
      `SELECT c.id, c.last_at, c.pro_id = $1 AS i_am_pro, u.id AS peer_id, hk_care_name(u.display_name, u.role) AS peer_name, u.role AS peer_role, u.status AS peer_status,
              p.nick AS peer_nick, ${ONLINE('u')} AS peer_online, u.last_seen_at AS peer_seen,
              ${AVATAR_URL('u')} AS peer_avatar,
              (SELECT count(*)::int FROM chat_messages x WHERE x.chat_id = c.id AND x.sender_id <> $1 AND x.read_at IS NULL) AS unread,
              lm.id AS last_id, lm.sender_id AS last_sender, lm.type AS last_type, lm.body AS last_body, lm.enc AS last_enc, lm.created_at AS last_created, lm.read_at AS last_read, lm.delivered_at AS last_delivered
         FROM chats c
         JOIN users u ON u.id = ${PEER('$1')}
         LEFT JOIN profiles p ON p.user_id = u.id
         LEFT JOIN LATERAL (SELECT * FROM chat_messages x WHERE x.chat_id = c.id ORDER BY x.created_at DESC LIMIT 1) lm ON true
        WHERE $1 IN (c.starter_id, c.pro_id) AND lm.id IS NOT NULL
        ORDER BY c.last_at DESC LIMIT 300`, [me])).rows;
    return rows.map((r) => ({
      id: r.id, last_at: r.last_at, unread: r.unread, iAmPro: r.i_am_pro,
      peer: { id: r.peer_id, name: r.peer_name || 'Пользователь', role: r.peer_role, nick: r.peer_nick || null, active: r.peer_status === 'active',
        avatar: r.peer_avatar || null, online: !!r.peer_online, lastSeen: r.peer_seen || null },
      last: { id: r.last_id, me: r.last_sender === me, type: r.last_type, body: r.last_body.slice(0, 200), enc: r.last_enc || null, created_at: r.last_created, read_at: r.last_read, delivered_at: r.last_delivered || r.last_read || null },
    }));
  });

  // Начать переписку (или найти существующую) с врачом или медцентром.
  app.post('/app/chats', {
    preHandler: auth(), config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['to'], additionalProperties: false, properties: { to: uuid } } },
  }, async (req) => {
    const me = req.auth.user.id, to = req.body.to;
    if (to === me) throw new HttpError(400, 'self_chat');
    const ex = (await db.query('SELECT id FROM chats WHERE (starter_id = $1 AND pro_id = $2) OR (starter_id = $2 AND pro_id = $1) LIMIT 1', [me, to])).rows[0];
    if (ex) return { id: ex.id };
    const pro = (await db.query(`SELECT 1 FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.id = $1 AND u.status = 'active' AND u.role IN ('doctor','clinic')`, [to])).rows[0];
    if (!pro) throw new HttpError(404, 'recipient_not_found');
    const r = await db.query(`INSERT INTO chats(starter_id, pro_id) VALUES($1,$2) ON CONFLICT (starter_id, pro_id) DO UPDATE SET starter_id = EXCLUDED.starter_id RETURNING id`, [me, to]);
    return { id: r.rows[0].id };
  });

  const idParams = { params: { type: 'object', properties: { id: uuid } } };

  // Сообщения переписки: последние 300, или только новее after (для обновления открытого чата).
  app.get('/app/chats/:id/messages', {
    preHandler: auth(),
    schema: { ...idParams, querystring: { type: 'object', properties: { after: { type: 'string', format: 'date-time' } } } },
  }, async (req) => {
    const me = req.auth.user.id;
    const c = await myChat(db, req.params.id, me);
    const peerId = c.starter_id === me ? c.pro_id : c.starter_id;
    const after = req.query.after ? new Date(req.query.after) : null;
    await markDelivered(me, c.id);
    // Время в ответе — с точностью до миллисекунд, поэтому и с after сравниваем так же.
    const rows = (await db.query(
      `SELECT * FROM (SELECT ${MSG_COLS} FROM chat_messages m LEFT JOIN chat_media md ON md.id = m.media_id
         WHERE m.chat_id = $1 AND ($2::timestamptz IS NULL OR date_trunc('milliseconds', m.created_at) > $2) ORDER BY m.created_at DESC LIMIT 300) t ORDER BY created_at`,
      [c.id, after])).rows;
    // Когда собеседник последний раз прочитал мои сообщения: для отметки «Прочитано».
    const st = (await db.query(`SELECT max(m.read_at) AS rd, max(m.delivered_at) AS dl, (SELECT ${ONLINE('u')} FROM users u WHERE u.id = $3) AS online,
        (SELECT last_seen_at FROM users WHERE id = $3) AS last_seen FROM chat_messages m WHERE m.chat_id = $1 AND m.sender_id = $2`, [c.id, me, peerId])).rows[0];
    return { id: c.id, peerId, iAmPro: c.pro_id === me, peerReadAt: st.rd, peerDeliveredAt: st.dl || st.rd, peerOnline: !!st.online, peerLastSeen: st.last_seen, peerTyping: isTyping(c.id, peerId), peerTypingKind: typingKind(c.id, peerId), listened: await listened(c.id, me), messages: rows.map((m) => msgOut(m, me)), hearts: await hearts(db, c.id, me) };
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
    const body = (b.body || '').trim();
    // Зашифрованное сообщение: всё содержимое внутри enc, открытых полей быть не должно.
    if (b.enc && (body || b.reply || b.location)) throw new HttpError(400, 'plain_with_enc');
    if (b.type === 'text' && !body && !b.enc) throw new HttpError(400, 'empty_message');
    if (b.type === 'geo' && !b.location && !b.enc) throw new HttpError(400, 'location_required');
    const needsMedia = !!MEDIA_FOR[b.type];
    if (needsMedia !== !!b.mediaId) throw new HttpError(400, needsMedia ? 'media_required' : 'unexpected_media');
    const out = await tx(db, async (q) => {
      const c = await myChat(q, req.params.id, me);
      const peerId = c.starter_id === me ? c.pro_id : c.starter_id;
      const peer = (await q.query('SELECT status FROM users WHERE id = $1', [peerId])).rows[0];
      if (peer?.status !== 'active') throw new HttpError(409, 'peer_unavailable');
      if (c.pro_id === me) {
        const e = await entitlements(q, me);
        if (e.features['chat.reply'] === false || e.disabledByPlatform.includes('chat.reply')) throw new HttpError(403, 'reply_not_in_plan');
      }
      if (b.mediaId) {
        const m = (await q.query(`SELECT kind, enc FROM chat_media WHERE id = $1 AND chat_id = $2 AND owner_id = $3
          AND NOT EXISTS (SELECT 1 FROM chat_messages x WHERE x.media_id = $1)`, [b.mediaId, c.id, me])).rows[0];
        if (!m || !MEDIA_FOR[b.type].includes(m.kind) || m.enc !== !!b.enc) throw new HttpError(400, 'bad_media');
      }
      const loc = b.location ? { lat: +b.location.lat.toFixed(6), lng: +b.location.lng.toFixed(6), label: (b.location.label || '').slice(0, 200), live: !!b.location.live } : null;
      const r = (await q.query(
        `INSERT INTO chat_messages(chat_id, sender_id, type, body, reply, location, duration, media_id, enc) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [c.id, me, b.type, body, b.reply ? { who: b.reply.who || '', text: b.reply.text || '' } : null, loc, b.duration ?? null, b.mediaId || null, b.enc || null])).rows[0];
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
  // Зашифрованное сообщение сервер прочитать не может: телефон присылает для каждой переписки своё enc (для её собеседника),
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
    const results = [], pushTo = [];
    for (const to of req.body.to) {
      try {
        const out = await tx(db, async (q) => {
          const t = await myChat(q, to, me);
          const peerId = t.starter_id === me ? t.pro_id : t.starter_id;
          const peer = (await q.query('SELECT status FROM users WHERE id = $1', [peerId])).rows[0];
          if (peer?.status !== 'active') throw new HttpError(409, 'peer_unavailable');
          if (t.pro_id === me) {
            const e = await entitlements(q, me);
            if (e.features['chat.reply'] === false || e.disabledByPlatform.includes('chat.reply')) throw new HttpError(403, 'reply_not_in_plan');
          }
          const enc = src.enc ? (req.body.enc || {})[to] : null;
          if (src.enc && !enc) throw new HttpError(400, 'enc_required');
          const media = src.media_id ? (await q.query(`INSERT INTO chat_media(chat_id, owner_id, kind, mime, name, size, data, enc)
              SELECT $2, $3, kind, mime, name, size, data, enc FROM chat_media WHERE id = $1 RETURNING id`, [src.media_id, t.id, me])).rows[0] : null;
          if (src.media_id && !media) throw new HttpError(404, 'not_found');
          // Живая геолокация пересылается как обычная точка: обновлять её будет только исходная переписка.
          const loc = src.location ? { ...src.location, live: false } : null;
          const r = (await q.query(`INSERT INTO chat_messages(chat_id, sender_id, type, body, location, duration, media_id, forwarded, enc)
              VALUES($1,$2,$3,$4,$5,$6,$7,true,$8) RETURNING id`, [t.id, me, src.type, enc ? '' : src.body, enc ? null : loc, src.duration, media ? media.id : null, enc])).rows[0];
          await q.query('UPDATE chats SET last_at = now() WHERE id = $1', [t.id]);
          const m = (await q.query(`SELECT ${MSG_COLS} FROM chat_messages m LEFT JOIN chat_media md ON md.id = m.media_id WHERE m.id = $1`, [r.id])).rows[0];
          return { msg: msgOut(m, me), peerId };
        });
        results.push({ chat: to, ok: true, message: out.msg }); pushTo.push([to, out.peerId, out.msg]);
      } catch (e) { results.push({ chat: to, ok: false, error: e instanceof HttpError ? e.code : 'failed' }); if (!(e instanceof HttpError)) app.log.warn({ err: e.message }, 'chat forward'); }
    }
    for (const [chat, peer, msg] of pushTo) chatPush(req, peer, chat, msg);
    return { sent: pushTo.length, results };
  });

  // Вложение: «сырое» тело. Сначала загружается файл, затем отправляется сообщение с его id.
  // enc=1 — файл зашифрован на телефоне: сервер не может узнать его тип, поэтому вид (kind) называет телефон, имя и тип — внутри сообщения.
  app.post('/app/chats/:id/media', {
    onRequest: auth(), bodyLimit: 26 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: { ...idParams, querystring: { type: 'object', properties: { name: { type: 'string', maxLength: 200 }, enc: { type: 'string', enum: ['1'] }, kind: { enum: ['image', 'video', 'audio', 'document'] } } } },
  }, async (req) => {
    const me = req.auth.user.id;
    const c = await myChat(db, req.params.id, me);
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'bad_media');
    if (req.query.enc) {
      const kind = req.query.kind;
      // AES-GCM добавляет к файлу 16 байт метки, допуск — 1 КБ.
      if (!kind || !req.body.length || req.body.length > MAX[kind] * 1024 * 1024 + 1024) throw new HttpError(400, 'bad_media');
      const r = await db.query(`INSERT INTO chat_media(chat_id, owner_id, kind, mime, name, size, data, enc) VALUES($1,$2,$3,'application/octet-stream','file',$4,$5,true) RETURNING id`,
        [c.id, me, kind, req.body.length, req.body]);
      return { id: r.rows[0].id, kind, name: 'file', size: req.body.length, enc: true };
    }
    const name = cleanName(req.query.name);
    const t = sniff(req.body, name);
    if (!t || req.body.length > MAX[t.kind] * 1024 * 1024) throw new HttpError(400, 'bad_media');
    const r = await db.query('INSERT INTO chat_media(chat_id, owner_id, kind, mime, name, size, data) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
      [c.id, me, t.kind, t.mime, name, req.body.length, req.body]);
    return { id: r.rows[0].id, kind: t.kind, name, size: req.body.length };
  });

  // Файл из переписки: только участникам этой переписки.
  app.get('/app/chats/media/:id', { preHandler: auth(), schema: idParams }, async (req, reply) => {
    const m = (await db.query(`SELECT md.kind, md.mime, md.name, md.enc, octet_length(md.data) AS size FROM chat_media md JOIN chats c ON c.id = md.chat_id
      WHERE md.id = $1 AND $2 IN (c.starter_id, c.pro_id)`, [req.params.id, req.auth.user.id])).rows[0];
    if (!m) throw new HttpError(404, 'not_found');
    reply.header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', 'private, max-age=3600');
    if (m.enc) return sendStored(db, req, reply.header('Content-Type', 'application/octet-stream'), 'chat_media', req.params.id, { ...m, mime: 'application/octet-stream' });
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

  // Прочитано: все сообщения собеседника в этой переписке.
  app.post('/app/chats/:id/read', { preHandler: auth(), schema: idParams }, async (req) => {
    const me = req.auth.user.id;
    const c = await myChat(db, req.params.id, me);
    const r = await db.query('UPDATE chat_messages SET read_at = now(), delivered_at = coalesce(delivered_at, now()) WHERE chat_id = $1 AND sender_id <> $2 AND read_at IS NULL', [c.id, me]);
    return { ok: true, read: r.rowCount };
  });
}
