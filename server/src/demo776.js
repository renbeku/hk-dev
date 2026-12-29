import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { audit, tx, HttpError } from './lib.js';
import { requireConfirm } from './guards.js';
import { dowOf, localDay, localTime } from './zone.js';
import { BATCH as batch, addContent, contentState, demoAuthors, demoViews, dropContent } from './demo-content.js';

const digest = '957bb0ead67afef1b37cf16f5055ee6112143a7141228134b15566409d680289';
const panel = '/api/panel/demo776';
const directory = '/api/app/demo776';

async function fixture() {
  const bytes = await readFile(new URL('./demo776.json', import.meta.url));
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error('Invalid demo fixture');
  return JSON.parse(bytes);
}

const CITY = { Краснодар: 'Krasnodar', Новосибирск: 'Novosibirsk', Сочи: 'Sochi', 'Ростов-на-Дону': 'Rostov on Don', Екатеринбург: 'Yekaterinburg',
  Москва: 'Moscow', Казань: 'Kazan', 'Санкт-Петербург': 'Saint Petersburg' };
// Тексты набора приводятся к правилам интерфейса: без тире и дефисов, город латиницей.
const text = (s) => String(s ?? '').replace(/ - /g, ': ').replace(/врач узи/g, 'врач УЗИ').replace(/оториноларинголог/g, 'отоларинголог (ЛОР)');
const SPEC = { 'Оториноларинголог': 'Отоларинголог (ЛОР)' };   // так специальность называется на платформе
const DAYS = { 'Пн-Пт': 'Пн, Вт, Ср, Чт, Пт,', 'Пн-Сб': 'Пн, Вт, Ср, Чт, Пт, Сб,', 'Сб': 'Сб,', 'Вс': 'Вс,', 'Ежедневно': 'Ежедневно,' };   // дни и время через запятую: словарь переводит их по частям
const hours = (s) => String(s ?? '').replace(/(^|, )(Пн-Пт|Пн-Сб|Сб|Вс|Ежедневно)(?= )/g, (_, sep, d) => (sep ? ' · ' : '') + DAYS[d]).replace(/0?(\d{1,2}:\d\d)-0?(\d{1,2}:\d\d)/g, 'с $1 до $2');
const about = (p) => (p.role === 'clinic' ? text(p.bio).replace(/^Направления центра: /, 'Многопрофильный медцентр. Приём ведут ') : text(p.bio).replace(/ Место работы: .*$/, ''));
const view = (p) => ({ ...p, city: CITY[p.city] || p.city, cityWords: p.city, specialty: SPEC[p.specialty] || p.specialty, bio: about(p), hours: hours(p.hours) });

/** Демо лаборатории (просьба владельца от 29.12.2026). В базе их нет: состав набора закреплён, а список и фото лежат рядом. Видны и скрываются вместе с группой. */
const LABS = JSON.parse(await readFile(new URL('./demo-labs.json', import.meta.url))).map((l) => ({ ...l, hours: [['Пн-Пт', l.weekdays], ['Сб', l.sat], ['Вс', l.sun]].filter(([, r]) => r).map(([d, r]) => `${d} ${r.join('-')}`).join(', '), role: 'clinic', org: 'lab', bio: 'Медицинская лаборатория. Анализы крови и мочи, гормоны, витамины и инфекции.' }));
/** После каждых двух медцентров лаборатория: в бегущей строке они едут вперемежку. */
const mixLabs = (clinics) => { const l = [...LABS]; return [...clinics.flatMap((c, i) => (i % 2 && l.length ? [c, l.shift()] : [c])), ...l]; };
const shown = async (db) => !!(await db.query('SELECT 1 FROM hk_demo_group WHERE batch=$1 AND visible', [batch])).rowCount;
/** Страница демо лаборатории: только часы работы, как у филиала настоящей. Пока группа скрыта, страницы нет. */
export async function demoLabPage(db, id) {
  const l = LABS.find((x) => x.id === id);
  if (!l || !await shown(db)) return null;
  const tz = 'Europe/Moscow', now = new Date(), at = localTime(now, tz), day = (r) => (r ? [r] : []);
  const week = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, day(d === 0 ? l.sun : d === 6 ? l.sat : l.weekdays)]));
  return { services: [], gallery: [], branches: [{ name: l.name, main: true, address: CITY[l.city] || l.city, phone: '', duty: false, allDay: false,
    openTill: week[dowOf(localDay(now, tz))].find(([a, b]) => a <= at && at < b)?.[1] || null, week, breaks: [] }] };
}

