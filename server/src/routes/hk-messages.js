// Сообщения от имени аккаунта HealKap: в чат и/или в ленту, всем / по ролям / выбранным людям, с вложениями.
// Отправляет только владелец, после предпросмотра и повторной проверки ключом. Каждая отправка пишется в журнал.
import { ORG } from '../org.js';
import { audit, tx, HttpError, nameHas, nameWords } from '../lib.js';
import { hkMediaClass, mirrorPublishedFeed } from '../blob-storage.js';
import { messengerPartReader } from '../messenger-storage.js';
import { sendStored } from '../media.js';
import { withRatio } from '../image-ratio.js';
import { hmac, safeEqual } from '../crypto.js';
import { requireConfirm } from '../guards.js';
import { endpointAllowed, pushToUsers } from '../push.js';
import { mailMany } from '../mail-notify.js';
import { MAIL } from '../mail-texts.js';
import { VISIBLE, COUNTS } from './hk-social.js';
import { AVATAR_URL } from './app-avatar.js';
import { pubName } from '../names.js';
import { demoCursor, demoFeed, demoPhoto, demoPost } from '../demo-content.js';
import { validDay } from '../zone.js';
import { historyQuery, historyStamp, historyPage, historyResult } from '../history-page.js';

const uuid = { type: 'string', format: 'uuid' };
const ROLES = ['patient', 'doctor', 'clinic', 'admin'];
const MAX = { image: 10, video: 25, audio: 15, document: 15 }; // МБ
const MAX_ATTACH = 10, MAX_PEOPLE = 500;
const SENDER = { name: 'HealKap', official: true }; // от чьего имени видят сообщение получатели

/** Тип файла определяем по содержимому, а не по заявленному клиентом. HTML, SVG и исполняемые файлы не проходят. */
export function sniff(buf, name = '') {
  const b = buf, ext = name.toLowerCase().split('.').pop();
  const s = (a, z) => b.toString('latin1', a, z);
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: 'image', mime: 'image/jpeg' };
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { kind: 'image', mime: 'image/png' };
  if (s(0, 4) === 'GIF8') return { kind: 'image', mime: 'image/gif' };
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WEBP') return { kind: 'image', mime: 'image/webp' };
  if (s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE') return { kind: 'audio', mime: 'audio/wav' };
  if (s(4, 8) === 'ftyp') { const br = s(8, 12); return /^M4[AB] /.test(br) ? { kind: 'audio', mime: 'audio/mp4' } : { kind: 'video', mime: br === 'qt  ' ? 'video/quicktime' : 'video/mp4' }; }
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { kind: 'video', mime: 'video/webm' };
  if (s(0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { kind: 'audio', mime: 'audio/mpeg' };
  if (s(0, 4) === 'OggS') return { kind: 'audio', mime: 'audio/ogg' };
  if (s(0, 4) === 'fLaC') return { kind: 'audio', mime: 'audio/flac' };
  if (s(0, 5) === '%PDF-') return { kind: 'document', mime: 'application/pdf' };
  if (b[0] === 0x50 && b[1] === 0x4b && ['docx', 'xlsx', 'pptx', 'odt', 'ods'].includes(ext)) return { kind: 'document', mime: 'application/octet-stream' };
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0 && ['doc', 'xls', 'ppt'].includes(ext)) return { kind: 'document', mime: 'application/octet-stream' };
  return null;
}
const cleanName = (n) => String(n || 'file').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '').trim().slice(0, 120) || 'file';
const INLINE = new Set(['image', 'video', 'audio']);

/**
 * Вложения, которые загрузили в панели, но не отправили, стираются через 7 дней.
 * Занятые не трогаем: они либо в публикации (hk_post_media), либо на странице HealKap (аватарка и фото в platform_settings).
 */
export async function purgeUnusedHkMedia(db) {
  const r = (await db.query(`WITH gone AS (
      DELETE FROM hk_media m WHERE m.created_at < now() - interval '7 days'
        AND NOT EXISTS (SELECT 1 FROM hk_post_media pm WHERE pm.media_id = m.id)
        AND NOT EXISTS (SELECT 1 FROM platform_settings s WHERE position(m.id::text IN s.value::text) > 0)
      RETURNING m.size)
    SELECT count(*)::int AS n, coalesce(sum(size), 0)::bigint AS bytes FROM gone`)).rows[0];
  if (r.n) await audit(db, { action: 'hk.media_purge_auto', targetType: 'hk_media', after: { count: r.n, bytes: Number(r.bytes) }, reason: 'Не использованы 7 дней после загрузки' });
  return r.n;
}

