#!/usr/bin/env python3
"""Removes unpacked Studio releases that no service can start any more.

Each update unpacks a release of about 340 MB under
~/.specwithcode/install/releases/<sha20>, and nothing removed old ones.
After a verified update this keeps:
- the release the service now runs and the one it ran before (the rollback target);
- every release named by any ~/.specwithcode/<identity>/launch.sh or
  installation.json, so another identity's service is never broken, and the
  one its update agent staged ahead of the apply (updates/staged-release.json,
  release_stage.py), so a pending Restart to update need not unpack it again;
- anything unpacked in the last hour, which may belong to an update in flight;
- anything that is not a plain <sha20> directory.

Each update also copies the state database (2.5 GB on a long-used Mac) to
~/.specwithcode/backups/pre-<commit>-<stamp>-<uuid> before the new release can
migrate it, and nothing removed those either: 73 copies filled 47 GB of one Mac's
disk. prune_state_backups keeps the newest few of them.

prune_update_leftovers removes what no other step does: install/incoming folders a killed helper
left behind and release bundles older than the installed release, and the receipts (296 files,
54 MB on one Mac) and owned-updates folders of finished updates beyond the newest few. A held or
unfinished update's receipt and folder stay for a week; any receipt the agent's state, run or marker
names always stays.

prune_orphaned_owned_updates and prune_verification age out the rest after 7 days: owned-updates
folders no receipt or agent file names any more (82 on one Mac) and install/verification entries
(2.1 GB). Symlinks are never followed.
"""
import datetime
import json
import os
import pathlib
import re
import shutil
import stat
import time

from release_check import FINDER_FILES
import studio_paths

RELEASE_NAME = re.compile(r'[a-f0-9]{20}')
RELEASE_REFERENCE = re.compile(r'(?:specweave-studio|install)/releases/([a-f0-9]{20})(?![a-f0-9])')
RECENT_SECONDS = 3600
# pre-<commit>-<stamp>-<uuid> now; older updaters wrote pre-<commit>-<stamp>, some without the Z.
STATE_BACKUP_NAME = re.compile(r'pre-(?:[a-f0-9]{1,12}|unknown)-\d{8}T\d{6}Z?(?:-[a-f0-9]{32})?')
STATE_BACKUP_FILES = {'statev2.sqlite', 'statev2.sqlite-wal', 'statev2.sqlite-shm', 'settings.json'}
STATE_BACKUPS_KEPT = 2
# update.py's staging folder (tempfile.TemporaryDirectory) and release assets named as release.sh names them.
STAGE_NAME = re.compile(r'owned-update-stage-[A-Za-z0-9_]+')
BUNDLE_NAME = re.compile(r'studio-(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?-[a-f0-9]{12}(?:\.tar\.gz(?:\.receipt\.json)?)?')
# update_agent.apply's update-/prestate- pair (plus the helper's .log), and the helpers' refusal records.
ATTEMPT_FILE = re.compile(r'(?:update|prestate)-(.+-\d{8}T\d{6,12}Z)\.(?:json|log)')
RECORD_FILE = re.compile(r'(reap|idle-agents|database-restart)-(\d{8}T\d{6,12}Z-[a-f0-9]{8})\.(?:json|log)')
OWNED_UPDATE_NAME = re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')
RECEIPTS_KEPT = 10
MAX_AGE_SECONDS = 7 * 86400
AGENT_FILES = ('state.json', 'run.json', 'install-in-progress.json')
RECEIPT_READ_LIMIT = 64 << 20
# A held or failed update's copy stays only until a later update of the same identity is verified:
# the service then runs a database that moved past the copy, and no rollback reads it again. One
# copy per Mac is the rule (owner, 2026-11-05), so there is no grace period.
SUPERSEDED_GRACE_SECONDS = 0
VERIFIED_PROOFS = ('preservedRowsAuthAndIdentity', 'originalServicesPreserved', 'onlyKnownOwnedServiceRestarted')
RECEIPT_STAMP = re.compile(r'update-.+-(\d{8})T(\d{6,12})Z\.json')
# The newest failed install's copy is the only thing that can say why it failed (M4 1.0.361: the
# page proof refused, then 1.0.374's verified install pruned the copy before anyone read it). It
# stays, superseded or not, until state_backup_prune.mark_read moves the identity's read watermark
# (updates/FAILURE_READ_FILE) to or past its receipt's start time. The watermark is one file that
# receipt pruning never touches, so no failure at or before it becomes unread again; the receipt's
# own key is informational.
FAILURE_COPY_READ_KEY = 'stateBackupReadAt'
FAILURE_READ_FILE = 'failure-copy-read.json'


