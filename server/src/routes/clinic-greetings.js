// Кабинет медцентра: поздравления пациентов и их история. Отправляют владелец и администратор, всегда от имени медцентра.
// Что и кому можно отправить, решает greetings.js. Сами по себе поздравления не уходят, только по кнопке.
import { tx, HttpError } from '../lib.js';
import { clinicAudit, patientScope } from '../clinic.js';
import { lockAppts, secret } from '../clinic-book.js';
import { OCCASIONS, PEOPLE, isOpen, messageOf, namedFor, verdict, yearOf } from '../greetings.js';
import { localize } from '../lang.js';
import { notifyMany } from '../notify.js';
import { ACCOUNT, personOf } from '../patient-filter.js';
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
  const LIST = `SELECT g.id, g.occasion, g.title, g.body, g.member_name AS by, g.sent, g.created_at AS at, to_char(g.day, 'YYYY-MM-DD') AS day FROM clinic_greetings g WHERE g.clinic_id = $1`;

  // Поводы: текст, как его увидит пациент, и сколько человек получат его сегодня.
  app.get('/greetings', staff({ schema: { querystring: obj({ lang, before: { type: 'string', format: 'date-time' } }) } }), async (req) => {
    const code = req.query.lang || 'ru', { name, day } = await clinicOf(db, req), before = req.query.before || null;
    const history = (await db.query(`${LIST} AND ($2::timestamptz IS NULL OR g.created_at < $2) ORDER BY g.created_at DESC LIMIT ${PAGE + 1}`, [cid(req), before])).rows;
    const all = before ? [] : await people(db, req, day);
    return { day, more: history.length > PAGE,
      occasions: before ? [] : Object.entries(OCCASIONS).map(([key, o]) => {
        const count = {};
        if (isOpen(key, day)) for (const [p, x] of all) { const v = verdict(p, key, day, x); if (v) count[v] = (count[v] || 0) + 1; }
        return { key, open: isOpen(key, day), from: o.from, till: o.till, ...texts(messageOf(key, name), code), count };
      }),
      history: history.slice(0, PAGE).map((g) => ({ id: g.id, at: g.at, by: g.by, sent: g.sent, ...texts({ ...g, kind: messageOf('birthday', '').kind }, code) })) };
  });

  // Кому ушло. Имена видны тем, кому открыты пациенты, и только если они не выдают того, что пациент не разрешал показывать.
  app.get('/greetings/:id', staff({ schema: { params: obj({ id: uuid }) } }), async (req) => {
    const g = (await db.query(`${LIST} AND g.id = $2`, [cid(req), req.params.id])).rows[0];
    if (!g) throw new HttpError(404, 'not_found');
    if (!req.auth.member.permissions.includes('patients')) return { people: [], hidden: g.sent };
    const s = patientScope(req, 3);
    const list = (await db.query(`SELECT p.id, p.number, p.name, p.birth_enc, p.sex_enc, p.city_enc, ${ACCOUNT} FROM clinic_greeting_people x JOIN clinic_patients p ON p.id = x.patient_id
      LEFT JOIN users u ON u.id = p.user_id AND u.status = 'active' WHERE p.clinic_id = $1 AND x.greeting_id = $2 AND ${s.sql} ORDER BY lower(p.name), p.number`, [cid(req), g.id, ...s.args])).rows
      .filter((p) => namedFor(g.occasion, personOf(own(p), p.account_data), g.day));
    return { people: list.map((p) => ({ id: p.id, number: Number(p.number), name: p.name })), hidden: g.sent - list.length };
  });

  app.post('/greetings', staff({ schema: { body: obj({ occasion: { enum: Object.keys(OCCASIONS) } }, ['occasion']) } }), (req) => tx(db, async (q) => {
    const { occasion } = req.body;
    await lockAppts(q, [cid(req)], []);   // двойное нажатие и второй сотрудник ждут здесь и уже видят отправленное
    const { name, day } = await clinicOf(q, req);
    if (!isOpen(occasion, day)) throw new HttpError(409, 'greet_closed');
    const to = (await people(q, req, day)).filter(([p, x]) => verdict(p, occasion, day, x) === 'to').map(([p]) => p);
    if (!to.length) throw new HttpError(409, 'greet_nobody');
    const m = messageOf(occasion, name), year = yearOf(occasion, day);
    const id = (await q.query(`INSERT INTO clinic_greetings(clinic_id, occasion, year, day, title, body, member_id, member_name, sent) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [cid(req), occasion, year, day, m.title, m.body, req.auth.member.id, req.auth.member.full_name, to.length])).rows[0].id;
    await q.query('INSERT INTO clinic_greeting_people(greeting_id, patient_id, occasion, year, day) SELECT $1, x, $2, $3, $4 FROM unnest($5::uuid[]) x', [id, occasion, year, day, to.map((p) => p.id)]);
    // На экране телефона ни медцентра, ни повода: их видно только в самом приложении.
    await notifyMany(q, app, to.map((p) => p.user_id), { ...m, actor: cid(req), who: name, push: 'Вас поздравляют в HealKap' });
    await clinicAudit(q, { req, action: 'greet.send', target: id, after: { greeting: occasion, count: to.length } });
    return { id, sent: to.length };
  }));
}
