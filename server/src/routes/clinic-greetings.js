// Кабинет медцентра: поздравления пациентов и их история. Отправляют владелец и администратор, всегда от имени медцентра.
// Что и кому можно отправить, решает greetings.js; числа и имена показываем так, чтобы по ним нельзя было узнать об одном человеке. Сами по себе поздравления не уходят, только по кнопке.
import { tx, HttpError } from '../lib.js';
import { clinicAudit, patientScope } from '../clinic.js';
import { lockAppts, secret } from '../clinic-book.js';
import { OCCASIONS, PEOPLE, isOpen, messageOf, roughly, verdict, yearOf } from '../greetings.js';
import { localize } from '../lang.js';
import { notifyMany } from '../notify.js';
import { SHARED } from '../clinic-consent.js';
import { localDay } from '../zone.js';

const uuid = { type: 'string', format: 'uuid' };
const obj = (properties, required = []) => ({ type: 'object', additionalProperties: false, required, properties });
const lang = { enum: ['ru', 'en', 'hy'] };
const PAGE = 50;

export default async function (app) {
  const { db, cfg } = app, box = secret(cfg), cid = (req) => req.auth.member.clinic_id;
  const staff = (extra = {}) => ({ ...extra, preHandler: [app.appAuth(), async (req) => { if (!req.auth.member) throw new HttpError(403, 'staff_only'); }] });
  const own = (p) => Object.fromEntries(['birth', 'sex', 'city'].map((f) => [f, box.open(p[f + '_enc'], `clinic_patient|${p.id}|${f}`) || '']));
  const clinicOf = async (q, req) => {
    const c = (await q.query('SELECT c.timezone, hk_pub_name(u.display_name, u.role) AS name FROM clinics c JOIN users u ON u.id = c.user_id WHERE c.user_id = $1', [cid(req)])).rows[0];
    return { name: c.name, day: localDay(new Date(), c.timezone) };
  };
  const people = async (q, req, day) => { const s = patientScope(req, 3); return (await q.query(`${PEOPLE} AND ${s.sql}`, [cid(req), day, ...s.args])).rows.map((p) => [p, own(p)]); };
  const texts = (g, code) => { const t = localize(g, code); return { title: t.title, text: t.body }; };
  const LIST = `SELECT g.id, g.occasion, g.title, g.body, g.member_name AS by, g.sent, g.created_at AS at FROM clinic_greetings g WHERE g.clinic_id = $1`;

  // Поводы: текст, как его увидит пациент, и сколько человек получат его сегодня.
  app.get('/greetings', staff({ schema: { querystring: obj({ lang, before: { type: 'string', format: 'date-time' } }) } }), async (req) => {
    const code = req.query.lang || 'ru', { name, day } = await clinicOf(db, req), before = req.query.before || null;
    const history = (await db.query(`${LIST} AND ($2::timestamptz IS NULL OR g.created_at < $2) ORDER BY g.created_at DESC LIMIT ${PAGE + 1}`, [cid(req), before])).rows;
    const all = before ? [] : await people(db, req, day);
    return { day, more: history.length > PAGE,
      occasions: before ? [] : Object.entries(OCCASIONS).map(([key, o]) => {
        let to = 0, rest = 0;
        if (isOpen(key, day)) for (const [p, x] of all) { const v = verdict(p, key, day, x); if (v === 'to') to++; else if (v) rest++; }
        return { key, open: isOpen(key, day), from: o.from, till: o.till, ...texts(messageOf(key, name), code), to: roughly(to), rest: roughly(rest) };
      }),
      history: history.slice(0, PAGE).map((g) => ({ id: g.id, at: g.at, by: g.by, sent: roughly(g.sent), ...texts({ ...g, kind: messageOf('birthday', '').kind }, code) })) };
  });

  // Кому ушло: только имена тех, кто разрешил медцентру видеть данные своего аккаунта. Кого в списке нет и почему, не говорим.
  app.get('/greetings/:id', staff({ schema: { params: obj({ id: uuid }) } }), async (req) => {
    if (!(await db.query('SELECT 1 FROM clinic_greetings WHERE clinic_id = $1 AND id = $2', [cid(req), req.params.id])).rowCount) throw new HttpError(404, 'not_found');
    if (!req.auth.member.permissions.includes('patients')) return { people: [] };
    const s = patientScope(req, 3);
    return { people: (await db.query(`SELECT p.id, p.number::int AS number, p.name FROM clinic_greeting_people x JOIN clinic_patients p ON p.id = x.patient_id JOIN users u ON u.id = p.user_id AND u.status = 'active'
      WHERE p.clinic_id = $1 AND x.greeting_id = $2 AND ${SHARED('p.clinic_id')} AND ${s.sql} ORDER BY lower(p.name), p.number`, [cid(req), req.params.id, ...s.args])).rows };
  });

  app.post('/greetings', staff({ schema: { body: obj({ occasion: { enum: Object.keys(OCCASIONS) }, patientId: uuid }, ['occasion']) } }), (req) => tx(db, async (q) => {
    const { occasion, patientId } = req.body;
    await lockAppts(q, [cid(req)], []);   // двойное нажатие и второй сотрудник ждут здесь и уже видят отправленное
    const { name, day } = await clinicOf(q, req);
    if (!isOpen(occasion, day)) throw new HttpError(409, 'greet_closed');
    const to = (await people(q, req, day)).filter(([p, x]) => verdict(p, occasion, day, x) === 'to' && (!patientId || (p.id === patientId && p.shared))).map(([p]) => p);   // одного поздравляют из карточки: только того, кто разрешил показывать данные аккаунта
    if (!to.length) throw new HttpError(409, patientId ? 'greet_not_now' : 'greet_nobody');
    const m = messageOf(occasion, name), year = yearOf(occasion, day);
    const id = (await q.query(`INSERT INTO clinic_greetings(clinic_id, occasion, year, day, title, body, member_id, member_name, sent) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [cid(req), occasion, year, day, m.title, m.body, req.auth.member.id, req.auth.member.full_name, to.length])).rows[0].id;
    await q.query('INSERT INTO clinic_greeting_people(greeting_id, patient_id, occasion, year, day) SELECT $1, x, $2, $3, $4 FROM unnest($5::uuid[]) x', [id, occasion, year, day, to.map((p) => p.id)]);
    // На экране телефона ни медцентра, ни повода: их видно только в самом приложении.
    await notifyMany(q, app, to.map((p) => p.user_id), { ...m, actor: cid(req), who: name, push: 'Вас поздравляют в HealKap' });
    await clinicAudit(q, { req, action: 'greet.send', target: id, after: { greeting: occasion } });
    return { id };
  }));
}
