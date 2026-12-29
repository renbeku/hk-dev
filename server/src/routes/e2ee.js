// Сквозное шифрование переписки (E2EE): открытые ключи, резервная копия ключа и подключение нового устройства.
// Ключ переписки создаёт и хранит телефон. Сервер видит только открытые ключи и зашифрованные данные:
// резервная копия зашифрована кодом восстановления, ключ для нового устройства — временным ключом этого устройства.
import { createPublicKey, verify } from 'node:crypto';
import { HttpError, audit, tx } from '../lib.js';
import { needStepup } from '../clinic.js';
import { notify } from '../notify.js';

const uuid = { type: 'string', format: 'uuid' };
const B64 = '^[A-Za-z0-9+/=_-]+$';
const pubKey = { type: 'string', minLength: 40, maxLength: 200, pattern: B64 };
// Запрос ждёт ответа 15 минут. После ответа переписка ждёт сутки: связь могла пропасть, пока новое устройство её забирает.
const LINK_TTL = "CASE WHEN box IS NULL THEN interval '15 minutes' ELSE interval '24 hours' END";
const UNREAD_MAX = 5000;
/** Запросы и зашифрованные части переписки, которые никто не забрал. */
export const purgeLinks = (db) => db.query(`DELETE FROM e2ee_links WHERE created_at < now() - ${LINK_TTL}`);

// Устройство одной строкой по User-Agent: показывается на подключённом телефоне в вопросе «Открыть переписку на новом устройстве?».
const device = (ua = '') => {
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Устройство';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os}, ${br}` : os;
};

// Рабочее место сотрудников действует: на нём есть хотя бы один сотрудник с действующим доступом, неудалённым устройством и правом на переписку.
const PLACE_LIVE = `EXISTS (SELECT 1 FROM clinic_devices cd JOIN clinic_members cm ON cm.id = cd.member_id
  WHERE cd.clinic_id = d.user_id AND 'c:' || cd.token_hash = d.place AND cd.status <> 'removed' AND cm.status = 'active' AND (cm.access_until IS NULL OR cm.access_until > now()) AND (cm.role = 'owner' OR 'chats' = ANY(cm.permissions)))`;
// Кому при смене ключа медцентра можно передать новый: действующим рабочим местам и приложению, пока разрешён общий вход.
const KEEP = `CASE WHEN d.place = 'app' THEN EXISTS (SELECT 1 FROM clinics c WHERE c.user_id = d.user_id AND c.shared_login) ELSE coalesce(d.place IS NOT NULL AND ${PLACE_LIVE}, false) END`;

// Кому шифруют новые сообщения: на место, где больше никто не работает, и в приложение при выключенном общем входе уже нет, не дожидаясь смены ключа.
const SEEN = `(d.place IS NULL OR (d.place = 'app' AND NOT EXISTS (SELECT 1 FROM clinics c WHERE c.user_id = d.user_id AND NOT c.shared_login)) OR ${PLACE_LIVE})`;

/** Новый ключ подписан прежним. То же проверяют устройства (e2ee.js, walk), но без проверки здесь чужой ключ отключил бы все места без подтверждения личности. */
function signedByOld(uid, old, b) {
  try {
    const p = Buffer.from(old.sig_pub, 'base64'), key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: p.subarray(1, 33).toString('base64url'), y: p.subarray(33, 65).toString('base64url') } });
    return verify('sha256', Buffer.from(['hk-rotate', uid, old.enc_pub, old.sig_pub, b.encPub, b.sigPub].join('|')), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(b.proof, 'base64'));
  } catch { return false; }
}

// Срок доступа истекает сам, без чьего-либо действия: место, где после этого никто не работает, находим, когда владелец открывает кабинет.
const EXPIRED = `EXISTS (SELECT 1 FROM e2ee_devices d JOIN clinic_devices x ON x.clinic_id = d.user_id AND d.place = 'c:' || x.token_hash JOIN clinic_members m ON m.id = x.member_id
  WHERE d.user_id = $1 AND m.status = 'active' AND m.access_until <= now() AND NOT ${PLACE_LIVE})`;
/** Пароль медцентра с общим входом сменили: тот, кто знал прежний, мог открыть переписку на своём телефоне. */
export const passwordChanged = async (q, uid) => { if ((await q.query('SELECT 1 FROM clinics WHERE user_id = $1 AND shared_login', [uid])).rowCount) await rotateDue(q, uid, { app: true }); };
// Владелец может войти в кабинет по своему Passkey или коду из приложения. Если он их потерял, HealKap сбрасывает вход, и до нового подключения условие не действует.
const OWNER_IN = `EXISTS (SELECT 1 FROM clinic_members m WHERE m.clinic_id = c.user_id AND m.role = 'owner' AND m.status = 'active'
  AND (EXISTS (SELECT 1 FROM clinic_credentials k WHERE k.member_id = m.id AND k.revoked_at IS NULL) OR EXISTS (SELECT 1 FROM clinic_codes k WHERE k.member_id = m.id)))`;

/** Ключ переписки медцентра пора сменить: его знает рабочее место сотрудника, который больше не работает, приостановлен или потерял право на переписку, или удалённое устройство.
 *  Второе условие для мест, которые не открывались после обновления: где они, сервер ещё не знает, поэтому считаем, что ключ там есть.
 *  Отключённое от переписки место тоже считается: ключ на нём остался. При смене ключа place стирается, и второй раз повода нет.
 *  who: { member } или { device } (id из clinic_devices), { app: true }: общий вход выключен или у него новый пароль. Меняет ключ рабочее место владельца, сервер этого не может. */