/** Фото медцентров и лабораторий лежат файлами: в самом наборе вместо них буквы. Набор в базе при этом не меняется. */
const photos = new Map();
async function photo(reply, p, small) {
  const key = (small ? 's/' : '') + p.id;   // s: 104 точки, для бегущих капсул; у врачей фото и так такое
  if (p.role === 'clinic' && !photos.has(key)) photos.set(key, await readFile(new URL(`./demo776/${key}.webp`, import.meta.url)).catch(() => null));
  const own = p.role === 'clinic' && photos.get(key);
  return reply.type(own ? 'image/webp' : 'image/jpeg').header('X-Content-Type-Options', 'nosniff').header('Cache-Control', 'private, max-age=86400')
    .send(own || Buffer.from(p.img, 'base64'));
}

/** Врачи и медцентры набора строками справочника: карточка и страница в приложении те же, что у настоящих.
 *  Тариф Pro только для вида (просьба владельца от 29.12.2026: едут в бегущих строках, золотые галочка и кольцо): подписки в базе нет, в доходы и статистику они не попадают.
 *  Метка «Демо» в имени обязательна, отметки о проверке, отзывов и рейтинга у них нет. Аккаунтов за ними нет, поэтому запись и переписка невозможны. */
export async function demoDirectory(db) {
  const { rows } = await db.query(`SELECT p.id,p.role,p.name,p.city,p.specialty,p.bio,p.hours,p.years,p.clinic
    FROM hk_demo_profiles p JOIN hk_demo_group g USING(batch)
    WHERE g.batch=$1 AND g.visible AND p.role IN ('doctor','clinic') ORDER BY p.role,p.name`, [batch]);
  if (!rows.length) return [];
  const authors = await demoAuthors(db);
  return [...mixLabs(rows.filter((r) => r.role === 'clinic')), ...rows.filter((r) => r.role === 'doctor')].map((r) => { const p = view(r); return { id: p.id, kind: p.role, ...(p.org ? { org: p.org } : {}), name: `${p.name} · Демо`, demo: true, city: p.city, cityWords: r.city, nick: '', page: false,
    specialty: p.specialty || '', specialtiesExtra: [], experience: p.years ?? null, address: '', phone: '', hours: p.hours, bio: p.bio, education: [], verified: false, celebrity: false, plan: 'pro',
    reviews: 0, rating: 0, avatar: `${directory}/${p.id}/avatar?v=2`, thumb: `${directory}/${p.id}/avatar?v=2&s=1`, staff: p.role === 'clinic' ? rows.filter((d) => d.clinic === p.id).map((d) => d.id) : [],
    cabinet: false, hasPosts: authors.has(p.id), hasServices: false, hasGallery: false, me: false, online: false }; });
}