def _plain_directory(root, home):
    """`root` when it and every folder between it and `home` is a real directory, else None."""
    ancestor = pathlib.Path(home)
    for part in pathlib.Path(root).relative_to(home).parts:
        ancestor = ancestor / part
        if ancestor.is_symlink():
            return None
    return root if root.is_dir() else None


def _remove(path):
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(str(path))
    else:
        path.unlink()


def _version(text):
    match = re.match(r'(\d+)\.(\d+)\.(\d+)', text or '')
    return tuple(map(int, match.groups())) if match else None


def releases_root(home):
    return studio_paths.releases_root(home)


def referenced_releases(home):
    """Release names that any Studio identity's launcher or receipt points at, or that its update
    agent staged ahead of the apply (release_stage.RECORD_FILE)."""
    names = set()
    roots = [root for root in (studio_paths.branded_root(home), studio_paths.legacy_root(home))
             if root.is_dir() and not root.is_symlink()]
    for identity in (entry for root in roots for entry in root.iterdir()):
        if identity.is_symlink() or not identity.is_dir():
            continue
        for file_name in ('launch.sh', 'installation.json', 'updates/staged-release.json'):
            path = identity / file_name
            try:
                text = path.read_text(errors='replace')
            except OSError:
                continue
            names.update(RELEASE_REFERENCE.findall(text))
    return names


def prune_releases(home, keep, now=None, recent_seconds=RECENT_SECONDS):
    """Deletes unreferenced old releases; returns the names removed, oldest first.

    `keep` holds release paths or names that must survive (the new and previous
    release). Errors on one directory never stop the rest, and never raise.
    """
    root = _plain_directory(releases_root(home), home)
    if root is None:
        return []
    protected = {pathlib.Path(str(item)).name for item in keep if item}
    protected |= referenced_releases(home)
    moment = time.time() if now is None else now
    candidates = []
    for child in root.iterdir():
        if not RELEASE_NAME.fullmatch(child.name) or child.name in protected:
            continue
        try:
            info = os.lstat(str(child))
        except OSError:
            continue
        if child.is_symlink() or not child.is_dir():
            continue
        if moment - info.st_mtime < recent_seconds:
            continue
        candidates.append((info.st_mtime, child))
    removed = []
    for _, child in sorted(candidates):
        try:
            shutil.rmtree(str(child))
        except OSError:
            continue
        removed.append(child.name)
    return removed


def _archived_backup_link(path):
    """Recognize an external archive link by its literal destination, without following it.

    Historical cleanup archives use this layout. The name remains held even when its
    volume is offline; neither the link nor anything behind it is a pruning candidate.
    Any other link is held too, and reported as skipped (state_backup_references).
    """
    if not path.is_symlink():
        return False
    destination = pathlib.Path(os.readlink(path))
    parts = destination.parts
    return (len(parts) == 7 and parts[:2] == ('/', 'Volumes')
            and parts[2] not in ('', '.', '..') and parts[3:5] == ('Archive', 'specwithcode')
            and re.fullmatch(r'db-backups-\d{8}', parts[5]) is not None
            and parts[6] == path.name)


def _stop(report, reason, path):
    """Records why the whole reference scan stopped (nothing is pruned), and returns None."""
    if report is not None:
        report['error'] = {'reason': reason, 'path': str(path)}
    return None


def _skip(report, name, reason, receipt):
    if report is not None:
        report.setdefault('skipped', []).append({'name': name, 'reason': reason, 'receipt': receipt.name})


def _copy_names(path):
    """Every component of `path` that is a pre-update copy's folder name. Text only: nothing is followed."""
    return {part for part in pathlib.PurePath(path).parts if STATE_BACKUP_NAME.fullmatch(part)}


