// Медцентры в панели: создание, данные организации, статус, владелец, одноразовые ключи, устройства, история действий.
// Доступ: супер админ и главный админ. Если владелец уже подключался, сменить его, сбросить ему вход и выдать ключ может только супер админ. Переписки и пациентов здесь нет.
import { cityName } from '../../../clinic/words-dict.mjs';   // город всегда латиницей
import { KINDS } from '../../../clinic/kinds.mjs';
import { lockUserAppts, pauseAppts, resumeAppts } from '../appt-care.js';
import { hmac, encrypt, sealServer } from '../crypto.js';
import { audit, tx, HttpError, maskEmail, personSearch, validateReason, PHONE_PATTERN, claimEmail } from '../lib.js';
import { OPEN_STATUS, clinicAudit } from '../clinic.js';
import { notDemo } from '../demo.js';
import { validZone } from '../zone.js';
import { PANEL_PHOTO } from './app-avatar.js';
import { issueKey, revokeKeys } from '../clinic-keys.js';
import { MEMBERS, clinicNumber, contactFields, cutAccess, listDevices, memberOut, saveContacts, setDevice } from './clinic.js';
import { sendPhoto } from './clinic-photos.js';

const uuid = { type: 'string', format: 'uuid' };
const line = (max, min = 0) => ({ type: 'string', minLength: min, maxLength: max, pattern: '^[^<>{}\\[\\]\\\\]*$' });
const reason = { type: 'string', maxLength: 500 };
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const params = (...names) => ({ params: obj(Object.fromEntries(names.map((n) => [n, uuid]))) });
const STATUS = ['created', 'pending', 'review', 'active', 'suspended', 'blocked', 'archived'];
const IDENTITY = ['document', 'meeting', 'video'];   // как HealKap проверил личность владельца перед первым ключом
const reachable = (o) => { if (!o.phone && !o.email) throw new HttpError(400, 'owner_contact_required'); };
const zone = (v) => { if (!validZone(v)) throw new HttpError(400, 'bad_timezone'); };

const ORG = {
  legalName: line(200, 2), country: line(80), region: line(80), legalAddress: line(200), actualAddress: line(200), regNo: line(60), taxNo: line(60), licenseNo: line(80),
  licenseUntil: { anyOf: [{ type: 'string', format: 'date' }, { type: 'null' }] }, timezone: line(60, 2), currency: { type: 'string', pattern: '^[A-Z]{3}$' },
};
const COL = { legalName: 'legal_name', country: 'country', region: 'region', legalAddress: 'legal_address', regNo: 'reg_no', taxNo: 'tax_no', licenseNo: 'license_no', licenseUntil: 'license_until', timezone: 'timezone', currency: 'currency' };
const ORG_REQ = ['legalName', 'timezone', 'currency'];

