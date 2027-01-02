// Резервные копии в S3-совместимое хранилище (Timeweb Cloud S3 и любое другое) без сторонних библиотек: подпись AWS Signature V4.
// Запуск только от root из scripts/backup.sh; настройки — /etc/healkap/s3.env (права 600, процесс API их не видит):
//   HK_S3_BUCKET=имя-хранилища  HK_S3_ACCESS_KEY=…  HK_S3_SECRET_KEY=…
//   HK_S3_ENDPOINT (https://s3.twcstorage.ru)  HK_S3_REGION (ru-1)  HK_S3_PREFIX (backups/)  HK_S3_KEEP (30)
// Команды: node s3.js check | put <файл> | prune | list | get [имя-копии [куда]] (без имени — самая свежая)
// Копии уже зашифрованы ключом владельца (filecrypt.js): хранилище видит только шифр.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';

const sha256 = (d) => crypto.createHash('sha256').update(d).digest('hex');
const hmac = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

export function s3Config(env = process.env) {
  const c = {
    endpoint: (env.HK_S3_ENDPOINT || 'https://s3.twcstorage.ru').replace(/\/+$/, ''),
    region: env.HK_S3_REGION || 'ru-1',
    bucket: env.HK_S3_BUCKET || '',
    accessKey: env.HK_S3_ACCESS_KEY || '',
    secretKey: env.HK_S3_SECRET_KEY || '',
    prefix: (env.HK_S3_PREFIX ?? 'backups/').replace(/^\/+/, ''),
    keep: Math.max(1, parseInt(env.HK_S3_KEEP || '30', 10) || 30),
  };
  const miss = ['bucket', 'accessKey', 'secretKey'].filter((k) => !c[k]);
  if (miss.length) throw new Error('В /etc/healkap/s3.env не заданы: ' + miss.map((k) => ({ bucket: 'HK_S3_BUCKET', accessKey: 'HK_S3_ACCESS_KEY', secretKey: 'HK_S3_SECRET_KEY' })[k]).join(', '));
  if (!/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(c.endpoint) && !/^http:\/\/127\.0\.0\.1:\d+$/.test(c.endpoint))   // http — только локальный тестовый сервер
    throw new Error('HK_S3_ENDPOINT должен быть вида https://s3.twcstorage.ru');
  if (!/^[a-z0-9][a-z0-9.-]{1,62}$/.test(c.bucket)) throw new Error('HK_S3_BUCKET: имя хранилища из строчных латинских букв, цифр, точек и дефисов');
  return c;
}

