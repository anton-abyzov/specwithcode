#!/bin/bash
# Prints the CarPlay template tree for each named voice state as JSON
# (1690 AC-07): CarPlay without a car. The planner is pure Swift, so this
# runs on a Mac with no simulator, entitlement or car.
#
# usage: Tools/carplay-tree.sh [output-folder]   (default build/carplay-tree)
# Run from apps/ios.
set -euo pipefail

cd "$(dirname "$0")/.."
OUT=${1:-build/carplay-tree}
case "$OUT" in /*) ;; *) OUT="$PWD/$OUT" ;; esac
rm -rf "$OUT"
mkdir -p "$OUT"

# Same as Tools/sim.sh: injected GIT_CONFIG_* breaks SwiftPM resolution.
(cd SWCKit && env -u GIT_CONFIG_PARAMETERS -u GIT_CONFIG_COUNT -u GIT_CONFIG_KEY_0 -u GIT_CONFIG_VALUE_0 \
  CARPLAY_TREE_OUT="$OUT" swift test --filter CarPlayTreeDumpTests >"$OUT/test.log" 2>&1) \
  || { tail -30 "$OUT/test.log" >&2; exit 1; }

count=0
for file in "$OUT"/*.json; do
  printf '== %s\n' "$(basename "$file" .json)"
  cat "$file"
  printf '\n'
  count=$((count + 1))
done
[ "$count" -gt 0 ] || { echo "No template trees were written." >&2; exit 1; }
printf 'carplay-tree: %d scenes in %s\n' "$count" "$OUT"
