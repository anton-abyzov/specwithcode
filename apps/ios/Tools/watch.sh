#!/usr/bin/env bash
# The Apple Watch app in simulators, with no Simulator window (1613).
#
#   Tools/watch.sh build       generate the project with the watch app and build it for the watch simulator
#   Tools/watch.sh shots       capture every screen on sample data into build/watch/shots
#   Tools/watch.sh roundtrip   one message from the watch through the iPhone app and back, in a paired
#                              iPhone and Watch simulator, into build/watch/roundtrip
#   Tools/watch.sh stop        shut the two simulators down
#
# WATCH_SIM_NAME and PHONE_SIM_NAME name the simulators (created and paired when missing), so a
# worktree can keep its own pair.
set -euo pipefail
cd "$(dirname "$0")/.."

# Agent harnesses inject GIT_CONFIG_* variables that break SwiftPM inside xcodebuild.
for name in $(env | grep -o '^GIT_CONFIG[A-Z_0-9]*' || true); do unset "$name"; done

WATCH_SIM_NAME="${WATCH_SIM_NAME:-SWC Watch}"
PHONE_SIM_NAME="${PHONE_SIM_NAME:-SWC Watch iPhone}"
WATCH_TYPE="${WATCH_TYPE:-Apple Watch Series 12 (46mm)}"
PHONE_TYPE="${PHONE_TYPE:-iPhone 18 Pro Max}"
OUT="build/watch"
WATCH_DATA="build/DerivedData-watch"
PHONE_DATA="build/DerivedData"
WATCH_BUNDLE="com.specwithcode.ios.dev.watchkitapp"
PHONE_BUNDLE="com.specwithcode.ios.dev"
WATCH_APP="$WATCH_DATA/Build/Products/Debug-watchsimulator/SpecWithCodeWatch.app"
PHONE_APP="$PHONE_DATA/Build/Products/Debug-iphonesimulator/SpecWithCode.app"

udid() { xcrun simctl list devices available | grep -F " $1 (" | head -1 | grep -oE '[0-9A-F]{8}-[0-9A-F-]{27}' || true; }

ensure_sim() { # name, device type
  local id; id="$(udid "$1")"
  if [ -z "$id" ]; then id="$(xcrun simctl create "$1" "$2")"; fi
  echo "$id"
}

boot() {
  xcrun simctl bootstatus "$1" -b >/dev/null 2>&1 || { xcrun simctl boot "$1" 2>/dev/null || true; xcrun simctl bootstatus "$1" >/dev/null; }
}

generate() { xcodegen generate --spec project-watch.yml >/dev/null; }

build_watch() {
  generate
  local watch; watch="$(ensure_sim "$WATCH_SIM_NAME" "$WATCH_TYPE")"
  xcodebuild -project SpecWithCode.xcodeproj -scheme SpecWithCodeWatch -destination "platform=watchOS Simulator,id=$watch" \
    -derivedDataPath "$WATCH_DATA" -skipPackagePluginValidation build >"$WATCH_DATA.log" 2>&1 || { grep -E "error:|BUILD FAILED" "$WATCH_DATA.log" >&2; echo "watch build failed: $WATCH_DATA.log" >&2; exit 1; }
}

shots() {
  [ -d "$WATCH_APP" ] || build_watch
  local watch; watch="$(ensure_sim "$WATCH_SIM_NAME" "$WATCH_TYPE")"
  boot "$watch"
  xcrun simctl install "$watch" "$WATCH_APP"
  mkdir -p "$OUT/shots"
  for fixture in ${FIXTURES:-home empty looking ready listening heard thinking talking reply approval details phone-only settings voices}; do
    xcrun simctl terminate "$watch" "$WATCH_BUNDLE" >/dev/null 2>&1 || true
    xcrun simctl launch "$watch" "$WATCH_BUNDLE" -SWCWatchFixture "$fixture" >/dev/null
    sleep "${WAIT:-4}"
    xcrun simctl io "$watch" screenshot "$OUT/shots/$fixture.png" >/dev/null 2>&1
    echo "$OUT/shots/$fixture.png"
  done
  xcrun simctl terminate "$watch" "$WATCH_BUNDLE" >/dev/null 2>&1 || true
}