def state_backup_references(home, report=None):
    """Recovery and completed copies named by every identity, without opening any database.

    An unreadable/symlinked receipt makes the reference set uncertain: prune nothing, and say why
    in `report['error']` (M4 pruned nothing for five days and no receipt said so). One receipt
    whose copy cannot be classified (its folder became a link to another volume, it names a path
    outside the backups root, its database is a link or gone) no longer stops the scan: that name
    is held, so nothing of that name is ever removed, and listed in `report['skipped']`. A receipt
    in an unfinished phase or with a failed rollback retains its copy until a later update of the
    same identity is verified (superseded_receipts): two held 21 GB copies from failed 1.0.180
    and 1.0.184 updates otherwise stayed on one Mac for good. Finished
    receipts remain useful evidence, but do not turn obsolete copies into permanent backups.
    """
    held, finished = set(), set()
    for root in (studio_paths.branded_root(home), studio_paths.legacy_root(home)):
        if not os.path.lexists(root):
            continue
        if (root == studio_paths.legacy_root(home) and root.is_symlink()
                and root.resolve() == studio_paths.branded_root(home)):
            continue  # migrate_home's compatibility alias; the real root was checked above.
        if _plain_directory(root, home) is None:
            return _stop(report, 'root-not-a-plain-folder', root)
        try:
            identities = list(root.iterdir())
            for identity in identities:
                if identity.is_symlink():
                    if os.path.lexists(identity / 'updates'):
                        return _stop(report, 'identity-is-a-link', identity)
                    continue
                if not identity.is_dir():
                    continue
                receipts = identity / 'updates' / 'receipts'
                if not os.path.lexists(receipts):
                    continue
                if _plain_directory(receipts, home) is None:
                    return _stop(report, 'receipts-not-a-plain-folder', receipts)
                parsed = []
                for path in receipts.glob('update-*.json'):
                    if path.is_symlink() or not path.is_file() or path.stat().st_size > RECEIPT_READ_LIMIT:
                        return _stop(report, 'receipt-not-a-plain-file', path)
                    try:
                        value = json.loads(path.read_text())
                    except ValueError:
                        return _stop(report, 'receipt-unreadable', path)
                    if not isinstance(value, dict):
                        return _stop(report, 'receipt-unreadable', path)
                    parsed.append((path, value))
                superseded = superseded_receipts(parsed)
                unread = unread_failure_receipt(parsed, failure_read_through(identity))
                for path, value in parsed:
                    backup = value.get('stateBackup')
                    if isinstance(backup, str) and backup:
                        target = pathlib.Path(backup)
                        legacy = studio_paths.legacy_root(home)
                        if (legacy.is_symlink() and legacy.resolve() == studio_paths.branded_root(home)
                                and target.is_relative_to(legacy)):
                            target = studio_paths.branded_root(home) / target.relative_to(legacy)
                        if (not target.is_absolute() or target.name != 'statev2.sqlite'
                                or target.parent.parent != studio_paths.backups_root(home)
                                or not STATE_BACKUP_NAME.fullmatch(target.parent.name)):
                            # Never authorize a local deletion with a foreign basename: a local
                            # folder of any copy name the path holds stays. A reference that names
                            # no copy at all cannot be held, so it still stops the scan.
                            named = _copy_names(target)
                            if not named:
                                return _stop(report, 'receipt-names-no-copy', path)
                            held.update(named)
                            for name in sorted(named):
                                _skip(report, name, 'outside-backups-root', path)
                            continue
                        if _archived_backup_link(target.parent):
                            held.add(target.parent.name)
                            continue
                        if not os.path.lexists(target.parent):
                            continue  # An already removed copy is only historical evidence.
                        unknown = ('folder-is-a-link' if target.parent.is_symlink()
                                   else 'not-a-plain-folder' if _plain_directory(target.parent, home) is None
                                   else 'database-is-a-link' if target.is_symlink()
                                   else 'database-missing' if not target.is_file() else None)
                        if unknown:
                            held.add(target.parent.name)  # Never followed, never removed.
                            # A link to another local copy: that copy is the one it needs.
                            # Only the entry already known to be the link is read: asking about
                            # the database inside a linked folder would go through the link.
                            link = (target.parent if unknown == 'folder-is-a-link'
                                    else target if unknown == 'database-is-a-link' else None)
                            if link is not None:
                                held.update(_copy_names(pathlib.Path(os.readlink(link))))
                            _skip(report, target.parent.name, unknown, path)
                            continue
                        retired = path != unread and (_finished(value) or path in superseded)
                        (finished if retired else held).add(target.parent.name)
        except (OSError, ValueError) as error:
            return _stop(report, type(error).__name__, root)
    return held, finished


