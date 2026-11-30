#!/usr/bin/env bash
# Builds the screen control helper and runs its gate tests (1519). macOS only.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
# The helper itself, as the release builds it, so a change that breaks it fails here.
xcrun --sdk macosx swiftc -O -o "$out/studio-screen-control" "$here/main.swift" "$here/Gate.swift" "$here/Actions.swift" "$here/Capture.swift" "$here/CaptureGate.swift"
xcrun --sdk macosx swiftc -parse-as-library -o "$out/gate-tests" "$here/Gate.swift" "$here/Actions.swift" "$here/GateTests.swift" "$here/CaptureGate.swift"
"$out/gate-tests"
