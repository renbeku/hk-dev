import { copyBlobIfEnabled, readMirroredBlob } from '../blob-storage.js';
// Изменение данных любого аккаунта (пациент, врач, медцентр) — только через модерацию.
// Человек отправляет заявку: новый логин (ник), имя, город, телефон, почту, пол (пациент), фото (или убрать фото). Пока заявка на проверке,
// везде остаются прежние данные. Модератор с правом «verify_review» одобряет (данные меняются) или отклоняет с причиной.
// Дату рождения человек не меняет: она задаётся при регистрации. Исправить её может только владелец или админ с правом «accounts».
import { SEEN, checkSeen, versionField } from '../seen.js';
import { cityName } from '../../../clinic/words-dict.mjs';   // город всегда латиницей
import { hmac, encrypt, sealServer } from '../crypto.js';
import { emailOf, mailAddress } from '../mail-notify.js';
import { freshIfNoPw } from '../fresh.js';
import { userLang } from '../lang.js';
import { MAIL } from '../mail-texts.js';
import { sealRequest, openRequest, encryptOldRequestEmails } from '../request-email.js';
import { afterCommit, audit, tx, HttpError, validateReason, maskEmail, claimEmail } from '../lib.js';
import { RESERVED, nickAllowed, pageBody } from './profiles.js';
import { notify } from '../notify.js';
import { PANEL_PHOTO } from './app-avatar.js';

const uuid = { type: 'string', format: 'uuid' };
const nameRe = "^[^<>{}\\[\\]\\\\]+$";

export const isPro = (u) => u.role === 'doctor' || u.role === 'clinic';

/** Логин занят другим аккаунтом или чужой страницей (ник). */
export const loginBusyFor = async (q, login, uid) => !!(await q.query(
  'SELECT 1 FROM users WHERE login = $1 AND id <> $2 UNION ALL SELECT 1 FROM profiles WHERE lower(nick) = $1 AND user_id <> $2 LIMIT 1', [login, uid])).rows[0];
