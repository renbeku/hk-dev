# HealKap для Android (приложение пациента)

Приложение открывает `healk.site` на весь экран через Chrome (Trusted Web Activity). Экраны, вход, Passkey, шифрование переписки, звонки и уведомления те же, что на сайте, и обновляются вместе с сайтом. Новая версия приложения нужна, только если меняется сама папка `android/`: значок, название, ссылки, версия Android.

Почему не WebView: в нём не работают push из сервис-воркера, а Passkey требует отдельной настройки.

| Что | Где |
|---|---|
| Имя приложения для Android | `site.healk.patient`, не менять никогда |
| Версия | `version.txt` |
| Проверка и выпуск | `.github/workflows/android.yml` |
| Запуск на эмуляторе | `test-emulator.sh` |
| Вход сразу для пациента | метка `?source=android`, класс `patient-app` в `src/boot.js` |
| Ссылки, которые открывают приложение | `/` и `/me`; `/ник`, `/dr`, кабинет и панели остаются в браузере |

Нужен Android 8 или новее и установленный браузер Chrome. Без Chrome сайт откроется в обычном браузере телефона.

## Две сборки

- **HealKap тест** (`site.healk.patient.test`): лежит в Artifacts каждого запуска, подписана временным ключом, ставится рядом с настоящим. Сверху видна строка с адресом сайта, потому что сайт этот ключ не подтверждает.
- **HealKap**: подписан постоянным ключом, строки с адресом нет.

## Постоянный ключ, один раз

1. Обновить сервер, затем создать ключ. Команда покажет длинную строку:
   ```bash
   cd /opt/healkap && bash scripts/android-key.sh
   ```
2. Вставить строку в GitHub: Settings, Secrets and variables, Actions, New repository secret, имя `ANDROID_KEY`.
3. Запустить Actions, Android, Run workflow на `master`. Готовый файл: https://github.com/renbeku/hk-dev/releases/download/android/HealKap.apk

Ключ хранится в `/etc/healkap/android-release.p12` и входит в зашифрованную резервную копию. Без него обновить уже установленные приложения нельзя. Подтверждение для Android (`/.well-known/assetlinks.json`) пишет `install.sh`.

Релиз не помечать как последний (`--latest`): на последнем релизе держатся ссылка и обновление программы для Windows.

## Собрать у себя

Нужны JDK 17 или новее и Android SDK 36 (`ANDROID_HOME`).

```bash
cd android && ./gradlew assembleDebug
```
