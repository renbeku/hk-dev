import { mirrorBackground, reserveExternalBackground, linkExternalBackground } from '../background-storage.js';
// Настройки платформы. Глобальные изменения требуют повторной проверки, причины и не работают в период «охлаждения».
import { audit, tx, HttpError, validateReason } from '../lib.js';
import { hmac, safeEqual } from '../crypto.js';
import { requireConfirm } from '../guards.js';
import { demoRow } from '../demo776.js';
import { PANEL_PHOTO } from './app-avatar.js';
import { mailEnabled } from '../mail.js';
import { readOnlyOn } from '../read-only.js';

const BG = /^(#[0-9a-fA-F]{3,8}|(linear|radial)-gradient\([#0-9a-zA-Z%.,() -]{1,200}\))$/;
const bgSchema = {
  type: 'object', required: ['type', 'value'], additionalProperties: false,
  properties: { type: { enum: ['color', 'gradient', 'image'] }, value: { type: 'string', maxLength: 500 } },
};
const IMG_URL = /^\/api\/public\/background\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
// Картинка — только загруженная на сам сервер (внешние ссылки не принимаются).
async function checkBg(q, b) {
  if (b.type === 'image') {
    const m = IMG_URL.exec(b.value);
    if (!m || !(await q.query('SELECT 1 FROM background_images WHERE id = $1', [m[1]])).rows[0]) throw new HttpError(400, 'bad_background');
  } else if (!BG.test(b.value)) throw new HttpError(400, 'bad_background');
}
// Тип файла определяем по содержимому, а не по заявленному типу. SVG не допускается.
function sniff(buf) {
  if (buf.length > 12 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}
const MAX_IMG = 3 * 1024 * 1024;
const GALLERY_MAX = 60; // фото в галерее фонов, не больше

// ПРАВИЛО: фото из галереи фонов хранятся, пока суперадмин сам их не удалит; остальные фоны удаляются с сервера,
// когда перестают где-либо стоять.
export async function pruneBackgrounds(q) {
  await q.query(`DELETE FROM background_images b WHERE NOT b.in_gallery AND NOT EXISTS (SELECT 1 FROM platform_settings s WHERE s.value::text LIKE '%' || b.id::text || '%')`);
}

export default async function (app) {
  const { db, cfg } = app;
  const owner = (o = {}) => app.panel({ owner: true, ...o });
  const getSetting = async (q, k) => (await q.query('SELECT value FROM platform_settings WHERE key = $1', [k])).rows[0]?.value;
  const putSetting = (q, k, v, by) => q.query(
    `INSERT INTO platform_settings(key, value, updated_by) VALUES($1,$2,$3) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_by=EXCLUDED.updated_by, updated_at=now()`, [k, JSON.stringify(v), by]);

  const WAITING = `role = 'patient' AND status = 'active' AND opened_at IS NULL`;
  app.get('/', { preHandler: owner() }, async () => ({
    maintenance: await getSetting(db, 'maintenance'),
    maintenanceAllow: (await db.query(`SELECT u.id, u.display_name AS name, u.login, u.role FROM users u
      WHERE u.id = ANY(coalesce((SELECT array(SELECT jsonb_array_elements_text(value->'allow'))::uuid[] FROM platform_settings WHERE key = 'maintenance'), '{}')) ORDER BY u.display_name`)).rows,
    platform: (await getSetting(db, 'platform')) ?? { enabled: true, message: '' },
    disabledFeatures: await getSetting(db, 'disabled_features'),
    authMethods: (await getSetting(db, 'auth_methods')) ?? { phoneRegistration: true },
    readOnly: { enabled: await readOnlyOn(db), mail: mailEnabled(cfg), waiting: (await db.query(`SELECT count(*)::int n FROM users WHERE ${WAITING}`)).rows[0].n },
    theme: await getSetting(db, 'theme'),
    blur: Number((await getSetting(db, 'blur'))?.px) || 0,
    dim: (await getSetting(db, 'dim'))?.pct ?? 58,
    announcements: (await db.query('SELECT id, title, body, active, created_at FROM announcements ORDER BY created_at DESC LIMIT 50')).rows,
  }));

  // Фон: предпросмотр делает сама панель, сервер проверяет значения.
  app.put('/theme', { preHandler: owner({ stepup: true, noCooldown: true }), schema: { body: { type: 'object', required: ['day', 'night', 'reason'], properties: { day: bgSchema, night: bgSchema, reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    await checkBg(db, req.body.day); await checkBg(db, req.body.night);
    return tx(db, async (q) => {
      const before = await getSetting(q, 'theme');
      const after = { day: req.body.day, night: req.body.night };
      await putSetting(q, 'theme', after, req.auth.user.id);
      await audit(q, { req, action: 'settings.theme', targetType: 'setting', targetId: 'theme', before, after, reason });
      await pruneBackgrounds(q);
      return { ok: true };
    });
  });

  // Фоны на сервере: только те, что сейчас стоят где-либо (прежние удаляются при замене).
  // Галерея фонов: все загруженные фото; у каждого — где оно сейчас стоит (app — приложение, panel — панель, admins — панель админов).
  app.get('/backgrounds', { preHandler: owner() }, async () => {
    const used = Object.fromEntries((await db.query(`SELECT key, value::text AS v FROM platform_settings WHERE key IN ('theme','panel_bg','admin_panel_bg')`)).rows.map((r) => [r.key, r.v]));
    const where = (id) => [['app', 'theme'], ['panel', 'panel_bg'], ['admins', 'admin_panel_bg']].filter(([, k]) => (used[k] || '').includes(id)).map(([n]) => n);
    return (await db.query(`SELECT id, created_at FROM background_images ORDER BY created_at DESC LIMIT ${GALLERY_MAX}`)).rows
      .map((r) => ({ id: r.id, url: `/api/public/background/${r.id}`, createdAt: r.created_at, usedIn: where(r.id) }));
  });

  // Удаление прежнего фона из истории. Только владелец, с подтверждением ключом и причиной.
  // Фон, который сейчас где-либо используется, удалить нельзя.
  app.post('/backgrounds/:id/delete', { preHandler: owner({ stepup: true, noCooldown: true }), schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } }, body: { type: 'object', required: ['reason'], properties: { reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const id = req.params.id;
      if (!(await q.query('SELECT 1 FROM background_images WHERE id = $1 FOR UPDATE', [id])).rows[0]) throw new HttpError(404, 'not_found');
      if ((await q.query(`SELECT 1 FROM platform_settings WHERE value::text LIKE $1 LIMIT 1`, [`%${id}%`])).rows[0]) throw new HttpError(409, 'background_in_use');
      await q.query('DELETE FROM background_images WHERE id = $1', [id]);
      await audit(q, { req, action: 'settings.background_delete', targetType: 'background', targetId: id, reason });
      return { ok: true };
    });
  });

  // Загрузка фото в галерею фонов (base64 в JSON). Фоном оно становится, когда его выберут.
  app.post('/background', {
    preHandler: owner(), bodyLimit: 5 * 1024 * 1024, config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['data'], additionalProperties: false, properties: { data: { type: 'string', maxLength: 4300000 } } } },
  }, async (req) => {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(req.body.data)) throw new HttpError(400, 'bad_image');
    const buf = Buffer.from(req.body.data, 'base64');
    const mime = sniff(buf);
    if (!mime || buf.length < 100 || buf.length > MAX_IMG) throw new HttpError(400, 'bad_image');
    let prepared=null;
    if(cfg.backgroundS3Only){
      if((await db.query('SELECT count(*)::int n FROM background_images WHERE in_gallery')).rows[0].n>=GALLERY_MAX)throw new HttpError(409,'gallery_full');
      prepared=await reserveExternalBackground(db,app.objectStorage,buf);
    }
    const id = await tx(db, async q => {
      await q.query("SELECT pg_advisory_xact_lock(hashtext('background-gallery'))");
      if ((await q.query('SELECT count(*)::int n FROM background_images WHERE in_gallery')).rows[0].n >= GALLERY_MAX) throw new HttpError(409, 'gallery_full');
      const id=prepared?await linkExternalBackground(q,prepared,mime,req.auth.user.id):(await q.query('INSERT INTO background_images(mime, data, created_by, in_gallery) VALUES($1,$2,$3,true) RETURNING id',[mime,buf,req.auth.user.id])).rows[0].id;
      await audit(q, { req, action: 'settings.background_upload', targetType: 'background', targetId: id, after: { mime, bytes: buf.length } });
      return id;
    });
    // The successful API response represents committed PostgreSQL bytes. A
    // failed mirror is recoverable by bounded backfill, not a lost file.
    if (!prepared && app.objectStorage.policy('system').mode !== 'legacy') {
      try { await mirrorBackground(db, app.objectStorage, id); }
      catch { req.log.warn('background object mirror pending; legacy bytes retained'); }
    }
    return { id, url: `/api/public/background/${id}` };
  });

  // Размытие блоков, кнопок и окон на всех страницах платформы (приложение, публичные страницы, панель). Только владелец.
  // 0 — глянец без размытия; 1–40 — сила размытия в пикселях, одинаковая для всех элементов.
  app.put('/blur', { preHandler: owner({ noCooldown: true }), schema: { body: { type: 'object', required: ['px'], additionalProperties: false, properties: { px: { type: 'integer', minimum: 0, maximum: 40 } } } } }, async (req) =>
    tx(db, async (q) => {
      const before = await getSetting(q, 'blur');
      await putSetting(q, 'blur', { px: req.body.px }, req.auth.user.id);
      await audit(q, { req, action: 'settings.blur', targetType: 'setting', targetId: 'blur', before, after: { px: req.body.px } });
      return { ok: true, px: req.body.px };
    }));

  // Затемнение блоков, кнопок, меню и окон на всех страницах платформы. Только владелец. 0–100 %, по умолчанию 58 %.
  app.put('/dim', { preHandler: owner({ noCooldown: true }), schema: { body: { type: 'object', required: ['pct'], additionalProperties: false, properties: { pct: { type: 'integer', minimum: 0, maximum: 100 } } } } }, async (req) =>
    tx(db, async (q) => {
      const before = await getSetting(q, 'dim');
      await putSetting(q, 'dim', { pct: req.body.pct }, req.auth.user.id);
      await audit(q, { req, action: 'settings.dim', targetType: 'setting', targetId: 'dim', before, after: { pct: req.body.pct } });
      return { ok: true, pct: req.body.pct };
    }));

  // Вид блоков и фона — отдельно для каждого места: app — приложение и публичные страницы (ключи blur, dim, scrim),
  // panel — панель суперадмина и admins — панель администраторов (ключ panel_look). Только владелец.
  // blur — размытие под блоками 0–40 px, dim — затемнение блоков 0–100 %, scrim — затемнение фона 0–100 % или null (авто),
  // glint — сила бликов на обводке стекла 0–100 % (по умолчанию 100).
  app.put('/look', { preHandler: owner({ noCooldown: true }), schema: { body: { type: 'object', required: ['target'], additionalProperties: false, properties: {
    target: { type: 'string', enum: ['app', 'panel', 'admins'] },
    blur: { type: 'integer', minimum: 0, maximum: 40 }, dim: { type: 'integer', minimum: 0, maximum: 100 }, scrim: { type: ['integer', 'null'], minimum: 0, maximum: 100 }, glint: { type: 'integer', minimum: 0, maximum: 100 } } } } }, async (req) =>
    tx(db, async (q) => {
      const { target, ...v } = req.body;
      if (target === 'app') {
        if (v.blur !== undefined) { const before = await getSetting(q, 'blur'); await putSetting(q, 'blur', { px: v.blur }, req.auth.user.id); await audit(q, { req, action: 'settings.blur', targetType: 'setting', targetId: 'blur', before, after: { px: v.blur } }); }
        if (v.dim !== undefined) { const before = await getSetting(q, 'dim'); await putSetting(q, 'dim', { pct: v.dim }, req.auth.user.id); await audit(q, { req, action: 'settings.dim', targetType: 'setting', targetId: 'dim', before, after: { pct: v.dim } }); }
        if (v.glint !== undefined) { const before = await getSetting(q, 'glint'); await putSetting(q, 'glint', { pct: v.glint }, req.auth.user.id); await audit(q, { req, action: 'settings.glint', targetType: 'setting', targetId: 'glint', before, after: { pct: v.glint } }); }
        if (v.scrim !== undefined) { const before = await getSetting(q, 'scrim'); await putSetting(q, 'scrim', { pct: v.scrim }, req.auth.user.id); await audit(q, { req, action: 'settings.scrim', targetType: 'setting', targetId: 'scrim', before, after: { pct: v.scrim } }); }
      } else {
        // Обе панели делят одну строку настроек, изменения разных вкладок не должны затирать друг друга.
        await q.query("SELECT pg_advisory_xact_lock(hashtext('platform-settings:panel_look'))");
        const before = (await getSetting(q, 'panel_look')) || {};
        const after = { ...before, [target]: { ...(before[target] || {}), ...v } };
        await putSetting(q, 'panel_look', after, req.auth.user.id);
        await audit(q, { req, action: 'settings.panel_look', targetType: 'setting', targetId: 'panel_look', before, after });
      }
      return { ok: true };
    }));

  // Скорость бегущих строк приложения, в процентах от обычной: 0 строки стоят, 100 обычная, 500 в пять раз быстрее. Одна на все строки. Только владелец.
  // Вместе со значением отдаём капсулы для образца: те же, что едут в приложении (платные тарифы, потом демо).
  app.get('/row-speed', { preHandler: owner() }, async () => {
    const N = 12;
    const row = async (role) => {
      const real = (await db.query(`SELECT CASE WHEN u.role = 'doctor' THEN hk_dr_name(u.display_name) ELSE u.display_name END AS name,
          CASE WHEN u.role = 'clinic' THEN u.city ELSE p.specialty END AS sub, ${PANEL_PHOTO('u')} AS photo, u.demo
        FROM profiles p JOIN users u ON u.id = p.user_id
        WHERE u.status = 'active' AND u.is_open AND u.role = $1 AND coalesce((SELECT plan_id FROM subscriptions s WHERE s.user_id = u.id AND s.effective_at <= now() ORDER BY s.effective_at DESC LIMIT 1), 'free') <> 'free'
        ORDER BY u.demo, u.display_name LIMIT $2`, [role, N])).rows;
      return real.length < N ? real.concat(await demoRow(db, role, N - real.length)) : real;
    };
    return { pct: (await getSetting(db, 'row_speed'))?.pct ?? 100, clinics: await row('clinic'), doctors: await row('doctor') };
  });
  app.put('/row-speed', { preHandler: owner({ noCooldown: true }), schema: { body: { type: 'object', required: ['pct'], additionalProperties: false, properties: { pct: { type: 'integer', minimum: 0, maximum: 500 } } } } }, async (req) =>
    tx(db, async (q) => {
      const before = await getSetting(q, 'row_speed');
      await putSetting(q, 'row_speed', { pct: req.body.pct }, req.auth.user.id);
      await audit(q, { req, action: 'settings.row_speed', targetType: 'setting', targetId: 'row_speed', before, after: { pct: req.body.pct } });
      return { ok: true, pct: req.body.pct };
    }));

  // Фон панели (panel_bg) и фон панели для администраторов (admin_panel_bg). Только владелец.
  // Два фона: ночной (url) и дневной (day) — для ночной и дневной темы. url '' — без фото (сплошной фон как в iOS).
  // Дневной не задан — днём стоит ночной.
  const panelBgRoute = (path, key, action) => app.put(path, { preHandler: owner({ noCooldown: true }), schema: { body: { type: 'object', required: ['url'], additionalProperties: false,
    properties: { url: { type: 'string', maxLength: 200 }, mode: { type: 'string', enum: ['night', 'day'] } } } } }, async (req) => {
    if (req.body.url !== '') await checkBg(db, { type: 'image', value: req.body.url });
    return tx(db, async (q) => {
      const before = await getSetting(q, key);
      const after = { ...(before || {}) };
      if (req.body.mode === 'day') after.day = req.body.url; else { after.url = req.body.url; if (!req.body.mode && 'day' in after) after.day = req.body.url; }
      if (after.url === undefined) after.url = '';
      await putSetting(q, key, after, req.auth.user.id);
      await audit(q, { req, action, targetType: 'setting', targetId: key, before, after });
      await pruneBackgrounds(q);
      return { ok: true };
    });
  });
  panelBgRoute('/panel-background', 'panel_bg', 'settings.panel_background');
  panelBgRoute('/admin-background', 'admin_panel_bg', 'settings.admin_background');

  // Надпись в шапке Главной. Только текст: клиент выводит её как текст, без разметки.
  app.put('/panel-title', { preHandler: owner({ noCooldown: true }), schema: { body: { type: 'object', required: ['text'], additionalProperties: false, properties: { text: { type: 'string', maxLength: 40 } } } } }, async (req) => {
    const text = req.body.text.replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
    // Новая надпись полностью заменяет старую: прежний текст нигде не остаётся — ни в настройках, ни в журнале действий
    // (в журнал пишется только сам факт замены, без текста). Пустая надпись — запись удаляется целиком.
    await tx(db, async (q) => {
      if (text) await putSetting(q, 'panel_title', { text }, req.auth.user.id);
      else await q.query(`DELETE FROM platform_settings WHERE key = 'panel_title'`);
      await audit(q, { req, action: 'settings.panel_title', targetType: 'setting', targetId: 'panel_title', after: { changed: true, empty: !text } });
    });
    // Старые версии строки физически стираются из файлов базы сразу, а не когда-нибудь потом.
    try { await db.query('VACUUM platform_settings'); await db.query('VACUUM settings_history'); } catch (_) { /* нет прав — база сама уберёт их позже */ }
    return { ok: true, text };
  });

  app.post('/announcements', { preHandler: owner({ noCooldown: true }), schema: { body: { type: 'object', required: ['title', 'body'], properties: { title: { type: 'string', minLength: 1, maxLength: 120 }, body: { type: 'string', minLength: 1, maxLength: 2000 } } } } }, async (req) => {
    const r = await db.query('INSERT INTO announcements(title, body, created_by) VALUES($1,$2,$3) RETURNING id', [req.body.title, req.body.body, req.auth.user.id]);
    await audit(db, { req, action: 'announcement.publish', targetType: 'announcement', targetId: r.rows[0].id, after: req.body });
    return { id: r.rows[0].id };
  });
  app.post('/announcements/:id/archive', { preHandler: owner(), schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } } }, async (req) => {
    const r = await db.query('UPDATE announcements SET active = false WHERE id = $1 AND active RETURNING id', [req.params.id]);
    if (!r.rows[0]) throw new HttpError(404, 'not_found');
    await audit(db, { req, action: 'announcement.archive', targetType: 'announcement', targetId: req.params.id });
    return { ok: true };
  });

  // Режим обслуживания: включение — с повторной проверкой и подтверждением; выключение — всегда доступно владельцу.
  app.post('/maintenance/enable', { preHandler: owner({ stepup: true, noCooldown: true }), schema: { body: { type: 'object', required: ['confirm', 'reason'], properties: { confirm: { type: 'boolean' }, reason: { type: 'string' }, message: { type: 'string', maxLength: 500 } } } } }, async (req) => {
    const reason = requireConfirm(req.body);
    return tx(db, async (q) => {
      const before = await getSetting(q, 'maintenance');
      const after = { enabled: true, message: req.body.message || '', allow: before?.allow || [] };
      await putSetting(q, 'maintenance', after, req.auth.user.id);
      await audit(q, { req, action: 'maintenance.enable', targetType: 'setting', targetId: 'maintenance', before, after, reason });
      return after;
    });
  });
  // Доступ во время обслуживания: эти аккаунты входят в приложение и пользуются им, пока у остальных идут работы.
  app.put('/maintenance/allow', { preHandler: owner({ noCooldown: true }), schema: { body: { type: 'object', required: ['ids'], additionalProperties: false, properties: { ids: { type: 'array', maxItems: 50, uniqueItems: true, items: { type: 'string', format: 'uuid' } } } } } }, async (req) =>
    tx(db, async (q) => {
      const ids = (await q.query(`SELECT id FROM users WHERE id = ANY($1::uuid[]) AND role IN ('patient','doctor','clinic')`, [req.body.ids])).rows.map((r) => r.id);
      if (ids.length !== req.body.ids.length) throw new HttpError(400, 'bad_account');
      const before = (await getSetting(q, 'maintenance')) || { enabled: false, message: '' };
      const after = { ...before, allow: ids };
      await putSetting(q, 'maintenance', after, req.auth.user.id);
      await audit(q, { req, action: 'maintenance.allow', targetType: 'setting', targetId: 'maintenance', before: { allow: before.allow || [] }, after: { allow: ids } });
      return { ok: true, allow: ids };
    }));
  app.post('/maintenance/disable', { preHandler: owner(), schema: { body: { type: 'object', properties: { reason: { type: 'string' } } } } }, async (req) => {
    return tx(db, async (q) => {
      const before = await getSetting(q, 'maintenance');
      const after = { enabled: false, message: '', allow: before?.allow || [] };
      await putSetting(q, 'maintenance', after, req.auth.user.id);
      await audit(q, { req, action: 'maintenance.disable', targetType: 'setting', targetId: 'maintenance', before, after, reason: req.body?.reason || 'owner' });
      return after;
    });
  });

  // Отключение платформы целиком: пользователи и публичные страницы получают 503, обычные админы не работают в панели.
  // Панель владельца и проверка состояния остаются доступны. Включить обратно владелец может всегда, даже в период «охлаждения».
  app.post('/platform/disable', { preHandler: owner({ stepup: true, noCooldown: true }), schema: { body: { type: 'object', required: ['confirm', 'reason'], properties: { confirm: { type: 'boolean' }, reason: { type: 'string' }, message: { type: 'string', maxLength: 500 } } } } }, async (req) => {
    const reason = requireConfirm(req.body);
    return tx(db, async (q) => {
      const before = await getSetting(q, 'platform');
      const after = { enabled: false, message: req.body.message || '' };
      await putSetting(q, 'platform', after, req.auth.user.id);
      await audit(q, { req, action: 'platform.disable', targetType: 'setting', targetId: 'platform', before, after, reason });
      return after;
    });
  });
  app.post('/platform/enable', { preHandler: owner(), schema: { body: { type: 'object', properties: { reason: { type: 'string' } } } } }, async (req) => {
    return tx(db, async (q) => {
      const before = await getSetting(q, 'platform');
      const after = { enabled: true, message: '' };
      await putSetting(q, 'platform', after, req.auth.user.id);
      await audit(q, { req, action: 'platform.enable', targetType: 'setting', targetId: 'platform', before, after, reason: req.body?.reason || 'owner' });
      return after;
    });
  });

  // Способ регистрации: по номеру телефона или только через Apple. Вход существующих пользователей по телефону не затрагивается.
  // Режим чтения для новых аккаунтов (read-only.js). Без писем почту не подтвердить, поэтому без них он не включается.
  // Выключили: пациенты, которые ещё не прошли шаги, открываются. Кому доступ закрыл HealKap, те остаются закрыты.
  app.put('/read-only', { preHandler: owner({ stepup: true, noCooldown: true }), schema: { body: { type: 'object', required: ['enabled', 'reason'], additionalProperties: false, properties: { enabled: { type: 'boolean' }, reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason), after = { enabled: req.body.enabled };
    if (after.enabled && !mailEnabled(cfg)) throw new HttpError(409, 'mail_off');
    return tx(db, async (q) => {
      const before = { enabled: await readOnlyOn(q) };
      await putSetting(q, 'read_only', after, req.auth.user.id);
      const opened = after.enabled ? 0 : (await q.query(`UPDATE users SET opened_at = now() WHERE ${WAITING}`)).rowCount;
      await audit(q, { req, action: 'settings.read_only', targetType: 'setting', targetId: 'read_only', before, after: { ...after, ...(opened ? { opened } : {}) }, reason });
      return { ...after, opened };
    });
  });
  app.put('/auth-methods', { preHandler: owner({ stepup: true, noCooldown: true }), schema: { body: { type: 'object', required: ['phoneRegistration', 'reason'], additionalProperties: false, properties: { phoneRegistration: { type: 'boolean' }, reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const before = (await getSetting(q, 'auth_methods')) ?? { phoneRegistration: true };
      const after = { phoneRegistration: req.body.phoneRegistration };
      await putSetting(q, 'auth_methods', after, req.auth.user.id);
      await audit(q, { req, action: 'settings.auth_methods', targetType: 'setting', targetId: 'auth_methods', before, after, reason });
      return after;
    });
  });

  app.put('/disabled-features', { preHandler: owner({ stepup: true, noCooldown: true }), schema: { body: { type: 'object', required: ['features', 'reason'], properties: { features: { type: 'array', maxItems: 50, items: { type: 'string', pattern: '^[a-z0-9_.]{1,60}$' } }, reason: { type: 'string' } } } } }, async (req) => {
    const reason = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const before = await getSetting(q, 'disabled_features');
      await putSetting(q, 'disabled_features', req.body.features, req.auth.user.id);
      await audit(q, { req, action: 'settings.features', targetType: 'setting', targetId: 'disabled_features', before, after: req.body.features, reason });
      return { ok: true };
    });
  });

  // Рассылка: сначала предпросмотр (текст + аудитория), затем отправка с подтверждающим кодом.
  const audiences = { all: `role IN ('patient','doctor','clinic')`, patients: `role = 'patient'`, doctors: `role = 'doctor'`, clinics: `role = 'clinic'` };
  const bSchema = { type: 'object', required: ['body', 'audience'], properties: { body: { type: 'string', minLength: 1, maxLength: 2000 }, audience: { enum: Object.keys(audiences) } } };
  const sign = (b, a, n, exp) => hmac(cfg.hmacKey, `${b}|${a}|${n}|${exp}`);
  async function count(a) { return (await db.query(`SELECT count(*)::int n FROM users WHERE status = 'active' AND NOT demo AND ${audiences[a]}`)).rows[0].n; }

  app.post('/broadcast/preview', { preHandler: owner(), schema: { body: bSchema } }, async (req) => {
    const n = await count(req.body.audience);
    const exp = Date.now() + 10 * 60e3;
    return { body: req.body.body, audience: req.body.audience, recipients: n, confirmToken: `${exp}.${sign(req.body.body, req.body.audience, n, exp)}` };
  });
  app.post('/broadcast', { preHandler: owner({ stepup: true, noCooldown: true }), schema: { body: { ...bSchema, required: ['body', 'audience', 'confirmToken', 'confirm'], properties: { ...bSchema.properties, confirmToken: { type: 'string' }, confirm: { type: 'boolean' }, reason: { type: 'string' } } } } }, async (req) => {
    requireConfirm(req.body, false);
    const n = await count(req.body.audience);
    const [exp, sig] = req.body.confirmToken.split('.');
    if (!(Number(exp) > Date.now()) || !safeEqual(sig || '', sign(req.body.body, req.body.audience, n, exp))) throw new HttpError(409, 'preview_mismatch');
    return tx(db, async (q) => {
      const r = await q.query('INSERT INTO broadcasts(body, audience, recipients, created_by) VALUES($1,$2,$3,$4) RETURNING id', [req.body.body, req.body.audience, n, req.auth.user.id]);
      await audit(q, { req, action: 'broadcast.send', targetType: 'broadcast', targetId: r.rows[0].id, after: { audience: req.body.audience, recipients: n, body: req.body.body }, reason: req.body.reason || 'broadcast' });
      return { id: r.rows[0].id, recipients: n };
    });
  });
}
