// Консоль сервера в панели владельца. Сами команды выполняет отдельная служба healkap-console (root, Unix-сокет,
// включена постоянно, аварийно выключается healkap-console off). API только пропускает к ней владельца и передаёт ввод и вывод.
// Открыть консоль — только с подтверждением ключом: запрос выдаёт и подпись проверяет сама служба, а не API; открытие и закрытие пишутся в журнал. Сами команды не журналируются:
// в них бывают пароли и ключи.
import net from 'node:net';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { audit, HttpError } from '../lib.js';

const token = { type: 'string', pattern: '^[0-9a-f]{32}$' };
const size = { cols: { type: 'integer', minimum: 10, maximum: 500 }, rows: { type: 'integer', minimum: 5, maximum: 300 } };

const frame = (kind, data = Buffer.alloc(0)) => { const h = Buffer.alloc(5); h.write(kind, 0, 'ascii'); h.writeUInt32BE(data.length, 1); return Buffer.concat([h, data]); };
const jframe = (kind, o) => frame(kind, Buffer.from(JSON.stringify(o)));

// Разбор кадров службы: 1 байт типа + 4 байта длины + данные.
function reader(sock, onFrame) {
  let buf = Buffer.alloc(0);
  sock.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 5) {
      const n = buf.readUInt32BE(1);
      if (buf.length < 5 + n) break;
      const kind = String.fromCharCode(buf[0]), body = buf.subarray(5, 5 + n);
      buf = buf.subarray(5 + n);
      onFrame(kind, body);
    }
  });
}

/** Итог последнего отката (пишет scripts/rollback.sh). Удачный откат записывается в журнал уже в восстановленной базе. */
export async function rollbackStatus(app) {
  if (!app.cfg.backupDir) return { state: null };
  let s;
  try { s = JSON.parse(await readFile(path.join(app.cfg.backupDir, 'rollback-status.json'), 'utf8')); } catch { return { state: null }; }
  if (s.state === 'ok' && s.id) {
    const seen = await app.db.query(`SELECT 1 FROM audit_log WHERE action = 'backup.rollback' AND after->>'id' = $1 LIMIT 1`, [s.id]);
    if (!seen.rows.length) await audit(app.db, { action: 'backup.rollback', targetType: 'server', after: { id: s.id, name: s.name, at: s.at }, reason: 'backup' });
  }
  return { id: s.id, state: s.state, step: s.step, name: s.name, error: s.error || null, at: s.at };
}