def prune_state_backups(home, keep=(), keep_newest=STATE_BACKUPS_KEPT, now=None, recent_seconds=RECENT_SECONDS,
                        verified_install=False, report=None, plan=False):
    """Deletes old pre-update state database copies; returns the folder names removed.

    Keeps the `keep_newest` newest copies, any folder in `keep`, anything written in the
    last hour (another identity's update may be using it) and any folder that holds a file
    backup_state never writes, a regular Finder .DS_Store aside. Only plain
    pre-<commit>-<stamp>[-<uuid>] folders directly in the backups root are candidates; symlinks
    are never followed. Never raises.

    With `verified_install`, every copy older than the kept newest goes without an hour wait, also
    one no receipt names (a receipt pruned after a week, a hand-run update): the caller holds the
    installation lock after a verified update, so no update on this Mac is writing a copy, and
    only that update's copy is a rollback target. Every identity's unfinished recovery reference
    still wins. Unknown or unreadable references prevent pruning.

    `report`, a dict, receives what a returned list cannot say: `error` when nothing could be
    pruned and why, `skipped` for each entry left alone because it could not be classified, and
    `copies`, every local copy as {name, bytes, action: keep|remove}. With `plan` nothing is
    deleted and the names that would go are returned.
    """
    try:
        if not os.path.lexists(studio_paths.backups_root(home)):
            return []
        root = _plain_directory(studio_paths.backups_root(home), home)
        if root is None:
            _stop(report, 'backups-not-a-plain-folder', studio_paths.backups_root(home))
            return []
        references = state_backup_references(home, report)
        if references is None:
            return []
        held, finished = references
        protected = {pathlib.Path(str(item)).name for item in keep if item} | held
        protected |= {pathlib.Path(str(item)).parent.name for item in keep if item}
        moment = time.time() if now is None else now
        backups, extras = [], []
        for child in root.iterdir():
            if not STATE_BACKUP_NAME.fullmatch(child.name):
                continue
            try:
                info = os.lstat(str(child))
            except OSError:
                continue
            if child.is_symlink() or not child.is_dir():
                continue
            try:
                entries = list(child.iterdir())
            except OSError:
                continue
            if any(entry.is_symlink() or not entry.is_file() or entry.name not in STATE_BACKUP_FILES | FINDER_FILES
                   for entry in entries):
                # Not only what backup_state writes (or Finder's view settings): someone put it there by hand.
                if report is not None:
                    extras.append((child, entries))
                    if not any(entry['name'] == child.name for entry in report.get('skipped', [])):
                        report.setdefault('skipped', []).append({'name': child.name, 'reason': 'holds-other-files'})
                continue
            backups.append((child.name.split('-')[2], info.st_mtime, child, entries))
    except OSError as error:
        _stop(report, type(error).__name__, studio_paths.backups_root(home))
        return []
    backups.sort(key=lambda entry: (entry[0], entry[1]), reverse=True)
    removed = []
    candidates = [(child, entries) for stamp, mtime, child, entries in backups[max(0, keep_newest):]
                  if child.name not in protected
                  and (moment - mtime >= recent_seconds or verified_install)]
    if report is not None:
        going = {child.name for child, _ in candidates}
        report['copies'] = [{'name': child.name, 'bytes': _allocated(entries),
                             'action': 'remove' if child.name in going else 'keep'}
                            for _, _, child, entries in backups]
        report['copies'] += [{'name': child.name, 'bytes': _allocated(entries), 'action': 'keep'}
                             for child, entries in extras]
    if plan:
        return sorted(child.name for child, _ in candidates)
    for child, entries in candidates:
        try:
            for entry in entries:
                entry.unlink()
            child.rmdir()
        except OSError:
            continue
        removed.append(child.name)
    return sorted(removed)


