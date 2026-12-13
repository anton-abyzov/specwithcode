#!/bin/bash
# Sourced by release-self-test.sh: the desktop stage across the app's names (release-desktop.sh).
# Uses that file's run, check, has, make_machine, use_machine, stub_set, logged, stage_line and
# labels_of. The installed app may be SpecWithCode.app or Persi.app, or SpecWithCode.app holding
# the Persi executable (its own updater installed a Persi release and it has not opened since); the
# new one goes in under the name of the bundle in the release zip, and no second copy stays.

DN="$WORK/desktop-names"
make_machine "$DN"

# A Persi build over an installed SpecWithCode.app: unpacked beside it, the old one moved aside, the
# new one renamed in as Persi.app, the old one trashed, and every later check run on Persi.app.
use_machine "$DN" 1.8.0
stub_set "RELEASE_STUB_OUTPUT=desktop-fresh=Persi.app app-version-before=1.1.0"
desktop_renamed_ok() {
  local old="$DN/Applications/SpecWithCode.app" new="$DN/Applications/Persi.app"
  run 0 1.8.0 || return 1
  [ "$(labels_of desktop)" = "desktop-grants-before desktop-backup desktop-prune desktop-unpack-clear desktop-unpack-dir desktop-install desktop-unpacked-codesign desktop-old-aside desktop-swap desktop-unpack-done desktop-trash desktop-codesign desktop-signature desktop-grants desktop-open " ] &&
    stage_line desktop desktop-grants-before | grep -qF "before $old " &&
    stage_line desktop desktop-old-aside | grep -qxF "mv $old $old.release-old" &&
    stage_line desktop desktop-swap | grep -qxF "mv $DN/Applications/.SpecWithCode.app-1.8.0-unpack/Persi.app $new" &&
    stage_line desktop desktop-trash | grep -qF "$old.release-old" &&
    stage_line desktop desktop-codesign | grep -qxF "codesign --verify --deep --strict $new" &&
    stage_line desktop desktop-grants | grep -qF "after $new " &&
    stage_line desktop desktop-open | grep -qF "/usr/bin/open $new"
}
check 'a Persi build replaces SpecWithCode.app as Persi.app and trashes the old bundle' desktop_renamed_ok

# Both names installed side by side: the Persi.app is updated, and the SpecWithCode.app beside it,
# with the same bundle id, goes to the Trash.
use_machine "$DN" 1.8.1
stub_set "RELEASE_STUB_OUTPUT=desktop-fresh=Persi.app app-version-before=1.1.0"
desktop_both_ok() {
  local rc=0
  mkdir -p "$DN/Applications/Persi.app" "$DN/Applications/SpecWithCode.app"
  { run 0 1.8.1 &&
    stage_line desktop desktop-old-aside | grep -qxF "mv $DN/Applications/Persi.app $DN/Applications/Persi.app.release-old" &&
    stage_line desktop desktop-trash-other | grep -qF "POSIX file \"$DN/Applications/SpecWithCode.app\"" &&
    ! stage_line desktop desktop-trash-other | grep -qF 'Persi.app'; } || rc=1
  rm -rf "$DN/Applications"
  [ "$rc" -eq 0 ]
}
check 'with Persi.app and SpecWithCode.app both installed, the old-named copy goes to the Trash' desktop_both_ok
stub_set RELEASE_STUB_OUTPUT=

# Updated by its own updater but not opened since: SpecWithCode.app runs the Persi executable. The
# quit stage knows it for the app and quits it; a process of that name elsewhere is left alone.
use_machine "$DN" 1.8.2
stub_set "RELEASE_STUB_OUTPUT=desktop-pids=4242 desktop-command=$DN/Applications/SpecWithCode.app/Contents/MacOS/Persi" \
  RELEASE_STUB_STATUS=desktop-running=1
