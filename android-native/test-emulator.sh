#!/usr/bin/env bash
# Проходит путь пациента на эмуляторе Android против test-server: bash test-emulator.sh приложение.apk проверка.apk новая.apk 9.9.9
# Последние два: то же приложение с большим номером. Первое должно само найти его на порту 8099, скачать и поставить поверх
# Снимки экрана складывает в shots/. Нужны ANDROID_HOME, KVM и запущенный test-server на порту 8787.
# Эмулятор на серверах GitHub иногда падает сам (Segmentation fault). Тогда он один раз поднимается заново и путь идёт сначала, а журнал
# первой попытки остаётся в shots/1/. Упало приложение или не пройден шаг: сразу красный итог, без второй попытки.
set -euo pipefail
APK="$1"; TEST="$2"; NEW="$3"; NEXT="$4"; PKG=site.healk.patient.native; IMG='system-images;android-36;google_apis;x86_64'
PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
export ANDROID_AVD_HOME="$HOME/.android/avd"; mkdir -p "$ANDROID_AVD_HOME"   # avdmanager и emulator по умолчанию ищут в разных папках
[ -n "${HK_TRY:-}" ] || (yes 2>/dev/null || true) | sdkmanager "$IMG" emulator platform-tools >/dev/null
if [ -z "${HK_TRY:-}" ]; then
  for n in 1 2; do
    rc=0; HK_TRY=$n bash "$0" "$@" || rc=$?
    [ $rc = 75 ] || exit $rc   # 75: упал сам эмулятор
    last=$(grep -ao 'HkWalk *: .*' shots/logcat.txt | tail -1 || true)
    why='Пропала связь с эмулятором'; [ ! -e shots/dead ] || why='Эмулятор упал сам'
    echo "::warning::$why. Попытка $n из 2, последний снимок пути: ${last:-ещё не было}"
    if [ $n = 1 ]; then mv shots shots.1; mkdir shots; mv shots.1 shots/1; fi
  done
  echo "Эмулятор подвёл дважды. Если последний снимок один и тот же, дело может быть в этом экране, иначе запустите сборку ещё раз"; exit 1
