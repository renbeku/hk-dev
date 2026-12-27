# HealKap для Android, нативное приложение пациента

Отдельное приложение на Kotlin и Jetpack Compose. Экраны рисует сам Android, сайт внутри не открывается. Сервер, аккаунты и шифрование HKS те же, что у сайта: переписка с человеком, у которого открыт сайт, работает в обе стороны.

Рядом лежит `android/`: это оболочка над сайтом (Trusted Web Activity). Нативное приложение выпускается под тем же именем `site.healk.patient`, поэтому однажды может встать поверх неё. Пока владелец этого не решил, релизов у нативного нет, только тестовый файл.

| Что | Где |
|---|---|
| Сеть, шифрование HKS, чаты без экрана | `core/` (чистый Kotlin, тесты без Android) |
| Экраны, звонки, уведомления, хранилище | `app/src/main/kotlin/site/healk/app/` |
| Путь пациента по экранам, общий для компьютера и эмулятора | `app/src/uiTest/` |
| Сервер с выдуманными данными | `test-server/server.mjs` |
| Значки, переводы, документы из файлов сайта | `tools/assets.mjs`, недостающие переводы в `tools/strings.json` |
| Версия | `version.txt` |
| Проверка в GitHub | `.github/workflows/android-native.yml` |

## Правила

- Новая русская строка: добавить перевод на en и hy в `tools/strings.json` (если её нет в `i18n.js`) и запустить `node tools/assets.mjs`. Проверка в GitHub не пропустит строку без перевода.
- Поменялись `i18n.js`, `legal.js` или значки в `index.html`: запустить `node tools/assets.mjs` ещё раз.
- Поменялось шифрование в `e2ee.js`: сделать то же в `core/src/main/kotlin/site/healk/core/E2ee.kt`. Тесты ядра переписываются с настоящим `e2ee.js`.
- Ключи шифрования лежат в базе приложения, зашифрованной ключом Android Keystore. В резервную копию Google они не попадают.

## Чего пока нет

- Вход по Passkey. Нужны постоянный ключ подписи, разрешение `get_login_creds` в `assetlinks.json` и новый источник входа на сервере. Сейчас вход по коду из письма, паролю и коду из приложения аутентификатора.
- Сброс пароля открывается по ссылке из письма на сайте.
- Кабинеты врача и медцентра: приложение только для пациентов.

## Собрать и проверить у себя

Нужны JDK 21, Android SDK 37.1, Node.js 22 и база `hk_test` (`docs/DEV_HANDBOOK.md`, раздел 8).

```bash
cd server && npm ci && cd ../android-native && node test-server/server.mjs 8787
```
```bash
cd android-native && ./gradlew :core:test :app:testDebugUnitTest -Proborazzi.test.record=true && ./gradlew :app:lintDebug :app:assembleDebug
```

Снимки всех экранов появятся в `app/build/screens/`. Чтобы приложение ходило на свой сервер, добавьте `-PhkServer=http://10.0.2.2:8787`.
