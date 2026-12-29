// Кабинет медцентра без Passkey: вход по коду из приложения на подключённом компьютере, переход на Passkey, отключение кода.
// Подключается из routes/clinic.js, общие части (cookie, вызов WebAuthn, открытие сеанса) приходят оттуда.
import { sha256 } from '../crypto.js';
import { tx, HttpError } from '../lib.js';
import { DEVICE_COOKIE, OPEN_STATUS, clinicAudit } from '../clinic.js';
import { ENTRY } from '../clinic-posts.js';
import { CODE, newCode, useCode, waysOf } from '../clinic-code.js';

// Кто может войти по коду на этом компьютере: подключённое место, действующий сотрудник, код настроен.
const PEOPLE = `SELECT m.*, d.id AS device_id, d.name AS device_name, d.ip AS device_ip FROM clinic_devices d JOIN clinic_members m ON m.id = d.member_id JOIN clinic_codes k ON k.member_id = m.id JOIN clinics c ON c.user_id = m.clinic_id JOIN users u ON u.id = c.user_id
  WHERE d.token_hash = $1 AND d.status = 'active' AND m.status = 'active' AND ${ENTRY} AND c.status = ANY($2) AND u.status = 'active' AND NOT u.demo`;

export default function clinicCode(app, { open, critical, uuid, obj, signIn, readTicket, clinicNumber, regOptions, newKey, saveChallenge, takeChallenge }) {
  const { db, cfg } = app;
  const people = async (req) => (req.cookies?.[DEVICE_COOKIE] ? (await db.query(`${PEOPLE} ORDER BY d.last_seen_at DESC`, [sha256(req.cookies[DEVICE_COOKIE]), OPEN_STATUS])).rows : []);

  // Подключение по ключу: человек выбрал приложение вместо Passkey.
  app.post('/activate/code', { ...open, schema: { body: obj({ ticket: { type: 'string', maxLength: 100 } }, ['ticket']) } }, async (req) => {
    const t = await readTicket(req.body.ticket, true);
    const m = (await db.query('SELECT c.number FROM clinic_members m JOIN clinics c ON c.user_id = m.clinic_id WHERE m.id = $1', [t.member_id])).rows[0];
    const { sealed, ...out } = await newCode(cfg, clinicNumber(m.number));   // в приложении видно «HealKap» и номер медцентра: с длинным именем картинка стала бы слишком мелкой
    await db.query('UPDATE clinic_tickets SET code_secret = $2 WHERE token_hash = $1', [t.token_hash, sealed]);
    return out;
  });

  app.post('/code/people', open, async (req) => (await people(req)).map((m) => ({ id: m.id, name: m.full_name })));
  app.post('/code/login', { ...open, schema: { body: obj({ member: uuid, code: CODE }, ['member', 'code']) } }, async (req, reply) => {
    const m = (await people(req)).find((x) => x.id === req.body.member);
    if (!m) throw new HttpError(401, 'code_no_device');
    const d = { id: m.device_id, name: m.device_name, ip: m.device_ip };
    await useCode(app, req, m, req.body.code, 'login', d);
    await signIn(req, reply, m, d);
    return { ok: true };
  });

  // Свой Passkey можно добавить позже, на любом своём компьютере. Прежний способ остаётся, пока человек сам его не отключит.
  app.post('/passkey/options', critical(), async (req) => {
    const m = req.auth.member, options = await regOptions(m.id, m.full_name, req.auth.user.display_name);
    return { options, challengeId: await saveChallenge('clinic-add', options.challenge, req.auth.session.id) };
  });
  app.post('/passkey', critical({ schema: { body: obj({ challengeId: uuid, response: { type: 'object' } }, ['challengeId', 'response']) } }), async (req) => {
    const m = req.auth.member, cred = await newKey(req.body.response, await takeChallenge(req.body.challengeId, 'clinic-add', req.auth.session.id));
    await tx(db, async (q) => { await cred.save(q, m.id); await clinicAudit(q, { req, action: 'member.passkey' }); });
    return waysOf(db, m.id);
  });
  app.post('/code/off', critical(), (req) => tx(db, async (q) => {
    const id = req.auth.member.id;
    await q.query('SELECT 1 FROM clinic_members WHERE id = $1 FOR UPDATE', [id]);
    if (!(await waysOf(q, id)).passkey) throw new HttpError(409, 'passkey_first');   // иначе человек остался бы без входа
    if ((await q.query('DELETE FROM clinic_codes WHERE member_id = $1', [id])).rowCount) await clinicAudit(q, { req, action: 'member.code_off' });
    return waysOf(q, id);
  }));
}