desktop_mid_state_quit_ok() {
  local rc=0
  mkdir -p "$DN/Applications/SpecWithCode.app/Contents/MacOS"
  run 0 1.8.2 --stop-after desktop && stage_line quit-desktop quit-desktop | grep -qxF 'kill -TERM 4242' || rc=1
  use_machine "$DN" 1.8.3
  stub_set RELEASE_STUB_STATUS=desktop-running=1 \
    "RELEASE_STUB_OUTPUT=desktop-pids=4242 desktop-command=/Users/someone/Builds/Persi.app/Contents/MacOS/Persi"
  run 0 1.8.3 --stop-after desktop && ! logged quit-desktop || rc=1
  rm -rf "$DN/Applications"
  return $rc
}
check 'the quit stage quits SpecWithCode.app running the Persi executable, and nothing outside the folder' desktop_mid_state_quit_ok
stub_set RELEASE_STUB_OUTPUT= RELEASE_STUB_STATUS=

# Persi is a name another program may carry: a Persi.app with another bundle id is not this app, so
# the quit stage stops instead of sending it TERM.
use_machine "$DN" 1.8.6
# The process keeps running (kill -0 succeeds), so the stage cannot wait it out.
stub_set RELEASE_STUB_STATUS= \
  "RELEASE_STUB_OUTPUT=desktop-pids=4242 desktop-command=$DN/Applications/Persi.app/Contents/MacOS/Persi desktop-id=com.example.persi"
desktop_foreign_persi_ok() {
  local rc=0
  mkdir -p "$DN/Applications/Persi.app/Contents/MacOS"
  run 1 1.8.6 --stop-after desktop || rc=1
  ! logged quit-desktop || rc=1
  has "is not the app in" || rc=1
  rm -rf "$DN/Applications"
  return $rc
}
check 'the quit stage never sends TERM to another program named Persi.app' desktop_foreign_persi_ok
stub_set RELEASE_STUB_OUTPUT= RELEASE_STUB_STATUS=

# The previous release's zip is fetched under the name its asset list carries.
use_machine "$DN" 1.8.4
stub_set 'RELEASE_STUB_OUTPUT=prev-assets=[{"name":"Persi-1.1.0-arm64.zip","digest":"sha256:x"}]'
verify_prev_persi_ok() {
  run 0 1.8.4 --stop-after verify || return 1
  stage_line verify verify-prev-app | grep -q -- '-p Persi-1\.1\.0-arm64\.zip ' &&
    stage_line verify verify-app | grep -qF -- "--previous-archive $STAGE/prev/Persi-1.1.0-arm64.zip "
}
check "verify fetches the previous release's Persi-named zip when its asset list has one" verify_prev_persi_ok
stub_set RELEASE_STUB_OUTPUT=

# The macOS asset names: Persi-<v>-arm64.* from the rename on, both version-free DMG names, and the
# old names for a candidate built before the rename and resumed by this script.
mac_names_ok() (
  ASSETS="$(mktemp -d)" VERSION=1.9.0 MAC_ASSET_PREFIX=Persi LEGACY_MAC_ASSET_PREFIX=SpecWithCode
  trap 'rm -rf "$ASSETS"' EXIT
  . "$HERE/release-desktop.sh"
  [ "$(mac_asset 1.9.0 zip)" = Persi-1.9.0-arm64.zip ] &&
    [ "$(mac_latest_dmgs | tr '\n' ' ')" = 'Persi-arm64.dmg SpecWithCode-arm64.dmg ' ] &&
    is_mac_latest_dmg Persi-arm64.dmg && is_mac_latest_dmg SpecWithCode-arm64.dmg &&
    ! is_mac_latest_dmg Persi-1.9.0-arm64.dmg &&
    touch "$ASSETS/SpecWithCode-1.9.0-arm64.dmg" "$ASSETS/SpecWithCode-1.9.0-arm64.zip" &&
    [ "$(mac_asset 1.9.0 zip)" = SpecWithCode-1.9.0-arm64.zip ] &&
    [ "$(mac_latest_dmgs)" = SpecWithCode-arm64.dmg ]
)
check 'macOS assets are Persi-named with both version-free DMGs; a pre-rename build keeps its names' mac_names_ok
