#!/usr/bin/env bash
# Ставит приложение на эмулятор Android и проверяет, что открылся вход пациента: bash test-emulator.sh файл.apk
# Снимки экрана складывает в shots/. Нужны ANDROID_HOME и KVM.
set -euo pipefail
APK="$1"; PKG=site.healk.patient.test; IMG='system-images;android-36;google_apis;x86_64'
PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
mkdir -p shots
export ANDROID_AVD_HOME="$HOME/.android/avd"; mkdir -p "$ANDROID_AVD_HOME"   # avdmanager и emulator по умолчанию ищут в разных папках
(yes 2>/dev/null || true) | sdkmanager "$IMG" emulator platform-tools >/dev/null
avdmanager create avd -n hk -k "$IMG" -d pixel_6 --force </dev/null
emulator -avd hk -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect >shots/emulator.log 2>&1 &
EMU=$!; trap 'timeout 20 adb logcat -d >shots/logcat.txt 2>/dev/null || true; kill $EMU 2>/dev/null || true' EXIT
for i in $(seq 100); do
  kill -0 $EMU 2>/dev/null || { cat shots/emulator.log; echo "Эмулятор не запустился"; exit 1; }
  [ "$(timeout 10 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
  [ "$i" -lt 100 ] || { echo "Эмулятор не загрузился"; exit 1; }
  sleep 3
done
adb shell settings put global window_animation_scale 0
# Без окон первого запуска Chrome. Тестовая сборка подписана временным ключом, сайт его не знает, поэтому эту проверку Chrome отключаем:
# так видно приложение, каким оно будет с настоящим ключом.
adb shell "echo '_ --disable-fre --no-first-run --no-default-browser-check --disable-digital-asset-link-verification-for-url=https://healk.site' > /data/local/tmp/chrome-command-line"
adb shell am set-debug-app --persistent com.android.chrome
adb install -r "$APK"
seen() {   # ждём текст на экране, до минуты
  for _ in $(seq 20); do
    adb shell pidof "$PKG" >/dev/null || { echo "Приложение закрылось"; adb logcat -d -s AndroidRuntime:E | tail -40; exit 1; }
    adb shell uiautomator dump /sdcard/u.xml >/dev/null 2>&1 && adb exec-out cat /sdcard/u.xml >shots/ui.xml && grep -qiE "$1" shots/ui.xml && return 0
    sleep 3
  done
  return 1
}
adb shell am start -W -n "$PKG/site.healk.patient.MainActivity"
sleep 2; adb exec-out screencap -p >shots/1-start.png
# Android спрашивает разрешение на уведомления: приложение показывает их само.
if seen 'permission_allow_button'; then adb exec-out screencap -p >shots/2-ask.png; adb shell pm grant "$PKG" android.permission.POST_NOTIFICATIONS; adb shell input keyevent BACK; fi
ok=1; seen '"(Sign in for patients|Вход для пациентов)"' || ok=0
adb exec-out screencap -p >shots/3-login.png
[ $ok = 1 ] || { echo "Вход пациента не открылся, см. shots/"; exit 1; }
echo "Вход пациента открылся"
