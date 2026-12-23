// Проверка подписи ключа (passkey) для службы консоли. Запускает console.py от root, не API.
// Вход (stdin): {"response","challenge","origin","rpId","publicKey"}; код выхода 0 — подпись верна.
import { verifyAuthenticationResponse } from '@simplewebauthn/server';

let raw = '';
for await (const ch of process.stdin) raw += ch;
try {
  const { response, challenge, origin, rpId, publicKey } = JSON.parse(raw);
  const v = await verifyAuthenticationResponse({
    response, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpId, requireUserVerification: true,
    // Счётчик не сверяем: повтор невозможен, запрос службы одноразовый.
    credential: { id: response.id, publicKey: new Uint8Array(Buffer.from(publicKey, 'base64url')), counter: 0 },
  });
  process.exit(v.verified ? 0 : 1);
} catch (e) { console.error('Подпись ключа не принята: ' + e.message); process.exit(1); }
