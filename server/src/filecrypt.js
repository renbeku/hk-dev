// Шифрование файлов резервных копий публичным ключом HK_ENC_PUBLIC_KEY (тот же, что для полей в базе).
// Расшифровать может только владелец приватного ключа, который хранится вне сервера.
// Схема как в crypto.js: X25519 + HKDF-SHA256 + AES-256-GCM, но потоком — память не растёт с размером копии.
// Формат: "HKBK1\n" | 2 байта длины ключа | эфемерный публичный ключ (DER) | iv 12 байт | шифртекст | тег 16 байт.
// Расшифровка пишет во временный файл и переименовывает его только после проверки тега:
// повреждённая или подменённая копия не оставит после себя «как будто целый» архив.
//
// Без зависимостей, запускается и отдельно (на новом сервере, ноутбуке владельца):
//   node filecrypt.js encrypt <вход> <выход>                 (ключ из HK_ENC_PUBLIC_KEY)
//   node filecrypt.js decrypt <вход> <выход> <файл_приватного_ключа>
import { generateKeyPairSync, createPublicKey, createPrivateKey, diffieHellman, hkdfSync, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { createReadStream, createWriteStream, openSync, readSync, closeSync, statSync, renameSync, rmSync, readFileSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';

const MAGIC = Buffer.from('HKBK1\n');
const INFO = Buffer.from('healkap-backup-v1');
const TAG = 16;

// Ключ: base64 от PEM (как в healkap.env и enc-private.key) или сам PEM.
const pem = (k) => { const s = String(k).trim(); return s.startsWith('-----') ? s : Buffer.from(s, 'base64').toString(); };
const derive = (shared, salt) => Buffer.from(hkdfSync('sha256', shared, salt, INFO, 32));

export async function encryptFile(input, output, publicKey) {
  const eph = generateKeyPairSync('x25519');
  const ephPub = eph.publicKey.export({ type: 'spki', format: 'der' });
  const key = derive(diffieHellman({ privateKey: eph.privateKey, publicKey: createPublicKey(pem(publicKey)) }), ephPub);
  const iv = randomBytes(12), len = Buffer.alloc(2); len.writeUInt16BE(ephPub.length);
  const c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(MAGIC);
  const out = createWriteStream(output, { mode: 0o600 });
  out.write(Buffer.concat([MAGIC, len, ephPub, iv]));
  const tail = new Transform({ transform(ch, _e, cb) { cb(null, c.update(ch)); }, flush(cb) { this.push(c.final()); this.push(c.getAuthTag()); cb(); } });
  await pipeline(createReadStream(input), tail, out);
}

export async function decryptFile(input, output, privateKey) {
  const fd = openSync(input, 'r'), head = Buffer.alloc(MAGIC.length + 2);
  try {
    if (readSync(fd, head, 0, head.length, 0) !== head.length || !head.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('not a HealKap encrypted backup');
    const n = head.readUInt16BE(MAGIC.length), rest = Buffer.alloc(n + 12);
    if (n > 200 || readSync(fd, rest, 0, rest.length, head.length) !== rest.length) throw new Error('damaged header');
    var ephPub = rest.subarray(0, n), iv = rest.subarray(n);
  } finally { closeSync(fd); }
  const start = head.length + ephPub.length + 12, size = statSync(input).size;
  if (size < start + TAG) throw new Error('damaged file');
  const key = derive(diffieHellman({ privateKey: createPrivateKey(pem(privateKey)), publicKey: createPublicKey({ key: ephPub, format: 'der', type: 'spki' }) }), ephPub);
  const d = createDecipheriv('aes-256-gcm', key, iv); d.setAAD(MAGIC);
  const tag = Buffer.alloc(TAG); { const f = openSync(input, 'r'); readSync(f, tag, 0, TAG, size - TAG); closeSync(f); }
  d.setAuthTag(tag);
  const part = output + '.part';
  try {
    const ciphertext = size === start + TAG ? Readable.from([]) : createReadStream(input, { start, end: size - TAG - 1 });
    await pipeline(ciphertext,
      new Transform({ transform(ch, _e, cb) { cb(null, d.update(ch)); }, flush(cb) { try { this.push(d.final()); cb(); } catch { cb(new Error('wrong key or damaged backup')); } } }),
      createWriteStream(part, { mode: 0o600 }));
    renameSync(part, output);
  } catch (e) { rmSync(part, { force: true }); throw e; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, a, b, k] = process.argv.slice(2);
  try {
    if (cmd === 'encrypt' && a && b && process.env.HK_ENC_PUBLIC_KEY) await encryptFile(a, b, process.env.HK_ENC_PUBLIC_KEY);
    else if (cmd === 'decrypt' && a && b && k) await decryptFile(a, b, readFileSync(k, 'utf8'));
    else { console.error('node filecrypt.js encrypt <вход> <выход>   (HK_ENC_PUBLIC_KEY в окружении)\nnode filecrypt.js decrypt <вход> <выход> <файл_приватного_ключа>'); process.exit(2); }
  } catch (e) { console.error('Ошибка: ' + e.message); process.exit(1); }
}
