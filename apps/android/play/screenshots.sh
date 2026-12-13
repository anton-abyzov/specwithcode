#!/usr/bin/env bash
# Google Play screenshots from the built-in sample data, on one running emulator (headless is fine):
#   ANDROID_SERIAL=emulator-5554 play/screenshots.sh
# Run from apps/android. It installs the debug build and its tests, resizes the emulator's screen
# for each Play device type, puts the status bar in demo mode (9:41, full battery), runs
# PlayScreenshots and pulls its 24-bit PNGs (no alpha) to play/listing/en-US/images/. The screen
# size, density, animation scales and demo setting are put back as they were.
set -euo pipefail

: "${ANDROID_SERIAL:?Set ANDROID_SERIAL to the emulator to use, e.g. emulator-5554}"
export ANDROID_SERIAL
cd "$(dirname "$0")/.."
adb="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}/platform-tools/adb"
[ -x "$adb" ] || adb=adb
out=play/listing/en-US/images
package=com.specwithcode.android

# Play device type folder, screen size in pixels, density. Portrait, 9:16-ish, sides within 1080 and 3840.
devices=(
  "phoneScreenshots 1080x2400 420"
  "sevenInchScreenshots 1200x1920 240"
  "tenInchScreenshots 1600x2560 280"
)

# The emulator's own settings, put back afterwards rather than reset to defaults.
scales=(window_animation_scale transition_animation_scale animator_duration_scale)
saved_scales=()
for scale in "${scales[@]}"; do saved_scales+=("$("$adb" shell settings get global "$scale" | tr -d '\r')"); done
saved_size="$("$adb" shell wm size | sed -n 's/^Override size: //p' | tr -d '\r')"
saved_density="$("$adb" shell wm density | sed -n 's/^Override density: //p' | tr -d '\r')"
saved_demo="$("$adb" shell settings get global sysui_demo_allowed | tr -d '\r')"

put_setting() {
  if [ "$2" = "null" ] || [ -z "$2" ]; then "$adb" shell settings delete global "$1"; else "$adb" shell settings put global "$1" "$2"; fi
}

restore() {
  "$adb" shell am broadcast -a com.android.systemui.demo -e command exit >/dev/null 2>&1 || true
  if [ -n "$saved_size" ]; then "$adb" shell wm size "$saved_size"; else "$adb" shell wm size reset; fi >/dev/null 2>&1 || true
  if [ -n "$saved_density" ]; then "$adb" shell wm density "$saved_density"; else "$adb" shell wm density reset; fi >/dev/null 2>&1 || true
  for i in "${!scales[@]}"; do put_setting "${scales[$i]}" "${saved_scales[$i]}" >/dev/null 2>&1 || true; done
  put_setting sysui_demo_allowed "$saved_demo" >/dev/null 2>&1 || true
}
trap restore EXIT

./gradlew --console=plain -q :app:installDebug :app:installDebugAndroidTest

for scale in "${scales[@]}"; do
  "$adb" shell settings put global "$scale" 0
done
"$adb" shell settings put global sysui_demo_allowed 1
demo() { "$adb" shell am broadcast -a com.android.systemui.demo -e command "$@" >/dev/null; }

for entry in "${devices[@]}"; do
  read -r folder size density <<<"$entry"
  "$adb" shell wm size "$size"
  "$adb" shell wm density "$density"
  demo enter
  demo clock -e hhmm 0941
  demo battery -e level 100 -e plugged false
  demo network -e fully true
  demo network -e wifi show -e level 4
  demo network -e mobile hide
  demo notifications -e visible false
  "$adb" shell am force-stop "$package"
  "$adb" shell am instrument -w -e playScreenshots true -e class "$package.PlayScreenshots" \
    "$package.test/androidx.test.runner.AndroidJUnitRunner" | tee /dev/stderr | grep -q "^OK (1 test)"
  rm -rf "$out/$folder"
  mkdir -p "$out/$folder"
  "$adb" pull "/sdcard/Android/data/$package/files/play/." "$out/$folder" >/dev/null
  file "$out/$folder"/*.png
done
