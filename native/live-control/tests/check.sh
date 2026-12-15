#!/usr/bin/env bash
# Offline fixtures only. The production binary is built but never opened.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
cd "$root"
src=native/live-control
out=$(mktemp "${TMPDIR:-/tmp}/persi-live.XXXXXX")
trap 'rm -f "$out" "$out.arm64" "$out.x86_64" "$out.aiff"' EXIT
compiler=(xcrun --sdk macosx swiftc -swift-version 5)
host="$(uname -m)-apple-macos12.0"
resolver=("$src/LiveAccess.swift" "$src/LiveSpeech.swift" "$src/LiveResolver.swift")
panel=("${resolver[@]}" "$src/LiveSelection.swift" "$src/LiveHUD.swift" "$src/LivePanel.swift" "$src/LiveOverlay.swift")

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
      args=(-O -target "$arch-apple-macos12.0" "${panel[@]}" "$src/main.swift" -o "$out.$arch")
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
  *) echo "Usage: $0 access|resolver|panel|selection|hud|speech|render|bench|all" >&2; exit 2 ;;
esac
