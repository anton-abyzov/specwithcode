#!/usr/bin/env python3
"""Tests for release_train.py: python3 -B scripts/release/test-release-train.py"""
import datetime
import io
import json
import pathlib
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import release_train  # noqa: E402

NOW = datetime.datetime(2026, 11, 20, 15, 0, tzinfo=datetime.timezone.utc)
ALL = list(release_train.MANIFESTS)


def OK(repo, version):
    return None


def at(hours_ago):
    return release_train.iso(NOW - datetime.timedelta(hours=hours_ago))


def release(version, hours_ago, prerelease=True, assets=ALL, body='', draft=False):
    return {'tag_name': f'v{version}', 'prerelease': prerelease, 'draft': draft,
            'published_at': at(hours_ago), 'body': body,
            'assets': [{'name': name} for name in assets]}


def stable(version, hours_ago=100, promoted=None):
    body = f'<!-- release-train: promoted {at(promoted)} -->\n' if promoted is not None else ''
    return release(version, hours_ago, prerelease=False, body=body)


class Decide(unittest.TestCase):
    def test_promotes_the_newest_complete_build_at_once(self):
        releases = [release('1.1.3', 0.1), release('1.1.2', 30), release('1.1.1', 40), stable('1.1.0', 80, 60)]
        result = release_train.decide(releases)
        self.assertEqual((result['action'], result['version']), ('promote', '1.1.3'))
        self.assertEqual(result['included'], ['1.1.3', '1.1.2', '1.1.1'])

    def test_no_daily_limit(self):
        releases = [release('1.1.2', 0.5), stable('1.1.1', 2, promoted=1)]
        self.assertEqual(release_train.decide(releases)['version'], '1.1.2')

    def test_a_mac_only_build_is_promoted_with_windows_and_linux_pending(self):
        releases = [release('1.1.3', 0.2, assets=['latest-mac.yml']), stable('1.1.2', 3, 2)]
        result = release_train.decide(releases)
        self.assertEqual((result['action'], result['version']), ('promote', '1.1.3'))
        self.assertEqual(release_train.pending_platforms(releases[0], release_train.ATTACH_PENDING),
                         ['Windows', 'Linux'])
        self.assertEqual(release_train.pending_platforms(releases[0], None), ['Windows', 'Linux'])
        self.assertEqual(release_train.pending_platforms(release('1.1.3', 0.2), None), [])

    def test_a_build_without_the_mac_manifest_waits(self):
        releases = [release('1.1.3', 0.2, assets=['latest.yml', 'latest-linux.yml', 'latest-linux-arm64.yml']), stable('1.1.2', 3, 2)]
        result = release_train.decide(releases)
        self.assertEqual(result['action'], 'noop')
        self.assertIn('missing latest-mac.yml', result['reason'])

    def test_held_and_incomplete_builds_are_skipped(self):
        held = '<!-- release-train: hold: breaks login -->\n**Held:** breaks login\n'
        releases = [release('1.1.3', 30, body=held), release('1.1.2', 30, assets=['latest.yml', 'latest-linux.yml', 'latest-linux-arm64.yml']),
                    release('1.1.1', 40), stable('1.1.0', 80, 60)]
        result = release_train.decide(releases)
        self.assertEqual(result['version'], '1.1.1')

    def test_a_hold_written_by_the_old_train_still_holds(self):
        old = '<!-- release-train: hold: breaks login -->\n**Held from stable:** breaks login\nnotes'
        self.assertEqual(release_train.held({'body': old}), 'breaks login')
        self.assertEqual(release_train.HOLD_RE.sub('', old), 'notes')

    def test_never_moves_latest_back(self):
        releases = [release('1.1.2', 30), stable('1.1.5', 50, 40)]
        self.assertEqual(release_train.decide(releases)['action'], 'noop')
        self.assertEqual(release_train.decide(releases, requested='1.1.2')['action'], 'refuse')

    def test_1_0_builds_are_never_promoted(self):
        releases = [release('1.0.280', 40), stable('1.0.276')]
        self.assertEqual(release_train.decide(releases)['action'], 'noop')

    def test_first_promotion_of_1_1_0_over_the_frozen_1_0_line(self):
        releases = [release('1.1.0', 30), stable('1.0.276')]
        result = release_train.decide(releases)
        self.assertEqual((result['action'], result['version']), ('promote', '1.1.0'))
        notes = release_train.stable_notes('1.1.0', releases[0], releases, result['included'], NOW)
        self.assertIn('starts the 1.1 line', notes)
        self.assertIn('frozen at 1.0.276', notes)
        self.assertNotIn('Insiders', notes)

    def test_a_named_version_must_be_complete_and_unheld(self):
        releases = [release('1.1.3', 2, assets=['latest.yml', 'latest-linux.yml', 'latest-linux-arm64.yml']), release('1.1.2', 1), stable('1.1.0', 80, 60)]
        self.assertEqual(release_train.decide(releases, requested='1.1.3')['action'], 'refuse')
        self.assertEqual(release_train.decide(releases, requested='1.1.2')['version'], '1.1.2')
        self.assertEqual(release_train.decide(releases, requested='1.1.0')['action'], 'refuse')


