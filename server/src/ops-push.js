// Push владельцу платформы (суперадмину) о жизни сервера — приходит, даже когда панель закрыта:
//  • сбои и нагрузка: те же предупреждения, что на странице «Мониторинг» (база, диск, память, процессор, ошибки, копии);
//  • изменения в панели, сделанные другими админами, и тревожные события безопасности (неудачный вход, восстановление доступа);
//  • перезапуск сервера и простой после падения (по «пульсу», который сервер записывает раз в минуту).
// Проверка идёт на сервере по таймеру: открывать панель не нужно.
import { pushToUsers } from './push.js';
import { monitorSnapshot } from './routes/monitor.js';
import { actionRu } from './action-ru.js';
import { panelTr } from './panel-lang.js';

/** Суперадмины, у которых на телефоне включены уведомления панели и не отключён этот вид (шестерёнка в «Уведомлениях»). */
async function owners(db, kind) {
  return (await db.query(`SELECT DISTINCT u.id FROM panel_push_subscriptions s JOIN users u ON u.id = s.user_id
     WHERE u.status = 'active' AND u.role = 'superadmin'
       AND NOT EXISTS (SELECT 1 FROM panel_push_prefs p WHERE p.user_id = u.id AND $1 = ANY(p.off))`, [kind])).rows.map((r) => r.id);
}

/** Виды push только для владельца: ключ → подпись в настройках. */
export const OWNER_KINDS = [
  ['ops_alerts', 'Сбои и нагрузка сервера', 'База, диск, память, процессор, ошибки, резервные копии.'],
  ['ops_restart', 'Перезапуск и падение сервера', 'Сколько сервер не работал.'],
  ['ops_changes', 'Изменения других админов', 'Блокировки, тарифы, модерация, настройки.'],
  ['ops_security', 'Безопасность', 'Неудачный вход, восстановление доступа, консоль, скачивание копий.'],
];
const SECURITY = ['recovery.start', 'recovery.complete', 'key.added', 'owner.init', 'console.open', 'console.file', 'console.download', 'backup.download', 'audit.export'];
/** msg: (tr) => сообщение; tr переводит на язык панели этого телефона (словарь admin/i18n-panel.js). */
const send = (app, ids, msg) => pushToUsers(app, ids, (lang) => ({ ...msg(panelTr(lang)), kind: 'panel' }), { table: 'panel_push_subscriptions' });

// ---- Сбои и нагрузка ----
const OK_RU = {
  db_down: 'База данных снова отвечает.', db_slow: 'База данных снова отвечает быстро.', db_conns: 'Подключений к базе снова в норме.',
  disk_full: 'Место на диске снова в норме.', disk_high: 'Место на диске снова в норме.', mem_high: 'Память снова в норме.',
  load_high: 'Нагрузка процессора снова в норме.', errors_5xx: 'Ошибок сервера больше нет.', login_attack: 'Попытки входа прекратились.',
  backup_none: 'Резервная копия появилась.', backup_old: 'Появилась свежая резервная копия.', backup_unreadable: 'Папка резервных копий снова доступна.',
  backup_s3_unverified: 'Контрольная сумма копии в S3 подтверждена.', backup_s3_failed: 'Копия снова отправляется в S3.', backup_s3_old: 'Свежая копия отправлена в S3.', file_key_missing: 'Ключ шифрования файлов задан.',
  test_sms: 'Тестовый SMS код выключен.',
};
const GONE_TICKS = 3;          // предупреждение снято, если его нет 3 проверки подряд (защита от «мигания»)
const CRIT_REPEAT = 3600e3;    // срочное, если не уходит, напоминаем раз в час
export const opsState = { alerts: new Map(), first: true, auditId: null };

export async function opsAlertsTick(app, snapshot = monitorSnapshot) {
  const ids = await owners(app.db, 'ops_alerts');
  if (!ids.length) { opsState.alerts.clear(); opsState.first = true; return; }
  const m = await snapshot(app);
  const cur = new Map(m.alerts.filter((a) => a.level !== 'info').map((a) => [a.code, a]));
  const now = Date.now();
  for (const [code, a] of cur) {
    const p = opsState.alerts.get(code);
    const fresh = !p || (p.level === 'warn' && a.level === 'crit');
    const repeat = p && a.level === 'crit' && now - p.at > CRIT_REPEAT;
    if (fresh || repeat) {
      // Сразу после запуска сервера сообщаем только о срочном: «внимание», которое было и раньше, уже приходило.
      if (!opsState.first || a.level === 'crit') {
        await send(app, ids, (tr) => ({ title: tr(a.level === 'crit' ? 'Сбой на сервере' : 'Внимание: сервер'), body: tr(a.text), tag: 'ops-' + code, open: 'monitor' }));
      }
      opsState.alerts.set(code, { level: a.level, at: now, gone: 0 });
    } else { p.level = a.level; p.gone = 0; }
  }
  for (const [code, p] of opsState.alerts) {
    if (cur.has(code)) continue;
    if (++p.gone < GONE_TICKS) continue;
    opsState.alerts.delete(code);
    await send(app, ids, (tr) => ({ title: tr('Сервер: снова в норме'), body: tr(OK_RU[code] || 'Предупреждение снято.'), tag: 'ops-' + code, open: 'monitor' }));
  }
  opsState.first = false;
}

