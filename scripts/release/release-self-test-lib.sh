# shellcheck shell=bash
# Sourced by release-self-test.sh: the helpers every check uses and the runner for its groups.
# Each group runs in a subshell with its own WORK folder, LAST_OUT and counters, so groups can run
# side by side: they share no machine folder, HOME, port, lock or stand-in process. The runner
# starts them together (RELEASE_SELF_TEST_SERIAL=1 runs them one by one, output unbuffered, for
# debugging), prints each group's output in a fixed order and adds up their counts.

pass() {
  PASSED=$((PASSED + 1))
  printf 'ok   %s\n' "$1"
}

fail() {
  FAILED=$((FAILED + 1))
  printf 'FAIL %s\n' "$1"
  if [ -f "$LAST_OUT" ]; then sed 's/^/     | /' "$LAST_OUT" | tail -n 25; fi
}

check() {  # check NAME COMMAND...: passes when COMMAND succeeds
  local name="$1"
  shift
  if "$@"; then pass "$name"; else fail "$name"; fi
}

# run EXPECTED_RC ARGS...: release.sh with the stub environment; output in $LAST_OUT.
run() {
  local expected="$1" rc
  shift
  set +e
  env "${STUB_ENV[@]}" bash "$RELEASE" "$@" > "$LAST_OUT" 2>&1
  rc=$?
  set -e
  # Kept for the command check at the end: later tests remove their staging folders.
  if [ -f "${STUB_LOG:-}" ]; then cat "$STUB_LOG" >> "$WORK/stub-commands.log"; fi
  if [ "$rc" -ne "$expected" ]; then
    printf '     (release.sh %s exited %s, expected %s)\n' "$*" "$rc" "$expected" >> "$LAST_OUT"
    return 1
  fi
  return 0
}

has() { grep -qF -- "$1" "$LAST_OUT"; }
lacks() { ! grep -qF -- "$1" "$LAST_OUT"; }

# Stages in the order their first stubbed command appears after line $1 of the stub log.
stages_after() {
  awk -F '\t' -v from="$1" 'NR > from && $1 != "server" && $1 != "rehearsal" && $2 != "staging-finished" && !seen[$1]++ { printf "%s ", $1 }' "$STUB_LOG"
}

lines() { if [ -f "$STUB_LOG" ]; then wc -l < "$STUB_LOG" | tr -d ' '; else printf '0\n'; fi; }

logged() { [ -f "$STUB_LOG" ] && awk -F '\t' -v label="$1" '$2 == label { found = 1 } END { exit !found }' "$STUB_LOG"; }

stage_line() {  # stage_line STAGE LABEL: the first command logged under that label
  [ -f "$STUB_LOG" ] || return 0
  awk -F '\t' -v stage="$1" -v label="$2" '$1 == stage && $2 == label { print $3; exit }' "$STUB_LOG"
}

labels_of() {  # labels_of STAGE: every label logged in that stage, in order
  [ -f "$STUB_LOG" ] || return 0
  awk -F '\t' -v stage="$1" '$1 == stage { printf "%s ", $2 }' "$STUB_LOG"
}

wait_for_server() {  # wait_for_server SHA: the background stub server suite has finished
  local tries=0
  while [ "$tries" -lt 150 ]; do
    if [ -f "$STAGE/server.exit" ] && [ "$(cut -d' ' -f1 < "$STAGE/server.exit")" = "$1" ]; then return 0; fi
    sleep 0.2
    tries=$((tries + 1))
  done
  printf '     (no server result for %s)\n' "$1" >> "$LAST_OUT"
  return 1
}

# ---------------------------------------------------------------- a fake release machine

