import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { audit, tx, HttpError } from './lib.js';
import { requireConfirm } from './guards.js';

const batch = 'HK-20261228-776';
const digest = '957bb0ead67afef1b37cf16f5055ee6112143a7141228134b15566409d680289';
const panel = '/api/panel/demo776';
const directory = '/api/app/demo776';

// Города везде латиницей (решение владельца от 28.12.2026). В наборе они по-русски, и в базе у группы, созданной раньше, тоже,
// поэтому приводим при создании и при каждой выдаче. Сам файл набора не меняем: он сверяется с digest.
const CITY = { 'Москва': 'Moscow', 'Санкт-Петербург': 'Saint Petersburg', 'Казань': 'Kazan', 'Краснодар': 'Krasnodar', 'Сочи': 'Sochi', 'Ростов-на-Дону': 'Rostov on Don', 'Екатеринбург': 'Yekaterinburg', 'Новосибирск': 'Novosibirsk' };
const RU = Object.fromEntries(Object.entries(CITY).map(([ru, en]) => [en, ru]));
const SPEC = { 'Оториноларинголог': 'Отоларинголог (ЛОР)' };   // так специальность называется на платформе
const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
/** «Пн-Пт 08:30-19:30, Сб 09:00-15:00» по строкам: дни перечислены, время «с … до …», приложение так переводит их само. */
const hoursOf = (s) => (s || '').split(', ').filter(Boolean).map((x) => {
  const [, d, from, to] = /^(\S+) (\d\d:\d\d)-(\d\d:\d\d)$/.exec(x) || []; if (!d) return x;
  const [a, b] = d === 'Ежедневно' ? ['Пн', 'Вс'] : d.split('-');
  return `${DAYS.slice(DAYS.indexOf(a), DAYS.indexOf(b || a) + 1).join(', ')}, с ${from} до ${to}`;
});
/** Как профиль видят люди. cityWords: прежнее написание города, по нему тоже ищут. */
const view = (p) => { const city = CITY[p.city] || p.city; return { ...p, city, cityWords: RU[city] || '', specialty: SPEC[p.specialty] || p.specialty, bio: (p.bio || '').replace(/ - /g, ': '), hours: hoursOf(p.hours) }; };

async function fixture() {
  const bytes = await readFile(new URL('./demo776.json', import.meta.url));
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error('Invalid demo fixture');
  return JSON.parse(bytes);
}

