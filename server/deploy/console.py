#!/usr/bin/env python3
"""Консоль сервера для панели владельца HealKap.

Отдельная служба healkap-console от root, включена постоянно (решение владельца: консоль нужна,
когда под рукой нет терминала). Аварийно выключить: healkap-console off, включить снова: healkap-console on.
Слушает только локальный Unix-сокет. Подключиться может лишь процесс службы API (проверка SO_PEERCRED).
API служба не доверяет: новый сеанс открывается только по подписи ключа владельца (passkey, Face ID). Служба сама
выдаёт одноразовый запрос и сама проверяет подпись по списку ключей /etc/healkap/console-keys.json (только root).

Каждый сеанс — свой bash в своём терминале (pty). Сеанс живёт отдельно от подключения:
если API перезапустится (например, во время `bash install.sh`, запущенного из этой же консоли),
команда продолжит работать, а панель переподключится и дочитает вывод с того места, где остановилась.
Сеанс закрывается: по команде exit, по кнопке закрытия, через 15 минут без ввода и вывода,
или через 10 минут, если к нему никто не подключён.

Протокол кадров: 1 байт типа + 4 байта длины (big-endian) + данные.
  c — запрос для подписи ключом                → c {"challenge"} (одноразовый, действует 2 минуты)
  o — открыть сеанс {"cols","rows","response"} → s {"token"}, затем d/x (response — подпись этого запроса)
  a — подключиться к сеансу {"token","offset"} → s {"token","offset"}, затем d/x
  i — ввод: 32 символа токена + байты
  r — размер {"token","cols","rows"}
  k — закрыть сеанс {"token"}
  от службы: d — 8 байт смещения + вывод, x — сеанс завершён {"code"} или {"error"}
  f — файлы {"token","op":list|read|write|rename|mkdir|newfile|delete,...} → f JSON (нужен открытый сеанс)
  g — скачать файл {"token","path"}                → h {"size","name"}, куски G, конец g
  b — резервные копии {"op":list|run|get,"name"}   → b JSON (get: как g, только из папки копий)
"""
import asyncio, base64, fcntl, json, os, pty, pwd, grp, re, secrets, shutil, signal, socket, stat, struct, sys, tempfile, termios, time

SOCK = os.environ.get('HK_CONSOLE_SOCKET', '/run/healkap-console/console.sock')
ALLOW_USER = os.environ.get('HK_CONSOLE_ALLOW_USER', 'healkap')
SHELL = os.environ.get('HK_CONSOLE_SHELL', '/bin/bash')
CWD = os.environ.get('HK_CONSOLE_CWD', '/opt/healkap')
IDLE = int(os.environ.get('HK_CONSOLE_IDLE', '900'))          # без ввода и вывода, секунд
DETACHED = int(os.environ.get('HK_CONSOLE_DETACHED', '600'))  # без подключения, секунд
MAX_SESSIONS = 3
BACKUP_DIR = os.environ.get('HK_CONSOLE_BACKUP_DIR', '/var/backups/healkap')
BACKUP_CMD = os.environ.get('HK_CONSOLE_BACKUP_CMD', 'systemctl start healkap-backup.service').split()
S3_CMD = os.environ.get('HK_CONSOLE_S3_CMD', '/usr/local/bin/healkap-s3')   # list-json | get <имя> <куда>
# Откат базы к копии: отдельная разовая служба systemd (её не оборвут перезапуски API и консоли). В тестах — своя команда.
ROLLBACK_CMD = (os.environ.get('HK_CONSOLE_ROLLBACK_CMD') or
                'systemd-run --unit=healkap-rollback --collect --no-block --quiet bash ' + os.path.join(CWD, 'scripts/rollback.sh')).split()
