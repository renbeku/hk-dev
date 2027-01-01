import { readMirroredBlob, copyBlobIfEnabled, reserveExternalBlob, confirmExternalBlob } from '../blob-storage.js';
// Публичные страницы врачей и медцентров: поля страницы, фото и галерея, врачи медцентра.
// Сейчас страницу заполняет владелец платформы в панели; позже эти же методы вызовет кабинет самого врача или медцентра.
import { cityInside, cityName, cityWords } from '../../../clinic/words-dict.mjs';   // город всегда латиницей
import { demoDirectory, demoLabPage } from '../demo776.js';
import { leaveClinic } from '../appt-care.js';
import { withoutDoctors } from '../catalog.js';
import { diplomaEdu } from './diplomas.js';
import { audit, tx, HttpError, validateReason, ONLINE } from '../lib.js';
import { sniff } from './hk-messages.js';
import { AVATAR_URL, PUBLIC_AVATAR } from './app-avatar.js';
import { ORG, orgName, publicBranches } from '../org.js';
import { readFileSync } from 'node:fs';

// Оболочка открытой страницы врача или медцентра (healk.site/ник). Сервер подставляет в неё превью ссылки:
// фото, имя и специальность, чтобы в мессенджерах ссылка показывала человека, а не логотип платформы.
let SHELL = null;
const shell = () => { if (SHELL == null) { try { SHELL = readFileSync(new URL('../../../web/p/index.html', import.meta.url), 'utf8'); } catch { SHELL = ''; } } return SHELL; };
const attr = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const uuid = { type: 'string', format: 'uuid' };
const txt = (max, min = 0) => ({ type: 'string', minLength: min, maxLength: max });
// Короткие поля (город, адрес, специальность, образование, услуги) без символов разметки — как при регистрации.
// Приложение и так экранирует их при загрузке, это второй рубеж на случай, если где-то значение попадёт в HTML как есть.
const str = (max, min = 0) => ({ ...txt(max, min), pattern: '^[^<>{}\\[\\]\\\\]*$' });
const NICK = /^[a-z0-9][a-z0-9_.]{2,29}$/;
// Ник занимает адрес healk.site/ник, поэтому служебные слова и имена файлов запрещены.
// Те же правила продублированы в регулярном выражении nginx (server/deploy/install.sh): меняйте вместе.
export const RESERVED = new Set(['api', 'garant', 'master', 'admin', 'clinic', 'assets', 'p', 'index', 'sw', 'app', 'login', 'static', 'robots', 'favicon', 'manifest', 'healkap', 'me', 'dr', 'support', 'help', 'www', 'root', 'null', 'undefined']);
const FILE_LIKE = /\.(js|css|html?|json|png|jpe?g|gif|webp|svg|ico|txt|xml|map|webmanifest|woff2?)$/i;
export const nickAllowed = (n) => NICK.test(n) && !RESERVED.has(n) && !FILE_LIKE.test(n);
const MAX_IMG = 5 * 1024 * 1024, MAX_GALLERY = 24;
const clean = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();

export const pageBody = {
  type: 'object', additionalProperties: false, required: ['reason'],
  properties: {
    reason: txt(500),
    nick: { type: ['string', 'null'], maxLength: 30 },
    bio: txt(3000), experienceYears: { type: ['integer', 'null'], minimum: 0, maximum: 80 },
    address: str(200), publicPhone: str(40), hours: str(120), city: str(80), specialty: str(80),
    languages: { type: 'array', maxItems: 10, items: str(30, 1) },
    education: { type: 'array', maxItems: 20, items: { type: 'object', additionalProperties: false, required: ['title'], properties: { title: str(160, 1), place: str(160), year: { type: ['integer', 'null'], minimum: 1950, maximum: 2100 } } } },
    services: { type: 'array', maxItems: 30, items: { type: 'object', additionalProperties: false, required: ['title', 'items'], properties: { title: str(120, 1), items: { type: 'array', maxItems: 60, items: { type: 'object', additionalProperties: false, required: ['name'], properties: { name: str(160, 1), note: str(200), price: { type: ['integer', 'null'], minimum: 0, maximum: 100000000 } } } } } } },
    published: { type: 'boolean' },
    celebrity: { type: 'boolean' },
  },
};

