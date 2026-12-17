#!/usr/bin/env bash
# A/B two git refs with the restart, load and navigation benchmark.
#
#   bash scripts/studio-bench/hillclimb/ab.sh <base-ref> <head-ref> [restart-load flags...]
#   bash scripts/studio-bench/hillclimb/ab.sh --prepare-only <ref>...
#
# Each ref gets a detached worktree under $PERSI_BENCH_ROOT/builds/<sha> (default
# /tmp/persi-bench), installed with the frozen lockfile and built (web, then server).
# A build whose marker matches the ref's SHA is reused. The benchmark itself runs
# from this checkout (its harness and its seeder) under `specweave-studio checks run`,
# so it never overlaps another heavy check. Pass --out to choose the evidence folder;
# the default is $PERSI_BENCH_ROOT/ab-<base>-<head>-<time>.
#
# Streaming load (--switch-loop, phase "streaming") writes through the server's own
# event sink, which needs the BenchEventWriter layer. A ref older than that layer gets
# it applied on top before building (the commit that added BenchEventWriter.ts, found
# in this checkout's history); the layer is inert unless the harness probe is preloaded.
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

# Prints the server entry of a built checkout of <ref>, building it when needed.
prepare() {
  local ref="$1" sha dir marker key overlay=""
  sha="$(git -C "$repo" rev-parse --verify "$ref^{commit}")" || die "unknown ref $ref"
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
  if [[ ! -d "$dir" ]]; then
    git -C "$repo" worktree add --detach "$dir" "$sha" >&2
  else
    git -C "$dir" checkout --detach --force -q "$sha" >&2
    git -C "$dir" reset --hard -q "$sha" >&2
  fi
  rm -f "$marker"
  if [[ -n "$overlay" ]]; then
    echo "ab.sh: applying BenchEventWriter (${overlay:0:12}) on $ref" >&2
    git -C "$dir" cherry-pick --no-commit "$overlay" >&2 || die "BenchEventWriter does not apply on $ref"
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

[[ $# -ge 2 ]] || die "usage: ab.sh <base-ref> <head-ref> [restart-load flags...]"
base_ref="$1"
head_ref="$2"
shift 2
base_entry="$(prepare "$base_ref")"
head_entry="$(prepare "$head_ref")"

args=("$@")
has_out=0
for arg in "${args[@]+"${args[@]}"}"; do [[ "$arg" == "--out" ]] && has_out=1; done
if [[ $has_out -eq 0 ]]; then
  tag="$(git -C "$repo" rev-parse --short "$base_ref")-$(git -C "$repo" rev-parse --short "$head_ref")"
  args+=(--out "$bench_root/ab-$tag-$(date +%Y%m%d-%H%M%S)")
fi

exec "${gate[@]}" --label "1902 bench $base_ref vs $head_ref" -- \
  node "$here/restart-load.mjs" \
  --build "base=$base_entry" \
  --build "head=$head_entry" \
  "${args[@]}"