roundtrip() {
  local watch phone
  watch="$(ensure_sim "$WATCH_SIM_NAME" "$WATCH_TYPE")"
  phone="$(ensure_sim "$PHONE_SIM_NAME" "$PHONE_TYPE")"
  xcrun simctl list pairs | grep -q "$watch" || xcrun simctl pair "$watch" "$phone" >/dev/null
  node Tools/generate-device-stream.mjs
  generate
  xcodebuild -project SpecWithCode.xcodeproj -scheme SpecWithCode -destination "platform=iOS Simulator,id=$phone" \
    -derivedDataPath "$PHONE_DATA" -skipPackagePluginValidation build >"$PHONE_DATA.log" 2>&1 || { grep -E "error:|BUILD FAILED" "$PHONE_DATA.log" >&2; echo "iPhone build failed: $PHONE_DATA.log" >&2; exit 1; }
  boot "$phone"; boot "$watch"
  xcrun simctl install "$phone" "$PHONE_APP"
  xcrun simctl install "$watch" "$PHONE_APP/Watch/SpecWithCodeWatch.app"
  mkdir -p "$OUT/roundtrip"
  rm -f "$OUT/roundtrip/roundtrip.json"
  xcrun simctl terminate "$phone" "$PHONE_BUNDLE" >/dev/null 2>&1 || true
  xcrun simctl terminate "$watch" "$WATCH_BUNDLE" >/dev/null 2>&1 || true
  # PHONE_ARGS="" launches the iPhone app on its real machines instead of sample data.
  # shellcheck disable=SC2086
  xcrun simctl launch "$phone" "$PHONE_BUNDLE" ${PHONE_ARGS--SWCFixture default} >/dev/null
  sleep 6
  # The iPhone app's first update wakes the watch app in the background, and a
  # launch then joins that process without its arguments: stop it first.
  xcrun simctl terminate "$watch" "$WATCH_BUNDLE" >/dev/null 2>&1 || true
  rm -f "$(xcrun simctl get_app_container "$watch" "$WATCH_BUNDLE" data)/Documents/roundtrip.json"
  local reply="" tries=0 data
  data="$(xcrun simctl get_app_container "$watch" "$WATCH_BUNDLE" data)"
  if [ -n "${AUDIO:-}" ]; then
    # AUDIO=<m4a file> sends a recording for the iPhone to recognize, then sends the words it heard.
    xcrun simctl privacy "$phone" grant speech-recognition "$PHONE_BUNDLE" 2>/dev/null || echo "watch.sh: could not grant speech recognition to the simulator app; recognition may be refused" >&2
    mkdir -p "$data/Documents"; cp "$AUDIO" "$data/Documents/phrase.m4a"
    # shellcheck disable=SC2086
    xcrun simctl launch "$watch" "$WATCH_BUNDLE" -SWCWatchSayAudio phrase.m4a ${LANGUAGE:+-SWCWatchLanguage $LANGUAGE} >/dev/null
  else
    xcrun simctl launch "$watch" "$WATCH_BUNDLE" -SWCWatchSay "${SAY:-What is running?}" >/dev/null
  fi
  while [ "$tries" -lt 30 ]; do
    sleep 2; tries=$((tries + 1))
    if [ -f "$data/Documents/roundtrip.json" ]; then reply="$(cat "$data/Documents/roundtrip.json")"; break; fi
  done
  xcrun simctl io "$watch" screenshot "$OUT/roundtrip/watch.png" >/dev/null 2>&1
  xcrun simctl io "$phone" screenshot "$OUT/roundtrip/phone.png" >/dev/null 2>&1
  [ -n "$reply" ] && printf '%s\n' "$reply" > "$OUT/roundtrip/roundtrip.json"
  case "$reply" in *'"replied":true'*) ;; *) reply="" ;; esac
  if [ -z "$reply" ]; then echo "roundtrip: no reply reached the watch; see $OUT/roundtrip" >&2; exit 1; fi
  echo "roundtrip ok: $reply"
}

case "${1:-}" in
  build) build_watch ;;
  shots) shots ;;
  roundtrip) roundtrip ;;
  stop)
    for name in "$WATCH_SIM_NAME" "$PHONE_SIM_NAME"; do id="$(udid "$name")"; [ -n "$id" ] && xcrun simctl shutdown "$id" 2>/dev/null || true; done ;;
  *) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
