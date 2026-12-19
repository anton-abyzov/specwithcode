#!/usr/bin/env python3
"""Promotion to Latest (docs/studio/release-train.md): how a build reaches everyone.

There is one channel, and each platform is released on its own (decision of December 17, 2026).
Release macOS publishes every 1.1+ build as a GitHub prerelease; the Windows and Linux apps are
attached 20 to 60 minutes later. `promote` does not wait for them. It picks the newest build that

  - is above the current Latest release and at or above 1.1.0,
  - carries the macOS update manifest, fully uploaded,
  - has either no Windows and Linux files yet (they are pending) or a Windows and Linux attach that
    checks out against its own checksum file (release-state in scripts/release-windows-linux.ts: a
    failed verification, a half-finished upload or a repair in progress waits), and
  - is not held (`hold`), read again just before the edit,

and promotes that same release: not a draft, not a prerelease, Latest, with notes that list the
builds it includes and say which platforms are available and which are pending. Installed Windows
and Linux apps read the newest release that carries their own manifest (apps/desktop/src/updates/
platformFeed.ts), and persi.dev's download buttons go to the newest release that has each file, so
a pending platform keeps its previous build. Once the files of a pending platform check out, any
later train run rewrites that release's line to list it as available. Nothing is rebuilt. There is no soak and no daily limit: Release Windows and
Linux starts the promotion as soon as it has attached its files, and an hourly run catches anything
that was missed. A run that finds nothing to promote ends green and changes nothing.

`hold` keeps a build from being promoted. It works only before promotion: a build that is Latest
cannot be recalled, so ship a fix instead.

    python3 -B scripts/release/release_train.py promote --repo OWNER/NAME [--version X.Y.Z] [--dry-run]
    python3 -B scripts/release/release_train.py hold --repo OWNER/NAME --version X.Y.Z --reason TEXT
    python3 -B scripts/release/release_train.py unhold --repo OWNER/NAME --version X.Y.Z
    python3 -B scripts/release/release_train.py status --repo OWNER/NAME
    python3 -B scripts/release/release_train.py npm-next --repo OWNER/NAME
    python3 -B scripts/release/release_train.py npm-targets

promote writes action, version and reason to $GITHUB_OUTPUT and a line to $GITHUB_STEP_SUMMARY.
Exit 0 promoted or nothing to do, 1 refused (a --version that cannot be promoted), 2 bad arguments.
Tests: test-release-train.py.
"""
import argparse
import datetime
import http.client
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.request

VERSION_RE = re.compile(r'^v?((?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*))$')
TRAIN_SINCE = (1, 1, 0)
MANIFESTS = ('latest-mac.yml', 'latest.yml', 'latest-linux.yml', 'latest-linux-arm64.yml')
MAC_MANIFEST = 'latest-mac.yml'
# The platforms that may be pending on a promoted build, with the manifests each needs.
LATER_PLATFORMS = (('Windows', ('latest.yml',)), ('Linux', ('latest-linux.yml', 'latest-linux-arm64.yml')))
# Notes edited in GitHub's web form come back with CRLF line ends.
PENDING_RE = re.compile(r'^<!-- release-train: pending: (.*?) -->\r?\n', re.MULTILINE)
AVAILABLE_RE = re.compile(r'^Available on macOS; [^\n]*? pending\. ', re.MULTILINE)
# release-state found no Windows or Linux files on the release: they are pending, not broken.
ATTACH_PENDING = 'pending'
HOLD_RE = re.compile(r'^<!-- release-train: hold: (.*?) -->\r?\n(?:\*\*Held(?: from stable)?:\*\*.*\r?\n)?', re.MULTILINE)
NOTES_LIMIT = 120_000  # GitHub refuses release bodies over 125,000 characters.


def key(version):
    return tuple(int(part) for part in version.split('.'))


def plain(tag):
    match = VERSION_RE.match(tag or '')
    return match.group(1) if match else None