export async function rotateDue(q, clinicId, { member = null, device = null, app = false }) {
  await q.query(`UPDATE e2ee_keys SET rotate_at = now() WHERE user_id = $1 AND (
      EXISTS (SELECT 1 FROM e2ee_devices d JOIN clinic_devices cd ON d.place = 'c:' || cd.token_hash WHERE d.user_id = $1 AND cd.clinic_id = $1 AND (cd.member_id = $2 OR cd.id = $3))
      OR ($4 AND EXISTS (SELECT 1 FROM e2ee_devices d WHERE d.user_id = $1 AND (d.place = 'app' OR (d.place IS NULL AND d.revoked_at IS NULL))))
      OR EXISTS (SELECT 1 FROM clinic_members m WHERE m.id = coalesce($2, (SELECT member_id FROM clinic_devices WHERE id = $3)) AND m.activated_at IS NOT NULL AND (m.role = 'owner' OR 'chats' = ANY(m.permissions)))
        AND EXISTS (SELECT 1 FROM e2ee_devices d WHERE d.user_id = $1 AND d.revoked_at IS NULL AND d.place IS NULL))`, [clinicId, member, device, app]);
}

/** Сеансы приложения завершили с другого устройства: на закрытых устройствах остался ключ переписки, его пора сменить.
 *  Связь сеанса с устройством сообщает само приложение, поэтому она только подсказка: устройство, на котором открыт ещё один сеанс, не трогаем,
 *  а если по сеансу закрытое устройство не нашлось, отмечаем все устройства без связи. Кто на деле работает, при запуске снимет отметку сам.
 *  true: есть что отключать. Медцентра не касается: там за этим следит rotateDue. */
export async function sessionsCut(q, uid, ids) {
  if (!ids.length) return false;
  const r = await q.query(`WITH gone AS (
      SELECT x.device_id, x.session_id FROM e2ee_device_sessions x JOIN e2ee_devices d ON d.id = x.device_id
       WHERE x.session_id = ANY($2) AND d.user_id = $1 AND d.revoked_at IS NULL AND NOT EXISTS (
         SELECT 1 FROM e2ee_device_sessions y JOIN sessions s ON s.id = y.session_id
          WHERE y.device_id = d.id AND s.id <> ALL($2) AND s.revoked_at IS NULL AND s.expires_at > now()))
    UPDATE e2ee_devices d SET cut_at = now() FROM users u WHERE u.id = d.user_id AND u.role <> 'clinic' AND d.user_id = $1 AND d.revoked_at IS NULL AND (
      d.id IN (SELECT device_id FROM gone)
      OR (NOT EXISTS (SELECT 1 FROM e2ee_device_sessions x WHERE x.device_id = d.id)
        AND EXISTS (SELECT 1 FROM unnest($2::uuid[]) s(id) WHERE s.id NOT IN (SELECT session_id FROM gone))))`, [uid, ids]);
  return r.rowCount > 0;
}
/** Что отключится вместе с устройством cut (null: только с уже отмеченными cut_at) по просьбе из сеанса keep.
 *  sessions: какие входы закрыть. Входы этих устройств; у устройства нет действующего входа, но прежние известны: ещё и входы без устройства;
 *  про вход cut неизвестно ничего: все остальные, на своих устройствах человек войдёт снова.
 *  drop: какие устройства отключить. Кроме названных, те, у которых при этом закрывается последний вход: их ключ завели из закрываемого сеанса.
 *  Когда закрываются все входы сразу, это не признак, и устройства владельца остаются. */
async function cutPlan(q, uid, cut, keep) {
  const r = (await q.query(`WITH
      dev AS (SELECT id, cut_at IS NOT NULL OR id IS NOT DISTINCT FROM $2::uuid AS cut FROM e2ee_devices WHERE user_id = $1 AND revoked_at IS NULL),
      live AS (SELECT id FROM sessions WHERE user_id = $1 AND kind = 'app' AND revoked_at IS NULL AND expires_at > now()),
      lnk AS (SELECT x.device_id, x.session_id, dev.cut, x.session_id IN (SELECT id FROM live) AS live FROM e2ee_device_sessions x JOIN dev ON dev.id = x.device_id),
      how AS (SELECT EXISTS (SELECT 1 FROM dev WHERE id = $2) AND NOT EXISTS (SELECT 1 FROM lnk WHERE device_id = $2) AS everyone,
        EXISTS (SELECT 1 FROM dev WHERE cut AND NOT EXISTS (SELECT 1 FROM lnk WHERE device_id = dev.id AND (live OR dev.id IS DISTINCT FROM $2))) AS loose),
      closing AS (SELECT l.id FROM live l, how WHERE l.id <> $3 AND (how.everyone OR l.id IN (SELECT session_id FROM lnk WHERE cut)
        OR (how.loose AND l.id NOT IN (SELECT session_id FROM lnk))))
    SELECT ARRAY(SELECT id FROM closing)::text[] AS sessions,
      ARRAY(SELECT dev.id FROM dev, how WHERE dev.cut OR (NOT how.everyone AND EXISTS (SELECT 1 FROM lnk WHERE device_id = dev.id AND live)
        AND NOT EXISTS (SELECT 1 FROM lnk WHERE device_id = dev.id AND live AND session_id NOT IN (SELECT id FROM closing))))::text[] AS drop`, [uid, cut, keep])).rows[0];
  return { sessions: r.sessions, drop: new Set(r.drop) };
}
const closeSessions = async (q, ids) => (await q.query('UPDATE sessions SET revoked_at = now() WHERE id = ANY($1) AND revoked_at IS NULL', [ids])).rowCount;

