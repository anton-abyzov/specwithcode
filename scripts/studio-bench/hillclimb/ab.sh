#!/usr/bin/env bash
# A/B two git refs with the restart, load and navigation benchmark.
#
#   bash scripts/studio-bench/hillclimb/ab.sh <base-ref> <head-ref> [restart-load flags...]
#   bash scripts/studio-bench/hillclimb/ab.sh --prepare-only <ref>...
#
# Each ref is exported with `git archive` into a plain directory under
# $PERSI_BENCH_ROOT/builds/<sha12> (default /tmp/persi-bench; no worktree, no clone),
# installed with the frozen lockfile and built (web, then server). A build whose
# marker matches the ref's SHA is reused, including older worktree builds there. The benchmark itself runs
# from this checkout (its harness and its seeder) under `specweave-studio checks run`,
# so it never overlaps another heavy check. Pass --out to choose the evidence folder;
# the default is $PERSI_BENCH_ROOT/ab-<base>-<head>-<time>.
#
# Streaming load (--switch-loop, phase "streaming") writes through the server's own
# event sink, which needs the BenchEventWriter layer. A ref older than that layer gets
# it applied on top before building (the diff of the commit that added
# BenchEventWriter.ts, found in this checkout's history, applied with `git apply`); the
# layer is inert unless the harness probe is preloaded.
#
# The seeder and the stream driver run from --app-root. Unless you pass one, ab.sh
# exports and builds a harness commit as well and passes it, so other people's
# uncommitted edits in this working tree never reach the fixture. The harness is this
# checkout's HEAD, resolved once when ab.sh starts (a commit landing during the builds
# does not change it), or the ref given with --harness <ref>. Its SHA is written to
# summary.json (harness.key) from the export's build marker.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
bench_root="${PERSI_BENCH_ROOT:-/tmp/persi-bench}"
builds="$bench_root/builds"
gate=(specweave-studio checks run)
mkdir -p "$builds"

die() {
  echo "ab.sh: $*" >&2
  exit 2
}

hook_path="apps/server/src/orchestration-v2/BenchEventWriter.ts"
hook_commit="$(git -C "$repo" log --format=%H --diff-filter=A -1 -- "$hook_path" || true)"

# Prints the server entry of a built checkout of <ref>, building it when needed. Two
# ab.sh runs preparing the same SHA take turns on a lock directory, so one never
# replaces an export the other is still installing.
prepare() {
  local sha lock
  sha="$(git -C "$repo" rev-parse --verify "$1^{commit}")" || die "unknown ref $1"
  lock="$builds/.lock-${sha:0:12}"
  until mkdir "$lock" 2>/dev/null; do
    echo "ab.sh: waiting for another ab.sh preparing ${sha:0:12} ($lock)" >&2
    sleep 10
  done
  (
    trap 'rmdir "$lock" 2>/dev/null || true' EXIT
    prepare_locked "$1" "$sha"
  )
}

prepare_locked() {
  local ref="$1" sha="$2" dir marker key overlay=""
  if ! git -C "$repo" cat-file -e "$sha:$hook_path" 2>/dev/null; then
    [[ -n "$hook_commit" ]] || die "$ref lacks $hook_path and this checkout has no commit adding it"
    overlay="$hook_commit"
  fi
  key="$sha${overlay:++bench-writer-${overlay:0:12}}"
  dir="$builds/${sha:0:12}${overlay:+-bw}"
  marker="$dir/.persi-bench-built"
  if [[ -f "$marker" && "$(cat "$marker")" == "$key" && -f "$dir/apps/server/dist/bin.mjs" ]]; then
    echo "ab.sh: reusing $dir for $ref ($sha)" >&2
    echo "$dir/apps/server/dist/bin.mjs"
    return
  fi
  if [[ -e "$dir/.git" ]]; then
    # A worktree from an older ab.sh whose marker does not match: leave it alone.
    dir="$dir.export"
    marker="$dir/.persi-bench-built"
    if [[ -f "$marker" && "$(cat "$marker")" == "$key" && -f "$dir/apps/server/dist/bin.mjs" ]]; then
      echo "ab.sh: reusing $dir for $ref ($sha)" >&2
      echo "$dir/apps/server/dist/bin.mjs"
      return
    fi
  fi
  # A plain export directory is ours to replace.
  rm -rf "$dir"
  mkdir -p "$dir"
  git -C "$repo" archive --format=tar "$sha" | tar -x -C "$dir"
  if [[ -n "$overlay" ]]; then
    echo "ab.sh: applying BenchEventWriter (${overlay:0:12}) on $ref" >&2
    git -C "$repo" diff "$overlay^" "$overlay" | (cd "$dir" && git apply) >&2 ||
      die "BenchEventWriter does not apply on $ref"
  fi
  echo "ab.sh: building $ref ($key) in $dir" >&2
  "${gate[@]}" --label "1902 build ${sha:0:9}" -- bash -c '
    set -euo pipefail
    cd "$1"
    pnpm install --frozen-lockfile
    (cd apps/web && node ../../node_modules/vite-plus/bin/vp build)
    node apps/server/scripts/cli.ts build
  ' _ "$dir" >&2
  [[ -f "$dir/apps/server/dist/bin.mjs" ]] || die "build of $ref produced no server entry"
  echo "$key" >"$marker"
  echo "$dir/apps/server/dist/bin.mjs"
}

if [[ "${1:-}" == "--prepare-only" ]]; then
  shift
  [[ $# -ge 1 ]] || die "usage: ab.sh --prepare-only <ref>..."
  for ref in "$@"; do prepare "$ref"; done
  exit 0
fi

[[ $# -ge 2 ]] || die "usage: ab.sh <base-ref> <head-ref> [--harness <ref>] [restart-load flags...]"
base_ref="$1"
head_ref="$2"
shift 2
harness_ref=HEAD
if [[ "${1:-}" == "--harness" ]]; then
  [[ $# -ge 2 ]] || die "--harness needs a ref"
  harness_ref="$2"
  shift 2
fi
harness_sha="$(git -C "$repo" rev-parse --verify "$harness_ref^{commit}")" || die "unknown ref $harness_ref"
base_entry="$(prepare "$base_ref")"
head_entry="$(prepare "$head_ref")"

args=("$@")
has_out=0
has_app_root=0
for arg in "${args[@]+"${args[@]}"}"; do
  [[ "$arg" == "--out" ]] && has_out=1
  [[ "$arg" == "--app-root" ]] && has_app_root=1
done
if [[ $has_app_root -eq 0 ]]; then
  # The harness's own committed tree seeds the fixture and drives the stream.
  echo "ab.sh: harness $harness_ref = $harness_sha" >&2
  harness_entry="$(prepare "$harness_sha")"
  args+=(--app-root "${harness_entry%/apps/server/dist/bin.mjs}")
fi
if [[ $has_out -eq 0 ]]; then
  tag="$(git -C "$repo" rev-parse --short "$base_ref")-$(git -C "$repo" rev-parse --short "$head_ref")"
  args+=(--out "$bench_root/ab-$tag-$(date +%Y%m%d-%H%M%S)")
fi

exec "${gate[@]}" --label "1902 bench $base_ref vs $head_ref" -- \
  node "$here/restart-load.mjs" \
  --build "base=$base_entry" \
  --build "head=$head_entry" \
  "${args[@]}"
