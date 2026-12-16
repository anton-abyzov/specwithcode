#!/usr/bin/env bash
# Offline fixtures only. The production binary is built but never opened.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$root"
src=native/live-control
out=$(mktemp "${TMPDIR:-/tmp}/persi-live.XXXXXX")
trap 'rm -f "$out" "$out.arm64" "$out.x86_64" "$out.aiff" "$out.helper" "$out.fixture"' EXIT
compiler=(xcrun --sdk macosx swiftc -swift-version 5)
host="$(uname -m)-apple-macos12.0"
resolver=("$src/LiveAccess.swift" "$src/LiveSpeech.swift" "$src/LiveResolver.swift")
panel=("${resolver[@]}" "$src/LiveSelection.swift" "$src/LiveHUD.swift" "$src/LivePanel.swift" "$src/LiveOverlay.swift")
# Agent mode runs on macOS 14 and later; the production binary still targets macOS 12.
agent=("$src/LiveAgent.swift" "$src/LiveCapture.swift" "$src/LiveElements.swift" "$src/LiveInput.swift"
  "$src/LiveTakeover.swift" "$src/LiveCompanion.swift" "$src/LiveInk.swift" "$src/LivePermissions.swift"
  "$src/LiveAgentSpeech.swift" "apps/ios/Watch/PersiMarkOutlines.swift")
agent_host="$(uname -m)-apple-macos14.0"

# The production binary for this Mac, built and never opened.
helper() {
  "${compiler[@]}" -O -target "$host" "${panel[@]}" "${agent[@]}" "$src/main.swift" -o "$1"
}

fixture() {
  local suite=$1
  shift
  "${compiler[@]}" -target "$host" -parse-as-library "$@" "$src/tests/${suite}Tests.swift" -o "$out"
}

case "${1:-all}" in
  access) fixture Access "$src/LiveAccess.swift"; "$out" ;;
  resolver) fixture Resolver "${resolver[@]}"; "$out" ;;
  panel) fixture Panel "${panel[@]}"; "$out" ;;
  selection) fixture Selection "${panel[@]}"; "$out" ;;
  hud) shift; fixture HUD -D HUD_TESTS "${panel[@]}"; "$out" "$@" ;;
  speech)
    /usr/bin/say -v Samantha -o "$out.aiff" "Show me the zoom in button"
    "${compiler[@]}" -target "$host" -D LIVE_SPEECH_FIXTURE -parse-as-library \
      "${resolver[@]}" "$src/tests/GeneratedAudio.swift" -o "$out"
    "$out" "$out.aiff"
    ;;
  bench)
    "${compiler[@]}" -target "$host" -O -parse-as-library "${resolver[@]}" "$src/tests/SelectionBench.swift" -o "$out"
    "$out"
    ;;
  agent)
    helper "$out.helper"
    "${compiler[@]}" -target "$agent_host" -parse-as-library "${panel[@]}" "${agent[@]}" \
      "$src/tests/AgentTests.swift" -o "$out"
    "$out" packages/shared/src/liveAgent
    ;;
  agent-live)
    # Opt-in only: it drives the real helper and posts input inside the fixture app.
    if [[ ${PERSI_AGENT_LIVE:-} != 1 || ${2:-} != --show-fixture ]]; then
      echo "agent-live opens a test window. On a dedicated test desktop use PERSI_AGENT_LIVE=1 and agent-live --show-fixture." >&2
      exit 2
    fi
    # It opens a window, takes focus and moves the pointer, so never start while someone is
    # using this Mac: require the keyboard and pointer to have been idle first.
    check_idle() {
      need_idle=${PERSI_AGENT_LIVE_MIN_IDLE:-120}
      idle=$(ioreg -c IOHIDSystem | awk '/HIDIdleTime/ && !seen { print int($NF / 1000000000); seen = 1 }')
      if [[ ! $need_idle =~ ^[0-9]+$ || ! ${idle:-} =~ ^[0-9]+$ ]] || ((idle < need_idle)); then
        echo "agent-live opens a window and takes focus. This Mac was used ${idle:-?} s ago; it needs ${need_idle} s idle. Nothing was opened." >&2
        exit 3
      fi
    }
    check_idle
    helper "$out.helper"
    "${compiler[@]}" -target "$agent_host" -D PERSI_LIVE_FIXTURE "$src/tests/AgentFixtureApp.swift" -parse-as-library -o "$out.fixture"
    "${compiler[@]}" -target "$agent_host" -parse-as-library "${panel[@]}" "${agent[@]}" \
      "$src/tests/AgentTests.swift" -o "$out"
    # A build can take long enough for the user to come back.
    check_idle
    # Bash defers traps for a foreground executable. Interrupt wait instead:
    # EXIT removes the temporary binaries and the driver observes parent loss.
    # No signal is sent to a PID that may already have been recycled.
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM
    PERSI_FIXTURE_OWNER=$$ "$out" --live "$out.helper" "$out.fixture" &
    wait "$!"
    ;;
  render)
    shift
    fixture Panel "${panel[@]}"
    "$out" --render "${1:?Provide an absolute PNG path}" "${@:2}"
    ;;
  all)
    fixture Access "$src/LiveAccess.swift"
    "$out"
    fixture Resolver "${resolver[@]}"
    "$out"
    fixture Panel "${panel[@]}"
    "$out"
    fixture Selection "${panel[@]}"
    "$out"
    fixture HUD -D HUD_TESTS "${panel[@]}"
    "$out"
    # Some recent Command Line Tools ship arm64-only compatibility archives.
    # Still compile all sources for Intel. Release packaging always links its requested slices.
    lib="$(dirname "$(xcrun --find swiftc)")/../lib/swift/macosx/libswiftCompatibility56.a"
    linked=()
    for arch in arm64 x86_64; do
      args=(-O -target "$arch-apple-macos12.0" "${panel[@]}" "${agent[@]}" "$src/main.swift" -o "$out.$arch")
      if [[ $arch != "$(uname -m)" && -f $lib ]] && ! xcrun lipo "$lib" -verify_arch "$arch"; then
        "${compiler[@]}" -emit-object -whole-module-optimization "${args[@]}"
        xcrun lipo "$out.$arch" -verify_arch "$arch"
        echo "$arch object compiled only. This SDK lacks $arch Swift compatibility libraries." >&2
      else
        "${compiler[@]}" "${args[@]}"
        xcrun lipo "$out.$arch" -verify_arch "$arch"
        linked+=("$out.$arch")
      fi
    done
    if [[ ${#linked[@]} == 2 ]]; then
      xcrun lipo -create "${linked[@]}" -output "$out"
      xcrun lipo "$out" -verify_arch arm64 x86_64
      xcrun lipo "$out" -info
    else
      xcrun lipo "${linked[0]}" -info
    fi
    node node_modules/vite-plus/bin/vp test run \
      apps/desktop/src/window/LiveControl.test.ts \
      apps/desktop/src/window/DesktopApplicationMenu.test.ts \
      apps/desktop/src/screenShare/ScreenControlDeps.test.ts \
      apps/desktop/src/ipc/methods/computerUse.test.ts
    ;;
  *) echo "Usage: $0 access|resolver|panel|selection|hud|speech|render|bench|agent|agent-live|all" >&2; exit 2 ;;
esac