def _allocated(entries):
    """Bytes the files hold on disk (an upper bound: APFS clones share blocks)."""
    total = 0
    for entry in entries:
        try:
            info = os.lstat(str(entry))
            if stat.S_ISREG(info.st_mode):
                total += info.st_blocks * 512
        except OSError:
            continue
    return total


def held_state_backups(own):
    """The pre-update copies a held rollback's receipt still names: after a failed state restore that
    copy is the only database from before the migration, so space pruning keeps it, until a later
    verified update supersedes it (superseded_receipts). Moved from update.py (file-size cap)."""
    held = []
    try:
        receipts = sorted((own / 'updates' / 'receipts').glob('update-*.json'))
    except OSError:
        return held
    parsed = []
    for path in receipts:
        try:
            parsed.append((path, json.loads(path.read_text())))
        except (OSError, ValueError):
            continue
    superseded = superseded_receipts(parsed)
    unread = unread_failure_receipt(parsed, failure_read_through(own))
    for path, value in parsed:
        if (isinstance(value, dict) and isinstance(value.get('stateBackup'), str)
                and (path == unread or (str(value.get('rollback') or '').startswith('held') and path not in superseded))):
            held.append(value['stateBackup'])
    return held


def failed_install(value):
    """True for a receipt of an install that failed and names its pre-update state copy."""
    return (isinstance(value, dict) and isinstance(value.get('stateBackup'), str) and bool(value['stateBackup'])
            and (value.get('result') not in (None, 'updated') or str(value.get('rollback') or '').startswith('held')))


def failure_read_through(own):
    """The identity's read watermark: the start time (as _receipt_stamp gives it) of the newest failed
    receipt someone marked read, or None. A missing or unreadable file reads as None, which keeps
    copies (the safe side for evidence), never removes them."""
    try:
        value = json.loads((pathlib.Path(own) / 'updates' / FAILURE_READ_FILE).read_text())
    except (OSError, ValueError):
        return None
    stamp = value.get('readThrough') if isinstance(value, dict) else None
    return stamp if isinstance(stamp, str) and re.fullmatch(r'\d{20}', stamp) else None


def unread_failure_receipt(parsed, read_through=None):
    """Of one identity's (path, parsed receipt) pairs, the newest failed install's receipt unless it
    was marked read: its start time is at or before `read_through` (failure_read_through), or it
    carries FAILURE_COPY_READ_KEY. Else None. Only that one copy is kept this way, so at most one
    extra database per identity; an older failure's copy follows the usual rules."""
    failures = [(stamp, path, value) for path, value in parsed
                if failed_install(value) and (stamp := _receipt_stamp(path)) is not None]
    if not failures:
        return None
    stamp, path, value = max(failures, key=lambda item: item[0])
    if FAILURE_COPY_READ_KEY in value or (read_through is not None and stamp <= read_through):
        return None
    return path


def _receipt_stamp(path):
    """The start time in an update-<version>-<stamp>.json name, comparable as a string; or None."""
    match = RECEIPT_STAMP.fullmatch(path.name)
    return match and match.group(1) + match.group(2).ljust(12, '0')


def _verified_at(value):
    """When a receipt proves a completed update, as update.py and update_request check it: phase
    verified, no failed result, the three preservation proofs, and its verifiedAt time. Else None."""
    if not (isinstance(value, dict) and value.get('phase') == 'verified' and value.get('result') in (None, 'updated')
            and all(value.get(flag) is True for flag in VERIFIED_PROOFS)):
        return None
    try:
        moment = datetime.datetime.fromisoformat(str(value.get('verifiedAt')))
    except ValueError:
        return None
    return moment.timestamp() if moment.tzinfo is not None else None


def superseded_receipts(parsed, now=None, grace=SUPERSEDED_GRACE_SECONDS):
    """The receipts among one identity's (path, parsed receipt) pairs that a later update of that
    identity replaced: one that started after them (the stamp in its name) proved a completed update
    (_verified_at) at least `grace` ago. A held or failed update's copy is the database from before its
    migration; once a later release verified on top of it, restoring that copy would discard
    everything since, and no rollback reads it again. Receipts without a stamp never count."""
    moment = time.time() if now is None else now
    stamps, verified = {}, []
    for path, value in parsed:
        stamp = _receipt_stamp(path)
        if stamp is None:
            continue
        stamps[path] = stamp
        at = _verified_at(value)
        if at is not None and moment - at >= grace:
            verified.append(stamp)
    newest = max(verified, default=None)
    return {path for path, stamp in stamps.items() if newest is not None and stamp < newest}


