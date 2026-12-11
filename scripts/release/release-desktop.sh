# Sourced by release.sh: the quit-desktop and desktop stages, which put the release on this Mac's
# own desktop app, and the names of the macOS release assets. Uses release.sh's x, q, t, die, say,
# need_output, stub_value and its globals (MODE, APP_DIR, ASSETS, BUILD, STAGE, VERSION,
# MAC_ASSET_PREFIX, LEGACY_MAC_ASSET_PREFIX).
#
# The installed app may carry any of three names: Persi.app from the rename on, SpecWithCode.app
# before it, and SpecWeave Studio (Alpha).app before 1.0.0. An old app's own updater installs a
# Persi release at its own path, so SpecWithCode.app can also hold the Persi executable until its
# first launch renames it. The app is found by name among DESKTOP_APP_NAMES and confirmed by its
# bundle id; the new one goes in under the name of the bundle inside the release zip, and no other
# copy with the same bundle id is left beside it. The Nightly app shares the bundle id but is a
# separate install under its own names, and is never touched here.

DESKTOP_APP_ID=com.specweave.studio
DESKTOP_APP_NAMES=("Persi.app" "SpecWithCode.app" "SpecWeave Studio (Alpha).app")
DESKTOP_EXECUTABLES=("Persi" "SpecWithCode")

# mac_asset VERSION EXT: the versioned macOS asset this build makes (zip, dmg, ...):
# Persi-<v>-arm64.<ext>, or SpecWithCode-<v>-arm64.<ext> when only that one is in ASSETS (a
# candidate built before the Persi rename, resumed by this script).
mac_asset() {
  local prefix
  for prefix in "$MAC_ASSET_PREFIX" "$LEGACY_MAC_ASSET_PREFIX"; do
    if [ -e "${ASSETS:-}/$prefix-$1-arm64.$2" ]; then
      printf '%s-%s-arm64.%s\n' "$prefix" "$1" "$2"
      return 0
    fi
  done
  printf '%s-%s-arm64.%s\n' "$MAC_ASSET_PREFIX" "$1" "$2"
}

# The DMG again without its version, for releases/latest/download links: Persi-arm64.dmg and
# SpecWithCode-arm64.dmg, which links shared before the rename name (scripts/desktop-naming.ts
# resolveStableDmgAssetNames). A build before the rename made only the old one.
mac_latest_dmgs() {
  case "$(mac_asset "$VERSION" dmg)" in
    "$MAC_ASSET_PREFIX"-*) printf '%s-arm64.dmg\n' "$MAC_ASSET_PREFIX" "$LEGACY_MAC_ASSET_PREFIX" ;;
    *) printf '%s-arm64.dmg\n' "$LEGACY_MAC_ASSET_PREFIX" ;;
  esac
}

is_mac_latest_dmg() {  # is_mac_latest_dmg NAME: NAME is a version-free DMG under either prefix
  [ "$1" = "$MAC_ASSET_PREFIX-arm64.dmg" ] || [ "$1" = "$LEGACY_MAC_ASSET_PREFIX-arm64.dmg" ]
}

# True when BUNDLE is a folder whose Info.plist names this bundle id, or that has no readable bundle
# id (an install cut short). Persi.app is a name another program may carry.
desktop_ours() {  # desktop_ours BUNDLE
  local id
  [ -d "$1" ] || return 1
  id="$(q desktop-id --may-fail -- /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Contents/Info.plist")"
  case "$id" in "" | "$DESKTOP_APP_ID") return 0 ;; esac
  return 1
}

# The installed app in APP_DIR: the first of DESKTOP_APP_NAMES that is a folder whose Info.plist
# names this bundle id, or that has no readable bundle id (an install cut short). Nothing when none
# is there; a dry or stub run without one takes the desktop-installed stand-in (SpecWithCode.app).
desktop_installed() {
  local name
  for name in "${DESKTOP_APP_NAMES[@]}"; do
    if desktop_ours "$APP_DIR/$name"; then
      printf '%s\n' "$APP_DIR/$name"
      return 0
    fi
  done
  if [ "$MODE" != real ]; then printf '%s/%s\n' "$APP_DIR" "$(stub_value desktop-installed)"; fi
}