export default async function (app) {
  const { db, cfg } = app;
  const owner = (o = {}) => app.panel({ owner: true, ...o });
  const auth = () => app.appAuth();

  // Загрузка вложения: «сырое» тело запроса (без base64). Проверка владельца выполняется ДО чтения тела.
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: 26 * 1024 * 1024 }, (req, body, done) => done(null, body));
  app.post('/panel/hk/media', {
    onRequest: owner(), bodyLimit: 26 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: { querystring: { type: 'object', properties: { name: { type: 'string', maxLength: 200 } } } },
  }, async (req) => {
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'bad_media');
    const name = cleanName(req.query.name);
    const t = sniff(req.body, name);
    if (!t || req.body.length > MAX[t.kind] * 1024 * 1024) throw new HttpError(400, 'bad_media');
    const r = await db.query('INSERT INTO hk_media(kind, mime, name, size, data, created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [t.kind, t.mime, name, req.body.length, req.body, req.auth.user.id]);
    return { id: r.rows[0].id, kind: t.kind, name, size: req.body.length };
  });

  const send = (req, reply, m, partReader) => sendStored(db, req, reply.header('Content-Type', m.mime).header('X-Content-Type-Options', 'nosniff')
    .header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', 'private, max-age=3600')
    .header('Content-Disposition', `${INLINE.has(m.kind) || m.mime === 'application/pdf' ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(m.name)}`), 'hk_media', m.id, m, partReader);
  const idParams = { schema: { params: { type: 'object', properties: { id: uuid } } } };

  // Предпросмотр вложения в панели (только владелец).
  app.get('/panel/hk/media/:id', { preHandler: owner(), ...idParams }, async (req, reply) => {
    const load = async () => (await db.query(`SELECT t.id, t.kind, t.mime, t.name, CASE WHEN t.data IS NULL THEN t.size ELSE octet_length(t.data) END AS size,t.data IS NULL AS external_only,t.storage_object_id,${hkMediaClass('t')} AS storage_class FROM hk_media t WHERE t.id = $1`, [req.params.id])).rows[0];
    const m=await load();
    if (!m) throw new HttpError(404, 'not_found');
    const reader=await messengerPartReader(db,app.objectStorage,'hk_media',m.id,load,m);
    if(m.external_only&&!reader)throw new HttpError(503,'object_storage_unavailable');
    return send(req,reply,m,reader);
  });

  // Поиск получателей: по ФИО, id (начало), почте или номеру телефона (точное совпадение). В ответе только имя, роль и маска контакта.
  app.get('/panel/hk/recipients', { preHandler: owner(), config: { rateLimit: { max: 60, timeWindow: '1 minute' } }, schema: { querystring: { type: 'object', properties: { q: { type: 'string', maxLength: 80 }, role: { enum: ROLES } } } } }, async (req) => {
    const q = (req.query.q || '').trim(); if (!q) return [];
    const esc = q.replace(/[\\%_]/g, (c) => '\\' + c);
    const phone = /^\+?\d{8,15}$/.test(q) ? hmac(cfg.hmacKey, q.startsWith('+') ? q : '+' + q) : null;
    const email = /^[^@\s]+@[^@\s]+$/.test(q) ? hmac(cfg.hmacKey, 'email:' + q.toLowerCase()) : null;
    return (await db.query(
      `SELECT u.id, u.display_name AS name, u.role, u.city, coalesce(p.specialty, '') AS specialty FROM users u LEFT JOIN profiles p ON p.user_id = u.id
        WHERE u.status = 'active' AND NOT u.demo AND u.role = ANY($1::text[])
          AND (${nameHas('u.display_name', '$5')} OR u.id::text ILIKE $2 || '%' OR u.phone_hash = $3 OR u.email_hash = $4)
        ORDER BY u.display_name LIMIT 20`,
      [req.query.role ? [req.query.role] : ROLES, esc, phone, email, nameWords(q)])).rows;
  });

  // Списки для кнопок «Специальность» и «Город».
  app.get('/panel/hk/facets', { preHandler: owner() }, async () => ({
    adminRoles: (await db.query(`SELECT r.id, r.name, count(u.id)::int n FROM admin_roles r LEFT JOIN admin_profiles ap ON ap.role_id = r.id LEFT JOIN users u ON u.id = ap.user_id AND u.status = 'active' GROUP BY r.id ORDER BY r.name`)).rows,
    specialties: (await db.query(`SELECT s AS name, count(DISTINCT p.user_id)::int n FROM profiles p JOIN users u ON u.id = p.user_id, unnest(array_prepend(p.specialty, p.specialties_extra)) s WHERE u.status = 'active' AND NOT u.demo AND s <> '' GROUP BY 1 ORDER BY 1`)).rows,
    cities: (await db.query(`SELECT city AS name, count(*)::int n FROM users WHERE status = 'active' AND NOT demo AND city <> '' GROUP BY 1 ORDER BY 1`)).rows,
  }));

  // ---- Разбор и проверка отправки ----
  const bodySchema = {
    type: 'object', required: ['channels', 'audience'], additionalProperties: false,
    properties: {
      channels: { type: 'array', minItems: 1, maxItems: 2, uniqueItems: true, items: { enum: ['chat', 'feed'] } },
      body: { type: 'string', maxLength: 4000 },
      important: { type: 'boolean' }, // важное — push приходит всем, даже тем, кто выключил новости HealKap
      mediaIds: { type: 'array', maxItems: MAX_ATTACH, uniqueItems: true, items: uuid },
      location: { type: ['object', 'null'], additionalProperties: false, required: ['lat', 'lng'], properties: { lat: { type: 'number', minimum: -90, maximum: 90 }, lng: { type: 'number', minimum: -180, maximum: 180 }, label: { type: 'string', maxLength: 120 } } },
      audience: {
        type: 'object', required: ['type'], additionalProperties: false,
        properties: { type: { enum: ['all', 'filter', 'users'] }, adminRoleIds: { type: 'array', maxItems: 30, uniqueItems: true, items: uuid }, roles: { type: 'array', maxItems: 4, items: { enum: ROLES } }, specialties: { type: 'array', maxItems: 30, items: { type: 'string', maxLength: 80 } }, cities: { type: 'array', maxItems: 30, items: { type: 'string', maxLength: 80 } }, ids: { type: 'array', maxItems: MAX_PEOPLE, uniqueItems: true, items: uuid } },
      },
    },
  };
  async function normalize(b) {
    const text = (b.body || '').replace(/\u0000/g, '').trim();
    const mediaIds = b.mediaIds || [];
    const location = b.location ? { lat: b.location.lat, lng: b.location.lng, label: (b.location.label || '').replace(/[\u0000-\u001f]/g, '').trim() } : null;
    if (!text && !mediaIds.length && !location) throw new HttpError(400, 'empty_message');
    const a = b.audience;
    if (a.type === 'users' && !a.ids?.length) throw new HttpError(400, 'bad_audience');
    if (a.type !== 'all' && b.channels.includes('feed')) throw new HttpError(400, 'feed_all_only'); // в ленту — только всем
    const uniq = (x = []) => [...new Set(x.map((v) => v.trim()).filter(Boolean))].sort();
    let audience;
    if (a.type === 'all') audience = { type: 'all' };
    else if (a.type === 'users') audience = { type: 'users', ids: [...new Set(a.ids)].sort() };
    else {
      // Фильтр: роли, админ-роли, специальности и города сочетаются через «и»; пустой список = без ограничения.
      const roles = [...new Set(a.roles || [])].sort();
      audience = { type: 'filter', roles, adminRoleIds: roles.includes('admin') ? [] : [...new Set(a.adminRoleIds || [])].sort(), specialties: uniq(a.specialties), cities: uniq(a.cities) };
      if (!roles.length && !audience.adminRoleIds.length && !audience.specialties.length && !audience.cities.length) throw new HttpError(400, 'bad_audience');
    }
    if (mediaIds.length) {
      const ok = (await db.query(`SELECT count(*)::int n FROM hk_media m WHERE id = ANY($1::uuid[]) AND NOT EXISTS (SELECT 1 FROM hk_post_media p WHERE p.media_id = m.id)`, [mediaIds])).rows[0].n;
      if (ok !== mediaIds.length) throw new HttpError(400, 'bad_media');
    }
    return { channels: [...b.channels].sort(), text, mediaIds, location, audience, important: !!b.important };
  }
  const WHERE = `u.status = 'active' AND NOT u.demo AND u.role IN ('patient','doctor','clinic','admin')`;
  const audSql = (a) => {
    if (a.type === 'all') return { sql: WHERE, args: [] };
    if (a.type === 'users') return { sql: `${WHERE} AND u.id = ANY($1::uuid[])`, args: [a.ids] };
    return { sql: `${WHERE}
      AND ((cardinality($1::text[]) = 0 AND NOT $2::boolean AND cardinality($3::uuid[]) = 0) OR u.role = ANY($1::text[])
           OR (u.role = 'admin' AND ($2::boolean OR EXISTS (SELECT 1 FROM admin_profiles ap WHERE ap.user_id = u.id AND ap.role_id = ANY($3::uuid[])))))
      AND (cardinality($4::text[]) = 0 OR u.city = ANY($4::text[]))
      AND (cardinality($5::text[]) = 0 OR u.id IN (SELECT user_id FROM profiles WHERE specialty = ANY($5::text[]) OR specialties_extra && $5::text[]))`,
      args: [a.roles.filter((r) => r !== 'admin'), a.roles.includes('admin'), a.adminRoleIds, a.cities, a.specialties] };
  };
  async function count(q, a) { const { sql, args } = audSql(a); return (await q.query(`SELECT count(*)::int n FROM users u WHERE ${sql}`, args)).rows[0].n; }
  const digest = (n, count, exp) => hmac(cfg.hmacKey, `${JSON.stringify(n)}|${count}|${exp}`);
  app.post('/panel/hk/audience/count', { preHandler: owner(), config: { rateLimit: { max: 120, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['audience'], properties: { audience: bodySchema.properties.audience } } } }, async (req) => {
    const a = req.body.audience;
    const n = await normalize({ channels: ['chat'], body: 'x', audience: a });
    return { recipients: await count(db, n.audience) };
  });

  app.post('/panel/hk/messages/preview', { preHandler: owner(), schema: { body: bodySchema } }, async (req) => {
    const n = await normalize(req.body), c = await count(db, n.audience);
    if (!c) throw new HttpError(400, 'no_recipients');
    const exp = Date.now() + 10 * 60e3;
    return { recipients: c, channels: n.channels, confirmToken: `${exp}.${digest(n, c, exp)}` };
  });

  app.post('/panel/hk/messages', {
    preHandler: owner({ stepup: true, noCooldown: true }),
    schema: { body: { ...bodySchema, required: ['channels', 'audience', 'confirmToken', 'confirm'], properties: { ...bodySchema.properties, confirmToken: { type: 'string', maxLength: 200 }, confirm: { type: 'boolean' }, reason: { type: 'string', maxLength: 500 } } } },
  }, async (req) => {
    requireConfirm(req.body, false);
    const n = await normalize(req.body), c = await count(db, n.audience);
    const [exp, sig] = req.body.confirmToken.split('.');
    if (!c || !(Number(exp) > Date.now()) || !safeEqual(sig || '', digest(n, c, exp))) throw new HttpError(409, 'preview_mismatch');
    const sent = await tx(db, async (q) => {
      const p = (await q.query('INSERT INTO hk_posts(channels, body, location, audience, recipients, created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
        [n.channels, n.text, n.location, n.audience, c, req.auth.user.id])).rows[0];
      for (const [i, id] of n.mediaIds.entries()) await q.query('INSERT INTO hk_post_media(post_id, media_id, pos) VALUES($1,$2,$3)', [p.id, id, i]);
      const { sql, args } = audSql(n.audience);
      await q.query(`INSERT INTO hk_deliveries(post_id, user_id) SELECT $${args.length + 1}::uuid, u.id FROM users u WHERE ${sql}`, [...args, p.id]);
      await audit(q, { req, action: 'hk.message.send', targetType: 'hk_post', targetId: p.id, after: { channels: n.channels, important: n.important, audience: n.audience.type, recipients: c, attachments: n.mediaIds.length, location: !!n.location, text: n.text.slice(0, 500) }, reason: req.body.reason || 'hk_message' });
      return { id: p.id, recipients: c };
    });
    // Push уведомление получателям — после сохранения и в фоне: ответ панели не ждёт служб уведомлений.
    notify(sent.id, n).catch((e) => app.log.warn({ err: e.message }, 'hk push'));
    if(n.channels.length===1 && n.channels[0]==='feed') for(const id of n.mediaIds) await mirrorPublishedFeed(app,req,id);
    return sent;
  });
  const notify = async (postId, n) => {
    const ids = (await db.query('SELECT user_id FROM hk_deliveries WHERE post_id = $1', [postId])).rows.map((r) => r.user_id);
    const text = n.text ? (n.text.length > 140 ? n.text.slice(0, 139) + '…' : n.text) : n.mediaIds.length ? 'Новое вложение' : n.location ? 'Геолокация' : 'Новое сообщение';
    // Посты только в ленту уведомлений не присылают: уведомления приходят только о сообщениях и событиях системы.
    if (!n.channels.includes('chat')) return;
    // Как в iMessage: «HealKap» и под ним «1 сообщение HealKap» (сколько — считает телефон). Текст в уведомлении не показываем.
    // Важное приходит всем; обычное — только тем, кто не выключил «Новости и сообщения HealKap».
    await pushToUsers(app, ids, { title: 'HealKap', body: text, tag: 'hk-' + postId, open: 'hk', kind: 'chat', group: 'chat-hk' }, { pref: n.important ? null : 'hk' });
    // Важное сообщение — ещё и письмом на почту, с полным текстом.
    if (n.important) await mailMany(app, ids, (lang) => MAIL[lang].important(n.text));
  };

  // ---- Push уведомление от суперадмина: приходит на телефон даже при закрытом приложении и остаётся в «Уведомлениях». ----
  const PUSH_OPEN = ['notifications', 'feed', 'hk', 'appointments', 'schedule', 'personal'];
  const pushSchema = {
    type: 'object', required: ['title', 'body', 'audience'], additionalProperties: false,
    properties: { title: { type: 'string', minLength: 1, maxLength: 80 }, body: { type: 'string', minLength: 1, maxLength: 300 }, open: { enum: PUSH_OPEN }, important: { type: 'boolean' }, audience: bodySchema.properties.audience },
  };
  const clean = (s) => String(s || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim();
  async function normPush(b) {
    const title = clean(b.title), text = clean(b.body);
    if (!title || !text) throw new HttpError(400, 'empty_message');
    const n = await normalize({ channels: ['chat'], body: 'x', audience: b.audience });
    return { title, text, open: b.open || 'notifications', audience: n.audience, important: !!b.important };
  }
  app.post('/panel/hk/push/preview', { preHandler: owner(), schema: { body: pushSchema } }, async (req) => {
    const n = await normPush(req.body), c = await count(db, n.audience);
    if (!c) throw new HttpError(400, 'no_recipients');
    const exp = Date.now() + 10 * 60e3;
    return { recipients: c, confirmToken: `${exp}.${digest(n, c, exp)}` };
  });
  app.post('/panel/hk/push', {
    preHandler: owner({ stepup: true, noCooldown: true }),
    schema: { body: { ...pushSchema, required: ['title', 'body', 'audience', 'confirmToken', 'confirm'], properties: { ...pushSchema.properties, confirmToken: { type: 'string', maxLength: 200 }, confirm: { type: 'boolean' }, reason: { type: 'string', maxLength: 500 } } } },
  }, async (req) => {
    requireConfirm(req.body, false);
    const n = await normPush(req.body), c = await count(db, n.audience);
    const [exp, sig] = req.body.confirmToken.split('.');
    if (!c || !(Number(exp) > Date.now()) || !safeEqual(sig || '', digest(n, c, exp))) throw new HttpError(409, 'preview_mismatch');
    const ids = await tx(db, async (q) => {
      const { sql, args } = audSql(n.audience), k = args.length;
      const rows = (await q.query(`INSERT INTO notifications(user_id, kind, title, body, open)
        SELECT u.id, 'system', $${k + 1}, $${k + 2}, $${k + 3} FROM users u WHERE ${sql} RETURNING user_id`, [...args, n.title, n.text, n.open])).rows;
      await audit(q, { req, action: 'hk.push.send', targetType: 'push', targetId: null, after: { audience: n.audience.type, recipients: rows.length, open: n.open, important: n.important, title: n.title, text: n.text } });
      return rows.map((r) => r.user_id);
    });
    // Отправка на устройства — в фоне: служба уведомлений телефона сама покажет его и при закрытом приложении.
    pushToUsers(app, ids, { title: n.title, body: n.text, tag: 'push-' + Date.now(), open: n.open, kind: 'admin' }, { pref: n.important ? null : 'hk' })
      .catch((e) => app.log.warn({ err: e.message }, 'hk push'));
    return { recipients: ids.length };
  });

  // ---- Push-уведомления: устройство сообщает адрес подписки; одна подписка — одно устройство. ----
  app.get('/public/push-key', async () => ({ key: app.cfg.vapidPublicKey || null }));
  const b64 = { type: 'string', minLength: 10, maxLength: 200, pattern: '^[A-Za-z0-9_-]+=*$' };
  app.post('/app/push/subscribe', { preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } }, schema: { body: { type: 'object', required: ['endpoint', 'keys'], properties: {
    endpoint: { type: 'string', maxLength: 1000 }, keys: { type: 'object', required: ['p256dh', 'auth'], properties: { p256dh: b64, auth: { ...b64, minLength: 16, maxLength: 64 } } } } } } }, async (req) => {
    if (!endpointAllowed(req.body.endpoint)) throw new HttpError(400, 'bad_endpoint');
    if (Buffer.from(req.body.keys.p256dh, 'base64url').length !== 65) throw new HttpError(400, 'bad_key');
    const uid = req.auth.user.id;
    await tx(db, async (q) => {
      await q.query(`INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth) VALUES($1,$2,$3,$4)
        ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`, [uid, req.body.endpoint, req.body.keys.p256dh, req.body.keys.auth]);
      // Не больше 10 устройств на аккаунт: самые старые подписки уходят.
      await q.query(`DELETE FROM push_subscriptions WHERE user_id = $1 AND id NOT IN (SELECT id FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10)`, [uid]);
    });
    return { ok: true };
  });
  app.post('/app/push/unsubscribe', { preHandler: auth(), schema: { body: { type: 'object', required: ['endpoint'], properties: { endpoint: { type: 'string', maxLength: 1000 } } } } }, async (req) => {
    await db.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [req.body.endpoint, req.auth.user.id]);
    return { ok: true };
  });

  app.get('/panel/hk/messages', { preHandler: owner() }, async () =>
    (await db.query(
      `SELECT p.id, p.channels, left(p.body, 200) AS body, p.audience->>'type' AS audience, p.recipients, p.created_at,
              (SELECT count(*)::int FROM hk_post_media m WHERE m.post_id = p.id) AS attachments, (p.location IS NOT NULL) AS has_location,
              (SELECT count(*)::int FROM hk_deliveries d WHERE d.post_id = p.id AND d.read_at IS NOT NULL) AS read_count,
              ((SELECT count(*)::int FROM hk_post_likes l WHERE l.post_id = p.id) + (SELECT count(*)::int FROM hk_post_admin_likes a WHERE a.post_id = p.id)) AS likes,
              (SELECT count(*)::int FROM hk_post_comments c WHERE c.post_id = p.id) AS comments,
              (SELECT count(*)::int FROM hk_post_views v WHERE v.post_id = p.id) AS views,
              (h.post_id IS NOT NULL) AS hidden, h.reason AS hidden_reason, h.hidden_at
         FROM hk_posts p LEFT JOIN hk_post_hidden h ON h.post_id = p.id WHERE p.author_id IS NULL ORDER BY p.created_at DESC LIMIT 30`)).rows);

  // Скрыть официальную публикацию у всех получателей или вернуть её. Сама запись неизменяема и остаётся в базе; действие в журнале с причиной.
  for (const [name, hide] of [['hide', true], ['restore', false]]) {
    app.post(`/panel/hk/messages/:id/${name}`, {
      preHandler: owner({ stepup: true, noCooldown: true }),
      schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } }, body: { type: 'object', required: ['reason'], properties: { reason: { type: 'string', maxLength: 500 }, confirm: { type: 'boolean' } } } },
    }, async (req) => {
      const reason = requireConfirm({ ...req.body, confirm: true });
      return tx(db, async (q) => {
        if (!(await q.query('SELECT 1 FROM hk_posts WHERE id = $1 AND author_id IS NULL', [req.params.id])).rows[0]) throw new HttpError(404, 'not_found');
        const r = hide
          ? await q.query('INSERT INTO hk_post_hidden(post_id, hidden_by, reason) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING post_id', [req.params.id, req.auth.user.id, reason])
          : await q.query('DELETE FROM hk_post_hidden WHERE post_id = $1 RETURNING post_id', [req.params.id]);
        if (!r.rows[0]) throw new HttpError(409, hide ? 'already_hidden' : 'not_hidden');
        await audit(q, { req, action: `hk.post.${name}`, targetType: 'hk_post', targetId: req.params.id, reason });
        return { ok: true };
      });
    });
  }

  // Удалить публикацию насовсем: пост, вложения, лайки, комментарии, просмотры и доставки стираются из базы.
  // Вернуть нельзя; в журнале остаётся запись: кто, когда, причина и начало текста.
  app.post('/panel/hk/messages/:id/delete', {
    preHandler: owner({ stepup: true, noCooldown: true }),
    schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } }, body: { type: 'object', required: ['reason'], properties: { reason: { type: 'string', maxLength: 500 }, confirm: { type: 'boolean' } } } },
  }, async (req) => {
    const reason = requireConfirm({ ...req.body, confirm: true });
    return tx(db, async (q) => {
      const p = (await q.query('SELECT id, channels, left(body, 300) AS body, created_at FROM hk_posts WHERE id = $1 AND author_id IS NULL', [req.params.id])).rows[0];
      if (!p) throw new HttpError(404, 'not_found');
      const n = (await q.query('SELECT hk_delete_post($1) AS n', [p.id])).rows[0].n;
      if (n < 0) throw new HttpError(404, 'not_found');
      await audit(q, { req, action: 'hk.post.delete', targetType: 'hk_post', targetId: p.id, before: { channels: p.channels, text: p.body, createdAt: p.created_at, attachments: n }, reason });
      return { ok: true };
    });
  });

  // ---- Для приложения: входящие в чат «HealKap» и лента. Показываем только то, что адресовано этому пользователю. ----
  const inboxWhere = `FROM hk_deliveries d JOIN hk_posts p ON p.id = d.post_id WHERE d.user_id = $1
    AND 'chat' = ANY(p.channels) AND NOT EXISTS (SELECT 1 FROM hk_post_hidden h WHERE h.post_id = p.id)`;
  const postSql = (paged) => `SELECT p.id, p.channels, p.body, p.location, p.created_at, d.read_at,
      ${paged ? historyStamp('p') + ' AS history_at,' : ''}
      coalesce((SELECT json_agg(json_build_object('id', m.id, 'kind', m.kind, 'mime', m.mime, 'name', m.name, 'size', m.size) ORDER BY pm.pos)
                  FROM hk_post_media pm JOIN hk_media m ON m.id = pm.media_id WHERE pm.post_id = p.id), '[]') AS media
    ${inboxWhere} ${paged ? 'AND ($2::timestamptz IS NULL OR (p.created_at,p.id) < ($2::timestamptz,$3::uuid)) ORDER BY p.created_at DESC,p.id DESC LIMIT $4' : 'ORDER BY p.created_at DESC,p.id DESC LIMIT 50'}`;
  const shape = (rows) => rows.map(({ feed_at, feed_demo, ...r }) => ({ ...r,
    ...(feed_at ? { feedCursor: `${feed_demo ? 'd' : 'r'}|${feed_at}|${r.id}` } : {}),
    sender: r.author ? undefined : SENDER, author: r.author ? { ...r.author, name: pubName(r.author.name, r.author.role) } : undefined }));
  app.get('/app/hk/inbox', { preHandler: auth(), schema: { querystring: historyQuery } }, async (req) => {
    const uid = req.auth.user.id;
    if (!req.query.paged) return shape((await db.query(postSql(false), [uid])).rows);
    const page = historyPage(req.query), rows = (await db.query(postSql(true), [uid, page.at, page.id, page.limit + 1])).rows;
    const result = historyResult(rows, page.limit);
    const stats = (await db.query(`SELECT count(*)::int AS total, count(*) FILTER (WHERE d.read_at IS NULL)::int AS unread ${inboxWhere}`, [uid])).rows[0];
    return { items: shape(result.items), next: result.next, ...stats };
  });
  // Лента: публикации «всем» видны и тем, кто зарегистрировался позже. С лайками, комментариями и просмотрами.
  // Порциями по 20, от новых к старым; ?before=<время последнего показанного> — следующая порция, и так до самого первого поста.
  // Сначала все посты HealKap и настоящих людей, потом демо. Если последний показанный пост демо, настоящие уже показаны и продолжаются только демо.
  const DEMO_POST = 'EXISTS (SELECT 1 FROM users da WHERE da.id = p.author_id AND da.demo)';
  const POST = `SELECT p.id, p.channels, p.body, p.location, p.created_at,
       to_char(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS feed_at, ${DEMO_POST} AS feed_demo, ${COUNTS('p')},
       (SELECT json_build_object('id', a.id, 'name', a.display_name, 'role', a.role, 'org', ${ORG('a')}, 'avatar', ${AVATAR_URL('a')}) FROM users a WHERE a.id = p.author_id) AS author,
       coalesce((SELECT json_agg(json_build_object('id', m.id, 'kind', m.kind, 'mime', m.mime, 'name', m.name, 'size', m.size) ORDER BY pm.pos)
                   FROM hk_post_media pm JOIN hk_media m ON m.id = pm.media_id WHERE pm.post_id = p.id), '[]') AS media
       FROM hk_posts p WHERE ${VISIBLE('p', '$1')} AND $2::uuid = $1`;
  app.get('/app/hk/feed', { preHandler: auth(), schema: { querystring: { type: 'object', properties: { before: { type: 'string', format: 'date-time' }, cursor: { type: 'string', maxLength: 80, pattern: '^[rdf]\\|[0-9T:.Z-]+\\|[0-9a-fA-F-]{36}$' }, limit: { type: 'integer', minimum: 1, maximum: 50 }, author: { type: 'string', format: 'uuid' } } } } }, async (req) => {
    const before = req.query.before || null, uid = req.auth.user.id, limit = req.query.limit || 20, author = req.query.author || null;
    // New clients send a stable group + exact timestamp + UUID cursor.
    // Keep the old timestamp-only request working for previously released clients.
    const cursor = req.query.cursor?.split('|');
    if (cursor) {
      const [group, at, id] = cursor;
      if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3,6}Z$/.test(at) ||
          !validDay(at.slice(0,10)) || Number(at.slice(0,4)) < 1 || !Number.isFinite(Date.parse(at)) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
        throw new HttpError(400, 'bad_request');
      const rows = group === 'f' ? [] : shape(await withRatio(db, (await db.query(
        `${POST} AND ((p.created_at,p.id) < ($3::timestamptz,$7::uuid) OR (NOT $6 AND ${DEMO_POST})) AND (NOT $6 OR ${DEMO_POST}) AND ($5::uuid IS NULL OR p.author_id = $5)
          ORDER BY ${DEMO_POST}, p.created_at DESC, p.id DESC LIMIT $4`, [uid, uid, at, limit, author, group === 'd', id])).rows));
      return [...rows, ...await demoFeed(db, uid, { beforeId: group === 'f' ? id : null, author, limit: limit - rows.length })];
    }
    // Legacy timestamp clients: preserve existing behavior and demo ordering.
    const demo = !before ? false : (await db.query(`SELECT bool_and(coalesce(a.demo, false)) AS demo FROM hk_posts p LEFT JOIN users a ON a.id = p.author_id WHERE 'feed' = ANY(p.channels) AND p.created_at >= $1::timestamptz AND p.created_at < $1::timestamptz + interval '1 millisecond'`, [before])).rows[0].demo;
    const only = demo === null && await demoCursor(db, before);
    const rows = only ? [] : shape(await withRatio(db, (await db.query(
      `${POST} AND ($3::timestamptz IS NULL OR p.created_at < $3 OR (NOT $6 AND ${DEMO_POST})) AND (NOT $6 OR ${DEMO_POST}) AND ($5::uuid IS NULL OR p.author_id = $5)
        ORDER BY ${DEMO_POST}, p.created_at DESC, p.id DESC LIMIT $4`, [uid, uid, before, limit, author, demo === true])).rows));
    return [...rows, ...await demoFeed(db, uid, { before: only || author ? before && new Date(before) : null, author, limit: limit - rows.length })];
  });
  // Один пост: сюда ведёт уведомление о лайке или комментарии.
  app.get('/app/hk/posts/:id', { preHandler: auth(), ...idParams }, async (req) => {
    const [p] = shape(await withRatio(db, (await db.query(`${POST} AND p.id = $3`, [req.auth.user.id, req.auth.user.id, req.params.id])).rows));
    const own = !p && await demoPost(db, req.params.id, req.auth.user.id);
    if (own) return own;
    if (!p) throw new HttpError(404, 'not_found');
    return p;
  });
  app.post('/app/hk/inbox/:id/read', { preHandler: auth(), ...idParams }, async (req) => {
    await db.query('UPDATE hk_deliveries SET read_at = coalesce(read_at, now()) WHERE post_id = $1 AND user_id = $2', [req.params.id, req.auth.user.id]);
    return { ok: true };
  });
  app.get('/app/hk/media/:id', { preHandler: auth(), ...idParams }, async (req, reply) => {
    const load = async () => (await db.query(
      `SELECT m.id, m.kind, m.mime, m.name, CASE WHEN m.data IS NULL THEN m.size ELSE octet_length(m.data) END AS size,m.data IS NULL AS external_only,m.storage_object_id,${hkMediaClass('m')} AS storage_class FROM hk_media m JOIN hk_post_media pm ON pm.media_id = m.id JOIN hk_posts p ON p.id = pm.post_id
        WHERE m.id = $1
          AND ((NOT EXISTS (SELECT 1 FROM hk_post_hidden h WHERE h.post_id = p.id) AND EXISTS (SELECT 1 FROM hk_deliveries d WHERE d.post_id = p.id AND d.user_id = $2)) OR ${VISIBLE('p', '$2')} OR p.author_id = $2)`, [req.params.id, req.auth.user.id])).rows[0];
    const m=await load();
    if (!m && await demoPhoto(db, reply, req.params.id, 'posts')) return reply;
    if (!m) throw new HttpError(404, 'not_found');
    const reader=await messengerPartReader(db,app.objectStorage,'hk_media',m.id,load,m);
    if(m.external_only&&!reader)throw new HttpError(503,'object_storage_unavailable');
    return send(req,reply,m,reader);
  });
}