def prune_incoming(home, installed, now=None, recent_seconds=RECENT_SECONDS):
    """Deletes install/incoming leftovers; returns the names removed. A staging folder outlives
    update.py only when the agent killed the helper; a release bundle or .tar.gz is removed once
    its version is older than `installed`, the release now verified. Anything else, anything
    written in the last hour and any symlink stays."""
    root = _plain_directory(studio_paths.incoming_root(home), home)
    newest = _version(installed)
    if root is None or newest is None:
        return []
    moment = time.time() if now is None else now
    removed = []
    for child in sorted(root.iterdir()):
        bundle = BUNDLE_NAME.fullmatch(child.name)
        if not (STAGE_NAME.fullmatch(child.name) and child.is_dir()) \
                and not (bundle and tuple(map(int, bundle.groups())) < newest):
            continue
        try:
            if child.is_symlink() or moment - os.lstat(str(child)).st_mtime < recent_seconds:
                continue
            _remove(child)
        except OSError:
            continue
        removed.append(child.name)
    return removed


def _named_receipts(updates):
    """The receipt file names the agent still points at: its state, its run, its install marker."""
    names = set()
    for file_name in AGENT_FILES:
        try:
            value = json.loads((updates / file_name).read_text())
        except (OSError, ValueError):
            continue
        if not isinstance(value, dict):
            continue
        for holder in (value, value.get('lastInstall'), value.get('automaticRetry')):
            if isinstance(holder, dict) and isinstance(holder.get('receipt'), str):
                names.add(pathlib.Path(holder['receipt']).name)
    return names


def _unread_failure_names(receipts, own):
    """The receipt names receipt pruning must keep for unread failures: the unread failed install's
    (unread_failure_receipt) while its copy still exists, and every receipt that cannot be read, which
    might be that failure's own. An unreadable receipt never hides the newest readable failure either
    (before 1168's review one unreadable file emptied this set). None when the folder cannot be
    listed: prune no receipt."""
    parsed, unclassified = [], set()
    try:
        paths = list(receipts.glob('update-*.json'))
    except OSError:
        return None
    for path in paths:
        try:
            if path.is_symlink() or not path.is_file() or path.stat().st_size > RECEIPT_READ_LIMIT:
                unclassified.add(path.name)
                continue
            value = json.loads(path.read_text())
        except (OSError, ValueError):
            unclassified.add(path.name)
            continue
        if isinstance(value, dict):  # As state_backup_references: anything else is unclassified.
            parsed.append((path, value))
        else:
            unclassified.add(path.name)
    unread = unread_failure_receipt(parsed, failure_read_through(own))
    if unread is None or not os.path.lexists(dict(parsed)[unread]['stateBackup']):
        return unclassified
    return unclassified | {unread.name}


def _finished(receipt):
    """True for an update receipt nothing needs again: verified, refused with every pointer
    unchanged, or fully rolled back. A held rollback, a failed rollback, an apply that died
    with pointers moved, or anything unreadable is kept for a person."""
    if not isinstance(receipt, dict) or 'rollbackError' in receipt:
        return False
    return (receipt.get('phase') in ('verified', 'preflight') or receipt.get('pointers') == 'unchanged'
            or str(receipt.get('rollback') or '').startswith('restored-'))


def _finished_attempt(files, owned_root, own):
    """(True, owned-updates folder or None) when an attempt may go: its update receipt, if any, is
    finished and the folder it names, if that still exists, is a plain one in owned-updates."""
    folder = None
    for path in files:
        if not (path.name.startswith('update-') and path.suffix == '.json'):
            continue
        try:
            receipt = json.loads(path.read_text()) if path.stat().st_size <= RECEIPT_READ_LIMIT else None
        except (OSError, ValueError):
            receipt = None
        if not _finished(receipt):
            return False, None
        backup = pathlib.Path(str(receipt.get('backup') or ''))
        if backup.parent == owned_root and OWNED_UPDATE_NAME.fullmatch(backup.name) and os.path.lexists(str(backup)):
            if _plain_directory(owned_root, own) is None or backup.is_symlink() or not backup.is_dir():
                return False, None
            folder = backup
    return True, folder