# The one app the release zip unpacked into UNPACK, when it is one and carries one of
# DESKTOP_APP_NAMES; otherwise nothing. A dry or stub run takes the desktop-fresh stand-in.
desktop_fresh() {  # desktop_fresh UNPACK
  local found="" path name known=0
  if [ "$MODE" != real ]; then
    printf '%s/%s\n' "$1" "$(stub_value desktop-fresh)"
    return 0
  fi
  for path in "$1"/*.app; do
    [ -d "$path" ] || continue
    [ -z "$found" ] || return 0
    found="$path"
  done
  [ -n "$found" ] || return 0
  for name in "${DESKTOP_APP_NAMES[@]}"; do
    if [ "${found##*/}" = "$name" ]; then known=1; fi
  done
  if [ "$known" -eq 1 ]; then printf '%s\n' "$found"; fi
}

# True when COMMAND is the main executable of one of this app's bundles in APP_DIR, under either
# executable name: an old bundle, an old bundle holding the new executable, or the new bundle.
desktop_own_command() {  # desktop_own_command COMMAND
  local name exe
  for name in "${DESKTOP_APP_NAMES[@]}"; do
    for exe in "${DESKTOP_EXECUTABLES[@]}"; do
      if [ "$1" = "$APP_DIR/$name/Contents/MacOS/$exe" ] && desktop_ours "$APP_DIR/$name"; then return 0; fi
    done
  done
  return 1
}