def parse_time(text):
    return datetime.datetime.strptime(text, '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=datetime.timezone.utc)


def iso(moment):
    return moment.astimezone(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def held(release):
    match = HOLD_RE.search(release.get('body') or '')
    return match.group(1) if match else None


def builds(releases):
    """Published releases with plain versions, newest first, as (version, release)."""
    found = []
    for release in releases:
        version = plain(release.get('tag_name'))
        if version and not release.get('draft') and release.get('published_at'):
            found.append((version, release))
    return sorted(found, key=lambda item: key(item[0]), reverse=True)


def current_stable(releases):
    for version, release in builds(releases):
        if not release.get('prerelease'):
            return version, release
    return None, None


def missing_manifests(release, wanted=MANIFESTS):
    """Manifests the release lacks or holds only partly: a failed upload can leave an asset in the
    `starter` state, or an empty one, under its final name."""
    names = {asset.get('name') for asset in release.get('assets') or []
             if asset.get('state', 'uploaded') == 'uploaded' and (asset.get('size') is None or asset['size'] > 0)}
    return [name for name in wanted if name not in names]


def pending_platforms(release, attach):
    """The platforms of a promotable build whose files are not there yet. attach is what
    verify_attach said: None when the Windows and Linux attach checks out."""
    if attach is not None:
        return [name for name, _ in LATER_PLATFORMS]
    return [name for name, wanted in LATER_PLATFORMS if missing_manifests(release, wanted)]


def joined(names):
    return names[0] if len(names) == 1 else ', '.join(names[:-1]) + ' and ' + names[-1]


def day(moment):
    return f'{moment:%B} {moment.day}, {moment.year}'


def availability(pending, now):
    """The first line of a promoted build's notes, after its marker."""
    if not pending:
        return f'Available on macOS, Windows and Linux; made the Latest release on {day(now)}.'
    verb = 'is' if len(pending) == 1 else 'are'
    return (f'<!-- release-train: pending: {", ".join(pending)} -->\n'
            f'Available on macOS; {joined(pending)} {verb} pending. Made the Latest release on {day(now)}.')


def completed_notes(body, now):
    """A promoted build's notes once its pending platforms check out, or None when nothing is pending."""
    match = PENDING_RE.search(body or '')
    if not match:
        return None
    added = [name.strip() for name in match.group(1).split(',') if name.strip()]
    body = PENDING_RE.sub('', body, count=1)
    line = f'Available on macOS, Windows and Linux ({joined(added) if added else "the rest"} since {day(now)}). '
    if AVAILABLE_RE.search(body):
        return AVAILABLE_RE.sub(line, body, count=1)
    return line.strip() + '\n' + body


def outcome(action, version='', reason='', included=()):
    return {'action': action, 'version': version, 'reason': reason, 'included': list(included)}


def decide(releases, requested='', passed_over=None):
    """What promote does: the newest complete, unheld build above the current Latest. passed_over
    maps a version to why its Windows and Linux files did not check out; the next one is tried."""
    stable, _ = current_stable(releases)
    passed_over = passed_over or {}
    skipped = [f'v{version} files do not check out ({why})' for version, why in passed_over.items()]
    for version, release in builds(releases):
        if version in passed_over:
            continue
        if not release.get('prerelease') or key(version) < TRAIN_SINCE:
            continue
        if stable and key(version) <= key(stable):
            continue
        if requested and version != requested:
            continue
        why = None
        if held(release) is not None:
            why = f'held ({held(release)})'
        elif missing_manifests(release, (MAC_MANIFEST,)):
            why = 'missing ' + MAC_MANIFEST
        if why and requested:
            return outcome('refuse', version, f'v{version} {why}')
        if why:
            skipped.append(f'v{version} {why}')
            continue
        included = [v for v, r in builds(releases) if r.get('prerelease') and key(v) <= key(version)
                    and key(v) >= TRAIN_SINCE and (stable is None or key(v) > key(stable))]
        return outcome('promote', version, f'promoting v{version} to Latest', included)
    if requested:
        return outcome('refuse', requested, f'v{requested} is not an unpromoted build above the current Latest')
    return outcome('noop', stable or '', 'nothing to promote'
                   + (f": {'; '.join(skipped[:5])}" if skipped else ': no build above the current Latest'))


def stable_notes(version, release, releases, included, now, pending=()):
    """The promoted release's body: which platforms have it, what it includes, then each included
    build's own notes."""
    stable, _ = current_stable(releases)
    by_version = dict(builds(releases))
    since = f' since {stable}' if stable and key(stable) >= TRAIN_SINCE else ''
    others = [v for v in included if v != version]
    lines = [f'<!-- release-train: promoted {iso(now)} -->', availability(list(pending), now)]
    if not stable or key(stable) < TRAIN_SINCE:
        lines.append(f'SpecWithCode {version} starts the 1.1 line. 1.0.x is '
                     f'frozen at {stable or "its last release"}; 1.0 installs update to this one.')
    if others:
        lines.append(f'Includes the builds {", ".join(sorted(others, key=key))}{since}.')
    lines.append('')
    lines.append(HOLD_RE.sub('', release.get('body') or '').strip())
    for other in sorted(others, key=key, reverse=True):
        body = HOLD_RE.sub('', by_version[other].get('body') or '').strip()
        if body:
            lines += ['', f'<details><summary>From {other}</summary>', '', body, '', '</details>']
    text = '\n'.join(lines).strip() + '\n'
    if len(text) > NOTES_LIMIT:
        text = text[:NOTES_LIMIT].rsplit('\n', 1)[0] + '\n\n(Notes shortened; see each included release.)\n'
    return text


# ---------------------------------------------------------------- GitHub


def gh(*args, stdin=None):
    done = subprocess.run(['gh', *args], capture_output=True, text=True, check=False, input=stdin)
    if done.returncode != 0:
        raise RuntimeError(f"gh {' '.join(args)}: {done.stderr.strip() or done.stdout.strip()}")
    return done.stdout


def read_releases(repo, run=gh):
    pages = run('api', '--paginate', '--slurp', f'repos/{repo}/releases?per_page=100')
    releases = [release for page in json.loads(pages) for release in page]
    # The newest 300 are plenty: the current Latest is never that far back.
    return releases[:300]


def edit_body(repo, version, body, *flags, run=gh):
    with tempfile.NamedTemporaryFile('w', suffix='.md', delete=False, encoding='utf-8') as handle:
        handle.write(body)
        path = handle.name
    try:
        run('release', 'edit', f'v{version}', '-R', repo, '--notes-file', path, *flags)
    finally:
        os.unlink(path)


def read_release(repo, version, run=gh):
    return json.loads(run('api', f'repos/{repo}/releases/tags/v{version}'))


ATTACH_TOOL = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'release-windows-linux.ts')


def attach_problems(repo, version):
    """None when the Windows and Linux attach of the release is complete and consistent: every asset
    uploaded, each digest matching SHA256SUMS-windows-linux, the feeds naming this version and only
    files the release has (release-windows-linux.ts release-state). Otherwise what is wrong. A failed
    verification or a repair that is replacing files fails it, so the build waits."""
    done = subprocess.run(['node', ATTACH_TOOL, 'release-state', '--version', version, '--repo', repo,
                           '--allow-prerelease'], capture_output=True, text=True, check=False)
    lines = [line.replace('::error::', '') for line in (done.stdout + done.stderr).splitlines() if line.strip()]
    if done.returncode == 0:
        return None
    if done.returncode == 3:  # No Windows or Linux files yet: those platforms are pending.
        return ATTACH_PENDING
    if done.returncode == 4:  # An inconsistent attach: a failed check, a half upload or a repair.
        return '; '.join(lines[:3]) or f'release-state exited {done.returncode}'
    # Anything else (a GitHub read or network error) proves nothing about the files: the run fails
    # and the next one tries again, instead of passing the build over.
    raise RuntimeError(f"could not check v{version}'s Windows and Linux files: {'; '.join(lines[-3:])}")


NPM_PACKAGE_URL = 'https://registry.npmjs.org/persi'
NPM_LEGACY_URL = 'https://registry.npmjs.org/specwithcode'
NPM_OVERLAP = datetime.timedelta(days=45)


def read_npm(name='persi'):
    """Only the full primary document carries publication times. Both packages already exist."""
    url = {'persi': NPM_PACKAGE_URL, 'specwithcode': NPM_LEGACY_URL}[name]
    accept = 'application/json' if name == 'persi' else 'application/vnd.npm.install-v1+json'
    # A cached document can miss a just-published version even with Cache-Control: no-cache.
    for attempt in range(3):
        request = urllib.request.Request(f'{url}?_release_npm={time.time_ns()}',
                                         headers={'Accept': accept, 'Cache-Control': 'no-cache'})
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                document = json.load(response)
            break
        except (OSError, http.client.HTTPException, json.JSONDecodeError):
            if attempt == 2:
                raise
            time.sleep(5)
    latest = (document.get('dist-tags') or {}).get('latest')
    if (document.get('name') != name or not plain(latest) or latest != plain(latest)
            or latest not in (document.get('versions') or {})):
        raise ValueError(f'Unexpected registry document for {name}')
    return document


def npm_targets(primary, now):
    """One policy for release-npm.yml and npm-next. Placeholder dates never start the clock."""
    published = []
    for version in primary['versions']:
        if plain(version) != version or key(version) < TRAIN_SINCE:
            continue
        stamp = (primary.get('time') or {}).get(version)
        if not stamp:
            raise ValueError(f'Missing npm publication time for persi@{version}')
        published.append(datetime.datetime.fromisoformat(stamp.replace('Z', '+00:00')))
    if published and now >= min(published) + NPM_OVERLAP:
        return ['persi']
    return ['persi', 'specwithcode']


def npm_state(releases, now, npm):
    """Complete means every active name has the version. Retry at the highest tag, never below."""
    primary = npm('persi')
    documents = [primary]
    if 'specwithcode' in npm_targets(primary, now):
        documents.append(npm('specwithcode'))
    complete = set.intersection(*(set(doc['versions']) for doc in documents))
    floor = max((doc['dist-tags']['latest'] for doc in documents), key=key)
    # At cutover the placeholder would otherwise make the oldest historical release eligible.
    if key(primary['dist-tags']['latest']) < TRAIN_SINCE:
        stable, _ = current_stable(releases)
        if stable:
            floor = max(floor, stable, key=key)
    return complete, floor


NPM_ATTEMPTS = 3


def npm_next(releases, versions, latest, failed=None):
    """The oldest promoted release at or above the npm floor that a target lacks, or None, and the versions
    passed by. Oldest first: release-npm.yml refuses a version older than npm's latest, so a version
    promoted while another was publishing is published before the newer one. A version whose
    Release npm run failed NPM_ATTEMPTS times is passed by, so it never blocks a newer one; it is
    named on every run until someone publishes it or a newer version passes it on npm."""
    failed = failed or {}
    passed = []
    for version, release in reversed(builds(releases)):
        if release.get('prerelease') or key(version) < TRAIN_SINCE or version in versions:
            continue
        if latest and plain(latest) and key(version) < key(plain(latest)):
            continue
        if failed.get(version, 0) >= NPM_ATTEMPTS:
            passed.append(version)
            continue
        return version, passed
    return None, passed


def npm_runs(repo, run=gh):
    """Release npm runs by version (from the run name `Release npm X.Y.Z`): failures, and whether any
    run is queued or running."""
    runs = json.loads(run('run', 'list', '-R', repo, '--workflow', 'release-npm.yml', '--limit', '100',
                          '--json', 'displayTitle,status,conclusion'))
    failed, active = {}, False
    for entry in runs:
        if entry.get('status') != 'completed':
            active = True
            continue
        match = re.match(r'^Release npm v?(\d+\.\d+\.\d+)$', entry.get('displayTitle') or '')
        if match and entry.get('conclusion') == 'failure':
            failed[match.group(1)] = failed.get(match.group(1), 0) + 1
    return failed, active


def asset_ids(release):
    return sorted((a.get('name'), a.get('id'), a.get('digest'), a.get('state')) for a in release.get('assets') or [])


def release_of(releases, version):
    for found, release in builds(releases):
        if found == version:
            return release
    raise RuntimeError(f'v{version} is not a published release')


# ---------------------------------------------------------------- output


def write_output(pairs):
    output = os.environ.get('GITHUB_OUTPUT')
    if output:
        with open(output, 'a', encoding='utf-8') as handle:
            handle.write(''.join(f"{name}={' '.join(str(value).split())}\n" for name, value in pairs))


def announce(line, refused):
    summary = os.environ.get('GITHUB_STEP_SUMMARY')
    if summary:
        with open(summary, 'a', encoding='utf-8') as handle:
            handle.write(line + '\n')
    print(f"::{'error' if refused else 'notice'}::{line}")


REFRESH_DEPTH = 10  # Promoted builds whose pending platforms are looked at on each run, newest first.


def refresh_pending(repo, releases, now, dry_run, run=gh, verify_attach=attach_problems):
    """Marks the pending platforms of recently promoted builds available once their files check out.
    Only that line of the notes changes; the release stays as it is (Latest or not)."""
    pending = [
        (version, listed)
        for version, listed in builds(releases)
        if not listed.get('prerelease') and PENDING_RE.search(listed.get('body') or '')
    ]
    for version, listed in pending[:REFRESH_DEPTH]:
        # As in promote: read the release, check the files, read it again, and require the very assets
        # the check saw, so a repair that replaced or removed a file meanwhile leaves it pending.
        before = read_release(repo, version, run=run)
        problems = verify_attach(repo, version)
        if problems == ATTACH_PENDING:
            continue
        if problems:
            print(f'::warning::v{version} is Latest-promoted with Windows and Linux pending, and its attach does not '
                  f'check out ({problems}). Repair it: run Release Windows and Linux with version={version}, '
                  f'dry_run=false and replace=true.')
            continue
        release = read_release(repo, version, run=run)
        if (release.get('prerelease') or release.get('draft') or missing_manifests(release)
                or asset_ids(before) != asset_ids(release)):
            continue
        notes = completed_notes(release.get('body') or '', now)
        if notes is None:
            continue
        if dry_run:
            print(f'Release train (dry run): would mark v{version} available on every platform')
            continue
        edit_body(repo, version, notes, run=run)
        announce(f'Release train: v{version} is now available on macOS, Windows and Linux.', False)


def main(argv=None, run=gh, now=None, verify_attach=attach_problems, npm=read_npm):
    parser = argparse.ArgumentParser(description=__doc__.split('\n', 1)[0])
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('npm-targets')
    for name in ('promote', 'hold', 'unhold', 'status', 'npm-next'):
        command = commands.add_parser(name)
        command.add_argument('--repo', required=True)
        command.add_argument('--version', default='')
        if name == 'promote':
            command.add_argument('--dry-run', action='store_true')
        if name == 'hold':
            command.add_argument('--reason', required=True)
    args = parser.parse_args(argv)
    now = now or datetime.datetime.now(datetime.timezone.utc)
    if args.command == 'npm-targets':
        print(json.dumps(npm_targets(npm('persi'), now)))
        return 0
    requested = (args.version or '').strip()
    if requested and not plain(requested):
        print(f'release_train.py: version must look like 1.2.3, got {requested[:40]!r}', file=sys.stderr)
        return 2
    requested = plain(requested) if requested else ''
    if args.command in ('hold', 'unhold') and not requested:
        print(f'release_train.py: {args.command} needs --version', file=sys.stderr)
        return 2
    releases = read_releases(args.repo, run)

    if args.command == 'npm-next':
        versions, latest = npm_state(releases, now, npm)
        failed, active = npm_runs(args.repo, run=run)
        version, passed = npm_next(releases, versions, latest, failed)
        for skipped in passed:
            print(f'::error::v{skipped} is Latest-promoted but not on npm: Release npm failed for it '
                  f'{failed[skipped]} times. Fix it and run Release npm by hand with version={skipped}.')
        if version and active:
            print(f'npm: v{version} waits for the Release npm run under way')
            version = None
        write_output([('version', version or '')])
        print(f'npm: v{version} is promoted and not on npm yet' if version
              else f'npm: nothing to ask for (npm floor {latest or "none"})')
        return 0

    if args.command == 'status':
        stable, stable_release = current_stable(releases)
        print(f'latest: v{stable}' if stable else 'latest: none')
        if stable_release and PENDING_RE.search(stable_release.get('body') or ''):
            print(f"pending on v{stable}: {PENDING_RE.search(stable_release['body']).group(1)}")
        for version, release in builds(releases)[:20]:
            if release.get('prerelease') and key(version) >= TRAIN_SINCE:
                state = held(release) and f'held: {held(release)}' or (
                    'missing ' + ', '.join(missing_manifests(release)) if missing_manifests(release) else 'complete')
                print(f"waiting: v{version} published {release['published_at']} ({state})")
        return 0

    if args.command in ('hold', 'unhold'):
        release_of(releases, requested)
        # Read the release just before the edit, and again after it: a promotion that landed in
        # between makes the hold too late, and the command says so instead of reporting success.
        release = read_release(args.repo, requested, run=run)
        if not release.get('prerelease'):
            print(f'release_train.py: v{requested} is Latest already and cannot be held; ship a fix instead', file=sys.stderr)
            return 1
        body = HOLD_RE.sub('', release.get('body') or '')
        if args.command == 'hold':
            reason = ' '.join(args.reason.split()).replace('-->', '')[:200]
            body = f'<!-- release-train: hold: {reason} -->\n**Held:** {reason}\n\n' + body.lstrip('\n')
        edit_body(args.repo, requested, body, run=run)
        after = read_release(args.repo, requested, run=run)
        if args.command == 'hold' and (not after.get('prerelease') or held(after) is None):
            print(f'release_train.py: v{requested} was promoted to Latest while the hold was written; it is '
                  f'not held. Ship a fix instead, and check its notes', file=sys.stderr)
            return 1
        print(f"v{requested} {'held' if args.command == 'hold' else 'no longer held'}")
        return 0

    if args.command == 'promote':
        refresh_pending(args.repo, releases, now, args.dry_run, run=run, verify_attach=verify_attach)

    # The newest build whose Windows and Linux files check out: one whose verification failed, or
    # that a repair is replacing, is passed over (and named), so it never holds back an older good one.
    passed_over = {}
    while True:
        result = decide(releases, requested, passed_over)
        if result['action'] != 'promote':
            break
        problems = verify_attach(args.repo, result['version'])
        if not problems or problems == ATTACH_PENDING:
            break
        if requested:
            result = outcome('refuse', result['version'],
                             f"v{result['version']} waits: its Windows and Linux files do not check out ({problems})")
            break
        passed_over[result['version']] = problems
    for version, why in passed_over.items():
        print(f'::warning::v{version} is not promoted: its Windows and Linux files do not check out ({why}). '
              f'Repair it: run Release Windows and Linux with version={version}, dry_run=false and replace=true.')
    if result['action'] == 'promote' and not args.dry_run:
        # Check the files again, then read the release once more just before the edit and require
        # the very assets the check saw (same ids and digests): a hold, a repair that replaced or
        # removed a file, or another promotion since the list above wins. The notes come from that
        # last read. GitHub has no compare-and-set on a release, so one request's window remains
        # (docs/studio/release-train.md).
        before = read_release(args.repo, result['version'], run=run)
        problems = verify_attach(args.repo, result['version'])
        release = read_release(args.repo, result['version'], run=run)
        why = None
        if not release.get('prerelease') or release.get('draft'):
            why = 'is no longer an unpromoted build'
        elif held(release) is not None:
            why = f'was held ({held(release)})'
        elif missing_manifests(release, (MAC_MANIFEST,)):
            why = 'lost ' + MAC_MANIFEST
        elif problems and problems != ATTACH_PENDING:
            why = f'no longer checks out ({problems})'
        elif asset_ids(before) != asset_ids(release):
            why = 'had files replaced or removed while it was checked'
        if why:
            stable, _ = current_stable(releases)
            result = outcome('refuse' if requested else 'noop', result['version'] if requested else (stable or ''),
                             f"v{result['version']} {why} since the train read it")
    write_output([('action', result['action']), ('version', result['version']), ('reason', result['reason'])])
    if result['action'] == 'promote' and not args.dry_run:
        # problems is None (the attach checks out) or ATTACH_PENDING here: anything else refused above.
        pending = pending_platforms(release, problems or None)
        notes = stable_notes(result['version'], release, releases, result['included'], now, pending)
        edit_body(args.repo, result['version'], notes, '--prerelease=false', '--latest', run=run)
        state = json.loads(run('release', 'view', f"v{result['version']}", '-R', args.repo,
                               '--json', 'isPrerelease,isDraft'))
        if state.get('isPrerelease') or state.get('isDraft'):
            raise RuntimeError(f"v{result['version']} is still a prerelease or draft after the edit")
    prefix = 'Release train (dry run)' if args.dry_run else 'Release train'
    announce(f"{prefix}: {result['action']} {result['version'] or ''}. {result['reason']}.".replace('  ', ' '),
             result['action'] == 'refuse')
    print(json.dumps(result))
    return 1 if result['action'] == 'refuse' else 0


if __name__ == '__main__':
    sys.exit(main())