KEY_DIR = os.environ.get('HK_CONSOLE_KEY_DIR', '/run')   # ключ — только в памяти (tmpfs), 600, стирается сразу после расшифровки
TRUST_FILE = os.environ.get('HK_CONSOLE_KEYS', '/etc/healkap/console-keys.json')   # пишет только root: healkap-console trust
NODE = os.environ.get('HK_CONSOLE_NODE', 'node')
VERIFY_JS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'console-verify.js')
CHALLENGE_TTL = int(os.environ.get('HK_CONSOLE_CHALLENGE_TTL', '120'))
# По этому началу панель отличает запрос консоли от обычного входа: взломанный API не сможет выдать одно за другое.
CHALLENGE_PREFIX = b'hk-console-v1|'
READ_MAX = 2 * 1024 * 1024        # открыть в редакторе
BUF = 512 * 1024   # сколько последнего вывода хранится для переподключения
sessions = {}
challenges = {}   # выданные и ещё не использованные запросы: challenge -> до какого времени действует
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
                   'PATH': '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
                   'HK_IN_CONSOLE': '1'}   # install.sh, запущенный отсюда, не перезапускает службу консоли (иначе оборвал бы себя)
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
        # Группа bash — его собственный pid. getpgid сразу после запуска вернул бы группу самой службы, и сигнал завершил бы её.
        for fn in (lambda: os.killpg(self.pid, signal.SIGHUP), lambda: os.kill(self.pid, signal.SIGHUP)):
            try:
                fn()
            except OSError:
                pass
        # bash, который ещё запускается, может пропустить SIGHUP: тогда закрытая консоль осталась бы работать. Через 2 секунды завершаем принудительно.
        asyncio.get_running_loop().call_later(2, self.force)

    def force(self):
        if self.token in sessions:   # сеанс не завершён, значит, процесс ещё наш: finish() забирает его и убирает сеанс
            try:
                os.kill(self.pid, signal.SIGKILL)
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


# ---- Файлы (кнопка-папка в консоли). Только при открытом сеансе консоли: значит, служба уже проверила ключ владельца. ----
class FsError(Exception):
    pass


def _path(p):
    p = str(p or '')
    if not p.startswith('/') or '\x00' in p:
        raise FsError('bad_path')
    return os.path.normpath(p)


def _name(n):
    n = str(n or '')
    if not n or n in ('.', '..') or '/' in n or '\x00' in n or len(n) > 255:
        raise FsError('bad_name')
    return n


def _owner(uid, gid):
    try:
        u = pwd.getpwuid(uid).pw_name
    except KeyError:
        u = str(uid)
    try:
        g = grp.getgrgid(gid).gr_name
    except KeyError:
        g = str(gid)
    return f'{u}:{g}'