export default async function (app) {
  const { db, cfg } = app;
  const staff = (extra = {}) => ({ preHandler: app.panel({ staff: true, ...extra }) });
  const sure = () => staff({ noCooldown: true, stepup: true });

  async function saveOrg(q, id, b, createdBy, kind = 'clinic') {
    zone(b.timezone);
    const keys = Object.keys(COL), vals = keys.map((k) => (k === 'licenseUntil' ? b[k] || null : (b[k] ?? '').trim()));
    await q.query(`INSERT INTO clinics(user_id, created_by, kind, shared_login, ${keys.map((k) => COL[k]).join(', ')}) VALUES($1, $2, $3, $3 = 'clinic', ${keys.map((_, i) => '$' + (i + 4)).join(', ')})
      ON CONFLICT (user_id) DO UPDATE SET ${keys.map((k) => `${COL[k]} = EXCLUDED.${COL[k]}`).join(', ')}, updated_at = now()`, [id, createdBy, kind, ...vals]);
    // Фактический адрес хранится один раз: его же видят пациенты и сам медцентр на своей странице.
    if (b.actualAddress !== undefined) await q.query('UPDATE profiles SET address = $2, updated_at = now() WHERE user_id = $1', [id, b.actualAddress.trim()]);
  }
  const clinicRow = async (q, id, lock = false) => {
    const c = (await q.query(`SELECT c.*, u.display_name FROM clinics c JOIN users u ON u.id = c.user_id WHERE c.user_id = $1 AND u.status <> 'deleted'${lock ? ' FOR UPDATE OF c' : ''}`, [id])).rows[0];
    if (!c) throw new HttpError(404, 'not_found');
    return c;
  };
  // Владелец медцентра уже подключался: его доступом распоряжается только супер админ. Иначе главный админ мог бы сбросить
  // ему вход, выдать ключ себе и войти вместо него. Считаем и прежних владельцев: после передачи прав правило остаётся.
  const ownerLocked = async (q, req, id) => req.auth.user.role !== 'superadmin'
    && (await q.query(`SELECT 1 FROM clinic_members WHERE clinic_id = $1 AND role = 'owner' AND activated_at IS NOT NULL LIMIT 1`, [id])).rowCount > 0;
  const ownerGuard = async (q, req, id) => { if (await ownerLocked(q, req, id)) throw new HttpError(403, 'clinic_owner_locked'); };
  const log = async (q, req, id, action, extra = {}) => {
    await audit(q, { req, action: 'clinic.' + action, targetType: 'clinic', targetId: id, before: extra.before, after: extra.after, reason: extra.reason });
    await clinicAudit(q, { req, clinicId: id, action: 'healkap.' + action, target: extra.target, before: extra.before, after: extra.after });
  };

  app.get('/', { ...staff(), schema: { querystring: obj({ q: { type: 'string', maxLength: 80 } }) } }, async (req) => {
    const ps = personSearch(cfg.hmacKey, req.query.q, 'u', 1);
    return (await db.query(
      `SELECT u.id, u.display_name AS name, u.city, c.number, coalesce(c.kind, 'clinic') AS kind, c.status, u.status AS account, ${PANEL_PHOTO('u')} AS photo,
              (SELECT count(*)::int FROM clinic_members m WHERE m.clinic_id = u.id AND m.status = 'active') AS members,
              (SELECT count(*)::int FROM clinic_members m WHERE m.clinic_id = u.id AND m.role = 'owner' AND m.status = 'invited') AS waiting
         FROM users u LEFT JOIN clinics c ON c.user_id = u.id
        WHERE u.role = 'clinic' AND u.status IN ('active','suspended') AND ${ps.sql} ORDER BY coalesce(c.status IN ('pending','review'), false) DESC, waiting DESC, u.demo, u.created_at DESC LIMIT 200`, ps.args)).rows
      .map((r) => ({ ...r, number: r.number && clinicNumber(r.number) }));
  });

  app.post('/', { ...staff({ noCooldown: true }), schema: { body: obj({ ...ORG, kind: { enum: KINDS }, name: line(80, 2), city: line(80, 1), publicPhone: { anyOf: [{ type: 'string', pattern: PHONE_PATTERN }, { type: 'string', maxLength: 0 }] }, email: { type: 'string', format: 'email', maxLength: 120 }, plan: { type: 'string', maxLength: 40 },
    owner: obj({ name: line(120, 2), ...contactFields }, ['name']) }, [...ORG_REQ, 'name', 'city', 'email', 'owner']) } }, async (req) => tx(db, async (q) => {
    const b = req.body, em = b.email.trim().toLowerCase(), eh = hmac(cfg.hmacKey, 'email:' + em);
    reachable(b.owner);
    await claimEmail(q, eh, 'clinic');
    const id = (await q.query(`INSERT INTO users(role, display_name, city, email_hash, email_enc, email_mask, email_owner_enc) VALUES('clinic',$1,$2,$3,$4,$5,$6) RETURNING id`,
      [b.name.trim(), cityName(b.city), eh, encrypt(em, cfg.encPublicKey, 'users.email'), maskEmail(em), sealServer(em, cfg.hmacKey, 'users.email')])).rows[0].id;
    await q.query(`INSERT INTO profiles(user_id, kind, address, public_phone) VALUES($1,'clinic',$2,$3)`, [id, (b.actualAddress || '').trim(), b.publicPhone || '']);
    await saveOrg(q, id, b, req.auth.user.id, b.kind);
    if (b.plan && b.plan !== 'free') {
      if (req.auth.user.role !== 'superadmin') throw new HttpError(403, 'owner_only');   // тарифы назначает только супер админ, как в «Подписках»
      if (!(await q.query('SELECT 1 FROM plans WHERE id = $1', [b.plan])).rowCount) throw new HttpError(404, 'not_found');
      await q.query('INSERT INTO subscriptions(user_id, plan_id, effective_at, created_by) VALUES($1,$2,now(),$3)', [id, b.plan, req.auth.user.id]);
    }
    const mid = (await q.query(`INSERT INTO clinic_members(clinic_id, role, full_name, position) VALUES($1,'owner',$2,'Владелец') RETURNING id`, [id, b.owner.name.trim()])).rows[0].id;
    await saveContacts(q, cfg, mid, b.owner);
    await log(q, req, id, 'create', { after: { name: b.name.trim(), kind: b.kind || 'clinic' } });
    return { id };
  }));

  app.get('/:id', { ...staff(), schema: params('id') }, async (req) => {
    const u = (await db.query(`SELECT u.id, u.display_name, u.demo, u.city, u.login, u.email_mask, u.status, p.address, p.public_phone, c.*, to_char(c.license_until, 'YYYY-MM-DD') AS lic_until FROM users u LEFT JOIN clinics c ON c.user_id = u.id LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = $1 AND u.role = 'clinic'`, [req.params.id])).rows[0];
    if (!u) throw new HttpError(404, 'not_found');
    const st = (await db.query('SELECT status FROM users WHERE id = $1', [u.id])).rows[0].status, on = !!u.user_id;
    return { id: u.id, name: u.display_name, demo: u.demo, city: u.city, login: u.login, emailMask: u.email_mask, account: st, connected: on, number: on ? clinicNumber(u.number) : null, kind: u.kind || 'clinic', status: u.user_id ? u.status : null,
      plan: (await db.query(`SELECT plan_id FROM subscriptions WHERE user_id = $1 AND effective_at <= now() ORDER BY effective_at DESC LIMIT 1`, [u.id])).rows[0]?.plan_id || 'free',
      photo: (await db.query(`SELECT ${PANEL_PHOTO('u')} AS url FROM users u WHERE u.id = $1`, [u.id])).rows[0].url,
      publicPhone: u.public_phone || '', ownerLocked: on && await ownerLocked(db, req, u.id),
      branches: on ? (await db.query('SELECT name, main, address FROM clinic_branches WHERE clinic_id = $1 AND archived_at IS NULL ORDER BY main DESC, number', [u.id])).rows : [],
      org: { actualAddress: u.address || '', ...(on ? Object.fromEntries(Object.entries(COL).map(([k, c]) => [k, k === 'licenseUntil' ? u.lic_until : u[c]])) : {}) },
      members: on ? (await db.query(`${MEMBERS} WHERE m.clinic_id = $1 AND m.status <> 'dismissed' ORDER BY m.role = 'owner' DESC, m.full_name`, [u.id])).rows.map((m, i, all) => ({ ...memberOut(cfg, m, all), photo: m.photo_v ? `/clinics/${u.id}/members/${m.id}/photo?v=${m.photo_v}` : null })) : [],
      devices: on ? await listDevices(db, u.id) : [] };
  });

  // Данные организации. Для медцентра, который уже был на платформе, первая запись и подключает кабинет сотрудников.
  app.put('/:id', { ...staff({ noCooldown: true }), schema: { ...params('id'), body: obj(ORG, ORG_REQ) } }, async (req) => tx(db, async (q) => {
    const { id } = req.params;
    if (!(await q.query(`SELECT 1 FROM users WHERE id = $1 AND role = 'clinic' AND status IN ('active','suspended') FOR UPDATE`, [id])).rowCount) throw new HttpError(404, 'not_found');
    await notDemo(q, id);   // у демо медцентра кабинета не бывает: ни подключения, ни владельца, ни ключа
    const was = (await q.query('SELECT * FROM clinics WHERE user_id = $1', [id])).rows[0];
    await saveOrg(q, id, req.body, req.auth.user.id);
    if (!was) await q.query(`UPDATE clinics SET status = 'active' WHERE user_id = $1`, [id]);   // этот медцентр уже проверен и работает
    await log(q, req, id, was ? 'edit' : 'connect', { before: was && { legalName: was.legal_name, licenseNo: was.license_no }, after: { legalName: req.body.legalName, licenseNo: req.body.licenseNo } });
    return { ok: true };
  }));

  app.post('/:id/status', { ...sure(), schema: { ...params('id'), body: obj({ status: { enum: STATUS }, reason }, ['status', 'reason']) } }, async (req) => {
    const why = validateReason(req.body.reason), { status } = req.body;
    return tx(db, async (q) => {
      const c = await clinicRow(q, req.params.id, true), open = OPEN_STATUS.includes(status);
      if (c.status === status) throw new HttpError(409, 'bad_transition');
      const was = OPEN_STATUS.includes(c.status);
      if (was !== open) await lockUserAppts(q, c.user_id);
      await q.query('UPDATE clinics SET status = $2, updated_at = now() WHERE user_id = $1', [c.user_id, status]);
      // Закрытый медцентр не виден пациентам и не может войти ни одним способом.
      await q.query('UPDATE users SET status = $2 WHERE id = $1', [c.user_id, open ? 'active' : 'suspended']);
      if (!open) await q.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [c.user_id]);
      if (was && !open) await pauseAppts(q, app, c.user_id, req); else if (!was && open) await resumeAppts(q, app, c.user_id);   // пациенты и врачи с будущими записями
      await log(q, req, c.user_id, 'status', { before: { status: c.status }, after: { status }, reason: why });
      return { ok: true };
    });
  });

  // Назначить владельца. Если владелец уже подключался, передать права новому может только супер админ.
  app.post('/:id/owner', { ...sure(), schema: { ...params('id'), body: obj({ name: line(120, 2), ...contactFields, reason }, ['name', 'reason']) } }, async (req) => {
    const why = validateReason(req.body.reason); reachable(req.body);
    return tx(db, async (q) => {
      const c = await clinicRow(q, req.params.id, true);
      await notDemo(q, c.user_id);
      await ownerGuard(q, req, c.user_id);
      const old = (await q.query(`SELECT * FROM clinic_members WHERE clinic_id = $1 AND role = 'owner' AND status <> 'dismissed' FOR UPDATE`, [c.user_id])).rows[0];
      if (old) {
        await q.query(`UPDATE clinic_members SET status = 'dismissed', updated_at = now() WHERE id = $1`, [old.id]);
        await cutAccess(q, old.id);
      }
      const id = (await q.query(`INSERT INTO clinic_members(clinic_id, role, full_name, position) VALUES($1,'owner',$2,'Владелец') RETURNING id`, [c.user_id, req.body.name.trim()])).rows[0].id;
      await saveContacts(q, cfg, id, req.body);
      await log(q, req, c.user_id, 'owner', { target: req.body.name.trim(), before: old && { name: old.full_name }, after: { name: req.body.name.trim() }, reason: why });
      return { id };
    });
  });

  // Сотрудникам ключ и сброс входа выдаёт владелец медцентра в кабинете (решение владельца HealKap от 25.12.2026). Здесь только сам владелец.
  const member = async (q, req) => {
    const c = await clinicRow(q, req.params.id);
    const m = (await q.query(`SELECT * FROM clinic_members WHERE id = $1 AND clinic_id = $2 AND status IN ('invited','active') FOR UPDATE`, [req.params.mid, c.user_id])).rows[0];
    if (!m) throw new HttpError(404, 'not_found');
    if (m.role !== 'owner') throw new HttpError(403, 'staff_by_clinic');
    await ownerGuard(q, req, m.clinic_id);
    return m;
  };
  // Ключ показывается один раз и живёт 30 минут. Подключившемуся владельцу это ключ нового устройства.
  // Первый ключ владельцу выдают только после проверки личности: способ проверки попадает в журнал.
  app.get('/:id/members/:mid/photo', { ...staff(), schema: params('id', 'mid') }, (req, reply) => sendPhoto(app, reply, req.params.id, req.params.mid));
  app.post('/:id/members/:mid/key', { ...sure(), schema: { ...params('id', 'mid'), body: obj({ identity: { enum: IDENTITY } }) } }, async (req) => tx(db, async (q) => {
    await notDemo(q, req.params.id);
    const m = await member(q, req), identity = m.status === 'invited' ? req.body?.identity : undefined;
    if (m.status === 'invited' && !identity) throw new HttpError(400, 'identity_required');
    if (!OPEN_STATUS.includes((await clinicRow(q, req.params.id)).status)) throw new HttpError(409, 'clinic_closed');
    const k = await issueKey(q, cfg, m, req.auth.user.id);
    await log(q, req, m.clinic_id, 'key', { target: m.full_name, after: identity && { identity } });
    return k;
  }));
  app.post('/:id/members/:mid/key/revoke', { ...staff(), schema: params('id', 'mid') }, async (req) => tx(db, async (q) => {
    const m = await member(q, req), r = await revokeKeys(q, m.id);
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    await log(q, req, m.clinic_id, 'key_revoke', { target: m.full_name });
    return { ok: true };
  }));
  // Человек потерял Passkey: всё подключается заново по новому ключу.
  app.post('/:id/members/:mid/reset', { ...sure(), schema: { ...params('id', 'mid'), body: obj({ reason }, ['reason']) } }, async (req) => {
    const why = validateReason(req.body.reason);
    return tx(db, async (q) => {
      const m = await member(q, req);
      await cutAccess(q, m.id);
      await q.query(`UPDATE clinic_members SET status = 'invited', pin_hash = NULL WHERE id = $1`, [m.id]);
      await log(q, req, m.clinic_id, 'reset', { target: m.full_name, reason: why });
      return { ok: true };
    });
  });

  app.post('/:id/devices/:did/:act', { ...sure(), schema: { params: obj({ id: uuid, did: uuid, act: { enum: ['approve', 'end', 'block', 'unblock', 'remove'] } }) } }, async (req) => tx(db, async (q) => {
    await setDevice(q, { req, clinicId: req.params.id, id: req.params.did, act: req.params.act });
    await audit(q, { req, action: 'clinic.device', targetType: 'clinic', targetId: req.params.id, after: { device: req.params.did, action: req.params.act } });
    return { ok: true };
  }));

  app.get('/:id/audit', { ...staff(), schema: { ...params('id'), querystring: obj({ before: { type: 'integer', minimum: 1 } }) } }, async (req) => (await db.query(
    `SELECT id, ts, member_name AS name, role, device_name AS device, ip, action, target, result FROM clinic_audit WHERE clinic_id = $1 AND action NOT LIKE 'pay.%' AND action NOT LIKE 'call.%' AND ($2::bigint IS NULL OR id < $2) ORDER BY id DESC LIMIT 50`, [req.params.id, req.query.before ?? null])).rows);
}
