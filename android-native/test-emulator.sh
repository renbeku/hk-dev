#!/usr/bin/env bash
# Проходит путь пациента на эмуляторе Android против test-server: bash test-emulator.sh приложение.apk проверка.apk
# Снимки экрана складывает в shots/. Нужны ANDROID_HOME, KVM и запущенный test-server на порту 8787.
set -euo pipefail
APK="$1"; TEST="$2"; PKG=site.healk.patient.native; IMG='system-images;android-36;google_apis;x86_64'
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
for s in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $s 0; done
adb install -r "$APK"; adb install -r "$TEST"
adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS   # окно Android закрыло бы экран посреди проверки
timeout 600 adb shell am instrument -w $PKG.test/androidx.test.runner.AndroidJUnitRunner | tee shots/result.txt || true
adb pull "/sdcard/Android/data/$PKG/files/screens/." shots/ || true
grep -q '^OK (' shots/result.txt || { adb logcat -d -s ComposeInternal:E AndroidRuntime:E TestRunner:E | grep -vE "^-" | cut -c1-300 | head -60; echo "Путь пациента не пройден, см. shots/"; exit 1; }
echo "Путь пациента пройден"
