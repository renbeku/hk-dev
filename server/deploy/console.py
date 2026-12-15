#!/usr/bin/env python3
"""Консоль сервера для панели владельца HealKap.

Отдельная служба healkap-console от root, по умолчанию ВЫКЛЮЧЕНА:
  healkap-console on | off | status
Слушает только локальный Unix-сокет. Подключиться может лишь процесс службы API
(проверка SO_PEERCRED), а API пускает в консоль только владельца после подтверждения ключом.

Каждый сеанс — свой bash в своём терминале (pty). Сеанс живёт отдельно от подключения:
если API перезапустится (например, во время `bash install.sh`, запущенного из этой же консоли),
команда продолжит работать, а панель переподключится и дочитает вывод с того места, где остановилась.
Сеанс закрывается: по команде exit, по кнопке закрытия, через 15 минут без ввода и вывода,
или через 10 минут, если к нему никто не подключён.

Протокол кадров: 1 байт типа + 4 байта длины (big-endian) + данные.
  o — открыть сеанс {"cols","rows"}          → s {"token"}, затем d/x
  a — подключиться к сеансу {"token","offset"} → s {"token","offset"}, затем d/x
  i — ввод: 32 символа токена + байты
  r — размер {"token","cols","rows"}
  k — закрыть сеанс {"token"}
  от службы: d — 8 байт смещения + вывод, x — сеанс завершён {"code"} или {"error"}
"""
import asyncio, fcntl, json, os, pty, pwd, secrets, signal, socket, struct, sys, termios, time

SOCK = os.environ.get('HK_CONSOLE_SOCKET', '/run/healkap-console/console.sock')
ALLOW_USER = os.environ.get('HK_CONSOLE_ALLOW_USER', 'healkap')
SHELL = os.environ.get('HK_CONSOLE_SHELL', '/bin/bash')
CWD = os.environ.get('HK_CONSOLE_CWD', '/opt/healkap')
IDLE = int(os.environ.get('HK_CONSOLE_IDLE', '900'))          # без ввода и вывода, секунд
DETACHED = int(os.environ.get('HK_CONSOLE_DETACHED', '600'))  # без подключения, секунд
MAX_SESSIONS = 3
BUF = 512 * 1024   # сколько последнего вывода хранится для переподключения
sessions = {}
ended = {}   # завершённые сеансы ещё 2 минуты отдают остаток вывода и код выхода при переподключении


def frame(kind, data=b''):
    return kind.encode() + struct.pack('>I', len(data)) + data


def jframe(kind, obj):
    return frame(kind, json.dumps(obj).encode())


class Session:
    def __init__(self, cols, rows):
        self.token = secrets.token_hex(16)
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            try:
                os.chdir(CWD if os.path.isdir(CWD) else '/')
            except OSError:
                pass
            pw = pwd.getpwuid(os.getuid())
            env = {'TERM': 'xterm-256color', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8', 'HOME': pw.pw_dir, 'USER': pw.pw_name, 'SHELL': SHELL,
                   'PATH': '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'}
            os.execve(SHELL, [SHELL, '-l'], env)
        self.resize(cols, rows)
        self.buf = bytearray(); self.start = 0          # буфер хранит вывод с абсолютного смещения start
        self.sub = None; self.detached_at = time.monotonic(); self.active_at = time.monotonic()
        self.code = None
        asyncio.get_running_loop().add_reader(self.fd, self.on_out)
        sessions[self.token] = self

    @property
    def end(self):
        return self.start + len(self.buf)

    def resize(self, cols, rows):
        cols = max(10, min(int(cols), 500)); rows = max(5, min(int(rows), 300))
        fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
        try:
            os.kill(self.pid, signal.SIGWINCH)
        except OSError:
            pass

    def on_out(self):
        try:
            data = os.read(self.fd, 65536)
        except OSError:
            data = b''
        if not data:
            self.finish(); return
        off = self.end
        self.buf += data
        if len(self.buf) > BUF:
            cut = len(self.buf) - BUF; del self.buf[:cut]; self.start += cut
        self.active_at = time.monotonic()
        self.send(frame('d', struct.pack('>Q', off) + data))

    def send(self, data):
        if self.sub:
            try:
                self.sub.write(data)
            except Exception:
                self.sub = None

    def attach(self, writer, offset):
        if self.sub and self.sub is not writer:
            try:
                self.sub.close()
            except Exception:
                pass
        self.sub = writer
        offset = max(self.start, min(int(offset or 0), self.end))
        writer.write(jframe('s', {'token': self.token, 'offset': offset}))
        if offset < self.end:
            writer.write(frame('d', struct.pack('>Q', offset) + bytes(self.buf[offset - self.start:])))

    def detach(self, writer):
        if self.sub is writer:
            self.sub = None; self.detached_at = time.monotonic()

    def kill(self):
        for fn in (lambda: os.killpg(os.getpgid(self.pid), signal.SIGHUP), lambda: os.kill(self.pid, signal.SIGHUP)):
            try:
                fn()
            except OSError:
                pass

    def finish(self):
        loop = asyncio.get_running_loop()
        try:
            loop.remove_reader(self.fd)
        except Exception:
            pass
        try:
            p, st = os.waitpid(self.pid, os.WNOHANG)
            if not p:   # вывод закрыт, а процесс ещё жив — завершаем принудительно
                os.kill(self.pid, signal.SIGKILL); p, st = os.waitpid(self.pid, 0)
            self.code = os.waitstatus_to_exitcode(st)
        except (ChildProcessError, OSError):
            pass
        try:
            os.close(self.fd)
        except OSError:
            pass
        sessions.pop(self.token, None); self.ended_at = time.monotonic(); ended[self.token] = self
        self.send(jframe('x', {'code': self.code}))
        if self.sub:
            try:
                self.sub.close()
            except Exception:
                pass