/** Заголовки запроса с подписью V4 (адрес path-style: /хранилище/ключ). */
export function signRequest(c, method, key, query = {}, payloadHash = sha256(''), now = new Date()) {
  const host = new URL(c.endpoint).host;
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const uri = '/' + enc(c.bucket) + (key ? '/' + key.split('/').map(enc).join('/') : '');
  const qs = Object.keys(query).sort().map((k) => enc(k) + '=' + enc(String(query[k]))).join('&');
  const headers = { host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': amzDate };
  const names = Object.keys(headers).sort();
  const canonical = [method, uri, qs, names.map((n) => n + ':' + headers[n] + '\n').join(''), names.join(';'), payloadHash].join('\n');
  const scope = `${day}/${c.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const kSign = hmac(hmac(hmac(hmac('AWS4' + c.secretKey, day), c.region), 's3'), 'aws4_request');
  const sig = crypto.createHmac('sha256', kSign).update(toSign).digest('hex');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${c.accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${sig}`;
  return { url: c.endpoint + uri + (qs ? '?' + qs : ''), headers };
}

function call(c, method, key, { query = {}, body = null, size = 0, hash, saveTo = null, verify = null } = {}) {
  const { url, headers } = signRequest(c, method, key, query, hash || sha256(''));
  return new Promise((resolve, reject) => {
    const req = (url.startsWith('https:') ? https : http).request(url, { method, headers: { ...headers, ...(body ? { 'content-length': size } : {}) }, timeout: 120000 }, (res) => {
      if (verify) {
        if (res.statusCode !== 200) {
          res.destroy();
          reject(new Error(`S3 backup verification expected HTTP 200, got ${res.statusCode}`));
          return;
        }
        const h=crypto.createHash('sha256');let total=0;
        res.on('error',reject);
        res.on('aborted',()=>reject(new Error('S3 verification response interrupted')));
        res.on('data',d=>{total+=d.length;if(total>verify.size)res.destroy(new Error('S3 backup size mismatch'));else h.update(d);});
        res.on('end',()=>{if(total!==verify.size||h.digest('hex')!==verify.sha)reject(new Error('S3 backup checksum mismatch'));else resolve('');});
        return;
      }
      if (saveTo && res.statusCode === 200) {
        const part = saveTo + '.part-' + crypto.randomUUID();
        // Pipeline rejects on interrupted HTTP responses or write errors and closes
        // both streams. The existing destination is never replaced by a partial file.
        pipeline(res, fs.createWriteStream(part, { mode: 0o600, flags: 'wx' })).then(() => {
          const t = Date.parse(res.headers['last-modified'] || '');
          if (Number.isFinite(t)) fs.utimesSync(part, new Date(t), new Date(t));
          fs.renameSync(part, saveTo);
          resolve('');
        }).catch(e => { try { fs.rmSync(part, { force: true }); } catch {} reject(e); });
        return;
      }
      res.on('error', reject);
      res.on('aborted', () => reject(new Error('S3 response interrupted')));
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 200 && res.statusCode < 300) return resolve(text);
        const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1] || '';
        reject(new Error(`S3 ответил ${res.statusCode}${code ? ' ' + code : ''}` + (code === 'SignatureDoesNotMatch' || code === 'InvalidAccessKeyId' ? ': проверьте ключи доступа' : code === 'NoSuchBucket' ? ': нет хранилища с таким именем' : '')));
      });
    });
    req.on('timeout', () => req.destroy(new Error('S3 не ответил за 2 минуты')));
    req.on('error', reject);
    if (body) { body.on('error', e => req.destroy(e)); body.pipe(req); } else req.end();
  });
}

async function fileHash(file) {
  const h = crypto.createHash('sha256');
  for await (const d of fs.createReadStream(file)) h.update(d);
  return h.digest('hex');
}

export async function put(c, file, key = c.prefix + path.basename(file)) {
  const size = fs.statSync(file).size;
  await call(c, 'PUT', key, { body: fs.createReadStream(file), size, hash: await fileHash(file) });
  return key;
}

// Never attest or rotate older backups until the exact encrypted bytes are
// readable back from the backup bucket. Streaming SHA avoids a second disk copy.
export async function putVerifiedBackup(c,file,key=c.prefix+path.basename(file)){
  const expected=await backupFingerprint(file);
  await put(c,file,key);
  await call(c,'GET',key,{verify:expected});
  return key;
}
async function backupFingerprint(file) {
  return {size:fs.statSync(file).size,sha:await fileHash(file)};
}
export async function verifyBackup(c,file,key=c.prefix+path.basename(file)) {
  await call(c,'GET',key,{verify:await backupFingerprint(file)});
}
export async function putRotateVerifiedBackup(c,file,key=c.prefix+path.basename(file)) {
  const expected=await backupFingerprint(file);
  await put(c,file,key);
  await call(c,'GET',key,{verify:expected});
  await prune(c,key);
  await call(c,'GET',key,{verify:expected});
  return key;
}
export async function list(c) {
  const out = [];
  let token;
  do {
    const xml = await call(c, 'GET', '', { query: { 'list-type': 2, prefix: c.prefix, ...(token ? { 'continuation-token': token } : {}) } });
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const k = /<Key>([^<]+)<\/Key>/.exec(m[1])?.[1];
      if (k) out.push({ key: k.replace(/&amp;/g, '&'), size: Number(/<Size>(\d+)<\/Size>/.exec(m[1])?.[1] || 0), at: /<LastModified>([^<]+)<\/LastModified>/.exec(m[1])?.[1] || '' });
    }
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/.exec(xml)?.[1] : null;
  } while (token);
  return out;
}