/** Сменить логин (он же ник): по правилам регистрации, свободный, не служебный. Страница врача переезжает на новый адрес. */
export async function applyLogin(q, uid, raw) {
  const l = String(raw || '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9_]{2,15}$/.test(l)) throw new HttpError(400, 'bad_login');
  if (RESERVED.has(l)) throw new HttpError(400, 'login_reserved');
  if (await loginBusyFor(q, l, uid)) throw new HttpError(409, 'login_taken');
  await q.query('UPDATE users SET login = $2 WHERE id = $1', [uid, l]);
  if (nickAllowed(l)) await q.query('UPDATE profiles SET nick = $2, updated_at = now() WHERE user_id = $1', [uid, l]);
  return l;
}

/** Заявка на проверке для человека (создаётся при необходимости). patch — изменения данных, photo — {mime, data} или 'remove', drop — поля, которым вернули прежнее значение. Заявка, в которой ничего не осталось, снимается: тогда ответ null. */
export async function upsertChange(q, userId, patch = {}, photo = null, drop = []) {
  const cur = (await q.query(`SELECT id, data, photo IS NOT NULL OR remove_photo AS photo FROM profile_change_requests WHERE user_id = $1 AND status = 'pending' FOR UPDATE`, [userId])).rows[0];
  const data = { ...(cur?.data || {}), ...patch };
  for (const k of drop) delete data[k];
  const ph = photo === 'remove' ? { photo: null, mime: null, remove: true } : photo ? { photo: photo.data, mime: photo.mime, remove: false } : null;
  if (!ph && !cur?.photo && !Object.keys(data).length) {
    if (cur) await q.query('DELETE FROM profile_change_requests WHERE id = $1', [cur.id]);
    return null;
  }
  if (cur) {
    if (ph) await q.query('UPDATE profile_change_requests SET data = $2, photo = $3, photo_mime = $4, remove_photo = $5, created_at = now() WHERE id = $1', [cur.id, JSON.stringify(data), ph.photo, ph.mime, ph.remove]);
    else await q.query('UPDATE profile_change_requests SET data = $2, created_at = now() WHERE id = $1', [cur.id, JSON.stringify(data)]);
    return cur.id;
  }
  return (await q.query('INSERT INTO profile_change_requests(user_id, data, photo, photo_mime, remove_photo) VALUES($1,$2,$3,$4,$5) RETURNING id',
    [userId, JSON.stringify(data), ph?.photo ?? null, ph?.mime ?? null, ph?.remove ?? false])).rows[0].id;
}

/** Названия специальностей из справочника (активные), на русском. */
export const specCatalog = async (q) => (await q.query(`SELECT coalesce(names->>'ru', slug) AS n FROM specialties WHERE active ORDER BY sort, n`)).rows.map((r) => r.n);
/** Специальности врача: основная + дополнительные. */
export const mySpecs = async (q, uid) => {
  const p = (await q.query('SELECT specialty, specialties_extra FROM profiles WHERE user_id = $1', [uid])).rows[0];
  return p ? [p.specialty, ...(p.specialties_extra || [])].filter(Boolean) : [];
};

// Поля страницы врача или медцентра, которые человек заполняет сам (через модерацию).
const PAGE_KEYS = ['bio', 'experienceYears', 'address', 'publicPhone', 'hours', 'languages', 'services'];
const PAGE_COL = { bio: 'bio', experienceYears: 'experience_years', address: 'address', publicPhone: 'public_phone', hours: 'hours', languages: 'languages', services: 'services' };
const pageSchema = { type: 'object', additionalProperties: false, properties: Object.fromEntries(PAGE_KEYS.map((k) => [k, pageBody.properties[k]])) };
const cleanTxt = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim();
/** Текущее содержимое страницы в форме, как его присылает приложение. */
export const pageOf = (p) => ({ bio: p.bio || '', experienceYears: p.experience_years ?? null, address: p.address || '', publicPhone: p.public_phone || '', hours: p.hours || '',
  languages: p.languages || [], services: p.services || [] });
/** Сравнение без учёта порядка ключей (jsonb хранит ключи в своём порядке). */
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((y) => [y, x[y]])) : x));
const normPage = (b) => {
  const o = {};
  for (const k of PAGE_KEYS) if (b[k] !== undefined) {
    if (k === 'experienceYears') o[k] = b[k] ?? null;
    else if (k === 'languages') o[k] = [...new Set(b[k].map(cleanTxt).filter(Boolean))];
    else if (k === 'services') o[k] = b[k].map((c) => ({ title: cleanTxt(c.title), items: c.items.map((i) => ({ name: cleanTxt(i.name), note: cleanTxt(i.note), price: i.price ?? null })).filter((i) => i.name) })).filter((c) => c.title && c.items.length);
    else o[k] = cleanTxt(b[k]);
  }
  return o;
};