class Commands(unittest.TestCase):
    def fake(self, releases, fresh=None, runs=None):
        """fresh: the release as a second read returns it (changed since the list), by version."""
        calls = []

        def run(*args, stdin=None):
            calls.append(args)
            if args[:2] == ('api', '--paginate'):
                return json.dumps([releases])
            if args[0] == 'api' and '/releases/tags/v' in args[1]:
                version = args[1].rsplit('/v', 1)[1]
                if fresh and version in fresh:
                    answer = fresh[version]
                    if isinstance(answer, list):  # One answer per read, the last one repeated.
                        answer = answer.pop(0) if len(answer) > 1 else answer[0]
                    return json.dumps(answer)
                return json.dumps(next(r for r in releases if r['tag_name'] == f'v{version}'))
            if args[:2] == ('run', 'list'):
                return json.dumps(runs or [])
            if args[:2] == ('release', 'view'):
                return json.dumps({'isPrerelease': False, 'isDraft': False})
            return ''
        return run, calls

    def test_promote_edits_the_release_to_latest(self):
        run, calls = self.fake([release('1.1.2', 0.1), stable('1.1.0', 80, 60)])
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW, verify_attach=OK), 0)
        edit = [call for call in calls if call[:2] == ('release', 'edit')]
        self.assertEqual(len(edit), 1)
        self.assertIn('--prerelease=false', edit[0])
        self.assertIn('--latest', edit[0])

    def test_dry_run_and_noop_edit_nothing(self):
        run, calls = self.fake([release('1.1.2', 30), stable('1.1.0', 80, 60)])
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r', '--dry-run'], run=run, now=NOW, verify_attach=OK), 0)
        run2, calls2 = self.fake([release('1.1.2', 3, assets=['latest.yml', 'latest-linux.yml', 'latest-linux-arm64.yml']), stable('1.1.0', 80, 60)])
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run2, now=NOW, verify_attach=OK), 0)
        self.assertFalse([call for call in calls + calls2 if call[:2] == ('release', 'edit')])

    def test_hold_and_unhold_mark_the_release_body(self):
        written = release('1.1.2', 30, body='<!-- release-train: hold: breaks login -->\nnotes')
        run, calls = self.fake([release('1.1.2', 30, body='notes')],
                               fresh={'1.1.2': [release('1.1.2', 30, body='notes'), written]})
        bodies = []
        real = release_train.edit_body

        def capture(repo, version, body, *flags, run=None):
            bodies.append(body)
        release_train.edit_body = capture
        try:
            self.assertEqual(release_train.main(['hold', '--repo', 'o/r', '--version', '1.1.2', '--reason',
                                                 'breaks -->login'], run=run, now=NOW, verify_attach=OK), 0)
        finally:
            release_train.edit_body = real
        self.assertEqual(release_train.held({'body': bodies[0]}), 'breaks login')
        self.assertTrue(bodies[0].rstrip().endswith('notes'))
        self.assertIsNone(release_train.held({'body': release_train.HOLD_RE.sub('', bodies[0])}))

    def edits(self, calls):
        return [call for call in calls if call[:2] == ('release', 'edit')]

    def test_a_partly_uploaded_or_empty_mac_manifest_waits(self):
        starter = release('1.1.2', 1)
        starter['assets'][0] = {'name': 'latest-mac.yml', 'state': 'starter', 'size': 0}
        empty = release('1.1.2', 1)
        empty['assets'][0] = {'name': 'latest-mac.yml', 'state': 'uploaded', 'size': 0}
        for broken in (starter, empty):
            run, calls = self.fake([broken, stable('1.1.0', 80, 60)])
            self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW, verify_attach=OK), 0)
            self.assertFalse(self.edits(calls))

    def test_an_attach_that_does_not_check_out_waits(self):
        """A failed digest verification or a repair replacing files: every name is there, but
        release-state refuses it, so nothing is promoted and a named version is refused."""
        seen = []

        def broken(repo, version):
            seen.append(version)
            return 'latest.yml is sha256:aa on the release; SHA256SUMS-windows-linux says sha256:bb'
        run, calls = self.fake([release('1.1.2', 1), stable('1.1.0', 80, 60)])
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW, verify_attach=broken), 0)
        self.assertEqual(seen, ['1.1.2'])
        self.assertFalse(self.edits(calls))
        run, calls = self.fake([release('1.1.2', 1), stable('1.1.0', 80, 60)])
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r', '--version', '1.1.2'], run=run, now=NOW,
                                            verify_attach=broken), 1)
        self.assertFalse(self.edits(calls))

    def test_a_hold_after_the_list_was_read_wins(self):
        held_now = release('1.1.2', 1, body='<!-- release-train: hold: breaks login -->\n**Held:** breaks login\n')
        run, calls = self.fake([release('1.1.2', 1), stable('1.1.0', 80, 60)], fresh={'1.1.2': held_now})
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW, verify_attach=OK), 0)
        self.assertFalse(self.edits(calls))

    def test_promotion_uses_the_body_read_just_before_the_edit(self):
        fresh = release('1.1.2', 1, body='notes\n#### SHA-256\n')
        run, calls = self.fake([release('1.1.2', 1, body='notes'), stable('1.1.0', 80, 60)], fresh={'1.1.2': fresh})
        bodies = []
        real = release_train.edit_body
        release_train.edit_body = lambda repo, version, body, *flags, run=None: bodies.append(body)
        try:
            self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW, verify_attach=OK), 0)
        finally:
            release_train.edit_body = real
        self.assertEqual(len(bodies), 1)
        self.assertIn('#### SHA-256', bodies[0])

    def test_a_newer_build_that_does_not_check_out_never_holds_back_an_older_good_one(self):
        def broken(repo, version):
            return 'latest.yml digest differs' if version == '1.1.3' else None
        bodies = []
        real = release_train.edit_body
        release_train.edit_body = lambda repo, version, body, *flags, run=None: bodies.append((version, flags))
        try:
            run, calls = self.fake([release('1.1.3', 1), release('1.1.2', 2), stable('1.1.0', 80, 60)])
            self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW, verify_attach=broken), 0)
        finally:
            release_train.edit_body = real
        self.assertEqual([version for version, _ in bodies], ['1.1.2'])

    def test_files_are_checked_again_just_before_the_edit(self):
        answers = iter([None, 'latest-linux.yml lists a file the release lacks'])
        run, calls = self.fake([release('1.1.2', 1), stable('1.1.0', 80, 60)])
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW,
                                            verify_attach=lambda repo, version: next(answers)), 0)
        self.assertFalse(self.edits(calls))

    def test_npm_next_is_the_oldest_promoted_build_npm_lacks(self):
        releases = [release('1.1.4', 1), stable('1.1.3'), stable('1.1.2'), stable('1.1.1'), stable('1.0.400')]
        self.assertEqual(release_train.npm_next(releases, {'1.1.1'}, '1.1.1'), ('1.1.2', []))
        self.assertEqual(release_train.npm_next(releases, {'1.1.1', '1.1.2', '1.1.3'}, '1.1.3'), (None, []))
        # Older than npm's latest: release-npm.yml would refuse it, so it is not asked for.
        self.assertEqual(release_train.npm_next(releases, {'1.1.3'}, '1.1.3'), (None, []))
        self.assertEqual(release_train.npm_next(releases, set(), None), ('1.1.1', []))
        # A version that failed three times never blocks a newer one.
        self.assertEqual(release_train.npm_next(releases, {'1.1.1'}, '1.1.1', {'1.1.2': 3}), ('1.1.3', ['1.1.2']))
        self.assertEqual(release_train.npm_next(releases, {'1.1.1'}, '1.1.1', {'1.1.2': 2}), ('1.1.2', []))

    def npm_document(self, name, version, age=1):
        return {'name': name, 'versions': {version: {}}, 'dist-tags': {'latest': version},
                'time': {version: at(age).replace('Z', '.000Z')}}

    @patch('time.sleep')
    @patch('urllib.request.urlopen')
    def test_npm_reads_retry_with_fresh_urls_and_never_assume_a_missing_package(self, get, sleep):
        doc = self.npm_document('persi', '1.3.13')
        get.side_effect = [TimeoutError(), io.BytesIO(b'{'), io.BytesIO(json.dumps(doc).encode())]
        self.assertEqual(release_train.read_npm('persi'), doc)
        urls = [call.args[0].full_url for call in get.call_args_list]
        self.assertEqual(len(set(urls)), 3)
        self.assertTrue(all(url.startswith('https://registry.npmjs.org/persi?_release_npm=') for url in urls))
        self.assertEqual(sleep.call_count, 2)
        get.reset_mock()
        get.side_effect = OSError('registry unavailable')
        with self.assertRaisesRegex(OSError, 'registry unavailable'):
            release_train.read_npm('specwithcode')
        self.assertEqual(get.call_count, 3)

    def test_npm_targets_ignore_the_placeholder_and_expire_after_45_days(self):
        doc = self.npm_document('persi', '0.0.1', 2000)
        self.assertEqual(release_train.npm_targets(doc, NOW), ['persi', 'specwithcode'])
        doc['versions'].update({'1.3.13': {}, '1.3.14': {}})
        doc['time'].update({'1.3.13': at(45 * 24 - 1), '1.3.14': at(1)})
        self.assertEqual(release_train.npm_targets(doc, NOW), ['persi', 'specwithcode'])
        doc['time']['1.3.13'] = at(45 * 24).replace('Z', '.000Z')
        self.assertEqual(release_train.npm_targets(doc, NOW), ['persi'])
        del doc['time']['1.3.13']
        with self.assertRaises(ValueError):
            release_train.npm_targets(doc, NOW)

    def test_npm_bootstrap_and_partial_publications_do_not_backfill_old_releases(self):
        releases = [release('1.3.15', 1), stable('1.3.14'), stable('1.3.13'), stable('1.1.0')]
        for primary, legacy, expected in [('0.0.1', '1.3.13', '1.3.14'),
                                          ('0.0.1', '1.3.14', '1.3.14'),
                                          ('1.3.13', '1.3.14', '1.3.14'),
                                          ('1.3.14', '1.3.13', '1.3.14'),
                                          ('1.3.13', '1.1.0', '1.3.13')]:
            def registry(name):
                return self.npm_document(name, primary if name == 'persi' else legacy)
            self.assertIn(f'npm: v{expected} is promoted', self.npm_next_line(releases, [], registry))
        def expired(name):
            self.assertEqual(name, 'persi')
            return self.npm_document(name, '1.3.14', 46 * 24)
        self.assertIn('nothing to ask for', self.npm_next_line(releases, [], expired))

    def npm_next_line(self, releases, runs, registry=None):
        import contextlib
        run, _ = self.fake(releases, runs=runs)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(release_train.main(['npm-next', '--repo', 'o/r'], run=run, now=NOW,
                                                npm=registry or (lambda name: self.npm_document(name, '1.1.1'))), 0)
        return out.getvalue()

    def test_npm_next_counts_failures_by_run_name_and_waits_for_a_run_under_way(self):
        releases = [stable('1.1.3'), stable('1.1.2'), stable('1.1.1')]
        failed = [{'displayTitle': 'Release npm 1.1.2', 'status': 'completed', 'conclusion': 'failure'}] * 3
        text = self.npm_next_line(releases, failed)
        self.assertIn('npm: v1.1.3 is promoted', text)
        self.assertIn('::error::v1.1.2', text)
        dry = [{'displayTitle': 'Release npm 1.1.2 (dry run)', 'status': 'completed', 'conclusion': 'failure'}] * 3
        self.assertIn('npm: v1.1.2 is promoted', self.npm_next_line(releases, dry))
        text = self.npm_next_line(releases, [{'displayTitle': 'Release npm', 'status': 'in_progress', 'conclusion': ''}])
        self.assertIn('npm: v1.1.2 waits', text)
        self.assertNotIn('is promoted', text)

    def test_a_github_read_error_fails_the_run_instead_of_passing_the_build_over(self):
        real = release_train.subprocess.run
        release_train.subprocess.run = lambda *a, **k: type('Done', (), {'returncode': 1, 'stdout': '',
                                                                        'stderr': 'gh: HTTP 403: API rate limit exceeded'})()
        try:
            with self.assertRaises(RuntimeError):
                release_train.attach_problems('o/r', '1.1.2')
        finally:
            release_train.subprocess.run = real

    def test_a_hold_written_while_files_are_checked_wins(self):
        held_now = release('1.1.2', 1, body='<!-- release-train: hold: breaks login -->\n**Held:** breaks login\n')
        run, calls = self.fake([release('1.1.2', 1), stable('1.1.0', 80, 60)],
                               fresh={'1.1.2': [release('1.1.2', 1), held_now]})
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW, verify_attach=OK), 0)
        self.assertFalse(self.edits(calls))

    def test_a_file_replaced_while_files_are_checked_stops_the_promotion(self):
        replaced = release('1.1.2', 1)
        replaced['assets'][1] = dict(replaced['assets'][1], id=99)
        run, calls = self.fake([release('1.1.2', 1), stable('1.1.0', 80, 60)],
                               fresh={'1.1.2': [release('1.1.2', 1), replaced]})
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW, verify_attach=OK), 0)
        self.assertFalse(self.edits(calls))

    def test_a_hold_that_lands_after_a_promotion_reports_failure(self):
        promoted = release('1.1.2', 1, prerelease=False)
        run, calls = self.fake([release('1.1.2', 1)], fresh={'1.1.2': [release('1.1.2', 1), promoted]})
        self.assertEqual(release_train.main(['hold', '--repo', 'o/r', '--version', '1.1.2', '--reason', 'x'],
                                            run=run, now=NOW, verify_attach=OK), 1)
        run, calls = self.fake([release('1.1.2', 1)], fresh={'1.1.2': [promoted]})
        self.assertEqual(release_train.main(['hold', '--repo', 'o/r', '--version', '1.1.2', '--reason', 'x'],
                                            run=run, now=NOW, verify_attach=OK), 1)
        self.assertFalse(self.edits(calls))

    def capture_bodies(self):
        bodies = []
        real = release_train.edit_body
        release_train.edit_body = lambda repo, version, body, *flags, run=None: bodies.append((version, body, flags))
        self.addCleanup(setattr, release_train, 'edit_body', real)
        return bodies

    def test_promotes_a_mac_build_with_windows_and_linux_pending(self):
        bodies = self.capture_bodies()
        mac_only = release('1.1.2', 1, assets=['latest-mac.yml'], body='notes')
        run, calls = self.fake([mac_only, stable('1.1.0', 80, 60)])
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW,
                                            verify_attach=lambda repo, version: release_train.ATTACH_PENDING), 0)
        self.assertEqual(len(bodies), 1)
        version, body, flags = bodies[0]
        self.assertEqual(version, '1.1.2')
        self.assertIn('--latest', flags)
        self.assertIn('<!-- release-train: pending: Windows, Linux -->', body)
        self.assertIn('Available on macOS; Windows and Linux are pending. Made the Latest release on November 20, 2026.', body)
        self.assertTrue(body.rstrip().endswith('notes'))

    def test_a_complete_build_says_every_platform(self):
        bodies = self.capture_bodies()
        run, calls = self.fake([release('1.1.2', 1, body='notes'), stable('1.1.0', 80, 60)])
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW, verify_attach=OK), 0)
        self.assertIn('Available on macOS, Windows and Linux; made the Latest release on November 20, 2026.', bodies[0][1])
        self.assertNotIn('pending', bodies[0][1])

    def test_a_half_attach_still_waits(self):
        bodies = self.capture_bodies()
        run, calls = self.fake([release('1.1.2', 1, assets=['latest-mac.yml', 'latest.yml']), stable('1.1.0', 80, 60)])
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW,
                                            verify_attach=lambda repo, version: 'latest-linux.yml is missing'), 0)
        self.assertFalse(bodies)

    def promoted_pending(self, assets=ALL):
        body = ('<!-- release-train: promoted 2026-11-20T14:00:00Z -->\n'
                + release_train.availability(['Windows', 'Linux'], NOW) + '\n\nnotes')
        return release('1.1.2', 2, prerelease=False, assets=assets, body=body)

    def test_pending_platforms_are_marked_available_once_they_check_out(self):
        bodies = self.capture_bodies()
        later = NOW + datetime.timedelta(hours=1)
        run, calls = self.fake([self.promoted_pending()])
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=later, verify_attach=OK), 0)
        self.assertEqual(len(bodies), 1)
        version, body, flags = bodies[0]
        self.assertEqual((version, flags), ('1.1.2', ()))
        self.assertNotIn('pending', body)
        self.assertIn('Available on macOS, Windows and Linux (Windows and Linux since November 20, 2026). '
                      'Made the Latest release on November 20, 2026.', body)
        self.assertTrue(body.startswith('<!-- release-train: promoted '))
        self.assertTrue(body.rstrip().endswith('notes'))

    def test_pending_stays_while_files_are_missing_broken_or_dry_run(self):
        bodies = self.capture_bodies()
        for answer, assets, argv in (
                (release_train.ATTACH_PENDING, ['latest-mac.yml'], []),
                ('latest.yml digest differs', ALL, []),
                (None, ['latest-mac.yml', 'latest.yml'], []),
                (None, ALL, ['--dry-run'])):
            run, calls = self.fake([self.promoted_pending(assets)])
            self.assertEqual(release_train.main(['promote', '--repo', 'o/r', *argv], run=run, now=NOW,
                                                verify_attach=lambda repo, version, a=answer: a), 0)
        self.assertFalse(bodies)

    def test_notes_saved_with_crlf_line_ends_are_still_refreshed(self):
        bodies = self.capture_bodies()
        crlf = self.promoted_pending()
        crlf['body'] = crlf['body'].replace('\n', '\r\n')
        run, calls = self.fake([crlf])
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW, verify_attach=OK), 0)
        self.assertEqual(len(bodies), 1)
        self.assertNotIn('pending', bodies[0][1])
        held = {'body': '<!-- release-train: hold: breaks login -->\r\n**Held:** breaks login\r\nnotes'}
        self.assertEqual(release_train.held(held), 'breaks login')

    def test_a_file_replaced_while_the_refresh_checks_keeps_it_pending(self):
        bodies = self.capture_bodies()
        first = self.promoted_pending()
        replaced = self.promoted_pending()
        replaced['assets'][1] = dict(replaced['assets'][1], id=99)
        run, calls = self.fake([first], fresh={'1.1.2': [first, replaced]})
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW, verify_attach=OK), 0)
        self.assertFalse(bodies)

    def test_pending_latest_is_still_refreshed_behind_ten_newer_prereleases(self):
        bodies = self.capture_bodies()
        latest = self.promoted_pending()
        newer_prereleases = [
            release(
                f'1.1.{i}',
                hours_ago=20 - i,
                prerelease=True,
                assets=[] if i > 3 else ['latest-mac.yml'],
                body='<!-- release-train: hold: blocked -->\n**Held:** blocked\nnotes' if i == 3 else 'notes',
            )
            for i in range(3, 14)
        ]
        run, _ = self.fake([*newer_prereleases, latest])
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r'], run=run, now=NOW, verify_attach=OK), 0)
        self.assertEqual([v for v, _, _ in bodies], ['1.1.2'])
        self.assertNotIn('pending', bodies[0][1])

    def test_release_state_exit_3_means_pending(self):
        real = release_train.subprocess.run
        release_train.subprocess.run = lambda *a, **k: type('Done', (), {'returncode': 3, 'stdout': 'no files', 'stderr': ''})()
        try:
            self.assertEqual(release_train.attach_problems('o/r', '1.1.2'), release_train.ATTACH_PENDING)
        finally:
            release_train.subprocess.run = real

    def test_bad_versions_are_refused(self):
        run, _ = self.fake([])
        self.assertEqual(release_train.main(['promote', '--repo', 'o/r', '--version', '1.1'], run=run, now=NOW, verify_attach=OK), 2)


if __name__ == '__main__':
    unittest.main()
