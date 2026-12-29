// scripts/rollback.sh без настоящего сервера: systemctl, psql и остальное подменены, базы — файлы в папке. Проверяется, какая база осталась и что записано в итог.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../scripts/rollback.sh', import.meta.url));
const FAKE = {
  node: 'cp "$3" "$4"',
  shred: 'rm -f "$2"',
  tar: 'touch "$2/db.dump"',
  chgrp: ':',
  sudo: 'shift 2; exec "$@"',
  dropdb: '[ "$FAIL" = dropold ] && [ "$2" = hk_before_rollback ] && exit 1; rm -f "$W/db/$2"',
  createdb: '[ "$FAIL" = createdb ] && exit 1; echo copy > "$W/db/$3"',
  pg_restore: 'cat >/dev/null; [ "$FAIL" != pg_restore ]',
  psql: `q="\${@: -1}"
case "$q" in
  *RENAME*) a=$(echo "$q" | cut -d'"' -f2); b=$(echo "$q" | cut -d'"' -f4); [ "$FAIL" = swap ] && [ "$a" = hk_rollback ] && exit 1; [ -f "$W/db/$a" ] && [ ! -f "$W/db/$b" ] && mv "$W/db/$a" "$W/db/$b";;
  *pg_database*) n=$(echo "$q" | cut -d"'" -f2); [ -f "$W/db/$n" ] && echo 1; exit 0;;
  *"REVOKE ALL"*) [ "$FAIL" != grant ];;
esac`,
  // API «запущен» на той базе, которая стоит на месте в момент запуска.
  systemctl: `case "$1 $2" in
  "start healkap-api") [ "$FAIL" = unit ] && [ "$(cat "$W/db/hk")" = copy ] && exit 1; cat "$W/db/hk" > "$W/api";;
  "stop healkap-api") rm -f "$W/api";;
esac; exit 0`,
  curl: `[ -f "$W/api" ] || exit 7
[ "$FAIL" = health ] && [ "$(cat "$W/api")" = copy ] && exit 22
if [ "$FAIL" = slow ] && [ ! -f "$W/asked" ]; then touch "$W/asked"; exit 7; fi
echo '{"ok":true}'`,
};
// Ожидание 2: скрипт считает целые секунды, поэтому «1» могло кончиться через миг, ещё до второго вопроса к API.
function run(fail = '') {
  const W = mkdtempSync(path.join(tmpdir(), 'hk-rb-'));
  mkdirSync(W + '/bin'); mkdirSync(W + '/db'); writeFileSync(W + '/db/hk', 'live\n'); writeFileSync(W + '/api', 'live\n'); writeFileSync(W + '/a.enc', 'x'); writeFileSync(W + '/key', 'k');
  for (const [n, body] of Object.entries(FAKE)) { writeFileSync(`${W}/bin/${n}`, '#!/bin/bash\n' + body + '\n'); chmodSync(`${W}/bin/${n}`, 0o755); }
  try {
    const r = spawnSync('bash', [script, W + '/a.enc', W + '/key', W + '/status.json'], { env: { ...process.env, PATH: `${W}/bin:${process.env.PATH}`, W, FAIL: fail, HK_DB_NAME: 'hk', HK_PORT: '1', HK_ROLLBACK_WAIT: '2', HK_ROLLBACK_PAUSE: '0.1' }, encoding: 'utf8', timeout: 20000 });
    const s = JSON.parse(readFileSync(W + '/status.json', 'utf8')), read = (f) => (existsSync(W + f) ? readFileSync(W + f, 'utf8').trim() : null);
    return { code: r.status, state: s.state, error: s.error, db: read('/db/hk'), old: read('/db/hk_before_rollback'), api: read('/api'), key: existsSync(W + '/key') };
  } finally { rmSync(W, { recursive: true, force: true }); }
}

test('откат удался только после ответа API, прежняя база сохранена', () => {
  const ok = { code: 0, state: 'ok', error: '', db: 'copy', old: 'live', api: 'copy', key: false };
  assert.deepEqual(run(), ok);
  assert.deepEqual(run('slow'), ok, 'API отвечает не сразу');
});
test('служба запущена, но API не отвечает: прежняя база вернулась, итог failed', () => {
  const back = { code: 1, state: 'failed', error: 'start_failed', db: 'live', old: null, api: 'live', key: false };
  assert.deepEqual(run('health'), back);
  assert.deepEqual(run('unit'), back, 'служба не запустилась');
});
test('сбой на любом шаге записывает failed, сервер остаётся на прежней базе', () => {
  for (const [fail, error] of [['createdb', 'restore_failed'], ['pg_restore', 'restore_failed'], ['grant', 'restore_failed'], ['dropold', 'swap_failed'], ['swap', 'swap_failed']]) {
    assert.deepEqual(run(fail), { code: 1, state: 'failed', error, db: 'live', old: null, api: 'live', key: false }, fail);
  }
});