/** Скачать объект в файл; имя без папки ищется в HK_S3_PREFIX. */
export async function get(c, name, file) {
  const key = name.includes('/') ? name : c.prefix + name;
  await call(c, 'GET', key, { saveTo: file });
  return key;
}

/** Оставить последние keep копий HealKap; чужие файлы в той же папке не трогаются. */
export async function prune(c, protectedKey = null) {
  const ours = (await list(c)).filter((o) => /healkap-backup-[^/]*\.tar\.gz\.enc$/.test(o.key)).sort((a, b) => b.key.localeCompare(a.key));
  // A stale LIST cannot justify deleting the previous copies.
  if (protectedKey !== null && !ours.some((o) => o.key === protectedKey)) return 0;
  // Count the current verified archive toward retention.
  const others = protectedKey === null ? ours : ours.filter((o) => o.key !== protectedKey);
  const old = others.slice(Math.max(0,c.keep-(protectedKey === null ? 0 : 1)));
  for (const o of old) await call(c, 'DELETE', o.key);
  return old.length;
}

async function main() {
  const [cmd, arg] = process.argv.slice(2);
  const c = s3Config();
  if (cmd === 'bucket') { console.log(c.bucket); return; }
  if (['put','put-verified','put-rotate-verified','verify'].includes(cmd)) {
    if (!arg || !fs.existsSync(arg)) throw new Error('Укажите файл: node s3.js put файл');
    if (cmd==='verify') {
      await verifyBackup(c,arg);
      console.log('Копия в S3 проверена.');
    } else {
      const write = cmd==='put-rotate-verified' ? putRotateVerifiedBackup : cmd==='put-verified' ? putVerifiedBackup : put;
      console.log('Отправлено в S3: ' + c.bucket + '/' + await write(c,arg));
    }
  } else if (cmd === 'prune') {
    const n = await prune(c);
    if (n) console.log(`Удалено старых копий в S3: ${n}`);
  } else if (cmd === 'get') {
    const name = arg || (await list(c)).filter((o) => /healkap-backup-[^/]*\.tar\.gz\.enc$/.test(o.key)).sort((a, b) => b.key.localeCompare(a.key))[0]?.key;
    if (!name) throw new Error('В S3 нет копий HealKap');
    const out = process.argv[4] || path.join('/root', path.basename(name));
    await get(c, name, out);
    console.log(`Скачано: ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} МБ)`);
  } else if (cmd === 'list' && arg === '--json') {   // для панели: только копии HealKap, свежие первыми
    const items = (await list(c)).filter((o) => /healkap-backup-[^/]*\.tar\.gz\.enc$/.test(o.key)).sort((a, b) => b.key.localeCompare(a.key))
      .map((o) => ({ name: path.basename(o.key), size: o.size, at: o.at }));
    console.log(JSON.stringify({ enabled: true, bucket: c.bucket, items }));
  } else if (cmd === 'list') {
    for (const o of await list(c)) console.log(o.at.slice(0, 19).replace('T', ' '), (o.size / 1048576).toFixed(1) + ' МБ', o.key);
  } else if (cmd === 'check') {
    const key = c.prefix + '.healkap-check';
    const body = Buffer.from('ok ' + new Date().toISOString());
    const tmp = path.join(fs.mkdtempSync('/tmp/hk-s3-'), 'check');
    fs.writeFileSync(tmp, body);
    try {
      await put(c, tmp, key);
      await list(c);
      await call(c, 'DELETE', key);
    } finally { fs.rmSync(path.dirname(tmp), { recursive: true, force: true }); }
    console.log(`S3 работает: ${c.endpoint}, хранилище ${c.bucket}, папка ${c.prefix || '(корень)'}. Запись, список и удаление проходят.`);
  } else throw new Error('Команды: check | put <файл> | put-verified <файл> | put-rotate-verified <файл> | verify <файл> | prune | list | get [имя [куда]]');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => { console.error('ОШИБКА S3: ' + e.message); process.exit(1); });
}