def _guards_state_copy(files):
    """True when an unfinished attempt's update receipt names a pre-update state copy that still
    exists (stateBackup): after a held or failed restore that copy may be the only database from
    before the migration, and the receipt is what keeps it (held_state_backups) and its
    owned-updates folder. An unreadable receipt guards nothing it could name."""
    for path in files:
        if not (path.name.startswith('update-') and path.suffix == '.json'):
            continue
        try:
            receipt = json.loads(path.read_text()) if path.stat().st_size <= RECEIPT_READ_LIMIT else None
        except (OSError, ValueError):
            continue
        backup = receipt.get('stateBackup') if isinstance(receipt, dict) else None
        if isinstance(backup, str) and backup and os.path.lexists(backup):
            return True
    return False


def prune_update_receipts(own, keep=(), keep_newest=RECEIPTS_KEPT, now=None, recent_seconds=RECENT_SECONDS,
                          max_age=MAX_AGE_SECONDS):
    """Deletes old update receipts and the owned-updates folders of finished updates; returns
    {'receipts': [...], 'ownedUpdates': [...]}, the names removed. Keeps the `keep_newest` newest
    attempts (an update-/prestate- pair) and records of each kind, anything in `keep`, anything
    the agent's state.json, run.json or install marker names, anything written in the last hour,
    and every attempt whose receipt is not finished (see _finished), so a held rollback keeps its
    receipt, the state copy it names (held_state_backups) and its owned-updates folder. An
    owned-updates folder goes only with the finished receipt that names it. An unfinished (held)
    attempt or a refusal record older than `max_age` goes whatever its rank, unless kept, named,
    or its receipt still names a state copy that exists (_guards_state_copy: that copy and its
    folder must wait for a person); the aged attempt's folder is left to
    prune_orphaned_owned_updates, which removes it in the same pass once nothing names it."""
    own = pathlib.Path(own)
    updates = own / 'updates'
    removed = {'receipts': [], 'ownedUpdates': []}
    root = _plain_directory(updates / 'receipts', own)
    if root is None:
        return removed
    protected = {pathlib.Path(str(item)).name for item in keep if item} | _named_receipts(updates)
    unread = _unread_failure_names(root, own)
    if unread is None:
        return removed  # An unreadable receipt could be the unread failure's: remove none.
    protected |= unread
    moment = time.time() if now is None else now
    groups = {}
    for child in root.iterdir():
        attempt, record = ATTEMPT_FILE.fullmatch(child.name), RECORD_FILE.fullmatch(child.name)
        if not (attempt or record):
            continue
        try:
            info = os.lstat(str(child))
        except OSError:
            continue
        if child.is_symlink() or not child.is_file():
            continue
        key = ('attempt', attempt.group(1)) if attempt else (record.group(1), record.group(2))
        groups.setdefault(key, []).append((info.st_mtime, child))
    by_kind = {}
    for key, files in groups.items():
        stamp = key[1].rsplit('-', 1)[-1] if key[0] == 'attempt' else key[1]
        by_kind.setdefault(key[0], []).append((stamp[:15], max(mtime for mtime, _ in files), key))
    owned_root = own / 'owned-updates'
    for entries in by_kind.values():
        for rank, (_stamp, newest, key) in enumerate(sorted(entries, reverse=True)):
            files = [path for _, path in groups[key]]
            if moment - newest < recent_seconds or any(path.name in protected for path in files):
                continue
            aged = moment - newest >= max_age
            finished, folder = _finished_attempt(files, owned_root, own)
            if not finished:
                if not aged or _guards_state_copy(files):
                    continue
                folder = None  # The orphan pass takes it once this receipt is gone.
            elif rank < keep_newest and not (aged and key[0] != 'attempt'):
                continue
            try:
                if folder is not None:
                    shutil.rmtree(str(folder))
                    removed['ownedUpdates'].append(folder.name)
                for path in files:
                    path.unlink()
                    removed['receipts'].append(path.name)
            except OSError:
                continue
    removed['receipts'].sort()
    removed['ownedUpdates'].sort()
    return removed