def fs_op(o):
    op = o.get('op')
    if op == 'list':
        d = _path(o.get('path'))
        items = []
        with os.scandir(d) as it:
            for e in it:
                try:
                    st = e.stat(follow_symlinks=True)
                    kind = 'dir' if stat.S_ISDIR(st.st_mode) else 'file' if stat.S_ISREG(st.st_mode) else 'other'
                except OSError:
                    st = e.stat(follow_symlinks=False); kind = 'broken'
                items.append({'name': e.name, 'type': kind, 'link': e.is_symlink(), 'size': st.st_size, 'mtime': int(st.st_mtime),
                              'mode': stat.filemode(st.st_mode), 'owner': _owner(st.st_uid, st.st_gid)})
                if len(items) >= 5000:
                    break
        items.sort(key=lambda x: (x['type'] != 'dir', x['name'].lower()))
        return {'path': d, 'items': items}
    if op == 'read':
        f = _path(o.get('path')); st = os.stat(f)
        if not stat.S_ISREG(st.st_mode):
            raise FsError('not_file')
        if st.st_size > READ_MAX:
            return {'path': f, 'size': st.st_size, 'tooBig': True, 'mtime': str(st.st_mtime_ns)}
        with open(f, 'rb') as fh:
            data = fh.read()
        try:
            if b'\x00' in data[:8192]:
                raise UnicodeDecodeError('utf-8', b'', 0, 1, 'nul')
            text = data.decode('utf-8')
        except UnicodeDecodeError:
            return {'path': f, 'size': st.st_size, 'binary': True, 'mtime': str(st.st_mtime_ns)}
        return {'path': f, 'size': st.st_size, 'text': text, 'mtime': str(st.st_mtime_ns)}
    if op == 'write':
        f = _path(o.get('path')); text = str(o.get('text', ''))
        st = os.stat(f)
        if not stat.S_ISREG(st.st_mode):
            raise FsError('not_file')
        if o.get('mtime') is not None and int(o['mtime']) != st.st_mtime_ns:
            raise FsError('changed')   # файл изменился, пока был открыт в редакторе
        tmp = os.path.join(os.path.dirname(f), f'.{os.path.basename(f)}.hk-{secrets.token_hex(4)}')
        with open(tmp, 'wb') as fh:
            fh.write(text.encode('utf-8'))
        os.chown(tmp, st.st_uid, st.st_gid); os.chmod(tmp, stat.S_IMODE(st.st_mode))
        os.replace(tmp, f)   # атомарно: файл никогда не бывает записан наполовину
        return {'ok': True, 'mtime': str(os.stat(f).st_mtime_ns)}
    if op == 'rename':
        f = _path(o.get('path')); to = os.path.join(os.path.dirname(f), _name(o.get('name')))
        if os.path.lexists(to):
            raise FsError('exists')
        os.rename(f, to)
        return {'ok': True, 'path': to}
    if op in ('mkdir', 'newfile'):
        to = os.path.join(_path(o.get('path')), _name(o.get('name')))
        if os.path.lexists(to):
            raise FsError('exists')
        if op == 'mkdir':
            os.mkdir(to, 0o755)
        else:
            os.close(os.open(to, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644))
        return {'ok': True, 'path': to}
    if op == 'delete':
        f = _path(o.get('path'))
        if f == '/' or f in ('/bin', '/boot', '/etc', '/lib', '/lib64', '/proc', '/root', '/sbin', '/sys', '/usr', '/var', '/dev', '/run', '/home', '/opt'):
            raise FsError('protected')
        if os.path.isdir(f) and not os.path.islink(f):
            shutil.rmtree(f)
        else:
            os.unlink(f)
        return {'ok': True}
    raise FsError('bad_op')


async def send_file(writer, f):
    """Скачивание по частям: G — кусок файла (до 1 МБ), g — конец. Любой размер, память не растёт."""
    st = os.stat(f)
    if not stat.S_ISREG(st.st_mode):
        raise FsError('not_file')
    fh = open(f, 'rb')
    writer.write(jframe('h', {'size': st.st_size, 'name': os.path.basename(f)}))
    loop = asyncio.get_running_loop()
    try:
        while True:
            chunk = await loop.run_in_executor(None, fh.read, 1024 * 1024)
            if not chunk:
                break
            writer.write(frame('G', chunk)); await writer.drain()
    finally:
        fh.close()
    writer.write(frame('g'))


def backups():
    out = []
    try:
        for e in os.scandir(BACKUP_DIR):
            if e.name.startswith('healkap-backup-') and (e.name.endswith('.tar.gz') or e.name.endswith('.tar.gz.enc')) and e.is_file():
                st = e.stat(); out.append({'name': e.name, 'size': st.st_size, 'mtime': int(st.st_mtime)})
    except FileNotFoundError:
        pass
    return sorted(out, key=lambda x: -x['mtime'])