// ---- Изменения в панели и безопасность ----
// Не присылаем: личные настройки вида, просмотры, служебные отметки.
const QUIET = ['settings.dim', 'settings.blur', 'review.doc_view', 'panel.push.on', 'console.close', 'hk.call.end', 'staff.chat_on', 'staff.chat_off'];
// О них сообщаем, кто бы ни сделал (в том числе другой владелец или система).
const ALWAYS = ['recovery.start', 'recovery.complete', 'key.added', 'owner.init', 'emergency.rollback', 'platform.disable', 'platform.enable',
  'maintenance.enable', 'maintenance.disable', 'console.open', 'console.file', 'console.download', 'backup.download', 'audit.export'];

export async function opsAuditTick(app) {
  const { db } = app;
  if (opsState.auditId === null) { // первый проход: только запоминаем, докуда журнал уже прочитан
    opsState.auditId = (await db.query('SELECT coalesce(max(id), 0)::bigint AS id FROM audit_log')).rows[0].id;
    return;
  }
  // Верхняя граница фиксируется до чтения, новые записи останутся на следующий проход.
  const last = (await db.query('SELECT coalesce(max(id), 0)::bigint AS id FROM audit_log')).rows[0].id;
  const rows = (await db.query(`SELECT l.id, l.action, l.result, l.actor_id, coalesce(u.display_name, '') AS who
      FROM audit_log l LEFT JOIN users u ON u.id = l.actor_id
     WHERE l.id > $1 AND l.id <= $4 AND (
           (l.actor_role = 'admin' AND l.result = 'ok' AND l.action <> ALL($2::text[]))
        OR (l.action IN ('panel.login', 'panel.stepup') AND l.result <> 'ok')
        OR (l.action = ANY($3::text[]) AND l.result = 'ok'))
     ORDER BY l.id LIMIT 200`, [opsState.auditId, QUIET, ALWAYS, last])).rows;
  const nextId = rows.length === 200 ? rows[rows.length - 1].id : last;
  if (!rows.length) { opsState.auditId = nextId; return; }
  const sec = new Set(await owners(db, 'ops_security')), chg = new Set(await owners(db, 'ops_changes'));
  const isSec = (r) => r.result !== 'ok' || SECURITY.includes(r.action);
  for (const uid of new Set([...sec, ...chg])) {
    // Свои действия владельцу не присылаем; неудачный вход присылаем всегда — кто-то мог пытаться войти под его именем.
    const mine = rows.filter((r) => (r.actor_id !== uid || r.result !== 'ok') && (isSec(r) ? sec.has(uid) : chg.has(uid)));
    if (!mine.length) continue;
    const line = (r, tr) => r.result !== 'ok' ? `${tr('Неудачная попытка')}: ${tr(actionRu(r.action)).toLowerCase()}${r.who ? ', ' + r.who : ''}` : `${r.who || tr('Система')}: ${tr(actionRu(r.action))}`;
    if (mine.length <= 3) {
      for (const r of mine) {
        const bad = r.result !== 'ok';
        await send(app, [uid], (tr) => ({ title: tr(bad ? 'Безопасность: неудачный вход' : 'Изменение в панели'), body: line(r, tr), tag: 'audit-' + r.id, open: bad ? 'seclog' : 'audit' }));
      }
    } else {
      await send(app, [uid], (tr) => ({ title: tr(`Изменений в панели: ${mine.length}`), body: mine.slice(0, 3).map((r) => line(r, tr)).join('\n') + '\n…', tag: 'audit-batch', open: 'audit' }));
    }
  }
  opsState.auditId = nextId;
}

// ---- Пульс сервера: перезапуск и простой ----
export async function heartbeat(db, clean = false) {
  await db.query(`INSERT INTO ops_state(key, value, updated_at) VALUES('heartbeat', $1, now())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify({ clean })]);
}

/** Вызывается при запуске: читает прошлый пульс и сообщает владельцу о перезапуске или простое. */
export async function bootReport(app) {
  const { db } = app;
  const r = (await db.query(`SELECT value, extract(epoch FROM now() - updated_at)::int AS ago FROM ops_state WHERE key = 'heartbeat'`)).rows[0];
  await heartbeat(db);
  if (!r) return null;
  const min = Math.max(1, Math.round(r.ago / 60));
  const msg = (tr) => r.value?.clean
    ? { title: tr('Сервер перезапущен'), body: tr(`Штатный перезапуск (обновление или команда). Сервер не работал около ${min} мин. Сейчас всё работает.`), tag: 'ops-boot', open: 'monitor' }
    : { title: tr('Сбой: сервер падал'), body: tr(`Сервер остановился аварийно и не отвечал около ${min} мин. Сейчас он снова работает. Проверьте «Мониторинг».`), tag: 'ops-boot', open: 'monitor' };
  const ids = await owners(db, 'ops_restart');
  if (ids.length) await send(app, ids, msg);
  return msg(panelTr('ru'));
}