export default async function demo776(app) {
  const db = app.db;
  app.addHook('onRequest', async (_, reply) => { reply.header('Cache-Control', 'private, no-store'); });

  app.get(panel, { preHandler: app.panel({ owner: true }) }, async () => {
    const { rows } = await db.query(`SELECT g.visible,g.revision,p.id,p.role,p.name,p.city,p.specialty,p.clinic,
      c.name AS workplace,p.years,p.hours,p.bio
      FROM hk_demo_group g JOIN hk_demo_profiles p USING(batch)
      LEFT JOIN hk_demo_profiles c ON c.id=p.clinic WHERE g.batch=$1 ORDER BY p.role,p.name`, [batch]);
    return { batch, visible: rows[0]?.visible ?? false, revision: rows[0]?.revision ?? null, content: await contentState(db),
      profiles: rows.map(({ visible, revision, ...p }) => view(p)),
      labs: rows.length ? LABS.map((l) => ({ ...view(l), role: 'lab' })) : [] };
  });

  app.get(panel + '/:id/avatar', { preHandler: app.panel({ owner: true }),
    schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } }
  }, async (req, reply) => {
    const p = (await db.query('SELECT id,role,img FROM hk_demo_profiles WHERE batch=$1 AND id=$2', [batch, req.params.id])).rows[0] || LABS.find((l) => l.id === req.params.id);
    if (!p) throw new HttpError(404, 'not_found');
    return photo(reply, p, req.query.s);
  });

  app.post(panel, { preHandler: app.panel({ owner: true, stepup: true, noCooldown: true }),
    schema: { body: { type: 'object', required: ['action','revision','batch','reason','confirm'], additionalProperties: false,
      properties: { action: { enum: ['create','content','show','hide','remove'] }, batch: { const: batch },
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
        const data = await fixture();
        await q.query('INSERT INTO hk_demo_group(batch) VALUES($1)', [batch]);
        const inserted = await q.query(`INSERT INTO hk_demo_profiles(batch,id,role,name,city,specialty,bio,hours,years,clinic,img)
          SELECT $1,d.* FROM jsonb_to_recordset($2::jsonb) d(id uuid,role text,name text,city text,specialty text,
          bio text,hours text,years int,clinic uuid,img text)`, [batch, JSON.stringify(data)]);
        if (inserted.rowCount !== 776) throw new Error('Incomplete demo group');
        await addContent(q);
      } else if (action === 'content') {
        // Группа уже создана и видна или скрыта как была: добавляются только посты и товары.
        if (!await addContent(q)) throw new HttpError(409, 'demo_changed');
        await q.query('UPDATE hk_demo_group SET revision=gen_random_uuid() WHERE batch=$1', [batch]);
      } else if (action === 'remove') {
        // Only this fixture can enter this table. Fail closed if its UUID set ever changes.
        const ids = new Set((await fixture()).map(x => x.id));
        const actual = (await q.query('SELECT id FROM hk_demo_profiles WHERE batch=$1 FOR UPDATE', [batch])).rows;
        if (actual.length !== ids.size || actual.some(x => !ids.has(x.id))) throw new HttpError(409, 'demo_changed');
        await dropContent(q);
        await q.query('DELETE FROM hk_demo_group WHERE batch=$1', [batch]);
      } else {
        await q.query('UPDATE hk_demo_group SET visible=$2,revision=gen_random_uuid() WHERE batch=$1', [batch, action === 'show']);
      }
      await audit(q, { req, action: 'demo.' + action, targetType: 'demo', targetId: batch, before,
        after: { count: action === 'remove' ? 0 : 776, visible: action === 'content' ? before.visible : action === 'show', ...(action === 'remove' ? {} : { content: !!(await contentState(q)).addedAt }) }, reason });
      return { ok: true };
    });
  });

  // Просмотр демо товара: засчитывается один раз от человека, когда открыта его страница.
  app.post('/api/app/demo776/goods/:id/view', { preHandler: app.appAuth(), config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } }
  }, async (req) => { await demoViews(db, [req.params.id], req.auth.user.id); return { ok: true }; });

  // Фото для приложения: только врач или медцентр и только пока показ включён. Сам список идёт в справочнике (/app/directory).
  app.get(directory + '/:id/avatar', { preHandler: app.appAuth(), config: { rateLimit: { max: 600, timeWindow: '1 minute' } },
    schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } }
  }, async (req, reply) => {
    const p = (await db.query(`SELECT p.id,p.role,p.img FROM hk_demo_profiles p JOIN hk_demo_group g USING(batch)
      WHERE g.batch=$1 AND g.visible AND p.id=$2 AND p.role IN ('doctor','clinic')`, [batch, req.params.id])).rows[0] || (await shown(db) && LABS.find((l) => l.id === req.params.id));
    if (!p) throw new HttpError(404, 'not_found');
    return photo(reply, p, req.query.s);
  });
}

/** Врачи и медцентры набора для образца бегущих строк в панели; пока группа скрыта, их нет, как и в приложении. */
export async function demoRow(db, role, limit) {
  const { rows } = await db.query(`SELECT p.id,p.role,CASE WHEN p.role='doctor' THEN hk_dr_name(p.name) ELSE p.name END AS name,p.city,p.specialty,p.bio FROM hk_demo_profiles p JOIN hk_demo_group g USING(batch)
    WHERE g.batch=$1 AND g.visible AND p.role=$2 ORDER BY p.name LIMIT $3`, [batch, role, limit]);
  return (role === 'clinic' && rows.length ? mixLabs(rows).slice(0, limit) : rows).map((r) => { const p = view(r); return { name: p.name, sub: p.org ? 'Лаборатория' : role === 'clinic' ? p.city : p.specialty || '', photo: `/demo776/${p.id}/avatar?s=1`, demo: true }; });
}