async def run_backup():
    p = await asyncio.create_subprocess_exec(*BACKUP_CMD, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    try:
        out, _ = await asyncio.wait_for(p.communicate(), 900)
    except asyncio.TimeoutError:
        p.kill(); return {'error': 'timeout'}
    return {'ok': p.returncode == 0, 'code': p.returncode, 'output': out.decode('utf-8', 'replace')[-2000:], 'backups': backups()[:5]}


S3_NAME = re.compile(r'^healkap-backup-[0-9A-Za-z_.-]+\.tar\.gz\.enc$')


async def s3_cmd(*args, timeout=60):
    if not os.path.exists(S3_CMD):
        return 1, 'no_s3_cmd'
    p = await asyncio.create_subprocess_exec(S3_CMD, *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    try:
        out, _ = await asyncio.wait_for(p.communicate(), timeout)
    except asyncio.TimeoutError:
        p.kill(); return 1, 'timeout'
    return p.returncode, out.decode('utf-8', 'replace')


async def s3_list():
    code, out = await s3_cmd('list-json')
    if code != 0:
        return {'enabled': True, 'error': out.strip().splitlines()[-1][:300] if out.strip() else 'failed'}
    try:
        return json.loads(out.strip().splitlines()[-1])
    except (ValueError, IndexError):
        return {'enabled': True, 'error': 'bad_output'}


async def s3_get(name):
    """Скачать копию из S3 в папку копий: оттуда её отдаёт обычная кнопка «Скачать»."""
    if not S3_NAME.match(name):
        return {'error': 'bad_name'}
    if not any(b['name'] == name for b in backups()):
        code, out = await s3_cmd('get', name, os.path.join(BACKUP_DIR, name), timeout=900)
        if code != 0:
            return {'error': 's3_failed', 'message': out.strip().splitlines()[-1][:300] if out.strip() else ''}
    return {'ok': True, 'name': name}


KEY_RE = re.compile(r'^[A-Za-z0-9+/=\s-]{40,10000}$')


async def rollback(name, key):
    """Откатить базу к копии из S3 (или из папки копий). Ключ пишется во временный файл и стирается сценарием."""
    if not S3_NAME.match(name):
        return {'error': 'bad_name'}
    if not isinstance(key, str) or not KEY_RE.match(key):
        return {'error': 'bad_key'}
    status = os.path.join(BACKUP_DIR, 'rollback-status.json')
    try:
        with open(status) as f:
            cur = json.load(f)
        if cur.get('state') == 'running' and time.time() - os.path.getmtime(status) < 3600:
            return {'error': 'busy'}
    except (OSError, ValueError):
        pass
    got = await s3_get(name)
    if not got.get('ok'):
        return got
    try:   # «в очереди» — чтобы панель сразу видела новый откат, а не итог прошлого
        with open(status + '.part', 'w') as f:
            json.dump({'id': 'queued', 'state': 'running', 'step': 'queued', 'name': name, 'error': '',
                       'at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}, f)
        try:
            shutil.chown(status + '.part', group=os.stat(BACKUP_DIR).st_gid)
        except (OSError, LookupError):
            pass
        os.chmod(status + '.part', 0o640); os.replace(status + '.part', status)
    except OSError:
        pass
    fd, kpath = tempfile.mkstemp(prefix='healkap-rb-', suffix='.key', dir=KEY_DIR)
    with os.fdopen(fd, 'w') as f:
        f.write(key)
    p = await asyncio.create_subprocess_exec(*ROLLBACK_CMD, os.path.join(BACKUP_DIR, name), kpath, status,
                                             stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    out, _ = await p.communicate()
    if p.returncode != 0:
        try:
            os.unlink(kpath)
        except OSError:
            pass
        return {'error': 'start_failed', 'message': out.decode('utf-8', 'replace').strip()[-300:]}
    return {'ok': True, 'name': name}


# ---- Подтверждение ключом: служба проверяет его сама, без участия API. ----
class KeyRefused(Exception):
    pass


def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b'=').decode()


def new_challenge():
    now = time.monotonic()
    for c, until in list(challenges.items()):
        if until < now:
            challenges.pop(c, None)
    while len(challenges) >= 20:
        challenges.pop(next(iter(challenges)))
    c = b64u(CHALLENGE_PREFIX + secrets.token_bytes(32))
    challenges[c] = now + CHALLENGE_TTL
    return c


async def check_key(resp):
    """Подпись ключа владельца под одноразовым запросом этой службы. Любая неясность — отказ."""
    if not isinstance(resp, dict) or not isinstance(resp.get('response'), dict):
        raise KeyRefused('key_required')
    try:
        raw = str(resp['response'].get('clientDataJSON') or '')
        challenge = json.loads(base64.urlsafe_b64decode(raw + '=' * (-len(raw) % 4)))['challenge']
        until = challenges.pop(challenge, None)   # одноразовый: сгорает и при неудаче
    except (ValueError, KeyError, TypeError):
        raise KeyRefused('key_failed')
    if until is None or until < time.monotonic():
        raise KeyRefused('challenge_expired')
    try:
        with open(TRUST_FILE) as f:
            trust = json.load(f)
        keys = {k['id']: k['publicKey'] for k in trust['keys']}
        origin, rp = trust['origin'], trust['rpId']
    except (OSError, ValueError, KeyError, TypeError) as e:
        print(f'healkap-console: список ключей не прочитан: {e}', file=sys.stderr, flush=True)
        raise KeyRefused('no_keys')
    if not keys:
        raise KeyRefused('no_keys')
    pub = keys.get(str(resp.get('id')))
    if not pub:
        raise KeyRefused('key_untrusted')
    data = json.dumps({'response': resp, 'challenge': challenge, 'origin': origin, 'rpId': rp, 'publicKey': pub}).encode()
    try:
        p = await asyncio.create_subprocess_exec(NODE, VERIFY_JS, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.DEVNULL)
    except OSError as e:
        print(f'healkap-console: проверка ключа не запустилась: {e}', file=sys.stderr, flush=True)
        raise KeyRefused('key_failed')
    try:
        await asyncio.wait_for(p.communicate(data), 15)
    except asyncio.TimeoutError:
        p.kill()
        raise KeyRefused('key_failed')
    if p.returncode != 0:
        raise KeyRefused('key_failed')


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
            if n > 8 * 1024 * 1024:
                return
            body = await reader.readexactly(n) if n else b''
            if k == 'c':
                writer.write(jframe('c', {'challenge': new_challenge()}))
            elif k == 'o':
                o = json.loads(body)
                try:
                    await check_key(o.get('response') if isinstance(o, dict) else None)
                except KeyRefused as e:
                    writer.write(jframe('x', {'error': str(e)})); return
                if len(sessions) >= MAX_SESSIONS:
                    writer.write(jframe('x', {'error': 'too_many'})); return
                mine = Session(o.get('cols', 80), o.get('rows', 24)); mine.attach(writer, 0)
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
            elif k in ('f', 'g'):   # f — файловая операция (ответ f JSON), g — скачать файл (ответ h {size,name}, куски G, конец g; или f с ошибкой)
                o = json.loads(body)
                try:
                    if str(o.get('token')) not in sessions:
                        raise FsError('no_session')
                    if k == 'f':
                        writer.write(jframe('f', fs_op(o)))
                    else:
                        await send_file(writer, _path(o.get('path')))
                except FsError as e:
                    writer.write(jframe('f', {'error': str(e)}))
                except FileNotFoundError:
                    writer.write(jframe('f', {'error': 'not_found'}))
                except PermissionError:
                    writer.write(jframe('f', {'error': 'denied'}))
                except IsADirectoryError:
                    writer.write(jframe('f', {'error': 'is_dir'}))
                except NotADirectoryError:
                    writer.write(jframe('f', {'error': 'not_dir'}))
                except OSError as e:
                    writer.write(jframe('f', {'error': 'os', 'message': e.strerror or str(e)}))
            elif k == 'b':   # резервные копии: {"op":"list"|"run"|"get","name"} — без сеанса консоли, только папка копий
                o = json.loads(body); op = o.get('op')
                if op == 'run':
                    writer.write(jframe('b', await run_backup()))
                elif op == 'get':
                    n = str(o.get('name') or '')
                    if not any(b['name'] == n for b in backups()):
                        writer.write(jframe('b', {'error': 'not_found'}))
                    else:
                        await send_file(writer, os.path.join(BACKUP_DIR, n))
                elif op == 's3list':
                    writer.write(jframe('b', await s3_list()))
                elif op == 's3get':
                    writer.write(jframe('b', await s3_get(str(o.get('name') or ''))))
                elif op == 'rollback':
                    writer.write(jframe('b', await rollback(str(o.get('name') or ''), o.get('key'))))
                else:
                    writer.write(jframe('b', {'backups': backups()}))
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
