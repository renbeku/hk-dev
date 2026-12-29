// Гибридное шифрование: X25519 (ECDH) + HKDF-SHA256 + AES-256-GCM.
// Шифровать может любой, у кого есть публичный ключ; расшифровать — только владелец приватного.
// Формат: v1.<эфемерный публичный ключ>.<iv>.<шифртекст+тег>, всё в base64url.
import {
  generateKeyPairSync, verify, createPublicKey, createPrivateKey, diffieHellman, hkdfSync,
  randomBytes, createCipheriv, createDecipheriv, createHash, createHmac, timingSafeEqual,
} from 'node:crypto';

const b64u = (b) => Buffer.from(b).toString('base64url');
const unb64u = (s) => Buffer.from(s, 'base64url');
const INFO = Buffer.from('healkap-hybrid-v1');

export function generateEncKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('x25519');
  return {
    publicKey: Buffer.from(publicKey.export({ type: 'spki', format: 'pem' })).toString('base64'),
    privateKey: Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64'),
  };
}
const pub = (b64) => createPublicKey(Buffer.from(b64, 'base64').toString());
const priv = (b64) => createPrivateKey(Buffer.from(b64, 'base64').toString());

function deriveKey(shared, salt) {
  return Buffer.from(hkdfSync('sha256', shared, salt, INFO, 32));
}

export function encrypt(plaintext, publicKeyB64, aad = '') {
  const eph = generateKeyPairSync('x25519');
  const ephPub = eph.publicKey.export({ type: 'spki', format: 'der' });
  const shared = diffieHellman({ privateKey: eph.privateKey, publicKey: pub(publicKeyB64) });
  const key = deriveKey(shared, ephPub);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(String(plaintext), 'utf8'), c.final(), c.getAuthTag()]);
  return ['v1', b64u(ephPub), b64u(iv), b64u(ct)].join('.');
}

export function decrypt(token, privateKeyB64, aad = '') {
  const [v, e, i, c] = String(token).split('.');
  if (v !== 'v1' || !e || !i || !c) throw new Error('bad ciphertext');
  const ephPub = unb64u(e);
  const shared = diffieHellman({
    privateKey: priv(privateKeyB64),
    publicKey: createPublicKey({ key: ephPub, format: 'der', type: 'spki' }),
  });
  const key = deriveKey(shared, ephPub);
  const buf = unb64u(c);
  const d = createDecipheriv('aes-256-gcm', key, unb64u(i));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(buf.subarray(buf.length - 16));
  return Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]).toString('utf8');
}

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const hmac = (key, s) => createHmac('sha256', key).update(s).digest('hex');
export const newToken = (n = 32) => randomBytes(n).toString('base64url');
export const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

// Симметричное шифрование ключом сервера (для данных, которые показываются супер-админу, например полная почта).
// Ключ выводится из HK_HMAC_KEY через HKDF, отдельной переменной окружения не нужно. Формат: s1.<iv>.<шифртекст+тег>.
const serverKey = (secret) => Buffer.from(hkdfSync('sha256', Buffer.from(String(secret)), Buffer.alloc(0), Buffer.from('healkap-owner-view-v1'), 32));
export function sealServer(plaintext, secret, aad = '') {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', serverKey(secret), iv);
  c.setAAD(Buffer.from(aad));
  return ['s1', b64u(iv), b64u(Buffer.concat([c.update(String(plaintext), 'utf8'), c.final(), c.getAuthTag()]))].join('.');
}
export function openServer(token, secret, aad = '') {
  const [v, i, c] = String(token || '').split('.');
  if (v !== 's1' || !i || !c) return null;
  try {
    const buf = unb64u(c), d = createDecipheriv('aes-256-gcm', serverKey(secret), unb64u(i));
    d.setAAD(Buffer.from(aad)); d.setAuthTag(buf.subarray(buf.length - 16));
    return Buffer.concat([d.update(buf.subarray(0, buf.length - 16)), d.final()]).toString('utf8');
  } catch { return null; }
}

/** Подпись ключом HKS (ECDSA P-256, открытый ключ в сыром виде). Неверный ключ или подпись: ошибка или false. */
export function signedBy(sigPub, text, proof) {
  const p = Buffer.from(sigPub, 'base64'), key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: p.subarray(1, 33).toString('base64url'), y: p.subarray(33, 65).toString('base64url') } });
  return verify('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(proof, 'base64'));
}
