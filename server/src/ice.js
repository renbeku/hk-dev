// Серверы для установки соединения при звонках (WebRTC).
// Свой TURN (coturn, ставится install.sh) работает по общему секрету: каждому пользователю выдаётся
// временный логин и пароль на несколько часов (схема «TURN REST API»). Постоянного пароля в приложении нет.
import { createHmac } from 'node:crypto';

const TTL_SEC = 6 * 3600;

export function iceFor(cfg, userId) {
  if (!cfg.turnSecret || !cfg.turnHost) return cfg.iceServers;
  const username = `${Math.floor(Date.now() / 1000) + TTL_SEC}:${String(userId || 'anon').slice(0, 8)}`;
  const credential = createHmac('sha1', cfg.turnSecret).update(username).digest('base64');
  const h = cfg.turnHost, p = cfg.turnPort;
  const urls = [`turn:${h}:${p}?transport=udp`, `turn:${h}:${p}?transport=tcp`];
  // TURN поверх TLS (порт 5349) проходит даже через сети, где открыт только HTTPS.
  if (cfg.turnTlsPort) urls.push(`turns:${h}:${cfg.turnTlsPort}?transport=tcp`);
  return [{ urls: `stun:${h}:${p}` }, { urls, username, credential }, ...cfg.iceServers];
}