export default async function (app) {
  const { db } = app;
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_IMG + 1024 }, (req, body, done) => done(null, body));
  const owner = (o = {}) => app.panel({ owner: true, noCooldown: true, ...o });
  const params = { schema: { params: { type: 'object', properties: { id: uuid } } } };
  const loadProfile = async (q, id, lock = false) => {
    const p = (await q.query(`SELECT p.*, u.display_name, u.city, u.status, u.login FROM users u JOIN profiles p ON p.user_id = u.id WHERE p.user_id = $1${lock ? ' FOR NO KEY UPDATE OF u, p' : ''}`, [id])).rows[0];
    if (!p) throw new HttpError(404, 'not_found');
    return p;
  };
  const media = async (q, id) => (await q.query(`SELECT id, kind, pos FROM profile_media WHERE profile_id = $1 ORDER BY kind, pos, created_at`, [id])).rows.map((m) => ({ ...m, url: `/api/public/profile-media/${m.id}` }));

  // ---- Панель (владелец) ----
  app.get('/panel/profiles/:id/page', { preHandler: owner(), ...params }, async (req) => {
    const p = await loadProfile(db, req.params.id);
    const staff = (await db.query(`SELECT s.doctor_id AS id, u.display_name AS name FROM clinic_staff s JOIN users u ON u.id = s.doctor_id WHERE s.clinic_id = $1 ORDER BY u.display_name`, [p.user_id])).rows;
    return { id: p.user_id, kind: p.kind, name: p.display_name, nick: p.nick, login: p.login, bio: p.bio, experienceYears: p.experience_years, address: p.address, publicPhone: p.public_phone, hours: p.hours, city: p.city, specialty: p.specialty,
      languages: p.languages, education: p.education, services: p.services, published: p.published, verified: p.verified, celebrity: p.celebrity, staff, media: await media(db, p.user_id) };
  });

  app.put('/panel/profiles/:id/page', { preHandler: owner(), schema: { params: params.schema.params, body: pageBody } }, async (req) => {
    const b = req.body, reason = validateReason(b.reason);
    return tx(db, async (q) => {
      // Lock before reading values used by validation and the audit record.
      const p = await loadProfile(q, req.params.id, true);
      // Ник — это логин: у аккаунта с логином адрес страницы всегда совпадает с ним и отдельно не меняется.
      let nick = p.nick;
      if (b.nick !== undefined) {
        nick = p.login ? (nickAllowed(p.login) ? p.login : null) : (b.nick || '').trim().toLowerCase() || null;
      }
      const published = b.published ?? p.published;
      if (nick && !nickAllowed(nick)) throw new HttpError(400, 'bad_nick');
      if ((b.published === true && (!nick || p.status !== 'active')) || (published && b.nick !== undefined && !nick)) throw new HttpError(400, 'cannot_publish');
      if (b.publicPhone && p.kind !== 'clinic') throw new HttpError(400, 'phone_clinic_only');   // номер для связи есть только у медцентра
      try {
        // Содержимое страницы (описание, стаж, адрес, телефон, график, языки, услуги) заполняет сам врач или медцентр в приложении —
        // через модерацию. Здесь меняются только переданные поля: ник, публикация, отметка, образование.
        const has = (k) => b[k] !== undefined;
        await q.query(`UPDATE profiles SET nick=CASE WHEN $22 THEN $2 ELSE nick END, bio=CASE WHEN $14 THEN $3 ELSE bio END, experience_years=CASE WHEN $15 THEN $4 ELSE experience_years END,
            address=CASE WHEN $16 THEN $5 ELSE address END, public_phone=CASE WHEN $17 THEN $6 ELSE public_phone END, hours=CASE WHEN $18 THEN $7 ELSE hours END,
            languages=CASE WHEN $19 THEN $8 ELSE languages END, education=CASE WHEN $20 THEN $9::jsonb ELSE education END, services=CASE WHEN $21 THEN $10::jsonb ELSE services END,
            published=COALESCE($11, published), specialty=COALESCE($12, specialty), celebrity=COALESCE($13, celebrity), updated_at=now() WHERE user_id=$1`,
          [p.user_id, nick, clean(b.bio), b.experienceYears ?? null, clean(b.address), clean(b.publicPhone), clean(b.hours), (b.languages || []).map(clean), JSON.stringify(b.education || []), JSON.stringify(b.services || []), b.published ?? null, has('specialty') ? clean(b.specialty) : null, typeof b.celebrity === 'boolean' ? b.celebrity : null,
            has('bio'), has('experienceYears'), has('address'), has('publicPhone'), has('hours'), has('languages'), has('education'), has('services'), has('nick')]);
      } catch (e) { if (e.code === '23505') throw new HttpError(409, 'nick_taken'); throw e; }
      if (b.city != null) await q.query('UPDATE users SET city = $2 WHERE id = $1', [p.user_id, clean(cityName(b.city))]);
      await audit(q, { req, action: 'profile.page_update', targetType: 'profile', targetId: p.user_id, before: { nick: p.nick, published: p.published, celebrity: p.celebrity }, after: { nick, published, celebrity: typeof b.celebrity === 'boolean' ? b.celebrity : p.celebrity }, reason });
      return { ok: true };
    });
  });

  // Фото: raw-тело, только изображения до 5 МБ. kind=avatar заменяет прежнее фото, kind=gallery добавляет.
  app.post('/panel/profiles/:id/media', { onRequest: owner(), bodyLimit: MAX_IMG + 1024, config: { rateLimit: { max: 40, timeWindow: '1 minute' } },
    schema: { params: params.schema.params, querystring: { type: 'object', required: ['kind'], properties: { kind: { enum: ['avatar', 'gallery'] } } } } }, async (req) => {
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'bad_media');
    const t = sniff(req.body, 'x.jpg');
    if (!t || t.kind !== 'image' || t.mime === 'image/gif' || req.body.length > MAX_IMG) throw new HttpError(400, 'bad_media');
    let prepared=null;
    if(app.cfg.profileS3Only){
      const p=await loadProfile(db,req.params.id);
      prepared=await reserveExternalBlob(db,app.objectStorage,'profile_media',p.kind==='clinic'?'organizations':'profiles',req.body);
    }
    const result = await tx(db, async (q) => {
      const p = await loadProfile(q, req.params.id,true);
      if(prepared&&prepared.cls!==(p.kind==='clinic'?'organizations':'profiles'))throw new HttpError(409,'profile_changed');
      // Новое фото заменяет прежнее: удаляются и старое фото страницы, и старое фото из приложения.
      if (req.query.kind === 'avatar') { await q.query(`DELETE FROM profile_media WHERE profile_id = $1 AND kind = 'avatar'`, [p.user_id]); await q.query('DELETE FROM user_avatars WHERE user_id = $1', [p.user_id]); }
      else if ((await q.query(`SELECT count(*)::int n FROM profile_media WHERE profile_id = $1 AND kind = 'gallery'`, [p.user_id])).rows[0].n >= MAX_GALLERY) throw new HttpError(400, 'gallery_full');
      const r=prepared?(await q.query(`INSERT INTO profile_media(id,profile_id,kind,mime,size,data,pos,created_by,storage_object_id)
        VALUES($1,$2,$3,$4,$5,NULL,coalesce((SELECT max(pos)+1 FROM profile_media WHERE profile_id=$2 AND kind=$3),0),$6,$7) RETURNING id`,
        [prepared.id,p.user_id,req.query.kind,t.mime,req.body.length,req.auth.user.id,await confirmExternalBlob(q,prepared)])).rows[0]:
        (await q.query(`INSERT INTO profile_media(profile_id, kind, mime, size, data, pos, created_by) VALUES($1,$2,$3,$4,$5, coalesce((SELECT max(pos)+1 FROM profile_media WHERE profile_id=$1 AND kind=$2),0), $6) RETURNING id`,
        [p.user_id, req.query.kind, t.mime, req.body.length, req.body, req.auth.user.id])).rows[0];
      await audit(q, { req, action: 'profile.media_add', targetType: 'profile', targetId: p.user_id, after: { kind: req.query.kind, bytes: req.body.length } });
      return { id: r.id, url: `/api/public/profile-media/${r.id}` };
    });
    if(!prepared)await copyBlobIfEnabled(app,req,'profile_media',result.id);
    return result;
  });
  app.post('/panel/profiles/:id/media/:mid/delete', { preHandler: owner(), schema: { params: { type: 'object', properties: { id: uuid, mid: uuid } } } }, async (req) =>
    tx(db, async (q) => {
      const r = await q.query('DELETE FROM profile_media WHERE id = $1 AND profile_id = $2 RETURNING kind', [req.params.mid, req.params.id]);
      if (!r.rowCount) throw new HttpError(404, 'not_found');
      await audit(q, { req, action: 'profile.media_delete', targetType: 'profile', targetId: req.params.id, after: { kind: r.rows[0].kind } });
      return { ok: true };
    }));

  // Врачи медцентра.
  app.put('/panel/profiles/:id/staff', { preHandler: owner(), schema: { params: params.schema.params, body: { type: 'object', additionalProperties: false, required: ['doctorIds', 'reason'], properties: { reason: txt(500), appts: { enum: ['cancel'] }, doctorIds: { type: 'array', maxItems: 200, uniqueItems: true, items: uuid } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const c = await loadProfile(q, req.params.id);
      if (c.kind !== 'clinic' || (await q.query(`SELECT 1 FROM clinics WHERE user_id = $1 AND kind <> 'clinic'`, [c.user_id])).rowCount) throw new HttpError(400, 'not_clinic');
      const ok = (await q.query(`SELECT count(*)::int n FROM profiles WHERE kind = 'doctor' AND user_id = ANY($1::uuid[])`, [req.body.doctorIds])).rows[0].n;
      if (ok !== req.body.doctorIds.length) throw new HttpError(400, 'bad_staff');
      // Только тех, кого убрали: у остальных остаются отделение и будущие смены.
      const gone = (await q.query('SELECT doctor_id FROM clinic_staff WHERE clinic_id = $1 AND doctor_id <> ALL($2::uuid[])', [c.user_id, req.body.doctorIds])).rows.map((x) => x.doctor_id);
      if (gone.length) await leaveClinic(q, app, { clinic: c.user_id, doctors: gone, agreed: req.body.appts === 'cancel', req, journal: true, who: 'HealKap', titles: { patient: 'HealKap отменил запись', doctor: 'HealKap отменил запись', clinic: 'HealKap отменил запись' } });
      await withoutDoctors(q, app, c.user_id, () => q.query('DELETE FROM clinic_staff WHERE clinic_id = $1 AND doctor_id <> ALL($2::uuid[])', [c.user_id, req.body.doctorIds]));
      for (const d of req.body.doctorIds) await q.query('INSERT INTO clinic_staff(clinic_id, doctor_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [c.user_id, d]);
      await audit(q, { req, action: 'profile.staff_update', targetType: 'profile', targetId: c.user_id, after: { doctors: req.body.doctorIds.length }, reason });
      return { ok: true };
    });
  });

  // ---- Публичная часть (без входа) ----
  app.get('/public/profile/:nick', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } }, schema: { params: { type: 'object', properties: { nick: { type: 'string', pattern: '^[A-Za-z0-9_.]{3,30}$' } } } } }, async (req, reply) => {
    const p = (await db.query(
      `SELECT p.*, ${ORG('u')} AS org, u.display_name, u.city, u.demo,
              coalesce((SELECT plan_id FROM subscriptions s WHERE s.user_id = p.user_id AND s.effective_at <= now() ORDER BY s.effective_at DESC LIMIT 1), 'free') AS plan,
              (SELECT round(avg(rating)::numeric, 1) FROM reviews r WHERE r.profile_id = p.user_id AND r.status = 'published') AS rating,
              (SELECT count(*)::int FROM reviews r WHERE r.profile_id = p.user_id AND r.status = 'published') AS reviews,
              p.education || ${diplomaEdu('p', '/api/public/diplomas/')} AS edu_all, ${PUBLIC_AVATAR('p.user_id')} AS avatar
         FROM profiles p JOIN users u ON u.id = p.user_id WHERE lower(p.nick) = lower($1) AND p.published AND u.status = 'active' AND u.is_open`, [req.params.nick])).rows[0];
    if (!p) throw new HttpError(404, 'not_found');
    const m = await media(db, p.user_id);
    const staff = p.kind === 'clinic' ? (await db.query(
      `SELECT dp.user_id AS id, dp.nick, hk_dr_name(u.display_name) AS name, dp.specialty, dp.experience_years, u.city, dp.verified, dp.celebrity,
              coalesce((SELECT plan_id FROM subscriptions x WHERE x.user_id = dp.user_id AND x.effective_at <= now() ORDER BY x.effective_at DESC LIMIT 1), 'free') AS plan,
              (SELECT round(avg(rating)::numeric, 1) FROM reviews r WHERE r.profile_id = dp.user_id AND r.status = 'published') AS rating,
              ${PUBLIC_AVATAR('dp.user_id')} AS avatar
         FROM clinic_staff s JOIN profiles dp ON dp.user_id = s.doctor_id JOIN users u ON u.id = dp.user_id
        WHERE s.clinic_id = $1 AND dp.published AND u.status = 'active' AND u.is_open ORDER BY u.display_name`, [p.user_id])).rows.map(({ id, rating, ...r }) => ({ ...r, rating: rating ? Number(rating) : null })) : [];
    // Врач видит медцентры, которые добавили его в свой список: они показываются как место работы.
    const clinics = p.kind === 'doctor' ? (await db.query(
      `SELECT cp.nick, u.display_name AS name, u.city, cp.address
         FROM clinic_staff s JOIN profiles cp ON cp.user_id = s.clinic_id JOIN users u ON u.id = cp.user_id
        WHERE s.doctor_id = $1 AND cp.published AND cp.nick IS NOT NULL AND u.status = 'active' ORDER BY u.display_name`, [p.user_id])).rows.map((c) => (cityInside(c.address, c.city) ? { ...c, city: '' } : c)) : [];
    const reviews = (await db.query(`SELECT rating, left(body, 600) AS body, created_at FROM reviews WHERE profile_id = $1 AND status = 'published' ORDER BY created_at DESC LIMIT 20`, [p.user_id])).rows;
    reply.header('Cache-Control', 'public, max-age=60');
    if (p.demo) reply.header('X-Robots-Tag', 'noindex');
    return { kind: p.kind, org: p.org, nick: p.nick, name: p.display_name, demo: p.demo, plan: p.plan, verified: p.verified, celebrity: p.celebrity, specialty: p.specialty, specialtiesExtra: p.specialties_extra || [], city: p.city, cityInAddress: cityInside(p.address, p.city), experienceYears: p.experience_years,
      bio: p.bio, address: p.address, phone: p.kind === 'clinic' ? p.public_phone : null, hours: p.hours, languages: p.languages, education: p.edu_all, services: p.services,
      rating: p.rating ? Number(p.rating) : null, reviewsCount: p.reviews, reviews,
      avatar: p.avatar, gallery: m.filter((x) => x.kind === 'gallery').map((x) => x.url), staff, clinics, branches: p.kind === 'clinic' ? await publicBranches(db, p.user_id) : [] };
  });
  // HTML страницы /ник с превью ссылки (og:*). Сам профиль страница по-прежнему берёт из /public/profile/:nick.
  app.get('/public/page/:nick', { config: { rateLimit: { max: 300, timeWindow: '1 minute' } }, schema: { params: { type: 'object', properties: { nick: { type: 'string', maxLength: 64 } } } } }, async (req, reply) => {
    const html = shell();
    reply.removeHeader('content-security-policy');   // политику страницы задаёт nginx
    reply.header('Content-Type', 'text/html; charset=utf-8').header('Cache-Control', 'no-cache');
    if (!html) throw new HttpError(404, 'not_found');
    const nick = /^[A-Za-z0-9_.]{3,30}$/.test(req.params.nick) ? req.params.nick : null;
    const p = nick && (await db.query(
      `SELECT p.kind, ${ORG('u')} AS org, p.nick, p.specialty, p.bio, u.id AS uid, u.display_name, u.city, u.demo,
              ${PUBLIC_AVATAR('p.user_id')} AS avatar
         FROM profiles p JOIN users u ON u.id = p.user_id WHERE lower(p.nick) = lower($1) AND p.published AND u.status = 'active' AND u.is_open`, [nick])).rows[0];
    if (!p) return html;
    const name = p.display_name || 'HealKap';
    const what = [p.kind === 'clinic' ? orgName(p.org) : p.specialty || 'Врач', p.city].filter(Boolean).join(', ');
    const desc = (p.bio ? String(p.bio).replace(/\s+/g, ' ').trim().slice(0, 180) : '') || `${what}. ${{ pharmacy: 'Товары', lab: 'Анализы и цены' }[p.org] || 'Запись на приём'}, отзывы и чат в HealKap.`;
    const url = `${app.cfg.origin}/${p.nick}`;
    // Та же аватарка, что в приложении: фото страницы профиля, иначе фото, которое человек поставил себе в приложении.
    const img = app.cfg.origin + (p.avatar || '/p/app/assets/icons/heart-share.jpg');
    if (p.demo) reply.header('X-Robots-Tag', 'noindex');   // вымышленные врачи не попадают в поисковики
    const meta = [
      ...(p.demo ? ['<meta name="robots" content="noindex">'] : []),
      `<meta name="description" content="${attr(desc)}">`,
      `<meta property="og:type" content="profile">`, `<meta property="og:site_name" content="HealKap">`,
      `<meta property="og:title" content="${attr(`${name} · ${what}`)}">`, `<meta property="og:description" content="${attr(desc)}">`,
      `<meta property="og:url" content="${attr(url)}">`, `<meta property="og:image" content="${attr(img)}">`, `<meta property="og:image:alt" content="${attr(name)}">`,
      `<meta name="twitter:card" content="summary">`, `<meta name="twitter:title" content="${attr(name)}">`, `<meta name="twitter:description" content="${attr(desc)}">`, `<meta name="twitter:image" content="${attr(img)}">`,
      `<link rel="canonical" href="${attr(url)}">`,
    ].join('\n');
    return html.replace('<title>HealKap</title>', `<title>${attr(name)} · HealKap</title>\n${meta}`);
  });
  // Фото из приложения у врача или медцентра с опубликованной страницей — открыто, как и сама страница (нужно для превью ссылки).
  app.get('/public/user-avatar/:id', { config: { rateLimit: { max: 300, timeWindow: '1 minute' } }, ...params }, async (req, reply) => {
    const r = await readMirroredBlob(db,app.objectStorage,'user_avatars',async () => (await db.query(`SELECT a.user_id AS id,a.mime,a.data,a.storage_object_id,CASE WHEN u.role='clinic' THEN 'organizations' ELSE 'profiles' END AS storage_class FROM user_avatars a JOIN profiles p ON p.user_id = a.user_id JOIN users u ON u.id = a.user_id
      WHERE a.user_id = $1 AND p.published AND p.nick IS NOT NULL AND u.status = 'active' AND u.is_open`, [req.params.id])).rows[0]);
    if (!r) throw new HttpError(404, 'not_found');
    return reply.header('Content-Type', r.mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', 'public, max-age=3600').send(r.data);
  });
  app.get('/public/profile-media/:id', { config: { rateLimit: { max: 300, timeWindow: '1 minute' } }, ...params }, async (req, reply) => {
    const m = await readMirroredBlob(db,app.objectStorage,'profile_media',async () => (await db.query(`SELECT m.id,m.mime,m.data,m.storage_object_id,CASE WHEN p.kind='clinic' THEN 'organizations' ELSE 'profiles' END AS storage_class FROM profile_media m JOIN profiles p ON p.user_id = m.profile_id JOIN users u ON u.id = p.user_id WHERE m.id = $1 AND p.published AND u.status = 'active' AND u.is_open`, [req.params.id])).rows[0]);
    if (!m) throw new HttpError(404, 'not_found');
    return reply.header('Content-Type', m.mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', 'public, max-age=3600').send(m.data);
  });

  // ---- Приложение: справочник врачей и медцентров для поиска (только одобренные и активные аккаунты) ----
  // The old array response is retained for installed clients. New ones walk bounded
  // ranked pages with a composite cursor, instead of silently omitting profiles after 2000.
  const dirOrder = `CASE WHEN p.user_id = $1 THEN 0 ELSE 1 END, u.demo, -coalesce(pl.rank, 0), NOT p.verified, NOT p.celebrity,
    -coalesce(rv.avg, 0), -coalesce(rv.n, 0), u.display_name, u.id`;
  const dirKey = (r, uid) => [r.id === uid ? 0 : 1, !!r.demo, -Number(r.directory_rank), !r.verified, !r.celebrity, -Number(r.rating), -Number(r.reviews), r.name, r.id];
  function dirCursor(raw) {
    if (!raw) return null;
    try {
      const k = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
      if (!Array.isArray(k) || k.length !== 9 || ![0,1].includes(k[0]) || typeof k[1] !== 'boolean' || !Number.isSafeInteger(k[2]) ||
          typeof k[3] !== 'boolean' || typeof k[4] !== 'boolean' || !Number.isFinite(k[5]) || !Number.isSafeInteger(k[6]) ||
          typeof k[7] !== 'string' || k[7].length > 1000 || typeof k[8] !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(k[8])) throw new Error('cursor');
      return k;
    } catch { throw new HttpError(400, 'bad_request'); }
  }
  app.get('/app/directory', { preHandler: app.appAuth(), config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    schema: { querystring: { type: 'object', properties: { paged: { type: 'boolean' }, limit: { type: 'integer', minimum: 1, maximum: 2000 }, cursor: { type: 'string', maxLength: 3000 } } } } }, async (req, reply) => {
    const uid = req.auth.user.id, paged = req.query.paged === true, limit = paged ? req.query.limit || 2000 : 2000;
    const cursor = paged ? dirCursor(req.query.cursor) : null;
    const rows = (await db.query(
      `WITH cur AS (SELECT DISTINCT ON (user_id) user_id, plan_id FROM subscriptions WHERE effective_at <= now() ORDER BY user_id, effective_at DESC),
            rv AS (SELECT profile_id, count(*)::int n, round(avg(rating)::numeric, 1)::float avg FROM reviews WHERE status = 'published' GROUP BY profile_id)
       SELECT p.user_id AS id, p.kind, ${ORG('u')} AS org, u.display_name AS name, u.demo, u.city, ${ONLINE('u')} AS online, p.nick, p.published, p.specialty, p.specialties_extra, p.experience_years, p.address, p.public_phone, p.hours, p.bio, p.education || ${diplomaEdu('p', '/api/app/diplomas/')} AS education,
              p.verified, p.celebrity, coalesce(pl.rank, 0) AS directory_rank, coalesce(cur.plan_id, 'free') AS plan, coalesce(rv.n, 0) AS reviews, coalesce(rv.avg, 0) AS rating,
              ${AVATAR_URL('u')} AS avatar, jsonb_array_length(p.services) > 0 AS has_services,
              EXISTS (SELECT 1 FROM profile_media m WHERE m.profile_id = p.user_id AND m.kind = 'gallery') AS has_gallery,
              CASE WHEN p.kind = 'clinic' THEN (SELECT coalesce(array_agg(s.doctor_id ORDER BY s.doctor_id), '{}') FROM clinic_staff s JOIN users du ON du.id = s.doctor_id AND du.status = 'active' AND du.is_open WHERE s.clinic_id = p.user_id) END AS staff,
              EXISTS (SELECT 1 FROM clinics k WHERE k.user_id = p.user_id) AS cabinet,
              EXISTS (SELECT 1 FROM hk_posts h WHERE h.author_id = p.user_id AND NOT EXISTS (SELECT 1 FROM hk_post_hidden x WHERE x.post_id = h.id)) AS has_posts
         FROM profiles p JOIN users u ON u.id = p.user_id
         LEFT JOIN cur ON cur.user_id = p.user_id LEFT JOIN rv ON rv.profile_id = p.user_id
         LEFT JOIN plans pl ON pl.id = coalesce(cur.plan_id, 'free')
        WHERE u.status = 'active' AND (u.is_open OR u.id = $1) AND u.role IN ('doctor', 'clinic')
          AND NOT EXISTS (SELECT 1 FROM clinics hc WHERE hc.user_id = u.id AND hc.status <> 'active')   -- новый медцентр виден после подтверждения HealKap
        -- Порядок в поиске: сам врач (медцентр) — всегда первым у себя; дальше — логика платформы:
        -- настоящие раньше демо, выше тариф, отметка «Проверено», «Знаменитость», рейтинг, число отзывов; при равенстве — по имени.
        ${cursor ? `AND ROW(${dirOrder}) > ROW($3::int,$4::boolean,$5::int,$6::boolean,$7::boolean,$8::float8,$9::int,$10::text,$11::uuid)` : ''}
        ORDER BY ${dirOrder} LIMIT $2`, [uid, limit + (paged ? 1 : 0), ...(cursor || [])])).rows;
    reply.header('Cache-Control', 'no-store');
    const page = paged ? rows.slice(0, limit) : rows, more = paged && rows.length > limit;
    const demo = more ? [] : await demoDirectory(db);   // file-backed demo only after all DB profiles
    const items = page.map((r) => ({ id: r.id, kind: r.kind, ...(r.org ? { org: r.org } : {}), name: r.name, demo: r.demo, city: r.city || '', cityWords: cityWords(r.city), nick: r.nick || '', page: !!(r.published && r.nick), specialty: r.specialty || '', specialtiesExtra: r.specialties_extra || [], experience: r.experience_years,
      address: r.address || '', phone: r.kind === 'clinic' ? r.public_phone || '' : '', hours: r.hours || '', bio: r.bio || '', education: r.education || [], verified: r.verified, celebrity: r.celebrity, plan: r.plan,
      reviews: r.reviews, rating: r.rating, avatar: r.avatar || null, staff: r.staff || [], cabinet: r.cabinet, hasPosts: r.has_posts, hasServices: r.has_services, hasGallery: r.has_gallery, me: r.id === uid, online: !!r.online })).concat(demo);
    return paged ? { items, next: more ? Buffer.from(JSON.stringify(dirKey(page.at(-1), uid))).toString('base64url') : null } : items;
  });
  // Услуги с ценами и галерея одной страницы: в справочнике только отметки, что они есть, само содержимое грузится при открытии профиля.
  app.get('/app/profiles/:id/page', { preHandler: app.appAuth(), config: { rateLimit: { max: 120, timeWindow: '1 minute' } }, ...params }, async (req, reply) => {
    const lab = await demoLabPage(db, req.params.id);
    if (lab) { reply.header('Cache-Control', 'no-store'); return lab; }
    const p = (await db.query(`SELECT p.user_id, p.services FROM profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = $1 AND u.status = 'active' AND u.is_open AND u.role IN ('doctor', 'clinic')`, [req.params.id])).rows[0];
    if (!p) throw new HttpError(404, 'not_found');
    const gallery = (await media(db, p.user_id)).filter((m) => m.kind === 'gallery').map((m) => `/api/app/profile-media/${m.id}`);
    reply.header('Cache-Control', 'no-store');
    const branches = await publicBranches(db, p.user_id);   // только у аптеки и лаборатории
    return { services: p.services || [], gallery, ...(branches.length ? { branches } : {}) };
  });
  // Фото профиля для приложения: любого активного врача или медцентра, даже если публичная веб-страница выключена.
  app.get('/app/profile-media/:id', { preHandler: app.appAuth(), config: { rateLimit: { max: 600, timeWindow: '1 minute' } }, ...params }, async (req, reply) => {
    const m = await readMirroredBlob(db,app.objectStorage,'profile_media',async () => (await db.query(`SELECT m.id,m.mime,m.data,m.storage_object_id,CASE WHEN p.kind='clinic' THEN 'organizations' ELSE 'profiles' END AS storage_class FROM profile_media m JOIN users u ON u.id = m.profile_id JOIN profiles p ON p.user_id=m.profile_id WHERE m.id = $1 AND u.status = 'active'`, [req.params.id])).rows[0]);
    if (!m) throw new HttpError(404, 'not_found');
    return reply.header('Content-Type', m.mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', 'private, max-age=3600').send(m.data);
  });
}