export default async function (app) {
  const { cfg } = app;
  const owner = (o = {}) => app.panel({ owner: true, ...o });

  const connect = () => new Promise((resolve, reject) => {
    const s = net.createConnection(cfg.consoleSocket);
    s.once('connect', () => { s.off('error', reject); resolve(s); });
    s.once('error', () => reject(new HttpError(503, 'console_off')));
  });
  // Короткая команда службе (ввод, размер, закрытие): подключиться, отправить, закрыть.
  const command = async (data) => { const s = await connect(); await new Promise((r) => s.end(data, r)); };

  // Запрос службе с одним ответным кадром (файловые операции, резервные копии).
  const ask = async (data, ms = 30000) => {
    const s = await connect();
    try {
      return await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new HttpError(504, 'console_timeout')), ms);
        reader(s, (kind, body) => { clearTimeout(t); resolve({ kind, json: JSON.parse(body.toString() || '{}') }); });
        s.on('close', () => reject(new HttpError(502, 'console_failed')));
        s.write(data);
      });
    } finally { s.destroy(); }
  };
  const FS_ERR = { not_found: 404, denied: 403, exists: 409, changed: 409, no_session: 409, protected: 403 };
  // Скачивание: служба присылает h {size,name}, затем куски G и конец g. Отдаём браузеру потоком.
  const pipeDownload = async (reply, data, fallbackName) => {
    const s = await connect();
    const first = await new Promise((resolve, reject) => {
      let started = false;
      reader(s, (kind, body) => {
        if (!started) {
          started = true;
          const o = JSON.parse(body.toString() || '{}');
          if (kind !== 'h') { s.destroy(); return reject(new HttpError(FS_ERR[o.error] || 400, o.error || 'console_failed')); }
          reply.hijack();
          const name = String(o.name || fallbackName).replace(/[^\w.\-]+/g, '_');
          reply.raw.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': o.size, 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
          return resolve();
        }
        if (kind === 'G') { if (!reply.raw.write(body)) { s.pause(); reply.raw.once('drain', () => s.resume()); } }
        else if (kind === 'g') { reply.raw.end(); s.destroy(); }
      });
      s.on('error', () => reject(new HttpError(502, 'console_failed')));
      reply.raw.on('close', () => s.destroy());
      s.write(data);
    });
    return first;
  };

  // ---- Файлы (кнопка-папка в консоли). Нужен открытый сеанс консоли. Изменения пишутся в журнал (путь, без содержимого). ----
  app.post('/panel/console/:token/fs', { preHandler: owner(), config: { rateLimit: { max: 300, timeWindow: '1 minute' } },
    schema: { params: { type: 'object', properties: { token } }, body: { type: 'object', required: ['op', 'path'], additionalProperties: false, properties: {
      op: { enum: ['list', 'read', 'write', 'rename', 'mkdir', 'newfile', 'delete'] }, path: { type: 'string', minLength: 1, maxLength: 4096 },
      name: { type: 'string', minLength: 1, maxLength: 255 }, text: { type: 'string', maxLength: 2 * 1024 * 1024 }, mtime: { type: 'string', pattern: '^[0-9]{1,25}$' } } } } }, async (req) => {
    const b = req.body;
    const r = await ask(jframe('f', { token: req.params.token, ...b, mtime: b.mtime === undefined ? undefined : b.mtime }));
    if (r.json.error) throw new HttpError(FS_ERR[r.json.error] || 400, 'fs_' + r.json.error);
    if (!['list', 'read'].includes(b.op)) await audit(app.db, { req, action: 'console.file', targetType: 'server', after: { op: b.op, path: b.path, name: b.name }, reason: 'console' });
    if (r.json.mtime !== undefined) r.json.mtime = String(r.json.mtime);   // наносекунды: строкой, чтобы не терять точность
    return r.json;
  });
  app.get('/panel/console/:token/download', { preHandler: owner(), config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    schema: { params: { type: 'object', properties: { token } }, querystring: { type: 'object', required: ['path'], properties: { path: { type: 'string', minLength: 1, maxLength: 4096 } } } } }, async (req, reply) => {
    await audit(app.db, { req, action: 'console.download', targetType: 'server', after: { path: req.query.path }, reason: 'console' });
    await pipeDownload(reply, jframe('g', { token: req.params.token, path: req.query.path }), 'file');
  });

  // ---- Резервные копии (кнопки в «Мониторинге»). Работают через ту же службу: она запускается от root. ----
  app.get('/panel/backups', { preHandler: owner() }, async () => {
    try { return { enabled: true, ...(await ask(jframe('b', { op: 'list' }))).json }; } catch { return { enabled: false, backups: [] }; }
  });
  app.post('/panel/backups/run', { preHandler: owner(), config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req) => {
    const r = (await ask(jframe('b', { op: 'run' }), 960000)).json;
    await audit(app.db, { req, action: 'backup.run', targetType: 'server', after: { ok: !!r.ok, name: r.backups?.[0]?.name }, result: r.ok ? 'ok' : 'failed', reason: 'backup' });
    return r;
  });
  app.get('/panel/backups/download', { preHandler: owner({ stepup: true }), config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { querystring: { type: 'object', required: ['name'], properties: { name: { type: 'string', pattern: '^healkap-backup-[0-9A-Za-z_.-]+\\.tar\\.gz(\\.enc)?$' } } } } }, async (req, reply) => {
    await audit(app.db, { req, action: 'backup.download', targetType: 'server', after: { name: req.query.name }, reason: 'backup' });
    await pipeDownload(reply, jframe('b', { op: 'get', name: req.query.name }), req.query.name);
  });

  // Копии в S3: список и «скачать» (служба забирает копию из S3 в папку копий, дальше — обычное скачивание выше).
  app.get('/panel/backups/s3', { preHandler: owner(), config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async () => {
    try { return (await ask(jframe('b', { op: 's3list' }), 90000)).json; } catch { return { enabled: false, unavailable: true }; }
  });
  app.post('/panel/backups/s3/fetch', { preHandler: owner({ stepup: true }), config: { rateLimit: { max: 10, timeWindow: '10 minutes' } },
    schema: { body: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { type: 'string', pattern: '^healkap-backup-[0-9A-Za-z_.-]+\\.tar\\.gz\\.enc$' } } } } }, async (req) => {
    const r = (await ask(jframe('b', { op: 's3get', name: req.body.name }), 960000)).json;
    await audit(app.db, { req, action: 'backup.s3_fetch', targetType: 'server', after: { name: req.body.name }, result: r.ok ? 'ok' : 'failed', reason: 'backup' });
    if (!r.ok) throw new HttpError(502, r.error === 'bad_name' ? 'bad_name' : 'backup_s3_failed');
    return r;
  });

  // Откат базы к копии: только владелец, свежий Face ID, приватный ключ копии (на сервере его нет — вставляется в панели,
  // стирается сразу после расшифровки). Сам откат идёт отдельной службой; итог — в rollback-status.json папки копий.
  app.post('/panel/backups/rollback', { preHandler: owner({ stepup: true, fresh: true }), config: { rateLimit: { max: 10, timeWindow: '10 minutes' } },
    schema: { body: { type: 'object', required: ['name', 'key'], additionalProperties: false, properties: {
      name: { type: 'string', pattern: '^healkap-backup-[0-9A-Za-z_.-]+\\.tar\\.gz\\.enc$' }, key: { type: 'string', minLength: 40, maxLength: 10000 } } } } }, async (req) => {
    const r = (await ask(jframe('b', { op: 'rollback', name: req.body.name, key: req.body.key }), 960000)).json;
    await audit(app.db, { req, action: 'backup.rollback_start', targetType: 'server', after: { name: req.body.name }, result: r.ok ? 'ok' : 'failed', reason: 'backup' });
    if (!r.ok) throw new HttpError(r.error === 'busy' ? 409 : r.error === 'bad_key' || r.error === 'bad_name' ? 400 : 502, r.error === 'busy' ? 'rollback_busy' : r.error === 'bad_key' ? 'rollback_bad_key' : 'rollback_failed');
    return r;
  });
  app.get('/panel/backups/rollback', { preHandler: owner() }, async () => rollbackStatus(app));

  app.get('/panel/console/status', { preHandler: owner() }, async () => {
    try { (await connect()).destroy(); return { enabled: true }; } catch { return { enabled: false }; }
  });

  // Одноразовый запрос службы для подписи ключом (Face ID). Годится только для открытия консоли.
  app.post('/panel/console/challenge', { preHandler: owner(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req) => {
    const { json } = await ask(jframe('c', {}), 5000);
    const { rows } = await app.db.query('SELECT credential_id, transports FROM webauthn_credentials WHERE user_id = $1 AND revoked_at IS NULL', [req.auth.user.id]);
    return { options: { challenge: json.challenge, rpId: cfg.rpId, userVerification: 'required', timeout: 60000,
      allowCredentials: rows.map((c) => ({ id: c.credential_id, type: 'public-key', transports: c.transports })) } };
  });

  const str = (n) => ({ type: 'string', minLength: 1, maxLength: n });
  app.post('/panel/console/open', { preHandler: owner(), config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['cols', 'rows', 'response'], additionalProperties: false, properties: { ...size,
      response: { type: 'object', required: ['id', 'rawId', 'type', 'response'], properties: { id: str(2048), rawId: str(2048), type: { const: 'public-key' },
        response: { type: 'object', required: ['clientDataJSON', 'authenticatorData', 'signature'], properties: { clientDataJSON: str(8192), authenticatorData: str(8192), signature: str(8192) } } } } } } } }, async (req) => {
    const key = req.body.response, uid = req.auth.user.id;
    const refuse = async (code) => { await audit(app.db, { req, action: 'panel.stepup', reason: code, result: 'failed' }); };
    // Отозванный в панели ключ консоль не открывает сразу, даже если он ещё есть в списке службы.
    if (!(await app.db.query('SELECT 1 FROM webauthn_credentials WHERE credential_id = $1 AND user_id = $2 AND revoked_at IS NULL', [key.id, uid])).rows.length) {
      await refuse('console_key_failed'); throw new HttpError(403, 'console_key_failed');
    }
    const s = await connect();
    const res = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new HttpError(504, 'console_timeout')), 20000);   // служба проверяет подпись
      reader(s, (kind, body) => {
        clearTimeout(t);
        const o = JSON.parse(body.toString());
        if (kind === 's') return resolve(o);
        const map = { too_many: [409, 'console_busy'], no_keys: [409, 'console_no_keys'], challenge_expired: [409, 'console_key_expired'],
          key_untrusted: [403, 'console_key_untrusted'], key_failed: [403, 'console_key_failed'], key_required: [403, 'console_key_failed'] };
        const [st, code] = map[o.error] || [409, 'console_failed'];
        reject(new HttpError(st, code));
      });
      s.on('close', () => { clearTimeout(t); reject(new HttpError(502, 'console_failed')); });
      s.write(jframe('o', { cols: req.body.cols, rows: req.body.rows, response: key }));
    }).catch(async (e) => { if (e.status === 403 || e.statusCode === 403) await refuse(e.message); throw e; })
      .finally(() => s.destroy());   // сеанс остаётся жить в службе, панель подключится к нему потоком
    await app.db.query('UPDATE webauthn_credentials SET last_used_at = now() WHERE credential_id = $1 AND user_id = $2', [key.id, uid]);
    await audit(app.db, { req, action: 'console.open', targetType: 'server', reason: 'console' });
    return { token: res.token };
  });

  // Поток вывода: строки JSON {"o":смещение,"d":base64} и {"x":{code}} в конце. Раз в 15 с — пустая строка-пульс.
  // При обрыве (перезапуск API, смена сети) панель переподключается с offset и дочитывает пропущенное.
  app.get('/panel/console/:token/stream', { preHandler: owner(), config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    schema: { params: { type: 'object', properties: { token } }, querystring: { type: 'object', properties: { offset: { type: 'integer', minimum: 0 } } } } }, async (req, reply) => {
    const s = await connect();
    reply.hijack();
    const out = reply.raw;
    out.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no', 'x-content-type-options': 'nosniff' });
    const beat = setInterval(() => out.write('\n'), 15000);
    const stop = () => { clearInterval(beat); s.destroy(); if (!out.writableEnded) out.end(); };
    reader(s, (kind, body) => {
      if (kind === 'd') out.write(JSON.stringify({ o: Number(body.readBigUInt64BE(0)), d: body.subarray(8).toString('base64') }) + '\n');
      else if (kind === 'x') { out.write(JSON.stringify({ x: JSON.parse(body.toString()) }) + '\n'); stop(); }
    });
    s.on('close', stop); s.on('error', stop);
    req.raw.on('close', stop);
    s.write(jframe('a', { token: req.params.token, offset: req.query.offset || 0 }));
  });

  app.post('/panel/console/:token/input', { preHandler: owner(), config: { rateLimit: { max: 1500, timeWindow: '1 minute' } },
    schema: { params: { type: 'object', properties: { token } }, body: { type: 'object', required: ['data'], additionalProperties: false, properties: { data: { type: 'string', minLength: 1, maxLength: 200000 } } } } }, async (req) => {
    await command(frame('i', Buffer.concat([Buffer.from(req.params.token, 'ascii'), Buffer.from(req.body.data, 'utf8')])));
    return { ok: true };
  });

  app.post('/panel/console/:token/resize', { preHandler: owner(), config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
    schema: { params: { type: 'object', properties: { token } }, body: { type: 'object', required: ['cols', 'rows'], additionalProperties: false, properties: size } } }, async (req) => {
    await command(jframe('r', { token: req.params.token, cols: req.body.cols, rows: req.body.rows }));
    return { ok: true };
  });

  app.post('/panel/console/:token/close', { preHandler: owner(), schema: { params: { type: 'object', properties: { token } } } }, async (req) => {
    await command(jframe('k', { token: req.params.token })).catch(() => {});
    await audit(app.db, { req, action: 'console.close', targetType: 'server', reason: 'console' });
    return { ok: true };
  });
}