fi
mkdir -p shots
avdmanager create avd -n hk -k "$IMG" -d pixel_6 --force </dev/null
emulator -avd hk -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect >shots/emulator.log 2>&1 &
EMU=$!; LOG=; FEED=
alive() { kill -0 $EMU 2>/dev/null && [ "$(timeout 20 adb get-state 2>/dev/null)" = device ]; }
finish() {
  rc=$?; trap - EXIT; set +e
  if [ $rc != 0 ] && ! alive; then
    # Эмулятора нет. Винить его можно, только если до этого не упали ни шаг, ни приложение
    grep -qsE '^FAILURES|^Error in|Process crashed' shots/result.txt || grep -qsaE "Process: $PKG\\b" shots/logcat.txt || rc=75
    kill -0 $EMU 2>/dev/null || touch shots/dead
  fi
  for p in $LOG $FEED $EMU; do kill $p 2>/dev/null; done
  [ -z "$LOG" ] || pkill -P $LOG 2>/dev/null
  for _ in $(seq 20); do kill -0 $EMU 2>/dev/null || break; sleep 1; done; kill -9 $EMU 2>/dev/null
  exit $rc
}
trap finish EXIT
for i in $(seq 100); do
  kill -0 $EMU 2>/dev/null || { cat shots/emulator.log; echo "Эмулятор не запустился"; exit 1; }
  [ "$(timeout 10 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
  [ "$i" -lt 100 ] || { echo "Эмулятор не загрузился"; exit 1; }
  sleep 3
done
# Журнал пишется по ходу: после падения эмулятора взять его уже неоткуда
(from=; while kill -0 $EMU 2>/dev/null; do adb logcat $from >>shots/logcat.txt 2>/dev/null || true; from='-T 1'; sleep 1; done) & LOG=$!
for s in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $s 0; done
adb install -r "$APK"; adb install -r "$TEST"
adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS   # окно Android закрыло бы экран посреди проверки
timeout 600 adb shell am instrument -w $PKG.test/androidx.test.runner.AndroidJUnitRunner | tee shots/result.txt || true
# Связь с эмулятором иногда пропадает посреди пути. Ждём её минуту, а не до конца времени всей сборки.
timeout 60 adb wait-for-device || { echo "Связь с эмулятором потеряна"; exit 1; }
timeout 60 adb pull "/sdcard/Android/data/$PKG/files/screens/." shots/ || true
grep -q '^OK (' shots/result.txt || { timeout 60 adb logcat -d -s ComposeInternal:E AndroidRuntime:E TestRunner:E | grep -vE "^-" | cut -c1-300 | head -60; echo "Путь пациента не пройден, см. shots/"; exit 1; }
echo "Путь пациента пройден"

# ---- Обновление по кнопке ----
mkdir -p feed && cp "$NEW" feed/HK.apk
printf '{"version":"%s","size":%s,"sha256":"%s"}' "$NEXT" "$(stat -c %s feed/HK.apk)" "$(sha256sum feed/HK.apk | cut -d' ' -f1)" >feed/latest.json
python3 -m http.server 8099 --bind 127.0.0.1 --directory feed >shots/feed.log 2>&1 &
FEED=$!
version() { adb shell dumpsys package $PKG | sed -n 's/.*versionName=//p' | head -1 | tr -d '\r'; }
click() {   # нажать на кнопку с такой надписью, ждём её до минуты
  for _ in $(seq "${2:-20}"); do
    adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1 && adb exec-out cat /sdcard/u.xml >shots/ui.xml
    at=$(python3 - "$1" <<'P'
import re, sys, xml.etree.ElementTree as E
try: root = E.parse('shots/ui.xml').getroot()
except Exception: sys.exit()
for n in root.iter('node'):
    if re.fullmatch(sys.argv[1], n.get('text') or '', re.I):
        a, b, c, d = map(int, re.findall(r'\d+', n.get('bounds'))); print((a + c) // 2, (b + d) // 2); break
P
)
    [ -n "$at" ] && { adb shell input tap $at; return 0; }
    sleep 3
  done
  [ -n "${2:-}" ] && return 0
  adb exec-out screencap -p >shots/40-сбой.png; echo "Нет кнопки: $1"; return 1
}
timeout 60 adb wait-for-device   # после долгой проверки связь с эмулятором иногда на секунду пропадает («device offline»)
WAS=$(version); [ "$WAS" != "$NEXT" ]
adb shell appops set $PKG REQUEST_INSTALL_PACKAGES allow   # это разрешение человек даёт один раз в окне Android
adb shell am force-stop $PKG; adb shell am start -W -n $PKG/site.healk.app.MainActivity
click 'Обновить|Update'; adb exec-out screencap -p >shots/41-обновить.png
click 'Установить|Install'
# С Android 12 приложение обновляет само себя без вопросов, раньше Android показывает своё окно: если оно есть, соглашаемся
for i in $(seq 20); do
  [ "$(version)" = "$NEXT" ] && break
  [ "$i" != 3 ] || adb exec-out screencap -p >shots/42-android.png
  [ "$i" -lt 3 ] || click 'Update|Обновить|Install' 1
  sleep 3
done
[ "$(version)" = "$NEXT" ] || { adb exec-out screencap -p >shots/40-сбой.png; echo "Обновление не встало: было $WAS, сейчас $(version)"; exit 1; }
sleep 5; adb shell dumpsys notification --noredact >shots/notification.txt; grep -q "$NEXT" shots/notification.txt || { echo "Нет уведомления об обновлении"; exit 1; }
adb shell am start -W -n $PKG/site.healk.app.MainActivity; sleep 4; adb exec-out screencap -p >shots/43-после.png
adb shell pidof $PKG >/dev/null || { echo "После обновления приложение не открылось"; exit 1; }
echo "Обновление с $WAS до $NEXT прошло"