export default async function (app) {
  const { db } = app;
  const auth = () => app.appAuth();
  const keyOut = (r) => r ? { encPub: r.enc_pub, sigPub: r.sig_pub, hasBackup: !!r.backup, updatedAt: r.updated_at } : null;

  const mayRotate = (req) => !req.auth.member || req.auth.member.role === 'owner';
  const isClinic = (req) => req.auth.user.role === 'clinic';
  /** Где работает устройство, с которого пришёл запрос (см. e2ee_devices.place). */
  const placeOf = async (req) => (req.auth.device ? 'c:' + (await db.query('SELECT token_hash FROM clinic_devices WHERE id = $1', [req.auth.device.id])).rows[0].token_hash : 'app');
  const chainOf = async (uid) => (await db.query(`SELECT old_enc AS "oldEnc", old_sig AS "oldSig", new_enc AS "newEnc", new_sig AS "newSig", proof FROM
    (SELECT * FROM e2ee_rotations WHERE user_id = $1 ORDER BY id DESC LIMIT 50) r ORDER BY id`, [uid])).rows;

  // Мой ключ на сервере (открытые части) и есть ли резервная копия.
  app.get('/app/e2ee/me', { preHandler: auth() }, async (req) => {
    const r = (await db.query('SELECT * FROM e2ee_keys WHERE user_id = $1', [req.auth.user.id])).rows[0];
    // Сменить ключ медцентра может владелец (или приложение с общим входом), остальные рабочие места его только получают.
    const c = !req.auth.member && req.auth.user.role === 'clinic' && (await db.query(`SELECT c.shared_login AS shared, ${OWNER_IN} AS owner FROM clinics c WHERE c.user_id = $1`, [req.auth.user.id])).rows[0];
    // due: сеанс одного из устройств завершили, а ключ на нём остался прежний. Сменить его человек может, подтвердив личность.
    const due = !!r && !isClinic(req) && (await db.query('SELECT 1 FROM e2ee_devices WHERE user_id = $1 AND revoked_at IS NULL AND cut_at IS NOT NULL', [req.auth.user.id])).rowCount > 0;
    return { userId: req.auth.user.id, key: r && c ? { ...keyOut(r), byPassword: c.shared, ownerResets: c.owner } : r ? { ...keyOut(r), due, confirm: !isClinic(req) } : null, ...(r && isClinic(req) && mayRotate(req) && (r.rotate_at || (await db.query(`SELECT ${EXPIRED} AS due`, [req.auth.user.id])).rows[0].due) ? { rotate: true } : {}) };
  });

  // Опубликовать ключ: первый раз или новый ключ (тогда старые сообщения на устройствах без старого ключа не откроются).
  // replace обязателен, если ключ уже есть: случайно перезаписать ключ нельзя. Новый ключ — без старой резервной копии.
  app.put('/app/e2ee/key', {
    preHandler: auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['encPub', 'sigPub'], additionalProperties: false,
      properties: { encPub: pubKey, sigPub: pubKey, replace: { type: 'boolean' } } } },
  }, async (req) => {
    const me = req.auth.user.id, b = req.body;
    return tx(db, async (q) => {
      // Замок: два рабочих места, открытые одновременно, не создадут первый ключ дважды.
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['e2ee-key:' + me]);
      const ex = (await q.query('SELECT enc_pub, sig_pub FROM e2ee_keys WHERE user_id = $1 FOR UPDATE', [me])).rows[0];
      if (ex && ex.enc_pub === b.encPub && ex.sig_pub === b.sigPub) return { ok: true, same: true };
      if (ex && !b.replace) throw new HttpError(409, 'key_exists');
      // Кабинет медцентра: прежняя переписка закроется на всех рабочих местах. Это делает только владелец (clinicGuard), подтвердив личность.
      if (ex && req.auth.member) { req.clinicAction = null; needStepup(req); req.clinicAction = 'e2ee.reset'; }
      // Общий вход медцентра: одного пароля мало, чтобы закрыть всем прежнюю переписку. Новый ключ создаёт владелец в кабинете.
      if (ex && !req.auth.member && (await q.query(`SELECT 1 FROM clinics c WHERE c.user_id = $1 AND ${OWNER_IN}`, [me])).rowCount) throw new HttpError(403, 'owner_resets');
      // Прежняя переписка закроется на всех устройствах: одного открытого приложения мало, личность подтверждают ключом Passkey, паролем или кодом из письма (POST /app/me/confirm).
      if (ex && !req.auth.member) await spendStepup(q, req);
      await q.query(`INSERT INTO e2ee_keys(user_id, enc_pub, sig_pub) VALUES($1,$2,$3)
        ON CONFLICT (user_id) DO UPDATE SET enc_pub = EXCLUDED.enc_pub, sig_pub = EXCLUDED.sig_pub, backup = NULL, rotate_at = NULL, updated_at = now()`, [me, b.encPub, b.sigPub]);
      // Новый ключ аккаунта: устройства, подписанные прежним, отключаются, резервная копия истории (прежним ключом истории) стирается.
      if (ex) {
        await q.query('UPDATE e2ee_devices SET revoked_at = coalesce(revoked_at, now()), place = NULL WHERE user_id = $1', [me]);
        await q.query('DELETE FROM e2ee_prekeys p USING e2ee_devices d WHERE d.id = p.device_id AND d.user_id = $1', [me]);
        await q.query('DELETE FROM e2ee_history WHERE user_id = $1', [me]);
        await q.query('DELETE FROM e2ee_links WHERE user_id = $1', [me]);   // начатые подключения получили бы прежний ключ
        await q.query('DELETE FROM e2ee_rekeys r USING e2ee_devices d WHERE d.id = r.device_id AND d.user_id = $1', [me]);
        await audit(q, { req, action: 'app.e2ee_reset', targetType: 'user', targetId: me });
        await notify(q, app, me, { kind: 'account_e2ee_reset', title: 'Создан новый ключ переписки', body: 'На остальных ваших устройствах переписка закрылась. Если это были не вы, смените пароль и завершите чужие сеансы в настройках.' });
      }
      return { ok: true };
    });
  });

  // Подтверждение личности действует на одно действие.
  async function spendStepup(q, req) {
    if (!(await q.query('UPDATE sessions SET stepup_until = NULL WHERE id = $1 AND stepup_until > now()', [req.auth.session.id])).rowCount) throw new HttpError(403, 'stepup_required');
  }

  // ---- Смена ключа: остальные устройства остаются подключёнными ----
  // У медцентра её начинает рабочее место владельца, когда этого требует сервер. У пациента и врача любое его устройство, когда он отключает
  // другое (cut), подтвердив личность: без этого тот, кто держит в руках открытый телефон, отключил бы самого владельца.
  // Устройство само подписывает им оставшиеся устройства и шифрует его для каждого из них.
  const devicesSql = `SELECT d.id, d.ik, d.cert, ${KEEP} AS keep,
      (SELECT json_build_object('id', p.key_id, 'pub', p.pub, 'sig', p.sig) FROM e2ee_prekeys p WHERE p.device_id = d.id AND p.kind = 'spk' ORDER BY p.created_at DESC, p.key_id DESC LIMIT 1) AS spk
    FROM e2ee_devices d WHERE d.user_id = $1 AND d.revoked_at IS NULL ORDER BY d.created_at`;
  /** Устройства для смены ключа. keep: остаётся ли подключённым; список для клиента и проверка его ответа считаются одинаково. */
  async function myDevices(q, req, cut = null) {
    const rows = (await q.query(devicesSql, [req.auth.user.id])).rows; if (isClinic(req)) return { rows };
    const plan = await cutPlan(q, req.auth.user.id, cut, req.auth.session.id);
    return { plan, rows: rows.map((d) => ({ ...d, keep: !plan.drop.has(d.id) })) };
  }
  app.get('/app/e2ee/rotate', { preHandler: auth(), schema: { querystring: { type: 'object', additionalProperties: false, properties: { cut: uuid } } } }, async (req) => {
    if (!mayRotate(req)) throw new HttpError(403, 'missing_permission');
    const k = (await db.query('SELECT enc_pub FROM e2ee_keys WHERE user_id = $1', [req.auth.user.id])).rows[0];
    return { encPub: k?.enc_pub || null, devices: (await myDevices(db, req, req.query.cut)).rows };
  });
  const signed = { type: 'string', minLength: 40, maxLength: 200, pattern: B64 };
  app.post('/app/e2ee/rotate', {
    preHandler: auth(), bodyLimit: 2 * 1024 * 1024, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } },   // до 50 устройств, у каждого свой ключ с прежними
    schema: { body: { type: 'object', required: ['oldEnc', 'encPub', 'sigPub', 'proof', 'devices', 'drop'], additionalProperties: false, properties: {
      oldEnc: pubKey, encPub: pubKey, sigPub: pubKey, proof: signed, cut: uuid, drop: { type: 'array', maxItems: 50, items: uuid },
      devices: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'object', required: ['id', 'cert', 'spk', 'spkSig', 'box'], additionalProperties: false,
        properties: { id: uuid, cert: signed, spk: { type: 'integer', minimum: 0 }, spkSig: signed, box: { type: 'string', minLength: 40, maxLength: 24000 } } } } } } },
  }, async (req) => {
    if (!mayRotate(req)) throw new HttpError(403, 'missing_permission');
    const me = req.auth.user.id, b = req.body;
    return tx(db, async (q) => {
      if (!isClinic(req)) await spendStepup(q, req);
      const old = (await q.query('SELECT enc_pub, sig_pub FROM e2ee_keys WHERE user_id = $1 FOR UPDATE', [me])).rows[0];
      if (!old || old.enc_pub !== b.oldEnc) throw new HttpError(409, 'key_changed');
      // Список устройств мог измениться, пока владелец готовил ключ: тогда всё повторяется заново.
      await q.query('SELECT 1 FROM e2ee_devices WHERE user_id = $1 AND revoked_at IS NULL FOR UPDATE', [me]);
      const { plan, rows } = await myDevices(q, req, b.cut), now = new Map(rows.map((d) => [d.id, d])), given = [...b.devices.map((d) => d.id), ...b.drop];
      if (new Set(given).size !== given.length || given.length !== now.size || given.some((id) => !now.has(id))
        || b.devices.some((d) => !now.get(d.id).keep || now.get(d.id).spk?.id !== d.spk)) throw new HttpError(409, 'rekey_stale');
      if (!signedByOld(me, old, b)) throw new HttpError(400, 'bad_proof');
      if (!isClinic(req)) {
        if (!plan.drop.size) throw new HttpError(409, 'nothing_to_cut');
        const closed = await closeSessions(q, plan.sessions);
        await audit(q, { req, action: 'app.e2ee_cut', targetType: 'user', targetId: me, after: { devices: plan.drop.size, revokedSessions: closed } });
        await notify(q, app, me, { kind: 'account_e2ee_cut', title: 'Устройство отключено от переписки', body: 'Ключ переписки сменился. Если это были не вы, смените пароль и завершите чужие сеансы в настройках.' });
      }
      await q.query('INSERT INTO e2ee_rotations(user_id, old_enc, old_sig, new_enc, new_sig, proof) VALUES($1,$2,$3,$4,$5,$6)', [me, old.enc_pub, old.sig_pub, b.encPub, b.sigPub, b.proof]);
      // Копия ключа зашифрована прежним кодом восстановления, его мог знать уволенный: нужен новый код. Копия истории остаётся.
      await q.query('UPDATE e2ee_keys SET enc_pub = $2, sig_pub = $3, backup = NULL, rotate_at = NULL, updated_at = now() WHERE user_id = $1', [me, b.encPub, b.sigPub]);
      for (const d of b.devices) {
        await q.query('UPDATE e2ee_devices SET cert = $2 WHERE id = $1', [d.id, d.cert]);
        await q.query(`UPDATE e2ee_prekeys SET sig = $3 WHERE device_id = $1 AND kind = 'spk' AND key_id = $2`, [d.id, d.spk, d.spkSig]);
        await q.query('INSERT INTO e2ee_rekeys(device_id, box) VALUES($1,$2) ON CONFLICT (device_id) DO UPDATE SET box = EXCLUDED.box, created_at = now()', [d.id, d.box]);
      }
      await q.query('UPDATE e2ee_devices SET revoked_at = coalesce(revoked_at, now()), place = NULL WHERE user_id = $1 AND (revoked_at IS NOT NULL OR id = ANY($2))', [me, b.drop]);
      await q.query('DELETE FROM e2ee_prekeys WHERE device_id = ANY($1)', [b.drop]);
      await q.query('DELETE FROM e2ee_rekeys WHERE device_id = ANY($1)', [b.drop]);
      await q.query('DELETE FROM e2ee_links WHERE user_id = $1', [me]);   // начатые подключения получили бы прежний ключ
      return { ok: true };
    });
  });
  // Рабочее место забирает новый ключ, зашифрованный для него, и цепочку подписей: по ней оно проверяет, что ключ сменил не сервер.
  app.get('/app/e2ee/rekey/:id', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => {
    const r = (await db.query('SELECT r.box FROM e2ee_rekeys r JOIN e2ee_devices d ON d.id = r.device_id WHERE d.id = $1 AND d.user_id = $2 AND d.revoked_at IS NULL', [req.params.id, req.auth.user.id])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    return { box: r.box, chain: await chainOf(req.auth.user.id) };
  });

  // Резервная копия ключа, зашифрованная кодом восстановления (на телефоне). Только для текущего ключа.
  app.put('/app/e2ee/backup', {
    preHandler: auth(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['encPub', 'backup'], additionalProperties: false,
      properties: { encPub: pubKey, backup: { type: 'string', minLength: 40, maxLength: 24000 } } } },
  }, async (req) => {
    const r = await db.query('UPDATE e2ee_keys SET backup = $3, updated_at = now() WHERE user_id = $1 AND enc_pub = $2', [req.auth.user.id, req.body.encPub, req.body.backup]);
    if (!r.rowCount) throw new HttpError(409, 'key_changed');
    return { ok: true };
  });
  app.get('/app/e2ee/backup', { preHandler: auth(), config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req) => {
    const r = (await db.query('SELECT backup FROM e2ee_keys WHERE user_id = $1', [req.auth.user.id])).rows[0];
    if (!r || !r.backup) throw new HttpError(404, 'no_backup');
    return { backup: r.backup };
  });

  // Открытые ключи собеседника: только того, с кем есть переписка. Ключа ещё нет — key: null.
  app.get('/app/e2ee/keys/:id', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => {
    const me = req.auth.user.id, peer = req.params.id;
    const ok = peer === me || (await db.query(`SELECT 1 FROM chats WHERE (starter_id = $1 AND pro_id = $2) OR (starter_id = $2 AND pro_id = $1)
      UNION ALL SELECT 1 FROM lab_results WHERE patient_id = $1 AND lab_id = $2 LIMIT 1`, [me, peer])).rowCount;   // от лаборатории есть результат: его подпись проверяют её ключом
    if (!ok) throw new HttpError(404, 'not_found');
    const r = (await db.query('SELECT * FROM e2ee_keys WHERE user_id = $1', [peer])).rows[0];
    const chain = r ? await chainOf(peer) : [];
    return { key: r ? { encPub: r.enc_pub, sigPub: r.sig_pub, updatedAt: r.updated_at } : null, ...(chain.length ? { chain } : {}) };
  });

  // Новое устройство просит ключ у уже подключённого.
  app.post('/app/e2ee/link', {
    preHandler: auth(), config: { rateLimit: { max: 10, timeWindow: '10 minutes' } },
    schema: { body: { type: 'object', required: ['pub'], additionalProperties: false, properties: { pub: pubKey } } },
  }, async (req) => {
    const me = req.auth.user.id;
    await db.query(`DELETE FROM e2ee_links WHERE user_id = $1 AND created_at < now() - ${LINK_TTL}`, [me]);
    const n = (await db.query('SELECT count(*)::int AS n FROM e2ee_links WHERE user_id = $1', [me])).rows[0].n;
    if (n >= 5) throw new HttpError(429, 'too_many_links');
    const r = await db.query('INSERT INTO e2ee_links(user_id, pub, agent) VALUES($1,$2,$3) RETURNING id', [me, req.body.pub, req.auth.member ? `${req.auth.member.full_name}, ${req.auth.device.name}`.slice(0, 200) : device(req.headers['user-agent'])]);
    return { id: r.rows[0].id };
  });
  // Ожидающие запросы (их видит подключённое устройство и спрашивает человека).
  app.get('/app/e2ee/link', { preHandler: auth() }, async (req) => {
    const rows = (await db.query(`SELECT id, pub, agent, created_at FROM e2ee_links WHERE user_id = $1 AND box IS NULL AND created_at > now() - ${LINK_TTL} ORDER BY created_at`, [req.auth.user.id])).rows;
    return rows.map((r) => ({ id: r.id, pub: r.pub, device: r.agent, created_at: r.created_at }));
  });
  // Подключённое устройство отвечает: ключ, зашифрованный временным ключом нового устройства.
  app.post('/app/e2ee/link/:id', {
    preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } },
      body: { type: 'object', required: ['box'], additionalProperties: false, properties: { box: { type: 'string', minLength: 40, maxLength: 24000 }, parts: { type: 'integer', minimum: 0, maximum: 2000 } } } },
  }, async (req) => {
    const r = await db.query(`UPDATE e2ee_links SET box = $3, parts = $4, created_at = now() WHERE id = $1 AND user_id = $2 AND box IS NULL AND created_at > now() - ${LINK_TTL}`, [req.params.id, req.auth.user.id, req.body.box, req.body.parts ?? 0]);
    if (!r.rowCount) throw new HttpError(404, 'not_found');
    return { ok: true };
  });
  // Отклонить запрос.
  app.delete('/app/e2ee/link/:id', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => {
    await db.query('DELETE FROM e2ee_links WHERE id = $1 AND user_id = $2', [req.params.id, req.auth.user.id]);
    return { ok: true };
  });
  // Новое устройство забирает ответ, затем части истории, и удаляет запрос (DELETE) — вместе с ним стираются и части.
  app.get('/app/e2ee/link/:id', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => {
    const r = (await db.query(`SELECT box, parts FROM e2ee_links WHERE id = $1 AND user_id = $2 AND created_at > now() - ${LINK_TTL}`, [req.params.id, req.auth.user.id])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    return { box: r.box || null, parts: r.parts || 0 };
  });
  // Части переписки для нового устройства: подключённое устройство загружает их до ответа (box), новое — скачивает.
  const linkMine = async (id, me) => (await db.query(`SELECT box FROM e2ee_links WHERE id = $1 AND user_id = $2 AND created_at > now() - ${LINK_TTL}`, [id, me])).rows[0];
  app.put('/app/e2ee/link/:id/part/:seq', {
    preHandler: auth(), bodyLimit: 1100 * 1024, config: { rateLimit: { max: 600, timeWindow: '10 minutes' } },
    schema: { params: { type: 'object', properties: { id: uuid, seq: { type: 'integer', minimum: 0, maximum: 1999 } } },
      body: { type: 'object', required: ['blob'], additionalProperties: false, properties: { blob: { type: 'string', minLength: 1, maxLength: 1000000 } } } },
  }, async (req) => {
    const l = await linkMine(req.params.id, req.auth.user.id);
    if (!l || l.box) throw new HttpError(404, 'not_found');
    await db.query('UPDATE e2ee_links SET created_at = now() WHERE id = $1', [req.params.id]);   // большая переписка по медленной связи передаётся дольше 15 минут
    await db.query('INSERT INTO e2ee_transfer(link_id, seq, blob) VALUES($1,$2,$3) ON CONFLICT (link_id, seq) DO UPDATE SET blob = EXCLUDED.blob', [req.params.id, req.params.seq, req.body.blob]);
    return { ok: true };
  });
  app.get('/app/e2ee/link/:id/part/:seq', {
    preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid, seq: { type: 'integer', minimum: 0, maximum: 1999 } } } },
  }, async (req) => {
    if (!(await linkMine(req.params.id, req.auth.user.id))) throw new HttpError(404, 'not_found');
    const r = (await db.query('SELECT blob FROM e2ee_transfer WHERE link_id = $1 AND seq = $2', [req.params.id, req.params.seq])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    return { blob: r.blob };
  });

  /* ---------- Ещё не открытые сообщения ----------
     Сообщение зашифровано только для устройств, подключённых при отправке. Поэтому перед подключением нового устройства и созданием
     кода восстановления это устройство открывает и сохраняет всё, что ему пришло. Отметки «прочитано» и «доставлено» здесь не ставятся. */
  const MY_CHAT = `$1 IN (c.starter_id, c.pro_id) AND NOT (c.kind = 'peer' AND c.declined_at IS NOT NULL AND c.pro_id = $1)`;
  app.get('/app/e2ee/unread', {
    preHandler: auth(), config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
    schema: { querystring: { type: 'object', required: ['device'], additionalProperties: false, properties: { device: uuid, after: { type: 'string', format: 'date-time' } } } },
  }, async (req) => {
    const me = req.auth.user.id, { device: dev, after } = req.query;
    // Две минуты запаса: сообщение, которое записывается прямо сейчас, получило время раньше, чем стало видно.
    // Для начала тот же запас: часы сервера могли отойти назад сразу после подключения устройства.
    const d = (await db.query(`SELECT created_at - interval '2 minutes' AS since, now() - interval '2 minutes' AS now FROM e2ee_devices WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`, [dev, me])).rows[0];
    if (!d) throw new HttpError(404, 'not_found');
    const rows = (await db.query(
      `SELECT m.id, m.created_at FROM chat_messages m JOIN chats c ON c.id = m.chat_id
        WHERE ${MY_CHAT} AND m.created_at >= $2 AND m.enc IS NOT NULL AND strpos(m.enc, $3) > 0 ORDER BY m.created_at, m.id LIMIT ${UNREAD_MAX}`,
      [me, after ? new Date(after) : d.since, dev])).rows;
    return { items: rows.map((r) => ({ id: r.id, at: r.created_at })), more: rows.length === UNREAD_MAX, now: d.now };
  });
  app.post('/app/e2ee/unread', {
    preHandler: auth(), config: { rateLimit: { max: 300, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['ids'], additionalProperties: false, properties: { ids: { type: 'array', minItems: 1, maxItems: 40, items: uuid } } } },
  }, async (req) => {
    const me = req.auth.user.id;
    return (await db.query(
      `SELECT m.id, m.chat_id AS chat, CASE WHEN c.starter_id = $1 THEN c.pro_id ELSE c.starter_id END AS peer, m.enc
         FROM chat_messages m JOIN chats c ON c.id = m.chat_id WHERE ${MY_CHAT} AND m.id = ANY($2::uuid[]) AND m.enc IS NOT NULL ORDER BY m.created_at, m.id`, [me, req.body.ids])).rows;
  });

  /* ---------- Устройства и предварительные ключи (прямая секретность, как в Signal) ----------
     У каждого устройства свой ключ (ik), подписанный ключом аккаунта (cert): собеседник проверяет подпись сам, серверу не верит.
     Сессия с устройством начинается по его предварительным ключам: подписанному (spk) и одноразовому (opk, выдаётся один раз). */
  const sig = { type: 'string', minLength: 40, maxLength: 200, pattern: B64 };
  // Больше 20 нельзя без смены ограничения в базе: конверт сообщения (до 32 000 знаков) содержит ключ для каждого устройства обеих сторон.
  const maxDevices = (role) => (role === 'clinic' ? 20 : 10), MAX_OPK = 200;
  // Чьи устройства можно видеть: свои и собеседника по переписке.
  const canSee = async (me, uid) => uid === me || (await db.query(`SELECT 1 FROM chats WHERE (starter_id = $1 AND pro_id = $2) OR (starter_id = $2 AND pro_id = $1)`, [me, uid])).rowCount > 0;

  app.post('/app/e2ee/devices', {
    preHandler: auth(), config: { rateLimit: { max: 10, timeWindow: '10 minutes' } },
    schema: { body: { type: 'object', required: ['id', 'ik', 'cert'], additionalProperties: false, properties: { id: uuid, ik: pubKey, cert: sig } } },
  }, async (req) => {
    const me = req.auth.user.id, b = req.body;
    if (!(await db.query('SELECT 1 FROM e2ee_keys WHERE user_id = $1', [me])).rowCount) throw new HttpError(409, 'no_account_key');
    const place = await placeOf(req);
    // Сеанс приложения, с которым работает устройство: «Отключить» закроет и его. Новый вход на этом устройстве снимает отметку cut_at.
    const bind = async (q) => {
      if (req.auth.member) return;
      if ((await q.query('INSERT INTO e2ee_device_sessions(device_id, session_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [b.id, req.auth.session.id])).rowCount) await q.query('UPDATE e2ee_devices SET cut_at = NULL WHERE id = $1', [b.id]);
    };
    return tx(db, async (q) => {
      const ex = (await q.query('SELECT user_id, ik, revoked_at FROM e2ee_devices WHERE id = $1', [b.id])).rows[0];
      if (ex) { if (ex.user_id !== me || ex.ik !== b.ik || ex.revoked_at) throw new HttpError(409, 'device_conflict');
        // Рабочее место сотрудников важнее: общий вход в том же браузере его не перебивает.
        await q.query(`UPDATE e2ee_devices SET place = $2 WHERE id = $1 AND (place IS NULL OR $2 <> 'app')`, [b.id, place]);
        await bind(q);
        return { ok: true, same: true };
      }
      // Места уволенных сотрудников в счёт не идут: сообщения для них уже не шифруются, а при смене ключа они отключатся.
      await q.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['e2ee-dev:' + me]);
      const n = (await q.query(`SELECT count(*)::int AS n FROM e2ee_devices d WHERE d.user_id = $1 AND d.revoked_at IS NULL AND ${SEEN}`, [me])).rows[0].n;
      const max = maxDevices(req.auth.user.role);
      if (n >= max) throw new HttpError(409, 'too_many_devices', { max });
      await q.query('INSERT INTO e2ee_devices(id, user_id, ik, cert, name, place) VALUES($1,$2,$3,$4,$5,$6)', [b.id, me, b.ik, b.cert, device(req.headers['user-agent']), place]);
      await bind(q);
      return { ok: true };
    });
  });

  // Устройства пользователя (свои или собеседника) с подписанным предварительным ключом. Для своих — сколько осталось одноразовых.
  app.get('/app/e2ee/devices/:uid', { preHandler: auth(), schema: { params: { type: 'object', properties: { uid: uuid } } } }, async (req) => {
    const me = req.auth.user.id, uid = req.params.uid;
    if (!(await canSee(me, uid))) throw new HttpError(404, 'not_found');
    const place = uid === me ? await placeOf(req) : null;
    const rows = (await db.query(`SELECT d.id, d.ik, d.cert, d.name, d.created_at, d.last_seen_at, d.place, EXISTS (SELECT 1 FROM e2ee_device_sessions x WHERE x.device_id = d.id AND x.session_id = $2) AS bound,
        (SELECT json_build_object('id', p.key_id, 'pub', p.pub, 'sig', p.sig) FROM e2ee_prekeys p WHERE p.device_id = d.id AND p.kind = 'spk' ORDER BY p.created_at DESC, p.key_id DESC LIMIT 1) AS spk,
        (SELECT count(*)::int FROM e2ee_prekeys p WHERE p.device_id = d.id AND p.kind = 'opk') AS opks
      FROM e2ee_devices d WHERE d.user_id = $1 AND d.revoked_at IS NULL AND ${SEEN} ORDER BY d.created_at`, [uid, req.auth.session.id])).rows;
    return rows.filter((r) => r.spk).map((r) => ({ id: r.id, ik: r.ik, cert: r.cert, spk: r.spk,
      ...(uid === me ? { name: r.name, created_at: r.created_at, last_seen_at: r.last_seen_at, opks: r.opks,
        ...(!r.place || (place !== 'app' && r.place !== place) || (!req.auth.member && !r.bound) ? { mark: true } : {}) } : {}) }));
  });

  // Пополнить предварительные ключи своего устройства (и отметить, что оно на связи).
  app.put('/app/e2ee/devices/:id/prekeys', {
    preHandler: auth(), config: { rateLimit: { max: 30, timeWindow: '10 minutes' } },
    schema: { params: { type: 'object', properties: { id: uuid } },
      body: { type: 'object', additionalProperties: false, properties: {
        spk: { type: 'object', required: ['id', 'pub', 'sig'], additionalProperties: false, properties: { id: { type: 'integer', minimum: 0 }, pub: pubKey, sig } },
        opks: { type: 'array', maxItems: 100, items: { type: 'object', required: ['id', 'pub'], additionalProperties: false, properties: { id: { type: 'integer', minimum: 0 }, pub: pubKey } } } } } },
  }, async (req) => {
    const me = req.auth.user.id, b = req.body;
    return tx(db, async (q) => {
      const d = (await q.query('SELECT 1 FROM e2ee_devices WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL FOR UPDATE', [req.params.id, me])).rows[0];
      if (!d) throw new HttpError(404, 'not_found');
      await q.query('UPDATE e2ee_devices SET last_seen_at = now() WHERE id = $1', [req.params.id]);
      if (b.spk) {
        await q.query(`INSERT INTO e2ee_prekeys(device_id, kind, key_id, pub, sig) VALUES($1,'spk',$2,$3,$4) ON CONFLICT DO NOTHING`, [req.params.id, b.spk.id, b.spk.pub, b.spk.sig]);
        // старые подписанные ключи хранятся 30 дней: на них ещё могут прийти первые сообщения
        await q.query(`DELETE FROM e2ee_prekeys WHERE device_id = $1 AND kind = 'spk' AND key_id <> $2 AND created_at < now() - interval '30 days'`, [req.params.id, b.spk.id]);
      }
      if (b.opks && b.opks.length) {
        const n = (await q.query(`SELECT count(*)::int AS n FROM e2ee_prekeys WHERE device_id = $1 AND kind = 'opk'`, [req.params.id])).rows[0].n;
        if (n + b.opks.length > MAX_OPK) throw new HttpError(409, 'too_many_prekeys');
        await q.query(`INSERT INTO e2ee_prekeys(device_id, kind, key_id, pub) SELECT $1, 'opk', x.id, x.pub FROM jsonb_to_recordset($2::jsonb) AS x(id int, pub text) ON CONFLICT DO NOTHING`,
          [req.params.id, JSON.stringify(b.opks)]);
      }
      return { ok: true };
    });
  });

  // Взять комплект для начала сессии с устройством: одноразовый ключ выдаётся ровно одному запросу (SKIP LOCKED).
  app.post('/app/e2ee/devices/:id/claim', {
    preHandler: auth(), config: { rateLimit: { max: 120, timeWindow: '10 minutes' } },
    schema: { params: { type: 'object', properties: { id: uuid } } },
  }, async (req) => {
    const me = req.auth.user.id;
    const d = (await db.query('SELECT id, user_id, ik, cert FROM e2ee_devices WHERE id = $1 AND revoked_at IS NULL', [req.params.id])).rows[0];
    if (!d || !(await canSee(me, d.user_id))) throw new HttpError(404, 'not_found');
    return tx(db, async (q) => {
      const spk = (await q.query(`SELECT key_id AS id, pub, sig FROM e2ee_prekeys WHERE device_id = $1 AND kind = 'spk' ORDER BY created_at DESC, key_id DESC LIMIT 1`, [d.id])).rows[0];
      if (!spk) throw new HttpError(404, 'not_found');
      const opk = (await q.query(`DELETE FROM e2ee_prekeys WHERE (device_id, kind, key_id) IN (
          SELECT device_id, kind, key_id FROM e2ee_prekeys WHERE device_id = $1 AND kind = 'opk' ORDER BY key_id LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING key_id AS id, pub`, [d.id])).rows[0] || null;
      return { id: d.id, user: d.user_id, ik: d.ik, cert: d.cert, spk, opk };
    });
  });

  // Медцентр отключает рабочее место: ему больше не шифруют новые сообщения, а ключ сменит место владельца (rotate_at).
  // Пациент и врач отключают устройство вместе со сменой ключа одним запросом: POST /app/e2ee/rotate с полем cut.
  app.delete('/app/e2ee/devices/:id', { preHandler: auth(), schema: { params: { type: 'object', properties: { id: uuid } } } }, async (req) => {
    if (!isClinic(req)) throw new HttpError(409, 'use_rotate');
    const me = req.auth.user.id, id = req.params.id;
    return tx(db, async (q) => {
      const plan = await cutPlan(q, me, id, req.auth.session.id);
      const r = await q.query('UPDATE e2ee_devices SET revoked_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL RETURNING place', [id, me]);
      if (!r.rowCount) throw new HttpError(404, 'not_found');
      if (r.rows[0].place === 'app') {
        await closeSessions(q, plan.sessions);
        await q.query(`UPDATE e2ee_devices SET revoked_at = now() WHERE id = ANY($1) AND place = 'app' AND revoked_at IS NULL`, [[...plan.drop]]);
      }
      await q.query('DELETE FROM e2ee_prekeys p USING e2ee_devices d WHERE d.id = p.device_id AND d.user_id = $1 AND d.revoked_at IS NOT NULL', [me]);
      await q.query('UPDATE e2ee_keys SET rotate_at = now() WHERE user_id = $1', [me]);
      return { ok: true };
    });
  });

  /* ---------- Резервная копия истории (по желанию) ---------- */
  app.put('/app/e2ee/history', {
    preHandler: auth(), bodyLimit: 4 * 1024 * 1024, config: { rateLimit: { max: 120, timeWindow: '10 minutes' } },
    schema: { body: { type: 'object', required: ['items'], additionalProperties: false, properties: {
      items: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'object', required: ['m', 'b'], additionalProperties: false, properties: { m: uuid, b: { type: 'string', minLength: 20, maxLength: 40000 } } } } } } },
  }, async (req) => {
    const me = req.auth.user.id;
    if (!(await db.query('SELECT 1 FROM e2ee_keys WHERE user_id = $1 AND backup IS NOT NULL', [me])).rowCount) throw new HttpError(409, 'no_backup');
    const r = await db.query(`INSERT INTO e2ee_history(user_id, message_id, blob)
        SELECT DISTINCT ON (m.id) $1::uuid, m.id, x.b FROM jsonb_to_recordset($2::jsonb) AS x(m uuid, b text)
          JOIN chat_messages m ON m.id = x.m JOIN chats c ON c.id = m.chat_id AND $1 IN (c.starter_id, c.pro_id)
      ON CONFLICT (user_id, message_id) DO UPDATE SET blob = EXCLUDED.blob`, [me, JSON.stringify(req.body.items)]);
    return { saved: r.rowCount };
  });
  app.get('/app/e2ee/history', {
    preHandler: auth(), config: { rateLimit: { max: 120, timeWindow: '10 minutes' } },
    schema: { querystring: { type: 'object', required: ['chat'], properties: { chat: uuid } } },
  }, async (req) => {
    const me = req.auth.user.id;
    const rows = (await db.query(`SELECT h.message_id AS m, h.blob AS b FROM e2ee_history h JOIN chat_messages m ON m.id = h.message_id
      JOIN chats c ON c.id = m.chat_id WHERE h.user_id = $1 AND m.chat_id = $2 AND $1 IN (c.starter_id, c.pro_id) ORDER BY m.created_at DESC LIMIT 2000`, [me, req.query.chat])).rows;
    return rows;
  });
}
