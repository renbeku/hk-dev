// Справочники: медицинские специальности и категории услуг. Управляет владелец; админы только читают.
// Записи не удаляются, а уходят в архив: на них могут ссылаться профили.
import { audit, tx, HttpError, validateReason } from '../lib.js';

const uuid = { type: 'string', format: 'uuid' };
const LANG = /^[a-z]{2}$/;
const SLUG = /^[a-z0-9][a-z0-9_-]{1,59}$/;
const clean = (s) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim();

/** Проверяет названия по языкам: ключ — код языка из двух букв, значение — текст до 80 символов. Нужно хотя бы одно название. */
function normNames(names) {
  const out = {};
  for (const [k, v] of Object.entries(names || {})) {
    if (!LANG.test(k) || typeof v !== 'string') throw new HttpError(400, 'bad_names');
    const t = clean(v).slice(0, 80);
    if (t) out[k] = t;
  }
  if (!Object.keys(out).length) throw new HttpError(400, 'bad_names');
  return out;
}

const bodySchema = (create) => ({
  type: 'object', additionalProperties: false, required: create ? ['slug', 'names', 'reason'] : ['names', 'reason'],
  properties: {
    slug: { type: 'string', maxLength: 60 },
    names: { type: 'object', maxProperties: 40, additionalProperties: { type: 'string', maxLength: 200 } },
    sort: { type: 'integer', minimum: 0, maximum: 100000 },
    reason: { type: 'string', maxLength: 500 },
  },
});

export default async function (app) {
  const { db } = app;
  const owner = () => app.panel({ owner: true });
  const params = { type: 'object', properties: { id: uuid } };

  for (const [route, table, label] of [['specialties', 'specialties', 'specialty'], ['categories', 'service_categories', 'category']]) {
    const act = (a) => `catalog.${label}.${a}`;

    app.get(`/panel/catalog/${route}`, { preHandler: app.panel() }, async () =>
      (await db.query(`SELECT id, slug, names, sort, active, updated_at FROM ${table} ORDER BY active DESC, sort, slug`)).rows);

    app.post(`/panel/catalog/${route}`, { preHandler: owner(), schema: { body: bodySchema(true) } }, async (req) => {
      const reason = validateReason(req.body.reason);
      const slug = req.body.slug.trim().toLowerCase();
      if (!SLUG.test(slug)) throw new HttpError(400, 'bad_slug');
      const names = normNames(req.body.names);
      return tx(db, async (q) => {
        let r;
        try {
          r = await q.query(`INSERT INTO ${table}(slug, names, sort, created_by) VALUES($1,$2,$3,$4) RETURNING id`, [slug, JSON.stringify(names), req.body.sort ?? 0, req.auth.user.id]);
        } catch (e) { if (e.code === '23505') throw new HttpError(409, 'slug_exists'); throw e; }
        await audit(q, { req, action: act('create'), targetType: label, targetId: r.rows[0].id, after: { slug, names, sort: req.body.sort ?? 0 }, reason });
        return { id: r.rows[0].id };
      });
    });

    // Адрес-идентификатор (slug) после создания не меняется: на него могут ссылаться другие системы.
    app.put(`/panel/catalog/${route}/:id`, { preHandler: owner(), schema: { params, body: bodySchema(false) } }, async (req) => {
      const reason = validateReason(req.body.reason);
      const names = normNames(req.body.names);
      return tx(db, async (q) => {
        const cur = (await q.query(`SELECT slug, names, sort FROM ${table} WHERE id = $1 FOR UPDATE`, [req.params.id])).rows[0];
        if (!cur) throw new HttpError(404, 'not_found');
        if (req.body.slug && req.body.slug.trim().toLowerCase() !== cur.slug) throw new HttpError(400, 'slug_immutable');
        const sort = req.body.sort ?? cur.sort;
        await q.query(`UPDATE ${table} SET names = $2, sort = $3, updated_at = now() WHERE id = $1`, [req.params.id, JSON.stringify(names), sort]);
        await audit(q, { req, action: act('update'), targetType: label, targetId: req.params.id, before: { names: cur.names, sort: cur.sort }, after: { names, sort }, reason });
        return { ok: true };
      });
    });

    for (const [name, to] of [['archive', false], ['restore', true]]) {
      app.post(`/panel/catalog/${route}/:id/${name}`, { preHandler: owner(), schema: { params, body: { type: 'object', required: ['reason'], properties: { reason: { type: 'string', maxLength: 500 } } } } }, async (req) => {
        const reason = validateReason(req.body.reason);
        return tx(db, async (q) => {
          const r = await q.query(`UPDATE ${table} SET active = $2, updated_at = now() WHERE id = $1 AND active <> $2 RETURNING slug`, [req.params.id, to]);
          if (!r.rows[0]) throw new HttpError(404, 'not_found');
          await audit(q, { req, action: act(name), targetType: label, targetId: req.params.id, after: { slug: r.rows[0].slug, active: to }, reason });
          return { ok: true };
        });
      });
    }
  }

  // Публично: приложение и публичные страницы берут списки отсюда. Архивные записи не отдаются.
  app.get('/public/catalog', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const list = async (t) => (await db.query(`SELECT slug, names FROM ${t} WHERE active ORDER BY sort, slug`)).rows;
    reply.header('Cache-Control', 'public, max-age=60');
    return { specialties: await list('specialties'), categories: await list('service_categories') };
  });
}