def _newest_mtime(path):
    """The newest lstat mtime of `path` and everything below it, never following a symlink."""
    info = os.lstat(str(path))
    newest = info.st_mtime
    if stat.S_ISDIR(info.st_mode):
        with os.scandir(str(path)) as entries:
            for entry in entries:
                if entry.is_dir(follow_symlinks=False):
                    newest = max(newest, _newest_mtime(entry.path))
                else:
                    newest = max(newest, entry.stat(follow_symlinks=False).st_mtime)
    return newest


def _aged_entries(root, keep, moment, max_age):
    """Plain files and folders directly in `root` whose newest mtime is `max_age` old; symlinks,
    Finder files, names in `keep` and anything unreadable stay."""
    aged = []
    for child in sorted(root.iterdir()):
        if child.name in keep or child.name in FINDER_FILES or child.is_symlink():
            continue
        try:
            if moment - _newest_mtime(child) >= max_age:
                aged.append(child)
        except OSError:
            continue
    return aged


def _remove_all(paths):
    removed = []
    for path in paths:
        try:
            _remove(path)
        except OSError:
            continue
        removed.append(path.name)
    return removed


def prune_orphaned_owned_updates(own, keep=(), now=None, max_age=MAX_AGE_SECONDS):
    """Deletes owned-updates folders that no receipt, agent state, run or install marker names and
    that nothing in has changed for `max_age`; returns the names removed. A receipt too large to
    read, a symlinked receipt, or a symlinked receipts or owned-updates root removes nothing."""
    own = pathlib.Path(own)
    root, receipts = _plain_directory(own / 'owned-updates', own), own / 'updates' / 'receipts'
    if root is None or (os.path.lexists(str(receipts)) and _plain_directory(receipts, own) is None):
        return []
    named = {pathlib.Path(str(item)).name for item in keep if item}
    sources = [own / 'updates' / name for name in AGENT_FILES]
    if receipts.is_dir():
        sources += [path for path in receipts.iterdir() if path.suffix == '.json']
    for path in sources:
        try:
            if not os.path.lexists(str(path)):
                continue
            if path.is_symlink() or not path.is_file() or path.stat().st_size > RECEIPT_READ_LIMIT:
                return []  # A record it cannot read without following a link: keep every folder.
            text = path.read_text(errors='replace')
        except OSError:
            return []
        named.update(re.findall(OWNED_UPDATE_NAME.pattern, text))  # Any mention keeps the folder, valid JSON or not.
    moment = time.time() if now is None else now
    orphans = [child for child in _aged_entries(root, named, moment, max_age)
               if OWNED_UPDATE_NAME.fullmatch(child.name) and child.is_dir()]
    return _remove_all(orphans)


def prune_verification(home, keep=(), now=None, max_age=MAX_AGE_SECONDS):
    """Deletes install/verification entries nothing in has changed for `max_age`; returns the
    names removed. Entries in `keep`, symlinks and Finder files stay."""
    root = _plain_directory(studio_paths.install_root(home) / 'verification', home)
    if root is None:
        return []
    moment = time.time() if now is None else now
    return _remove_all(_aged_entries(root, {pathlib.Path(str(item)).name for item in keep if item}, moment, max_age))


def prune_update_leftovers(home, own, installed, keep=()):
    """prune_incoming, prune_update_receipts, prune_orphaned_owned_updates and prune_verification
    after a verified update. The last two report only when they removed something or failed.
    Never raises."""
    result = {}
    for name, step in (('incoming', lambda: prune_incoming(home, installed)),
                       ('receipts', lambda: prune_update_receipts(own, keep)),
                       ('orphanedOwnedUpdates', lambda: prune_orphaned_owned_updates(own, keep)),
                       ('verification', lambda: prune_verification(home, keep))):
        try:
            removed = step()
        except Exception as error:  # Pruning never fails a verified update.
            result[name + 'Error'] = type(error).__name__
            continue
        if removed or name in ('incoming', 'receipts'):
            result[name] = removed
    return result