def peer_uid(writer):
    sock = writer.get_extra_info('socket')
    return struct.unpack('3i', sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize('3i')))[1]


async def handle(reader, writer):
    mine = None
    try:
        try:
            allowed = pwd.getpwnam(ALLOW_USER).pw_uid
        except KeyError:
            allowed = os.getuid()
        if peer_uid(writer) not in (allowed, 0):
            return
        while True:
            head = await reader.readexactly(5)
            k, n = chr(head[0]), struct.unpack('>I', head[1:])[0]
            if n > 1024 * 1024:
                return
            body = await reader.readexactly(n) if n else b''
            if k == 'o':
                if len(sessions) >= MAX_SESSIONS:
                    writer.write(jframe('x', {'error': 'too_many'})); return
                o = json.loads(body); mine = Session(o.get('cols', 80), o.get('rows', 24)); mine.attach(writer, 0)
            elif k == 'a':
                o = json.loads(body); t = str(o.get('token')); s = sessions.get(t)
                if not s and t in ended:   # уже завершён: остаток вывода и код выхода
                    e = ended[t]; off = max(e.start, min(int(o.get('offset') or 0), e.end))
                    if off < e.end:
                        writer.write(frame('d', struct.pack('>Q', off) + bytes(e.buf[off - e.start:])))
                    writer.write(jframe('x', {'code': e.code})); return
                if not s:
                    writer.write(jframe('x', {'error': 'gone'})); return
                mine = s; s.attach(writer, o.get('offset', 0))
            elif k == 'i':
                s = sessions.get(body[:32].decode('ascii', 'replace'))
                if s:
                    os.write(s.fd, body[32:]); s.active_at = time.monotonic()
                else:
                    writer.write(jframe('x', {'error': 'gone'}))
            elif k == 'r':
                o = json.loads(body); s = sessions.get(str(o.get('token')))
                if s:
                    s.resize(o.get('cols', 80), o.get('rows', 24))
            elif k == 'k':
                s = sessions.get(str(json.loads(body).get('token')))
                if s:
                    s.kill()
            await writer.drain()
    except (asyncio.IncompleteReadError, ConnectionError, ValueError, OSError):
        pass
    finally:
        if mine:
            mine.detach(writer)
        try:
            await writer.drain()
        except Exception:
            pass
        writer.close()


async def reaper():
    while True:
        await asyncio.sleep(15)
        now = time.monotonic()
        for t, e in list(ended.items()):
            if now - e.ended_at > 120:
                ended.pop(t, None)
        for s in list(sessions.values()):
            if now - s.active_at > IDLE or (not s.sub and now - s.detached_at > DETACHED):
                s.kill()


async def main():
    d = os.path.dirname(SOCK)
    os.makedirs(d, exist_ok=True)
    try:
        os.unlink(SOCK)
    except FileNotFoundError:
        pass
    server = await asyncio.start_unix_server(handle, path=SOCK)
    try:   # доступ к сокету: root и группа пользователя API
        gid = pwd.getpwnam(ALLOW_USER).pw_gid
        os.chown(SOCK, 0, gid); os.chmod(SOCK, 0o660); os.chown(d, 0, gid); os.chmod(d, 0o750)
    except (KeyError, PermissionError):
        os.chmod(SOCK, 0o600)
    asyncio.ensure_future(reaper())
    print(f'healkap-console: {SOCK}', flush=True)
    async with server:
        await server.serve_forever()

if __name__ == '__main__':
    signal.signal(signal.SIGCHLD, signal.SIG_DFL)
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        sys.exit(0)