stage_quit_desktop() {
  local pids pid command waited
  if [ "$MODE" = dry ]; then say "    quit the app in $APP_DIR if it runs: TERM its pid (checked against the bundle path), wait up to 60s"; fi
  pids="$(q desktop-pids --may-fail -- pgrep -x 'Persi|SpecWithCode')"
  for pid in $pids; do
    command="$(q desktop-command --may-fail -- ps -o comm= -p "$pid")"
    # A helper listed by pgrep exits with the app it belongs to; skip it once it is gone.
    if [ -z "$command" ] && ! t desktop-running -- kill -0 "$pid" 2> /dev/null; then continue; fi
    # The iOS app in a Simulator has the same name; it is not this install.
    case "$command" in */Library/Developer/CoreSimulator/Devices/*) continue ;; esac
    # One still exiting after the app quit shows another name for a moment; give it 5s.
    if ! desktop_own_command "$command"; then
      waited=0
      while [ $waited -lt 5 ] && t desktop-running -- kill -0 "$pid" 2> /dev/null; do
        sleep 1
        waited=$((waited + 1))
      done
      t desktop-running -- kill -0 "$pid" 2> /dev/null || continue
      command="$(q desktop-command --may-fail -- ps -o comm= -p "$pid")"
    fi
    desktop_own_command "$command" ||
      die "process $pid ($command) has the app's name but is not the app in $APP_DIR; quit it yourself"
    x quit-desktop -- kill -TERM "$pid"
    waited=0
    while t desktop-running -- kill -0 "$pid" 2> /dev/null; do
      [ $waited -lt 60 ] || die "the desktop app (pid $pid) did not quit within 60s; quit it yourself and --resume"
      sleep 1
      waited=$((waited + 1))
    done
    if [ "$MODE" = real ]; then say "quit-desktop: pid $pid exited"; fi
  done
}

# The pid of the ShipIt that Squirrel.Mac runs from this app's own bundle, when one runs. Matched
# as stage_quit_desktop matches the app: the exact process name, then the exact executable path,
# which no other app's ShipIt has.
desktop_shipit() {
  local pids pid command name
  pids="$(q shipit-pids --may-fail -- pgrep -x ShipIt)"
  for pid in $pids; do
    command="$(q shipit-command --may-fail -- ps -o comm= -p "$pid")"
    for name in "${DESKTOP_APP_NAMES[@]}"; do
      if [ "$command" = "$APP_DIR/$name/Contents/Frameworks/Squirrel.framework/Resources/ShipIt" ]; then
        printf '%s\n' "$pid"
        return 0
      fi
    done
  done
}

# An unsigned build's swap.sh (macSwapInstall.ts) keeps <app>.studio-update-old until it is done.
desktop_swap_leftover() {
  local name
  for name in "${DESKTOP_APP_NAMES[@]}"; do
    if [ -e "$APP_DIR/$name.studio-update-old" ]; then
      printf '%s\n' "$APP_DIR/$name.studio-update-old"
      return 0
    fi
  done
}

# An old app that saw the public release installs it when it quits. An unsigned build's swap.sh
# moves the old bundle to <app>.studio-update-old, the new one in, then removes the old; a signed
# build updates through Squirrel.Mac (ElectronUpdater), whose ShipIt replaces the bundle once the
# app has quit. Wait up to 60s for either to finish.
desktop_swap_settled() {
  local waited=0 pause=1 shipit leftover
  if [ "$MODE" = dry ]; then
    say "    desktop-settle: wait up to 60s while an <app>.studio-update-old exists in $APP_DIR or the app's own ShipIt runs"
    return 0
  fi
  if [ "$MODE" != real ]; then pause=0; fi
  while :; do
    shipit="$(desktop_shipit)"
    leftover="$(desktop_swap_leftover)"
    if [ -z "$leftover" ] && [ -z "$shipit" ]; then return 0; fi
    if [ $waited -ge 60 ]; then
      [ -z "$shipit" ] ||
        die "the app's own Squirrel.Mac update (ShipIt, pid $shipit) still runs after 60s; let it finish, check $APP_DIR and --resume"
      die "$leftover is still there after 60s: the app's own update swap did not finish; check $APP_DIR, move the leftover aside and --resume"
    fi
    sleep "$pause"
    waited=$((waited + 1))
  done
}

# A run killed mid-unpack leaves a partial app in its hidden folder, and one stopped between its two
# renames leaves the previous app at <app>.release-old: it goes back when no app took its place,
# else to the Trash it was headed for. Every name, so a run of an earlier release is repaired too.
desktop_repair() {
  local name aside old
  [ "$MODE" = real ] || return 0
  for name in "${DESKTOP_APP_NAMES[@]}"; do
    for aside in "$APP_DIR/.$name"-*-unpack; do
      if [ -d "$aside" ]; then x desktop-unpack-stale -- rm -rf "$aside"; fi
    done
  done
  for name in "${DESKTOP_APP_NAMES[@]}"; do
    old="$APP_DIR/$name.release-old"
    [ -d "$old" ] || continue
    if [ -z "$(desktop_installed)" ]; then
      x desktop-restore -- mv "$old" "$APP_DIR/$name"
    else
      x desktop-trash-old -- osascript -e "tell application \"Finder\" to delete POSIX file \"$old\""
    fi
  done
}

# No second app with the same bundle id stays beside the one installed: another of
# DESKTOP_APP_NAMES (SpecWithCode.app beside Persi.app) goes to the Trash. SKIP is the previous app
# this run already moved aside, which a stub or dry run did not really move.
desktop_trash_others() {  # desktop_trash_others TARGET SKIP
  local name path id
  for name in "${DESKTOP_APP_NAMES[@]}"; do
    path="$APP_DIR/$name"
    if [ "$path" = "$1" ] || [ "$path" = "$2" ] || [ ! -d "$path" ]; then continue; fi
    id="$(q desktop-id --may-fail -- /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$path/Contents/Info.plist")"
    case "$id" in "" | "$DESKTOP_APP_ID") ;; *) continue ;; esac
    x desktop-trash-other -- osascript -e "tell application \"Finder\" to delete POSIX file \"$path\"" ||
      say "(could not move $path to the Trash; remove it by hand, so one app with this bundle id stays)"
  done
}

stage_desktop() {
  local zip version current="" grants="$STAGE/desktop-grants.json" probed=0 aside="" moved_old=0
  local app target unpack old="" fresh
  zip="$ASSETS/$(mac_asset "$VERSION" zip)"
  stage_quit_desktop
  need_output "$zip" "the signed desktop zip from the sign stage"
  desktop_swap_settled
  desktop_repair
  # Found once that update and the repair are over: the app's own updater may have just put this
  # release in, under the old name.
  app="$(desktop_installed)"
  # The new app is unpacked and checked beside the installed one, on the same volume, and only then
  # renamed into place, so a ditto cut short (a full disk, a killed run) never leaves a broken app
  # or moves the working one to the Trash. The dot keeps Launch Services from listing the copy.
  if [ -n "$app" ]; then
    unpack="$APP_DIR/.${app##*/}-$VERSION-unpack"
    old="$app.release-old"
  else
    unpack="$APP_DIR/.Persi.app-$VERSION-unpack"
  fi
  if [ "$MODE" != dry ] && [ -n "$app" ]; then
    current="$(q app-version-before --may-fail -- /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist")"
  fi
  if [ "$current" = "$VERSION" ] && t desktop-signed -- codesign --verify --deep --strict "$app"; then
    # Its own updater already installed this release: a snapshot now would zip the new version and
    # prune the previous version's rollback copy. Under the old name it renames itself to the new
    # one when it opens below.
    say "desktop: $app is already $VERSION (the app's own updater swapped it in); keeping it"
    target="$app"
  else
    if [ "$current" = "$VERSION" ] || { [ "$MODE" != dry ] && [ -z "$current" ] && [ -n "$app" ] && [ -d "$app" ]; }; then
      # Not a whole app: an install cut short, such as an earlier attempt's ditto, either after it
      # wrote Info.plist (it reports this release but fails its signature check) or before (it has
      # no readable version). Moved aside, never deleted, under a name Launch Services does not
      # take for an app; not snapshotted, which would copy it and prune the previous version's
      # rollback copy, and its grants not recorded, which would replace the record that earlier
      # attempt took of the previous app before its swap.
      aside="$app.partial-$(date -u +%Y%m%dT%H%M%SZ)"
      if [ -n "$current" ]; then
        say "desktop: $app reports $VERSION but fails its signature check; moving it to $aside and installing again"
      else
        say "desktop: $app has no readable version (an install cut short); moving it to $aside and installing again"
      fi
    elif [ -n "$app" ] && { [ "$MODE" != real ] || [ -d "$app" ]; }; then
      # Computer use keeps one Accessibility and Screen Recording grant only while each release
      # satisfies the installed one's designated requirement; record both before the swap.
      x desktop-grants-before -C "$BUILD" -- node scripts/studio-projects/mac-upgrade-grant.mjs before "$app" "$grants"
      probed=1
      x desktop-backup -C "$BUILD" -- python3 -B scripts/studio-fleet/desktop_backup.py snapshot "$app"
      x desktop-prune -C "$BUILD" -- python3 -B scripts/studio-fleet/desktop_backup.py prune --keep 1
    fi
    x desktop-unpack-clear -- rm -rf "$unpack"
    x desktop-unpack-dir -- mkdir -p "$unpack"
    fresh=""
    if x desktop-install -- ditto -x -k "$zip" "$unpack"; then fresh="$(desktop_fresh "$unpack")"; fi
    if [ -z "$fresh" ] || ! x desktop-unpacked-codesign -- codesign --verify --deep --strict "$fresh"; then
      x desktop-unpack-drop -- rm -rf "$unpack" || true
      die "could not unpack and verify $zip (is the disk full, or does it hold no single ${DESKTOP_APP_NAMES[0]}?); ${app:-the installed app} was left as it was"
    fi
    # The name of the bundle in the zip: Persi.app for a Persi build, also over SpecWithCode.app.
    target="$APP_DIR/${fresh##*/}"
    if [ "$target" != "$app" ] && [ -e "$target" ]; then
      x desktop-unpack-drop -- rm -rf "$unpack" || true
      die "both $app and $target are installed; move the one you do not use to the Trash and --resume"
    fi
    if [ -n "$aside" ]; then
      x desktop-aside -- mv "$app" "$aside"
    elif [ -n "$app" ] && { [ "$MODE" != real ] || [ -d "$app" ]; }; then
      # Renamed aside, not trashed, until the new app is in place: a failed swap puts it back.
      x desktop-old-aside -- mv "$app" "$old"
      moved_old=1
    fi
    if ! x desktop-swap -- mv "$fresh" "$target"; then
      if [ -n "$old" ] && [ -d "$old" ] && [ ! -e "$app" ]; then x desktop-restore -- mv "$old" "$app" || true; fi
      die "could not move the new app to $target; the previous app is back in place or at ${aside:-$old}"
    fi
    x desktop-unpack-done -- rm -rf "$unpack"
    if [ "$moved_old" -eq 1 ]; then
      # The previous app goes to the Trash only now, where it can still be restored.
      x desktop-trash -- osascript -e "tell application \"Finder\" to delete POSIX file \"$old\"" ||
        say "(could not move $old to the Trash; remove it by hand)"
    fi
  fi
  desktop_trash_others "$target" "$app"
  x desktop-codesign -- codesign --verify --deep --strict "$target"
  x desktop-signature -C "$BUILD" -- node scripts/studio-projects/mac-signature.mjs "$target"
  if [ "$probed" -eq 1 ] || { [ "$MODE" = real ] && [ -f "$grants" ]; }; then
    x desktop-grants -C "$BUILD" -- node scripts/studio-projects/mac-upgrade-grant.mjs after "$target" "$grants" ||
      die "the new desktop app lost the computer-use grants the previous one had; the previous app is in the desktop_backup.py rollback copy"
  fi
  version="$(q app-version -- /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$target/Contents/Info.plist")"
  [ "$version" = "$VERSION" ] || die "$target reports $version after the swap, not $VERSION"
  # `open` hands this shell's environment to the app; run from an agent of the background service, the window
  # would get the service's STUDIO_HOME and read the wrong data folder. It gets only what a Dock launch has.
  x desktop-open -- /usr/bin/env -i HOME="$HOME" USER="${USER:-}" LOGNAME="${LOGNAME:-}" LANG="${LANG:-en_US.UTF-8}" \
    PATH=/usr/bin:/bin:/usr/sbin:/sbin /usr/bin/open "$target"
}
