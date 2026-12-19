#!/usr/bin/env bash
# Builds the screen control helper and runs its gate tests (1519). macOS only.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
# The helper itself, as the release builds it, so a change that breaks it fails here.
shared=("$here/Gate.swift" "$here/Unlock.swift" "$here/Actions.swift" "$here/CaptureGate.swift")
xcrun --sdk macosx swiftc -O -target "$(uname -m)-apple-macos12.0" -o "$out/studio-screen-control" \
  "$here/main.swift" "$here/Capture.swift" "${shared[@]}"
xcrun --sdk macosx swiftc -parse-as-library -o "$out/gate-tests" "$here/GateTests.swift" "${shared[@]}"
"$out/gate-tests"