make_machine() {  # make_machine ROOT: secrets, toolchain, fleet files and release trees
  local root="$1" tree
  mkdir -p "$root/secrets" "$root/sdk" "$root/nvm/versions/node/v22.20.0/bin" "$root/fleet" "$root/public-rules"
  printf 'stub certificate\n' > "$root/secrets/cert.p12"
  printf 'stub passphrase\n' > "$root/secrets/p12.passphrase"
  printf 'stub key\n' > "$root/secrets/AuthKey_STUB.p8"
  printf 'STUDIO_GOOGLE_OAUTH_CLIENT_ID=stub-id\nSTUDIO_GOOGLE_OAUTH_CLIENT_SECRET=stub-secret\n' > "$root/secrets/google.env"
  cat > "$root/secrets/release.env" << EOF
CSC_LINK_PATH="$root/secrets/cert.p12"
CSC_PASSPHRASE_FILE="$root/secrets/p12.passphrase"
APPLE_API_KEY_PATH="$root/secrets/AuthKey_STUB.p8"
APPLE_API_KEY_ID="STUB"
APPLE_API_ISSUER="00000000-0000-0000-0000-000000000000"
GOOGLE_OAUTH_ENV_FILE="$root/secrets/google.env"
NODE_VERSION="22.20.0"
SDKROOT="$root/sdk"
EOF
  chmod 600 "$root/secrets/"*
  printf '{}\n' > "$root/fleet/hosts.json"
  : > "$root/fleet/id_ed25519"
  : > "$root/fleet/known_hosts"
  printf '{"replace": [], "deny": []}\n' > "$root/public-rules/rules.json"
  for tree in build test public; do
    mkdir -p "$root/trees.noindex/$tree"
    printf 'gitdir: stub\n' > "$root/trees.noindex/$tree/.git"
  done
  mkdir -p "$root/trees.noindex/test/scripts/studio-verify" "$root/trees.noindex/test/scripts/studio-fleet" \
    "$root/trees.noindex/test/scripts/release" "$root/trees.noindex/build/scripts/studio-fleet"
  : > "$root/trees.noindex/test/scripts/studio-verify/typecheck-gate.sh"
  : > "$root/trees.noindex/test/scripts/studio-fleet/run-tests.sh"
  : > "$root/trees.noindex/test/scripts/release/test-sharded.mjs"
  : > "$root/trees.noindex/build/scripts/studio-fleet/make_helpers.py"
  mkdir -p "$root/trees.noindex/build/apps/desktop/scripts" "$root/trees.noindex/build/apps/desktop/node_modules/electron"
  : > "$root/trees.noindex/build/apps/desktop/scripts/ensure-electron-runtime.mjs"
  : > "$root/trees.noindex/build/apps/desktop/node_modules/electron/install.js"
}

use_machine() {  # use_machine ROOT VERSION
  local root="$1"
  STAGING="$root/staging"
  STAGE="$STAGING/$2"
  STUB_LOG="$STAGE/stub.log"
  STUB_ENV=(HOME="$root/home" RELEASE_STUB=1 RELEASE_STAGING_ROOT="$STAGING" RELEASE_TREES="$root/trees.noindex"
    RELEASE_ENV="$root/secrets/release.env" NVM_DIR="$root/nvm" STUDIO_FLEET_HOSTS="$root/fleet/hosts.json"
    STUDIO_PUBLIC_RULES="$root/public-rules/rules.json" RELEASE_DESKTOP_APP_DIR="$root/Applications"
    RELEASE_STUB_PREVIOUS=1.1.0 RELEASE_STUB_SHA="$SHA_A" RELEASE_STUB_FAIL= RELEASE_STUB_FAIL_ONCE=
    RELEASE_STUB_STATUS= RELEASE_STUB_OUTPUT= RELEASE_JOBS=2 RELEASE_FLEET_SSH=
    RELEASE_PRIVATE_REPO=example/specwithcode-private)  # Two repositories, unless a case sets one.
  mkdir -p "$root/home"
}

stub_set() {  # stub_set NAME=VALUE...: change the stub environment for the next runs
  local pair index
  for pair in "$@"; do
    index=0
    while [ "$index" -lt "${#STUB_ENV[@]}" ]; do
      if [ "${STUB_ENV[$index]%%=*}" = "${pair%%=*}" ]; then STUB_ENV[$index]="$pair"; fi
      index=$((index + 1))
    done
  done
}

# The checkout's status before and after; a copy outside git compares as "not a git checkout".
repo_state() {
  if git -C "$REPO_ROOT" rev-parse --git-dir > /dev/null 2>&1; then
    git -C "$REPO_ROOT" status --porcelain | cksum
  else
    printf 'not a git checkout\n'
  fi
}

# ---------------------------------------------------------------- groups

