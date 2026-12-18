#!/usr/bin/env bash
# Offline by default. Only the explicit agent-live check opens windows and the helper;
# capture-soak reads the screen into memory without any window or input.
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
agent=("$src/LiveAgent.swift" "$src/LiveCapture.swift" "$src/LiveCaptureStreams.swift" "$src/LiveElements.swift" "$src/LiveInput.swift"
  "$src/LiveWindow.swift"
  "$src/LiveTakeover.swift" "$src/LiveCompanion.swift" "$src/LiveInk.swift" "$src/LivePermissions.swift"
  "$src/LiveAgentSpeech.swift" "$src/LiveLocalSpeech.swift" "$src/LiveCloudSpeech.swift" "$src/LiveListenTurn.swift" "$src/LiveJarvisMark.swift" "$src/LiveTextWindow.swift")
agent_host="$(uname -m)-apple-macos14.0"

# The production binary for this Mac, built and never opened.
helper() {
  "${compiler[@]}" -O -target "$host" "${@:2}" "${panel[@]}" "${agent[@]}" "$src/main.swift" -o "$1"
}

# The release build's own source list and flags, read from scripts/lib/mac-live-control.ts, with
# no -D flags, for the host slice. A newer local swiftc accepts a local constant called inside its
# own initializer that the release toolchain rejects, so that pattern is refused first.
shipped() {
  perl "$src/tests/SelfReference.pl" "$src"/*.swift
  local listed=()
  while IFS= read -r line; do listed+=("$line"); done < <(node --input-type=module -e '
    const m = await import(process.argv[1]);
    const program = m.macVoicePrograms("voice").find((p) => p.name === m.MAC_LIVE_CONTROL_NAME);
    for (const flag of program.flags) console.log("flag " + flag);
    for (const source of program.sources) console.log("source " + source);
  ' "$root/scripts/lib/mac-live-control.ts")
  local flags=() sources=()
  for line in "${listed[@]}"; do
    case "$line" in
      "flag "*) flags+=("${line#flag }") ;;
      "source "*) sources+=("${line#source }") ;;
    esac
  done
  [[ ${#sources[@]} -gt 0 ]] || { echo "No helper sources read from scripts/lib/mac-live-control.ts" >&2; exit 1; }
  xcrun --sdk macosx swiftc ${flags[@]+"${flags[@]}"} -O -target "$host" -o "$1" "${sources[@]}"
}

streams() {
  "${compiler[@]}" -target "$agent_host" -parse-as-library "$src/LiveCaptureStreams.swift" \
    "$src/tests/StreamsTests.swift" -o "$out"
  "$out" --sources "$src" "$@"
  "${compiler[@]}" -target "$agent_host" -sanitize=thread -parse-as-library "$src/LiveCaptureStreams.swift" \
    "$src/tests/StreamsTests.swift" -o "$out"
  TSAN_OPTIONS=halt_on_error=1 "$out" --threads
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
  # Fake streams only; nothing is captured. --evidence prints every scenario. The thread case runs
  # again under ThreadSanitizer, and the helper's wiring is read from its source.
  streams) shift; streams "$@" ;;
  speech)
    /usr/bin/say -v Samantha -o "$out.aiff" "Show me the zoom in button"
    "${compiler[@]}" -target "$host" -D LIVE_SPEECH_FIXTURE -parse-as-library \
      "${resolver[@]}" "$src/tests/GeneratedAudio.swift" -o "$out"
    "$out" "$out.aiff"
    ;;
  voicecheck)
    # Opt-in, never part of all. Generated clips go through the welcome page's voice check with
    # file buffers in place of the microphone: no audio input, window, grant or event. Needs an
    # authorized on-device recognizer. A directory argument keeps the clips for the evidence.
    clips=${2:-$(mktemp -d "${TMPDIR:-/tmp}/persi-voicecheck.XXXXXX")}
    mkdir -p "$clips"
    /usr/bin/say -v Samantha -o "$clips/words.aiff" "Can you hear me"
    /usr/bin/say -v Samantha -o "$clips/open-safari.aiff" "Open Safari"
    # One second of digital silence; half a second of silence, two of white noise, one of silence.
    /usr/bin/perl -e '
      sub wav { my ($path, @s) = @_; my $d = pack("s<*", @s); open(my $f, ">:raw", $path) or die;
        print $f "RIFF", pack("V", 36 + length $d), "WAVEfmt ", pack("VvvVVvv", 16, 1, 1, 16000, 32000, 2, 16), "data", pack("V", length $d), $d; close $f }
      srand(7);
      wav("$ARGV[0]/silence.wav", (0) x 16000);
      wav("$ARGV[0]/noise.wav", (0) x 8000, (map { int((rand() - 0.5) * 16000) } 1 .. 32000), (0) x 16000);
    ' "$clips"
    "${compiler[@]}" -target "$agent_host" -D LIVE_SPEECH_FIXTURE -parse-as-library "${panel[@]}" "${agent[@]}" \
      "$src/tests/VoiceCheckAudio.swift" -o "$out"
    "$out" "heard:can you hear me=$clips/words.aiff" "heard:open safari=$clips/open-safari.aiff" "silence=$clips/silence.wav" "${PERSI_VOICECHECK_NOISE:-missed}=$clips/noise.wav"
    [[ -n ${2:-} ]] || rm -rf "$clips"
    ;;
  localspeech)
    # Opt-in, never part of all: needs the sherpa-onnx library (node scripts/stage-mac-local-speech.ts)
    # and a downloaded model. Clips go through LiveAgentSpeech and the local model in place of
    # the microphone tap and Apple's recognizer. Nothing is opened, shown, sent or run.
    sherpa=${PERSI_SHERPA_DIR:-$root/apps/desktop/build/sherpa-onnx}
    model=${PERSI_PARAKEET_DIR:?Set PERSI_PARAKEET_DIR to the folder with the downloaded Parakeet v3 model}
    header="$sherpa/include/sherpa-onnx/c-api/c-api.h"
    [[ -f $header ]] || { echo "No sherpa-onnx library in $sherpa. Run: node scripts/stage-mac-local-speech.ts" >&2; exit 2; }
    clips=${2:-$(mktemp -d "${TMPDIR:-/tmp}/persi-localspeech.XXXXXX")}
    mkdir -p "$clips"
    say() { /usr/bin/say -v Samantha --file-format=WAVE --data-format="LEI16@$2" -o "$clips/$1.wav" "$3"; }
    say open-safari-24k 24000 "Open Safari"
    say open-calendar-48k 48000 "Open Calendar"
    say scroll-down-16k 16000 "Scroll down"
    say stop-24k 24000 "Stop"
    perl -e 'srand(7); for my $c (["silence.wav", 0, 32000, 0], ["noise.wav", 8000, 32000, 16000]) { my ($name, $lead, $noise, $tail) = @$c; my $pcm = (pack("v", 0) x $lead) . join("", map { pack("s<", int(rand(8000)) - 4000) } 1..$noise) . (pack("v", 0) x $tail); $pcm = pack("v", 0) x $noise if $name eq "silence.wav"; open(my $f, ">:raw", "$ARGV[0]/$name") or die $!; print $f "RIFF", pack("V", 36 + length $pcm), "WAVEfmt ", pack("VvvVVvv", 16, 1, 1, 16000, 32000, 2, 16), "data", pack("V", length $pcm), $pcm; close $f }' "$clips"
    libraries=()
    for library in "$sherpa"/lib/*.a; do
      case $library in *portaudio*|*cxx-api*) ;; *) libraries+=(-Xlinker "$library") ;; esac
    done
    "${compiler[@]}" -O -target "$agent_host" -D LIVE_SPEECH_FIXTURE -D LIVE_LOCAL_SPEECH -parse-as-library \
      -import-objc-header "$header" "${libraries[@]}" -lc++ -framework Accelerate \
      "${panel[@]}" "${agent[@]}" "$src/tests/LocalSpeechAudio.swift" -o "$out"
    [[ -z ${PERSI_LOCALSPEECH_BIN:-} ]] || cp "$out" "$PERSI_LOCALSPEECH_BIN"
    "$out" "$model" "${PERSI_LOCALSPEECH_EVENTS:--}" "$clips/open-safari-24k.wav=open safari" \
      "$clips/open-calendar-48k.wav=open calendar" "$clips/scroll-down-16k.wav=scroll down" \
      "$clips/stop-24k.wav=stop" "$clips/silence.wav=" "$clips/noise.wav="
    [[ -n ${2:-} ]] || rm -rf "$clips"
    ;;
  bench)
    "${compiler[@]}" -target "$host" -O -parse-as-library "${resolver[@]}" "$src/tests/SelectionBench.swift" -o "$out"
    "$out"
    ;;
  shipped) shipped "$out.helper" ;;
  cloudspeech)
    # OpenAI real-time transcription against a WebSocket server on 127.0.0.1, with a fake in place
    # of the recognizer here: no microphone, grant, network or real secret. The helper's request
    # path runs over a socket pair; it shows no window.
    "${compiler[@]}" -target "$agent_host" -parse-as-library "${panel[@]}" "${agent[@]}" \
      "$src/tests/CloudSpeechTests.swift" -o "$out"
    "$out"
    ;;
  livevoice)
    # GPT-Live voice (1953), offline: speech generated here with say at three rates goes through
    # the tap's resampler and 20 ms framing, the half-duplex gate, and the reply player into a
    # silent output, then the helper's request path on a socket pair. No microphone, speaker,
    # network, window or key. A directory argument keeps the clips for the evidence.
    clips=${2:-$(mktemp -d "${TMPDIR:-/tmp}/persi-livevoice.XXXXXX")}
    mkdir -p "$clips"
    say() { /usr/bin/say -v Samantha --file-format=WAVE --data-format="LEI16@$2" -o "$clips/$1.wav" "$3"; }
    say open-main-16k 16000 "Open main dot py in VS Code"
    say kubernetes-44k 44100 "Check the Kubernetes pods on Cloudflare"
    say stop-48k 48000 "Stop. Open the README instead."
    say reply-24k 24000 "Opened main dot py."
    "${compiler[@]}" -target "$agent_host" -parse-as-library "${panel[@]}" "${agent[@]}" \
      "$src/tests/LiveVoiceTests.swift" -o "$out"
    "$out" packages/shared/src/liveAgent "$clips/reply-24k.wav" "$clips/open-main-16k.wav" \
      "$clips/kubernetes-44k.wav" "$clips/stop-48k.wav"
    [[ -n ${2:-} ]] || rm -rf "$clips"
    ;;
  agent)
    shipped "$out.helper"
    "${compiler[@]}" -target "$agent_host" -parse-as-library "${panel[@]}" "${agent[@]}" \
      "$src/tests/AgentTests.swift" "$src/tests/ListenTurnTests.swift" "$src/tests/GestureTests.swift" -o "$out"
    "$out" packages/shared/src/liveAgent
    ;;
  apps)
    # Offline. Builds the app index on this Mac and prints what each spoken name in the file
    # resolves to. It opens no app or window, posts no input and captures no screen.
    "${compiler[@]}" -target "$agent_host" -parse-as-library "${panel[@]}" "${agent[@]}" \
      "$src/tests/ResolveNames.swift" -o "$out"
    "$out" "${@:2}"
    ;;
  capture-soak)
    # Opt-in, never part of all. Takes looks at this Mac's screen as observe does, frames in memory only. It opens no
    # window, never activates, posts no input and prints counts, reasons and timings only.
    # PERSI_SOAK_TRACE=1 adds per-stream sample counts on stderr.
    if [[ ${PERSI_CAPTURE_SOAK:-} != 1 ]]; then
      echo "capture-soak reads this Mac's screen. Use PERSI_CAPTURE_SOAK=1 to run it. Nothing was captured." >&2
      exit 2
    fi
    trace=()
    [[ ${PERSI_SOAK_TRACE:-} == 1 ]] && trace=(-D PERSI_FIXTURE_DIAGNOSTICS)
    "${compiler[@]}" -target "$agent_host" -parse-as-library ${trace[@]+"${trace[@]}"} "${panel[@]}" "${agent[@]}" \
      "$src/tests/CaptureSoak.swift" -o "$out"
    "$out" "${2:-60}" "${@:3}"
    ;;
  agent-live)
    # Opt-in only. The extended check starts a fresh helper for each mode and trial.
    if [[ ${PERSI_AGENT_LIVE:-} != 1 || ${2:-} != --show-fixture ]]; then
      echo "agent-live opens two test windows. On a dedicated test desktop use PERSI_AGENT_LIVE=1 and agent-live --show-fixture." >&2
      exit 2
    fi
    if [[ $# -gt 3 || ( -n ${3:-} && $3 != --repeat-five ) ]]; then
      echo "Usage: agent-live --show-fixture [--repeat-five]" >&2
      exit 2
    fi
    # It opens windows, takes focus and moves the pointer, so never start while someone is
    # using this Mac: require the keyboard and pointer to have been idle first.
    check_idle() {
      need_idle=${PERSI_AGENT_LIVE_MIN_IDLE:-120}
      idle=$(ioreg -c IOHIDSystem | awk '/HIDIdleTime/ && !seen { print int($NF / 1000000000); seen = 1 }')
      if [[ ! $need_idle =~ ^[0-9]+$ || ! ${idle:-} =~ ^[0-9]+$ ]] || ((idle < need_idle)); then
        echo "agent-live opens test windows and takes focus. This Mac was used ${idle:-?} s ago; it needs ${need_idle} s idle. Nothing was opened." >&2
        exit 3
      fi
    }
    check_idle
    helper "$out.helper" -D PERSI_FIXTURE_DIAGNOSTICS
    "${compiler[@]}" -target "$agent_host" -D PERSI_LIVE_FIXTURE "$src/tests/AgentFixtureApp.swift" -parse-as-library -o "$out.fixture"
    "${compiler[@]}" -target "$agent_host" -parse-as-library "${panel[@]}" "${agent[@]}" \
      "$src/tests/AgentTests.swift" "$src/tests/ListenTurnTests.swift" "$src/tests/GestureTests.swift" -o "$out"
    # Only the live fixture needs a LaunchServices identity. Two copies of
    # the same disposable app let us test a split without moving any user app.
    fixtureRoot=$(mktemp -d "${TMPDIR:-/tmp}/persi-windows.XXXXXX")
    trap 'rm -f "$out" "$out.helper" "$out.fixture"; rm -rf "$fixtureRoot"' EXIT
    fixture_apps=()
    for side in A B; do
      name="Agent Fixture $side ${fixtureRoot##*.}"
      app="$fixtureRoot/$name.app"
      executable="$app/Contents/MacOS/Fixture"
      plist="$app/Contents/Info.plist"
      mkdir -p "$app/Contents/MacOS"
      cp "$out.fixture" "$executable"
      plutil -create xml1 "$plist"
      plutil -insert CFBundleIdentifier -string "org.example.agentfixture.$side.${fixtureRoot##*.}" "$plist"
      plutil -insert CFBundleName -string "$name" "$plist"
      plutil -insert CFBundleExecutable -string Fixture "$plist"
      plutil -insert CFBundlePackageType -string APPL "$plist"
      plutil -insert CFBundleVersion -string 1 "$plist"
      codesign --force --sign - "$app" >&2
      fixture_apps+=("$executable")
    done
    # Bash defers traps for a foreground executable. Interrupt wait instead:
    # EXIT removes the temporary binaries and the driver observes parent loss.
    # No signal is sent to a PID that may already have been recycled.
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM
    run_fixture() {
      # The user could have returned during the build or the previous run.
      check_idle
      PERSI_FIXTURE_OWNER=$$ "$out" --live "$out.helper" "${fixture_apps[@]}" "$1" &
      wait "$!"
    }
    if [[ ${3:-} == --repeat-five ]]; then
      for trial in {1..5}; do
        run_fixture guide
        run_fixture act
      done
    else
      run_fixture act
    fi
    ;;
  render)
    shift
    fixture Panel "${panel[@]}"
    "$out" --render "${1:?Provide an absolute PNG path}" "${@:2}"
    ;;
  textwindow)
    # The text window's pure rules; with an absolute directory, offscreen renders at a small and a
    # very large size in two fonts, light and dark. No window is ordered and nothing posts input.
    "${compiler[@]}" -target "$agent_host" -parse-as-library -D TEXT_WINDOW_RENDER "${panel[@]}" "${agent[@]}" \
      "$src/tests/TextWindowTests.swift" -o "$out"
    "$out" "${@:2}"
    ;;
  render-companion)
    # Every pill state, the pointer and its ink, offscreen to PNG in light and dark at text
    # sizes 100% and 175%. No window is ordered and nothing listens, speaks or posts input.
    "${compiler[@]}" -target "$agent_host" -parse-as-library -D COMPANION_RENDER "${panel[@]}" "${agent[@]}" \
      "$src/tests/CompanionRender.swift" -o "$out"
    "$out" "${2:?Provide an absolute output directory}" "${@:3}"
    ;;
  all)
    # The release toolchain can be older than this Mac's; refuse what it rejects first.
    perl "$src/tests/SelfReference.pl" "$src"/*.swift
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
    "${compiler[@]}" -target "$agent_host" -parse-as-library -D TEXT_WINDOW_RENDER "${panel[@]}" "${agent[@]}" \
      "$src/tests/TextWindowTests.swift" -o "$out"
    "$out"
    streams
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
  *) echo "Usage: $0 access|resolver|panel|selection|hud|speech|voicecheck [dir]|localspeech [dir]|render|render-companion <dir>|textwindow [dir]|bench|agent|shipped|cloudspeech|livevoice [dir]|apps <names-file>|streams|capture-soak [looks]|agent-live|all" >&2; exit 2 ;;
esac
