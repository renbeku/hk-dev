// Консоль сервера в панели владельца. Сами команды выполняет отдельная служба healkap-console (root, Unix-сокет,
// по умолчанию выключена: healkap-console on). API только пропускает к ней владельца и передаёт ввод и вывод.
// Открыть консоль — только с подтверждением ключом; открытие и закрытие пишутся в журнал. Сами команды не журналируются:
// в них бывают пароли и ключи.
import net from 'node:net';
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

  app.get('/panel/console/status', { preHandler: owner() }, async () => {
    try { (await connect()).destroy(); return { enabled: true }; } catch { return { enabled: false }; }
  });

  app.post('/panel/console/open', { preHandler: owner({ stepup: true }), config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    schema: { body: { type: 'object', required: ['cols', 'rows'], additionalProperties: false, properties: size } } }, async (req) => {
    const s = await connect();
    const res = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new HttpError(504, 'console_timeout')), 5000);
      reader(s, (kind, body) => {
        clearTimeout(t);
        const o = JSON.parse(body.toString());
        if (kind === 's') resolve(o); else reject(new HttpError(409, o.error === 'too_many' ? 'console_busy' : 'console_failed'));
      });
      s.write(jframe('o', { cols: req.body.cols, rows: req.body.rows }));
    }).finally(() => s.destroy());   // сеанс остаётся жить в службе, панель подключится к нему потоком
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