# group_body NAME SECTION...: run the sections in this subshell under $ROOT/NAME. The result file
# holds "PASSED FAILED FINISHED SECONDS"; one that is missing or unfinished counts as a failure.
group_body() {
  local name="$1"
  shift
  set -euo pipefail
  set +m  # Stand-ins started here stay in this group's process group unless a case asks otherwise.
  GROUP="$name"
  WORK="$ROOT/$name"
  LAST_OUT="$WORK/last.out"
  ARGS_HOME="$WORK/args-home"
  DRY_HOME="$WORK/dry-home"
  PASSED=0
  FAILED=0
  FINISHED=0
  GROUP_START="$SECONDS"
  mkdir -p "$WORK" "$ARGS_HOME" "$DRY_HOME"
  trap group_exit EXIT
  local section
  for section in "$@"; do "$section"; done
  FINISHED=1
}

group_exit() {
  local rc=$?
  printf '%s %s %s %s\n' "$PASSED" "$FAILED" "$FINISHED" "$((SECONDS - GROUP_START))" > "$ROOT/$GROUP.result"
  if [ "$FINISHED" -ne 1 ]; then
    printf 'release self-test group %s stopped early (exit %s) after %d passed, %d failed\n' \
      "$GROUP" "$rc" "$PASSED" "$FAILED" >&2
    exit 1
  fi
}

# run_groups NAME:SECTION,SECTION... ...: every group at once (or one by one when serial), then
# their output in the order given and their counts added to PASSED and FAILED.
run_groups() {
  local spec name sections pid passed failed finished seconds
  local -a names=()
  for spec in "$@"; do
    name="${spec%%:*}"
    sections="${spec#*:}"
    names+=("$name")
    if [ "${RELEASE_SELF_TEST_SERIAL:-}" = 1 ]; then
      # Not under || or if: that would turn off set -e inside the group.
      set +e
      (group_body "$name" ${sections//,/ }) < /dev/null
      set -e
    else
      # Each group gets a process group of its own, so an interrupted run can stop all of it.
      set -m
      (group_body "$name" ${sections//,/ }) < /dev/null > "$ROOT/$name.out" 2>&1 &
      pid=$!
      set +m
      GROUP_PIDS+=("$pid")
    fi
  done
  # Wait in the printing order, so each group's output shows as soon as it and those before it end.
  local index=0
  for name in "${names[@]}"; do
    if [ "${RELEASE_SELF_TEST_SERIAL:-}" != 1 ]; then
      wait "${GROUP_PIDS[$index]}" || true
      index=$((index + 1))
      printf -- '--- group %s\n' "$name"
      # Removed once printed, so an interrupted run prints only what is still unseen.
      if [ -f "$ROOT/$name.out" ]; then cat "$ROOT/$name.out" && rm -f "$ROOT/$name.out"; fi
    fi
    if [ -f "$ROOT/$name.result" ] && read -r passed failed finished seconds < "$ROOT/$name.result"; then
      PASSED=$((PASSED + passed))
      FAILED=$((FAILED + failed))
      printf -- '--- group %s: %d passed, %d failed, %ss\n' "$name" "$passed" "$failed" "$seconds"
      if [ "$finished" = 1 ]; then continue; fi
    fi
    FAILED=$((FAILED + 1))
    printf 'FAIL group %s stopped before its last check\n' "$name"
  done
  GROUP_PIDS=()
}

# print_unseen_groups: on an interrupted run, the end of each group's output not yet printed, so a
# cancelled or timed-out CI log still shows which check each group was on.
print_unseen_groups() {
  local out
  for out in "$ROOT"/*.out; do
    [ -f "$out" ] && [ "$out" != "$ROOT/last.out" ] || continue
    printf -- '--- group %s (interrupted, last 40 lines)\n' "$(basename "$out" .out)"
    tail -n 40 "$out"
  done
}

# stop_groups: on an interrupted run, stop every group still running, whole process group each.
stop_groups() {
  local pid
  for pid in ${GROUP_PIDS[@]+"${GROUP_PIDS[@]}"}; do kill -TERM -- "-$pid" 2> /dev/null || true; done
  for pid in ${GROUP_PIDS[@]+"${GROUP_PIDS[@]}"}; do wait "$pid" 2> /dev/null || true; done
}
