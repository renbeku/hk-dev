// Шифрование файлов на сервере отдельным ключом HK_FILE_KEY (AES-256-GCM).
// Для файлов, которые сервер должен уметь открыть сам (например, документы к отзывам для модератора):
// защищает от утечки базы и её копий. Ключ лежит только в /etc/healkap/healkap.env и в зашифрованных резервных копиях.
// Формат: iv (12 байт) | тег (16 байт) | шифротекст. AAD привязывает шифротекст к строке и полю: подменить нельзя.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export function parseFileKey(v) {
  if (!v) return null;
  const k = Buffer.from(String(v), 'base64');
  if (k.length !== 32) throw new Error('HK_FILE_KEY: нужен ключ 32 байта в base64 (openssl rand -base64 32)');
  return k;
}
export function sealBuf(key, buf, aad) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
export function openBuf(key, data, aad) {
  const d = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  d.setAAD(Buffer.from(aad)); d.setAuthTag(data.subarray(12, 28));
  return Buffer.concat([d.update(data.subarray(28)), d.final()]);
}
// Короткие строки (имя файла): «fk1.» + base64.
export const sealStr = (key, s, aad) => 'fk1.' + sealBuf(key, Buffer.from(String(s)), aad).toString('base64');
export const openStr = (key, s, aad) => (String(s).startsWith('fk1.') ? openBuf(key, Buffer.from(String(s).slice(4), 'base64'), aad).toString() : String(s));
