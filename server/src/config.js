// Вся конфигурация — из переменных окружения. Секретов в коде и репозитории нет.
import { parseFileKey } from './filekey.js';
import { objectStorageConfig } from './object-storage.js';
const env = process.env;
const need = (k) => { if (!env[k]) throw new Error(`Не задана переменная окружения ${k}`); return env[k]; };
const int = (k, d) => (env[k] ? parseInt(env[k], 10) : d);

export function loadConfig() {
  const objectStorage=objectStorageConfig(env);
  const backgroundS3Only=env.HK_BACKGROUND_S3_ONLY==='1',marketS3Only=env.HK_MARKET_S3_ONLY==='1',profileS3Only=env.HK_PROFILE_S3_ONLY==='1',medicalS3Only=env.HK_MEDICAL_S3_ONLY==='1',messengerS3Only=env.HK_MESSENGER_S3_ONLY==='1',feedS3Only=env.HK_FEED_S3_ONLY==='1';
  const externalReady=env.HK_DB_MODE==='external'&&env.HK_STORAGE_SNAPSHOT_BACKUP==='1';
  if((backgroundS3Only&&(!externalReady||objectStorage.system.mode!=='prefer'))||(marketS3Only&&(!externalReady||objectStorage.market.mode!=='prefer'))||(profileS3Only&&(!externalReady||objectStorage.profiles.mode!=='prefer'||objectStorage.organizations.mode!=='prefer'))||(medicalS3Only&&(!externalReady||objectStorage.medical.mode!=='prefer'))||(messengerS3Only&&(!externalReady||objectStorage.messenger.mode!=='prefer'))||(feedS3Only&&(!externalReady||objectStorage.feed.mode!=='prefer')))throw new Error('S3-only pilot requires external DB, class prefer and verified snapshot backup configuration');
  return Object.freeze({
    port: int('HK_PORT', 3100),
    host: env.HK_HOST || '127.0.0.1',
    domain: need('HK_DOMAIN'),                         // healk.site
    panelPushJob: env.HK_PANEL_PUSH_JOB !== '0', // раз в 20 с проверять новые заявки для push панели
    opsPushJob: env.HK_OPS_PUSH_JOB !== '0', // push владельцу: сбои, нагрузка, изменения админов, перезапуск сервера
    panelPath: (env.HK_PANEL_PATH || 'garant').replace(/^\/+|\/+$/g, ''),
    adminPath: (env.HK_ADMIN_PATH || 'master').replace(/^\/+|\/+$/g, ''),   // вход для обычных админов
    entryEnforce: env.HK_ENTRY_ENFORCE === '1',        // сервер сверяет адрес входа с ролью (nginx ставит X-HK-Entry)
    origin: env.HK_ORIGIN || `https://${need('HK_DOMAIN')}`,
    rpId: env.HK_RP_ID || need('HK_DOMAIN'),            // домен для passkey
    rpName: env.HK_RP_NAME || 'HealKap',
    databaseUrl: need('HK_DATABASE_URL'),               // роль приложения
    migrateDatabaseUrl: env.HK_MIGRATE_DATABASE_URL,    // роль-владелец, только для миграций
    appDbRole: env.HK_APP_DB_ROLE || 'healkap_app',
    backgroundS3Only, marketS3Only, profileS3Only, medicalS3Only, messengerS3Only, feedS3Only, objectStorage, // Disabled by default; independent media credentials.
    // Гибридное шифрование: X25519, приватный ключ хранится вне репозитория.
    encPublicKey: need('HK_ENC_PUBLIC_KEY'),            // base64 (PEM spki)
    hmacKey: need('HK_HMAC_KEY'),                       // для поиска по телефону
    fileKey: parseFileKey(env.HK_FILE_KEY),             // шифрование файлов на сервере (документы к отзывам); нет — файлы открыто
    panelSessionHours: int('HK_PANEL_SESSION_HOURS', 12),
    clinicSessionHours: int('HK_CLINIC_SESSION_HOURS', 12),   // рабочий день сотрудника медцентра
    clinicKeyMinutes: int('HK_CLINIC_KEY_MINUTES', 30),        // одноразовый ключ подключения
    appSessionDays: int('HK_APP_SESSION_DAYS', 30),
    stepUpMinutes: int('HK_STEPUP_MINUTES', 5),
    recoveryDelayHours: int('HK_RECOVERY_DELAY_HOURS', 24),
    cooldownHours: int('HK_COOLDOWN_HOURS', 24),         // запрет глобальных изменений после смены ключей
    enrollMinutes: int('HK_ENROLL_MINUTES', 30),
    loginRateMax: int('HK_RATE_LOGIN_MAX', 10),
    deletionDueDays: int('HK_DELETION_DUE_DAYS', 30),
    // Тестовый SMS код приложения. В production оставить пустым.
    testSmsCode: env.HK_TEST_SMS_CODE || '',
    // Мониторинг: диск для проверки свободного места и папка с резервными копиями (healkap-backup-*.tar.gz), читаемая службой.
    monitorServerLabel: env.HK_MONITOR_SERVER_LABEL,
    monitorDbLabel: env.HK_MONITOR_DB_LABEL,
    diskPath: env.HK_DISK_PATH || '/',
    backupDir: env.HK_BACKUP_DIR || '',
    backupRemoteOnly: env.HK_BACKUP_REMOTE_ONLY==='1',
    // Push-уведомления приложения (Web Push, VAPID). Без ключей уведомления выключены, остальное работает.
    // Серверы для установки соединения при звонках (WebRTC). По умолчанию — публичный STUN.
    // Для сетей, где прямое соединение невозможно, сюда добавляют свой TURN: [{"urls":"turn:...","username":"...","credential":"..."}].
    // Свой TURN (coturn): общий секрет с ним, адрес и порты. Без секрета — только iceServers выше.
    turnSecret: env.HK_TURN_SECRET || '',
    turnHost: env.HK_TURN_HOST || env.HK_DOMAIN || '',
    turnPort: int('HK_TURN_PORT', 3478),
    turnTlsPort: env.HK_TURN_TLS === '1' ? int('HK_TURN_TLS_PORT', 5349) : 0,
    iceServers: (() => { try { const v = JSON.parse(env.HK_ICE_SERVERS || 'null'); if (Array.isArray(v) && v.length) return v; } catch {} return [{ urls: 'stun:stun.l.google.com:19302' }]; })(),
    // Консоль сервера в панели владельца: сокет службы healkap-console (она запускается от root и по умолчанию выключена).
    consoleSocket: env.HK_CONSOLE_SOCKET || '/run/healkap-console/console.sock',
    vapidPublicKey: env.HK_VAPID_PUBLIC_KEY || '',
    vapidPrivateKey: env.HK_VAPID_PRIVATE_KEY || '',
    secureCookies: env.HK_INSECURE_COOKIES !== '1',
    // Почта для восстановления пароля (src/mail.js). Пусто — восстановление по почте выключено.
    smtpUrl: env.HK_SMTP_URL || '',
    mailFrom: env.HK_MAIL_FROM || '',
    // Доверять X-Forwarded-For только своему nginx на этой машине: иначе любой, кто достучится до порта API,
    // подставит чужой IP и обойдёт ограничения частоты. HK_TRUST_PROXY=0 — не доверять никому,
    // =1 — любому (только если перед API есть другой прокси), либо список адресов через запятую.
    trustProxy: env.HK_TRUST_PROXY === '0' ? false : env.HK_TRUST_PROXY === '1' ? true : (env.HK_TRUST_PROXY || '127.0.0.1,::1').split(',').map((x) => x.trim()).filter(Boolean),
  });
}
