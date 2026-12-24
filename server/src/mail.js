// Отправка писем по SMTP без внешних зависимостей. Какие письма и кому — src/mail-notify.js и восстановление пароля (routes/public.js).
// Настройка в /etc/healkap/healkap.env:
//   HK_SMTP_URL=smtps://пользователь:пароль@smtp.example.com:465   (TLS сразу)
//   HK_SMTP_URL=smtp://пользователь:пароль@smtp.example.com:587    (STARTTLS; без него на чужой сервер не отправляем)
//   HK_MAIL_FROM="HealKap <no-reply@ваш-домен>"
// Логин и пароль в адресе — в URL-кодировке (например, @ → %40). Без HK_SMTP_URL восстановление по почте выключено.
import net from 'node:net';
import tls from 'node:tls';
import { randomBytes } from 'node:crypto';

export const mailEnabled = (cfg) => !!cfg.smtpUrl;

function reader(sock) {
  let buf = '', waiters = [], lines = [], err = null;
  const pump = () => {
    while (waiters.length) {
      const i = lines.findIndex((l) => /^\d{3} /.test(l));   // последняя строка ответа: «250 …», а не «250-…»
      if (i < 0) { if (err) waiters.shift().reject(err); else return; continue; }
      const got = lines.splice(0, i + 1), code = Number(got[i].slice(0, 3));
      waiters.shift().resolve({ code, text: got.join('\n') });
    }
  };
  const onData = (d) => { buf += d.toString('utf8'); const parts = buf.split('\r\n'); buf = parts.pop(); lines.push(...parts); pump(); };
  const onEnd = (e) => { err = e || new Error('smtp connection closed'); pump(); };
  sock.on('data', onData); sock.on('error', onEnd); sock.on('close', () => onEnd());
  return {
    next: () => new Promise((resolve, reject) => { waiters.push({ resolve, reject }); pump(); }),
    detach: () => { sock.off('data', onData); },
  };
}

// Заголовок не из ASCII: кодированные слова RFC 2047 не длиннее 75 знаков, каждое на своей строке. Буквы и эмодзи не разрываем.
const enc = (s) => {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const parts = [''];
  for (const ch of s) {
    if (Buffer.byteLength(parts.at(-1) + ch) > 39) parts.push('');   // 39 байт = 52 знака base64: строка с «Subject: » короче 76
    parts[parts.length - 1] += ch;
  }
  return parts.map((x) => `=?UTF-8?B?${Buffer.from(x).toString('base64')}?=`).join('\r\n ');
};
const addr = (s) => (/<([^>]+)>/.exec(s) || [null, s])[1].trim();

/** Письмо одному адресату. Ошибка — исключение (вызывающий решает, что сказать пользователю). */
export async function sendMail(cfg, { to, subject, text }) {
  if (!cfg.smtpUrl) throw new Error('smtp not configured');
  if (/[\r\n]/.test(to + subject)) throw new Error('bad header');
  const u = new URL(cfg.smtpUrl), secure = u.protocol === 'smtps:', host = u.hostname, port = Number(u.port) || (secure ? 465 : 587);
  const user = decodeURIComponent(u.username), pass = decodeURIComponent(u.password);
  const local = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  const from = cfg.mailFrom || `HealKap <no-reply@${cfg.domain}>`;
  let sock = secure ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
  sock.setTimeout(20000, () => sock.destroy(new Error('smtp timeout')));
  let r = reader(sock);
  const cmd = async (line, ok = [250]) => {
    if (line != null) sock.write(line + '\r\n');
    const res = await r.next();
    if (!ok.includes(res.code)) throw new Error(`smtp ${res.code}: ${res.text.slice(0, 200)}`);
    return res;
  };
  try {
    await cmd(null, [220]);
    let ehlo = await cmd(`EHLO ${cfg.domain || 'localhost'}`);
    if (!secure) {
      if (/STARTTLS/i.test(ehlo.text)) {
        await cmd('STARTTLS', [220]); r.detach();
        sock = tls.connect({ socket: sock, servername: host }); await new Promise((ok, no) => { sock.once('secureConnect', ok); sock.once('error', no); });
        r = reader(sock); sock.write(`EHLO ${cfg.domain || 'localhost'}\r\n`); ehlo = await r.next();
      } else if (!local) throw new Error('smtp server does not offer STARTTLS');   // пароль и ссылка не уходят открытым текстом
    }
    if (user) await cmd('AUTH PLAIN ' + Buffer.from(`\0${user}\0${pass}`).toString('base64'), [235]);
    await cmd(`MAIL FROM:<${addr(from)}>`);
    await cmd(`RCPT TO:<${addr(to)}>`, [250, 251]);
    await cmd('DATA', [354]);
    const body = Buffer.from(text.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
    const msg = [`From: ${from}`, `To: ${to}`, `Subject: ${enc(subject)}`, `Date: ${new Date().toUTCString()}`,
      `Message-ID: <${randomBytes(12).toString('hex')}@${cfg.domain || 'localhost'}>`, 'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', body].join('\r\n');
    await cmd(msg + '\r\n.');
    sock.write('QUIT\r\n');
  } finally { setTimeout(() => sock.destroy(), 200).unref?.(); }
}
