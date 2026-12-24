// «Отправленные» («Мониторинг», блок «Почта»): письма, ушедшие по кнопке «Отправить» (POST /panel/monitor/mail-test).
// Только владелец. Адрес, тема и текст в базе зашифрованы ключом сервера HK_FILE_KEY (filekey.js), в журнал действий адрес не попадает.
// В списке только письма, которые почтовый сервер принял. Автоматические письма (mail-notify.js) сюда не входят.
import { randomUUID } from 'node:crypto';
import { audit, tx, HttpError } from '../lib.js';
import { sealStr, openStr } from '../filekey.js';

const PAGE = 30;
const uuid = { type: 'string', format: 'uuid' };
const aad = (id, f) => `owner_mail|${id}|${f}`;

/** Записать отправленное письмо. Не бросает исключений: письмо уже ушло, сбой записи не должен выглядеть как неудачная отправка. */
export async function saveSentMail(app, req, { to, subject, text }) {
  const { db, cfg } = app, k = cfg.fileKey, id = randomUUID();
  if (!k) return false;
  try {
    await tx(db, async (c) => {
      await c.query('INSERT INTO owner_mail(id, owner_id, to_enc, subject_enc, body_enc) VALUES($1,$2,$3,$4,$5)',
        [id, req.auth.user.id, sealStr(k, to, aad(id, 'to')), sealStr(k, subject, aad(id, 'subject')), sealStr(k, text, aad(id, 'body'))]);
      await audit(c, { req, action: 'mail.send', targetType: 'owner_mail', targetId: id });
    });
    return true;
  } catch (e) { req.log.error({ err: e.message }, 'sent mail not saved'); return false; }
}

export default async function (app) {
  const { db, cfg } = app;
  const owner = () => app.panel({ owner: true });
  const key = () => { if (!cfg.fileKey) throw new HttpError(503, 'file_key_missing'); return cfg.fileKey; };
  const out = (k, r) => ({ id: r.id, to: openStr(k, r.to_enc, aad(r.id, 'to')), subject: openStr(k, r.subject_enc, aad(r.id, 'subject')), sentAt: r.sent_at });

  // Список по страницам, новые сверху; before — id последнего показанного письма.
  app.get('/mail', { preHandler: owner(), schema: { querystring: { type: 'object', additionalProperties: false, properties: { before: uuid } } } }, async (req) => {
    const k = key();
    const rows = (await db.query(`SELECT id, to_enc, subject_enc, sent_at FROM owner_mail
        WHERE owner_id = $1 AND ($2::uuid IS NULL OR (sent_at, id) < (SELECT sent_at, id FROM owner_mail WHERE id = $2 AND owner_id = $1))
        ORDER BY sent_at DESC, id DESC LIMIT ${PAGE + 1}`, [req.auth.user.id, req.query.before || null])).rows;
    return { items: rows.slice(0, PAGE).map((r) => out(k, r)), more: rows.length > PAGE };
  });

  app.get('/mail/:id', { preHandler: owner(), schema: { params: { type: 'object', required: ['id'], properties: { id: uuid } } } }, async (req) => {
    const k = key(), r = (await db.query('SELECT * FROM owner_mail WHERE id = $1 AND owner_id = $2', [req.params.id, req.auth.user.id])).rows[0];
    if (!r) throw new HttpError(404, 'not_found');
    return { ...out(k, r), text: openStr(k, r.body_enc, aad(r.id, 'body')) };
  });
}