export default async function (app) {
  const { db, cfg } = app;
  const auth = () => app.appAuth();
  const panel = () => app.panel({ perm: 'verify_review' });

  // Почта в заявках, поданных до шифрования: шифруется при запуске сервера.
  app.addHook('onReady', async () => { await encryptOldRequestEmails(db, cfg); });

  // ---- Приложение ----
  const status = async (uid) => {
    const r = (await db.query(`SELECT id, data, photo IS NOT NULL AS has_photo, remove_photo, status, note, created_at, decided_at
      FROM profile_change_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [uid])).rows[0];
    return r ? { id: r.id, status: r.status, data: openRequest(cfg, uid, r.data), photo: r.has_photo, removePhoto: r.remove_photo, note: r.note, createdAt: r.created_at, decidedAt: r.decided_at } : null;
  };
  app.get('/app/me/profile-change', { preHandler: auth() }, async (req) => ({ request: await status(req.auth.user.id) }));
  app.post('/app/me/profile-change', {
    preHandler: auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', additionalProperties: false, properties: {
      name: { type: 'string', minLength: 2, maxLength: 120, pattern: nameRe }, city: { type: 'string', minLength: 1, maxLength: 80, pattern: nameRe },
      phone: { type: 'string', maxLength: 40 },   // телефона у аккаунтов нет: поле от старых версий приложения, не сохраняется
      email: { anyOf: [{ type: 'string', format: 'email', maxLength: 120 }, { type: 'string', maxLength: 0 }] },
      sex: { enum: ['Женский', 'Мужской'] },
      login: { type: 'string', pattern: '^[A-Za-z0-9][A-Za-z0-9_]{2,15}$' },
      // Специальности врача: первая — основная, остальные (до 4) — дополнительные. Только из справочника HealKap.
      specialties: { type: 'array', minItems: 1, maxItems: 5, uniqueItems: true, items: { type: 'string', minLength: 2, maxLength: 80, pattern: nameRe } },
      page: pageSchema,
      birth: {}, // дату рождения изменить нельзя
    } } },
  }, async (req) => {
    if ('birth' in req.body) throw new HttpError(400, 'birth_locked');
    if ('sex' in req.body && req.auth.user.role !== 'patient') throw new HttpError(400, 'sex_patient_only');
    const { specialties, page, phone: _oldPhone, ...rest } = req.body, me = req.auth.user.id;
    const patch = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, String(v).trim()]).filter(([k, v]) => v || k === 'email'));
    if (patch.city) patch.city = cityName(patch.city);
    if (patch.login) patch.login = patch.login.toLowerCase();
    if (page && !isPro(req.auth.user)) throw new HttpError(400, 'pro_only');
    if (specialties && req.auth.user.role !== 'doctor') throw new HttpError(400, 'doctor_only');
    // Почту сменили на другую: на неё будет приходить код для входа.
    if (patch.email && patch.email.toLowerCase() !== (await emailOf(db, cfg, me))) await freshIfNoPw(app, req);
    const pending = await tx(db, async (q) => {
      const wait = (await q.query(`SELECT data FROM profile_change_requests WHERE user_id = $1 AND status = 'pending' FOR UPDATE`, [me])).rows[0]?.data || {};
      // Вернули прежнее значение: правку этого поля убираем из заявки, иначе после проверки опубликуется то, от чего человек отказался.
      const drop = [], back = (k) => { delete patch[k]; if (k in wait) drop.push(k); };
      const now = (await q.query('SELECT login, display_name AS name, city, sex FROM users WHERE id = $1', [me])).rows[0];
      for (const k of ['login', 'name', 'sex']) if (patch[k] && patch[k] === now[k]) back(k);
      if (patch.city && patch.city === cityName(now.city || '')) back('city');
      if (patch.email === '' || (patch.email && patch.email.toLowerCase() === (await emailOf(q, cfg, me)))) back('email');
      if (page) {
        const cur = (await q.query('SELECT * FROM profiles WHERE user_id = $1', [me])).rows[0];
        if (!cur) throw new HttpError(404, 'not_found');
        const was = pageOf(cur), want = normPage(page);
        // Каталог услуг ведётся в кабинете: отсюда он не меняется, а не изменённый список просто не считается правкой.
        if (want.services && (await q.query('SELECT 1 FROM clinic_services WHERE clinic_id = $1 LIMIT 1', [me])).rowCount) {
          if (canon(want.services) !== canon(normPage({ services: was.services }).services) && !(wait.page?.services && canon(want.services) === canon(normPage({ services: wait.page.services }).services))) throw new HttpError(409, 'services_in_catalog');
          delete want.services;
        }
        if (req.auth.user.role === 'clinic') delete want.experienceYears;
        else delete want.publicPhone;   // номер для связи есть только у медцентра
        const next = { ...(wait.page || {}) };
        for (const [k, v] of Object.entries(want)) if (canon(v) !== canon(was[k])) next[k] = v; else delete next[k];
        if (canon(next) !== canon(wait.page || {}) || Object.keys(want).some((k) => k in next)) { if (Object.keys(next).length) patch.page = next; else drop.push('page'); }
      }
      if (specialties) {
        const list = specialties.map((x) => x.trim()), cat = await specCatalog(q);
        if (cat.length && list.some((x) => !cat.includes(x))) throw new HttpError(400, 'bad_specialty');
        if (list.join('\n') !== (await mySpecs(q, me)).join('\n')) patch.specialties = list; else back('specialties');
      }
      if (patch.login && RESERVED.has(patch.login)) throw new HttpError(400, 'login_reserved');
      if (patch.login && (await loginBusyFor(q, patch.login, me))) throw new HttpError(409, 'login_taken');
      if (!Object.keys(patch).length && !drop.length) throw new HttpError(400, 'nothing_to_change');
      const id = await upsertChange(q, me, sealRequest(cfg, me, patch), null, drop);
      await audit(q, { req, action: 'profile.change_request', targetType: 'user', targetId: me, after: { fields: [...Object.keys(patch), ...drop] } });
      return !!id;
    });
    return { pending, request: await status(me) };
  });
  // Дипломы и сертификаты врача или медцентра — как на его странице (добавляет и меняет модератор HealKap).
  app.get('/app/me/education', { preHandler: auth() }, async (req) => {
    if (!isPro(req.auth.user)) throw new HttpError(403, 'pro_only');
    const p = (await db.query('SELECT education, verified FROM profiles WHERE user_id = $1', [req.auth.user.id])).rows[0];
    return { education: p?.education || [], verified: !!p?.verified };
  });
  // Моя страница (врач или медцентр): что видно пациентам сейчас и что ждёт проверки.
  app.get('/app/me/page', { preHandler: auth() }, async (req) => {
    if (!isPro(req.auth.user)) throw new HttpError(403, 'pro_only');
    const p = (await db.query('SELECT * FROM profiles WHERE user_id = $1', [req.auth.user.id])).rows[0];
    if (!p) throw new HttpError(404, 'not_found');
    const pend = (await db.query(`SELECT data->'page' AS page FROM profile_change_requests WHERE user_id = $1 AND status = 'pending'`, [req.auth.user.id])).rows[0]?.page || null;
    return { kind: p.kind, page: pageOf(p), pending: pend };
  });
  // Специальности врача и справочник для выбора.
  app.get('/app/me/specialties', { preHandler: auth() }, async (req) => {
    if (req.auth.user.role !== 'doctor') throw new HttpError(403, 'doctor_only');
    return { specialties: await mySpecs(db, req.auth.user.id), catalog: await specCatalog(db) };
  });
  // Отозвать свою заявку.
  app.post('/app/me/profile-change/cancel', { preHandler: auth() }, async (req) => {
    await db.query(`DELETE FROM profile_change_requests WHERE user_id = $1 AND status = 'pending'`, [req.auth.user.id]);
    return { ok: true };
  });

  // ---- Панель ----
  app.get('/panel/profile-changes', { preHandler: panel() }, async () => (await db.query(
    `SELECT r.id, r.user_id, r.data, r.photo IS NOT NULL AS has_photo, r.remove_photo, r.created_at, ${SEEN.profile_change_requests('r')} AS version, u.display_name, u.role, u.city, u.sex, u.login, u.is_open AS open, ${PANEL_PHOTO('u')} AS avatar,
            CASE WHEN p.user_id IS NOT NULL THEN array_remove(array_prepend(nullif(p.specialty, ''), p.specialties_extra), NULL) END AS specialties,
            CASE WHEN r.data ? 'page' THEN json_build_object('bio', p.bio, 'experienceYears', p.experience_years, 'address', p.address, 'publicPhone', p.public_phone, 'hours', p.hours, 'languages', p.languages, 'services', p.services) END AS page_now
       FROM profile_change_requests r JOIN users u ON u.id = r.user_id LEFT JOIN profiles p ON p.user_id = r.user_id WHERE r.status = 'pending' ORDER BY r.created_at LIMIT 200`)).rows.map((r) => ({ ...r, data: openRequest(cfg, r.user_id, r.data) })));
  // Фото отдаётся для той версии заявки, что в списке: иначе рядом с одной версией было бы видно фото другой.
  app.get('/panel/profile-changes/:id/photo', { preHandler: panel(), schema: { params: { type: 'object', properties: { id: uuid } }, querystring: { type: 'object', properties: { v: versionField } } } }, async (req, reply) => {
    const r=await readMirroredBlob(db,app.objectStorage,'profile_change_requests',async()=>(await db.query(`SELECT r.id,r.photo AS data,r.photo_mime,r.status,r.storage_object_id,CASE WHEN EXISTS (SELECT 1 FROM users u WHERE u.id=r.user_id AND u.role='clinic') THEN 'organizations' ELSE 'profiles' END AS storage_class,${SEEN.profile_change_requests('r')} AS version FROM profile_change_requests r WHERE id = $1 AND photo IS NOT NULL`,[req.params.id])).rows[0]);
    if (!r) throw new HttpError(404, 'not_found');
    if (req.query.v && req.query.v !== r.version) throw new HttpError(409, 'content_changed');
    return reply.header('Content-Type', r.photo_mime).header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; sandbox").header('Cache-Control', 'private, no-store').send(r.data);
  });
  const dec = { params: { type: 'object', properties: { id: uuid } }, body: { type: 'object', properties: { version: versionField, reason: { type: 'string', maxLength: 1000 } } } };
  app.post('/panel/profile-changes/:id/approve', { preHandler: panel(), schema: dec }, async (req) => tx(db, async (q) => {
    const r = (await q.query(`SELECT * FROM profile_change_requests WHERE id = $1 AND status = 'pending' FOR UPDATE`, [req.params.id])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    await checkSeen(q, 'profile_change_requests', r.id, req.body?.version);
    const uid = r.user_id, d = openRequest(cfg, uid, r.data) || {};
    // Почта в заявке есть, но не открылась: не одобряем молча без неё.
    if (r.data?.email && !d.email) throw new HttpError(409, 'email_unreadable');
    const before = (await q.query('SELECT login, display_name, city, sex FROM users WHERE id = $1', [uid])).rows[0];
    if (d.login && d.login !== before.login) await applyLogin(q, uid, d.login);
    if (d.sex) await q.query(`UPDATE users SET sex = $2 WHERE id = $1 AND role = 'patient'`, [uid, d.sex]);
    if (d.name) await q.query('UPDATE users SET display_name = $2 WHERE id = $1', [uid, d.name]);
    if (d.city) await q.query('UPDATE users SET city = $2 WHERE id = $1', [uid, cityName(d.city)]);
    const specsBefore = Array.isArray(d.specialties) ? await mySpecs(q, uid) : null;
    if (Array.isArray(d.specialties) && d.specialties.length) await q.query('UPDATE profiles SET specialty = $2, specialties_extra = $3, updated_at = now() WHERE user_id = $1', [uid, d.specialties[0], d.specialties.slice(1, 5)]);
    if (d.page && typeof d.page === 'object') {
      const sets = [], vals = [uid];
      for (const k of PAGE_KEYS) if (d.page[k] !== undefined) {
        vals.push(k === 'services' ? JSON.stringify(d.page[k]) : d.page[k]);
        sets.push(`${PAGE_COL[k]} = $${vals.length}${k === 'services' ? '::jsonb' : ''}`);
      }
      if (sets.length) await q.query(`UPDATE profiles SET ${sets.join(', ')}, updated_at = now() WHERE user_id = $1`, vals);
    }
    if (d.email) {
      const em = d.email.toLowerCase(), eh = hmac(cfg.hmacKey, 'email:' + em);
      await claimEmail(q, eh, (await q.query('SELECT role FROM users WHERE id = $1', [uid])).rows[0]?.role, uid);
      // Письмо о смене почты: на прежний адрес (если он известен) и на новый.
      const was = await emailOf(q, cfg, uid);
      if (was !== em) { const lang = await userLang(q, uid), m = MAIL[lang].emailChanged(maskEmail(em)); afterCommit(q, () => { if (was) mailAddress(app, was, m, lang); mailAddress(app, em, m, lang); }); }
      await q.query('UPDATE users SET email_hash = $2, email_enc = $3, email_mask = $4, email_owner_enc = $5, email_verified_at = CASE WHEN email_hash = $2 THEN email_verified_at END WHERE id = $1', [uid, eh, encrypt(em, cfg.encPublicKey, 'users.email'), maskEmail(em), sealServer(em, cfg.hmacKey, 'users.email')]);
    }
    // Новое фото заменяет прежнее везде: старое фото страницы профиля удаляется, иначе оно показывалось бы вместо нового.
    if (r.photo) await q.query(`DELETE FROM profile_media WHERE profile_id = $1 AND kind = 'avatar'`, [uid]);
    if (r.photo) await q.query(`INSERT INTO user_avatars(user_id, mime, data) VALUES($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, updated_at = now()`, [uid, r.photo_mime, r.photo]);
    else if (r.remove_photo) await q.query('DELETE FROM user_avatars WHERE user_id = $1', [uid]);
    if (r.photo) afterCommit(q, () => { void copyBlobIfEnabled(app,req,'user_avatars',uid); });
    await q.query(`UPDATE profile_change_requests SET status = 'approved', decided_at = now(), decided_by = $2, photo = NULL WHERE id = $1`, [r.id, req.auth.user.id]);
    await notify(q, app, uid, { kind: 'profile_approved', title: 'Изменения одобрены', body: r.photo || r.remove_photo ? (Object.keys(d).length ? 'HealKap проверил и применил новые данные и фото.' : 'HealKap проверил и применил новое фото.') : 'HealKap проверил и применил новые данные.', open: 'personal' });
    await audit(q, { req, action: 'profile.change_approve', targetType: 'user', targetId: uid, before: { login: before?.login, name: before?.display_name, city: before?.city, sex: before?.sex, specialties: specsBefore || undefined },
      after: { login: d.login, name: d.name, city: d.city, sex: d.sex, specialties: d.specialties, page: d.page ? Object.keys(d.page) : undefined, email: d.email ? 'изменена' : undefined, photo: r.photo ? 'новое' : r.remove_photo ? 'убрано' : undefined } });
    return { ok: true };
  }));
  app.post('/panel/profile-changes/:id/reject', { preHandler: panel(), schema: dec }, async (req) => {
    const reason = validateReason(req.body?.reason);
    return tx(db, async (q) => {
      const r = (await q.query(`SELECT id, user_id FROM profile_change_requests WHERE id = $1 AND status = 'pending' FOR UPDATE`, [req.params.id])).rows[0];
      if (!r) throw new HttpError(404, 'not_found');
      await checkSeen(q, 'profile_change_requests', r.id, req.body?.version);
      await q.query(`UPDATE profile_change_requests SET status = 'rejected', note = $2, decided_at = now(), decided_by = $3, photo = NULL WHERE id = $1`, [r.id, reason, req.auth.user.id]);
      await audit(q, { req, action: 'profile.change_reject', targetType: 'user', targetId: r.user_id, reason });
      await notify(q, app, r.user_id, { kind: 'profile_rejected', title: 'Изменения отклонены', body: 'Причина: ' + reason, open: 'personal' });
      return { ok: true };
    });
  });
}