export default async function demo776(app) {
  const db = app.db;
  app.addHook('onRequest', async (_, reply) => { reply.header('Cache-Control', 'private, no-store'); });

  app.get(panel, { preHandler: app.panel({ owner: true }) }, async () => {
    const { rows } = await db.query(`SELECT g.visible,g.revision,p.id,p.role,p.name,p.city,p.specialty,p.clinic,
      c.name AS workplace,p.years,p.hours,p.bio
      FROM hk_demo_group g JOIN hk_demo_profiles p USING(batch)
      LEFT JOIN hk_demo_profiles c ON c.id=p.clinic WHERE g.batch=$1 ORDER BY p.role,p.name`, [batch]);
    return { batch, visible: rows[0]?.visible ?? false, revision: rows[0]?.revision ?? null,
      profiles: rows.map(({ visible, revision, ...p }) => view(p)) };
  });

  app.get(panel + '/:id/avatar', { preHandler: app.panel({ owner: true }),
    schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } }
  }, async (req, reply) => {
    const p = (await db.query('SELECT img FROM hk_demo_profiles WHERE batch=$1 AND id=$2', [batch, req.params.id])).rows[0];
    if (!p) throw new HttpError(404, 'not_found');
    return reply.type('image/jpeg').send(Buffer.from(p.img, 'base64'));
  });

  app.post(panel, { preHandler: app.panel({ owner: true, stepup: true, noCooldown: true }),
    schema: { body: { type: 'object', required: ['action','revision','batch','reason','confirm'], additionalProperties: false,
      properties: { action: { enum: ['create','show','hide','remove'] }, batch: { const: batch },
        revision: { anyOf: [{ type: 'string', format: 'uuid' }, { type: 'null' }] },
        confirm: { const: true }, reason: { type: 'string', maxLength: 1000 } } } }
  }, async (req) => {
    const reason = requireConfirm(req.body);
    const { action, revision } = req.body;
    return tx(db, async q => {
      // Same transaction lock as healkap-ctl demo-create and demo-delete.
      await q.query("SELECT pg_advisory_xact_lock(hashtext('healkap-demo'))");
      if ((action === 'create' || action === 'show') && (await q.query('SELECT 1 FROM users WHERE demo LIMIT 1')).rows.length)
        throw new HttpError(409, 'demo_cli_exists');
      const before = (await q.query('SELECT visible,revision FROM hk_demo_group WHERE batch=$1 FOR UPDATE', [batch])).rows[0];
      if ((before?.revision ?? null) !== revision || (!!before === (action === 'create'))) throw new HttpError(409, 'demo_changed');
      if (action === 'create') {
        const data = (await fixture()).map((p) => ({ ...p, city: CITY[p.city] || p.city }));
        await q.query('INSERT INTO hk_demo_group(batch) VALUES($1)', [batch]);
        const inserted = await q.query(`INSERT INTO hk_demo_profiles(batch,id,role,name,city,specialty,bio,hours,years,clinic,img)
          SELECT $1,d.* FROM jsonb_to_recordset($2::jsonb) d(id uuid,role text,name text,city text,specialty text,
          bio text,hours text,years int,clinic uuid,img text)`, [batch, JSON.stringify(data)]);
        if (inserted.rowCount !== 776) throw new Error('Incomplete demo group');
      } else if (action === 'remove') {
        // Only this fixture can enter this table. Fail closed if its UUID set ever changes.
        const ids = new Set((await fixture()).map(x => x.id));
        const actual = (await q.query('SELECT id FROM hk_demo_profiles WHERE batch=$1 FOR UPDATE', [batch])).rows;
        if (actual.length !== ids.size || actual.some(x => !ids.has(x.id))) throw new HttpError(409, 'demo_changed');
        await q.query('DELETE FROM hk_demo_group WHERE batch=$1', [batch]);
      } else {
        await q.query('UPDATE hk_demo_group SET visible=$2,revision=gen_random_uuid() WHERE batch=$1', [batch, action === 'show']);
      }
      await audit(q, { req, action: 'demo.' + action, targetType: 'demo', targetId: batch, before,
        after: { count: action === 'remove' ? 0 : 776, visible: action === 'show' }, reason });
      return { ok: true };
    });
  });

  // No patient endpoint, no real account IDs or actions. Photos go one by one, as the list is scrolled.
  app.get(directory, { preHandler: app.appAuth() }, async req => {
    const group = (await db.query('SELECT revision FROM hk_demo_group WHERE batch=$1 AND visible', [batch])).rows[0];
    if (!group) return { revision: null, profiles: [] };
    if (req.query.revision === group.revision) return { revision: group.revision };
    const { rows } = await db.query(`SELECT p.id,p.role,p.name,p.city,p.specialty,p.bio,p.hours,p.years,p.clinic
      FROM hk_demo_profiles p JOIN hk_demo_group g USING(batch)
      WHERE g.batch=$1 AND g.visible AND g.revision=$2 AND p.role IN ('doctor','clinic') ORDER BY p.name`, [batch, group.revision]);
    return { revision: rows.length ? group.revision : null, profiles: rows.map(view) };
  });

  // Фото отдельно от списка: весь список с фото весил почти мегабайт. Картинка в наборе не меняется, телефон хранит её сутки.
  app.get(directory + '/:id/avatar', { preHandler: app.appAuth(), config: { rateLimit: { max: 600, timeWindow: '1 minute' } },
    schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } }
  }, async (req, reply) => {
    const p = (await db.query(`SELECT p.img FROM hk_demo_profiles p JOIN hk_demo_group g USING(batch)
      WHERE g.batch=$1 AND g.visible AND p.id=$2 AND p.role IN ('doctor','clinic')`, [batch, req.params.id])).rows[0];
    if (!p) throw new HttpError(404, 'not_found');
    return reply.header('Cache-Control', 'private, max-age=86400').type('image/jpeg').send(Buffer.from(p.img, 'base64'));
  });
}
