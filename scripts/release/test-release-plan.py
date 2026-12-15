#!/usr/bin/env python3
"""release_plan.py: which version a Release macOS run cuts, when it cuts none, and whether an
earlier attempt on the release Mac is continued, started over or refused.
release.sh --self-test runs it.

Run: python3 -B scripts/release/test-release-plan.py
"""
import contextlib
import io
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import release_plan  # noqa: E402

TAGS = ['1.0.9', '1.0.26', '1.0.99', '1.0.100', '1.0.259', '1.0.260']


def decide(requested='', resume=False, tags=TAGS, main_tree='main', latest_tree='tag', merged=True,
           conflict=0):
    return release_plan.decide(requested, resume, tags, main_tree, latest_tree, merged, conflict)


class MinorRequest(unittest.TestCase):
    request = json.dumps({'from': '1.1.82', 'board_sha': 'a' * 40})

    def choose(self, raw=request, status='ahead', refs='', latest='1.1.82'):
        run = mock.Mock(side_effect=[raw, status, refs])
        result = release_plan.automatic_plan(decide(tags=[latest]), 'o/r', 'main', 'b' * 40, run)
        self.assertIn('?ref=' + 'b' * 40, run.call_args_list[0].args[-1])
        return result

    def test_empty_configuration_keeps_patch_cadence(self):
        self.assertEqual(self.choose('{}')['version'], '1.1.83')

    def test_retry_same_minor_then_patch_after_tag_or_intervening_patch(self):
        for status in ('ahead', 'identical'):
            result = self.choose(status=status)
            self.assertEqual((result['version'], result['mode']), ('1.2.0', 'minor'))
        self.assertEqual(self.choose(latest='1.2.0')['version'], '1.2.1')
        self.assertEqual(self.choose(latest='1.1.83')['version'], '1.1.84')

    def test_missing_approval_or_unreadable_state_refuses(self):
        for raw in ('[', 'null', '{"version":"1.2.0"}', self.request.replace('1.1.82', '1.1.84'),
                    self.request.replace('a' * 40, 'main'), RuntimeError('offline')):
            self.assertEqual(self.choose(raw)['action'], 'refuse')
        for status in ('behind', 'diverged', '', RuntimeError('offline')):
            self.assertEqual(self.choose(status=status)['action'], 'refuse')

    def test_patch_branch_has_priority(self):
        self.assertEqual(self.choose(refs='refs/heads/release/1.1.83')['version'], '1.1.83')
        self.assertEqual(self.choose(refs='refs/heads/release/1.1.830')['version'], '1.2.0')

    def test_preserve_precedence_without_consulting_config(self):
        run = mock.Mock()
        for result in (decide(merged=False), decide(merged=False, conflict=3),
                       decide(main_tree='tag'), decide('1.0.261'), decide('1.0.261', resume=True)):
            self.assertIs(release_plan.automatic_plan(result, 'o/r', 'main', 'sha', run), result)
        run.assert_not_called()


class Request(unittest.TestCase):
    """No version: the run releases what main holds."""

    def test_cuts_the_next_patch_when_main_changed(self):
        result = decide()
        self.assertEqual((result['action'], result['version'], result['resume'], result['mode']),
                         ('release', '1.0.261', False, 'request'))

    def test_the_highest_tag_is_by_number_not_by_text(self):
        self.assertEqual(decide(tags=['1.0.99', '1.0.100', '1.0.9'])['version'], '1.0.101')
        self.assertEqual(decide(tags=['1.9.5', '1.10.0'])['version'], '1.10.1')

    def test_tags_outside_the_policy_are_ignored(self):
        self.assertEqual(decide(tags=['1.0.4', '2.0.0', '1.0.5-rc1', '01.0.9'])['version'], '1.0.5')

    def test_does_nothing_when_main_is_the_latest_release(self):
        result = decide(main_tree='same', latest_tree='same')
        self.assertEqual((result['action'], result['version']), ('noop', '1.0.260'))

    def test_two_requests_in_a_row_cut_one_version(self):
        first = decide()
        self.assertEqual(first['version'], '1.0.261')
        # The second run plans after the first one tagged and merged.
        second = decide(tags=TAGS + ['1.0.261'], main_tree='released', latest_tree='released')
        self.assertEqual(second['action'], 'noop')

    def test_a_failed_release_is_cut_again_under_the_same_version(self):
        # No tag was made, so the next request plans the same version; the release Mac continues it.
        self.assertEqual(decide()['version'], decide()['version'])

    def test_finishes_a_published_release_that_never_merged(self):
        result = decide(merged=False)
        self.assertEqual((result['action'], result['version'], result['resume'], result['mode']),
                         ('release', '1.0.260', True, 'finish'))

    def test_halts_when_that_release_cannot_merge(self):
        result = decide(merged=False, conflict=253)
        self.assertEqual(result['action'], 'refuse')
        self.assertIn('#253', result['reason'])
        # A version given with resume is still continued: that is how the merge is finished.
        self.assertEqual(decide('1.0.260', resume=True, merged=False, conflict=253)['action'], 'release')

    def test_an_unreadable_main_tree_is_never_a_noop(self):
        self.assertEqual(decide(main_tree='', latest_tree='')['action'], 'release')

    def test_refuses_without_any_release_tag(self):
        self.assertEqual(decide(tags=[])['action'], 'refuse')

    def test_resume_needs_a_version(self):
        self.assertEqual(decide(resume=True)['action'], 'refuse')


class Version(unittest.TestCase):
    """A version given on purpose."""

    def test_a_released_version_is_refused(self):
        result = decide('1.0.260')
        self.assertEqual(result['action'], 'refuse')
        self.assertIn('already released', result['reason'])

    def test_a_version_below_the_newest_is_refused(self):
        self.assertEqual(decide('1.0.150')['action'], 'refuse')

    def test_the_next_version_and_a_jump_are_released(self):
        for version in ('1.0.261', '1.1.0'):
            result = decide(version)
            self.assertEqual((result['action'], result['version'], result['resume'], result['mode']),
                             ('release', version, False, 'version'))

    def test_a_version_is_refused_while_the_newest_release_owes_main_its_merge(self):
        result = decide('1.0.261', merged=False)
        self.assertEqual(result['action'], 'refuse')
        self.assertIn('v1.0.260 is published but not merged', result['reason'])
        self.assertEqual(decide('1.0.260', resume=True, merged=False)['action'], 'release')

    def test_resume_continues_even_a_tagged_version(self):
        for version in ('1.0.260', '1.0.261'):
            result = decide(version, resume=True)
            self.assertEqual((result['action'], result['version'], result['resume']),
                             ('release', version, True))

    def test_a_malformed_version_is_refused(self):
        for version in ('v1.0.261', '1.0', '2.0.0', '1.0.261-rc1', '1.0.261; rm -rf /', '1.0.0261'):
            self.assertEqual(decide(version, resume=True)['action'], 'refuse', version)
            self.assertEqual(decide(version)['action'], 'refuse', version)

    def test_a_refusal_never_carries_a_second_line(self):
        reason = decide('1.0.261\naction=release\nversion=9.9.9')['reason']
        with tempfile.TemporaryDirectory() as tmp:
            output = os.path.join(tmp, 'output')
            with mock.patch.dict(os.environ, {'GITHUB_OUTPUT': output}):
                release_plan.write_output([('action', 'refuse'), ('reason', reason),
                                           ('note', 'one\r\ntwo')])
            lines = pathlib.Path(output).read_text().splitlines()
        self.assertEqual([line.split('=', 1)[0] for line in lines], ['action', 'reason', 'note'])
        self.assertEqual(lines[2], 'note=one two')


def fake_gh(tags, trees, compare='behind', prs='', branch=True, mergeable=()):
    """prs: the states of release/<latest>'s pull requests. branch: whether that branch exists.
    mergeable: what each look at its open pull request (#253) answers, the last one repeated."""
    calls, looks = [], list(mergeable)

    def run(*args):
        calls.append(args)
        if args[-1].endswith('/contents/scripts/release/minor-request.json?ref=sha-main'):
            return '{}'
        path = args[-3] if args[0] == 'api' else ''
        if 'matching-refs/tags' in path:
            return ''.join(f'refs/tags/v{tag}\n' for tag in tags) + 'refs/tags/v1.0.5-rc1\n'
        if 'matching-refs/heads/release/' in path:
            name = path.split('matching-refs/', 1)[1]
            return f'refs/{name}\nrefs/{name}-old\n' if branch else f'refs/{name}-old\n'
        if '/commits/' in path:
            ref = path.rsplit('/', 1)[1]
            return f'sha-{ref}\n{trees[ref]}\n'
        if '/compare/' in path:
            return compare + '\n'
        if args[:2] == ('pr', 'list') and 'all' in args:
            return prs + '\n'
        if args[:2] == ('pr', 'list') and 'open' in args:
            if not looks:
                return '\n'
            return f'253 {looks.pop(0) if len(looks) > 1 else looks[0]}\n'
        raise AssertionError(args)

    run.calls = calls
    return run


class Gather(unittest.TestCase):
    def test_reads_tags_trees_and_merge_state(self):
        run = fake_gh(TAGS, {'main': 't1', 'v1.0.260': 't0'})
        facts = release_plan.gather('o/r', 'main', '', run)
        self.assertEqual(facts['tags'], TAGS)
        self.assertEqual((facts['main_sha'], facts['main_tree'], facts['latest_tree'], facts['latest_merged']),
                         ('sha-main', 't1', 't0', True))

    def test_a_given_version_still_reads_whether_the_latest_release_merged(self):
        run = fake_gh(TAGS, {}, compare='diverged', prs='OPEN')
        facts = release_plan.gather('o/r', 'main', '1.0.261', run)
        self.assertFalse(facts['latest_merged'])
        plan = release_plan.decide('1.0.261', False, facts['tags'], '', '', facts['latest_merged'])
        self.assertEqual(plan['action'], 'refuse')
        # Nothing but the tags is read for a version that will be refused by its shape.
        run = fake_gh(TAGS, {})
        release_plan.gather('o/r', 'main', 'v1.0.261\naction=release', run)
        self.assertEqual(len(run.calls), 1)

    def merged(self, **state):
        run = fake_gh(TAGS, {'main': 't1', 'v1.0.260': 't0'}, compare='diverged', **state)
        return release_plan.gather('o/r', 'main', '', run)['latest_merged']

    def test_a_squash_merged_release_counts_as_merged(self):
        self.assertTrue(self.merged(prs='CLOSED MERGED'))

    def test_an_open_or_never_opened_merge_back_is_owed(self):
        self.assertFalse(self.merged(prs='OPEN'))
        self.assertFalse(self.merged(prs='CLOSED OPEN'))
        # Published, then the run died before its merge stage opened the pull request.
        self.assertFalse(self.merged(prs='', branch=True))

    def test_a_release_given_up_or_tagged_by_hand_owes_nothing(self):
        self.assertTrue(self.merged(prs='CLOSED'))
        self.assertTrue(self.merged(prs='', branch=False))

    def conflict(self, *mergeable):
        run = fake_gh(TAGS, {'main': 't1', 'v1.0.260': 't0'}, compare='diverged', prs='OPEN',
                      mergeable=mergeable)
        with mock.patch.object(release_plan.time, 'sleep') as sleep:
            return release_plan.gather('o/r', 'main', '', run)['conflict'], sleep.call_count

    def test_a_conflicting_merge_back_is_reported_with_its_number(self):
        self.assertEqual(self.conflict('CONFLICTING'), (253, 0))
        self.assertEqual(self.conflict('MERGEABLE'), (0, 0))
        self.assertEqual(self.conflict(), (0, 0))

    def test_mergeability_still_being_worked_out_is_asked_again(self):
        self.assertEqual(self.conflict('UNKNOWN', 'UNKNOWN', 'CONFLICTING'), (253, 2))
        # One that never settles is left to release.sh's merge stage.
        self.assertEqual(self.conflict('UNKNOWN'), (0, 4))


GIT = ['git', '-c', 'user.name=Release Test', '-c', 'user.email=release-test@example.invalid',
       '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main']
GIT_ENV = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM='1')
VERSION = '1.0.261'


def git(cwd, *args):
    return subprocess.run([*GIT, '-C', str(cwd), *args], check=True, capture_output=True, text=True,
                          env=GIT_ENV).stdout.strip()


class Attempt(unittest.TestCase):
    """On the release Mac: an origin with main, a build tree on release/<version>, a staging folder."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = pathlib.Path(self.tmp.name)
        self.origin, self.trees, self.staging = root / 'origin', root / 'trees', root / 'staging'
        self.build = self.trees / 'build'
        self.origin.mkdir()
        git(self.origin, 'init', '-q')
        self.commit(self.origin, 'feature one')
        self.trees.mkdir()
        subprocess.run([*GIT, 'clone', '-q', str(self.origin), str(self.build)], check=True, env=GIT_ENV)
        git(self.build, 'checkout', '-q', '-b', f'release/{VERSION}')
        self.commit(self.build, f'Prepare Persi {VERSION} release')
        self.stage = self.staging / VERSION
        self.stage.mkdir(parents=True)
        (self.stage / 'release.json').write_text('{}')

    def commit(self, tree, subject):
        git(tree, 'commit', '-q', '--allow-empty', '-m', subject)

    def attempt(self, resume=False, version=VERSION):
        with mock.patch.dict(os.environ, GIT_ENV):
            return release_plan.attempt(version, resume, self.staging, self.trees, str(self.origin))

    def retired(self):
        return [path.name for path in self.staging.iterdir() if path.name.startswith('.retired-')]

    def test_minor_preserves_unpushed_patch_on_release_mac(self):
        result = release_plan.attempt('1.1.0', False, self.staging, self.trees,
                                      str(self.origin), minor_base='1.0.260')
        self.assertEqual(result[0], 'refuse')
        self.assertEqual((self.stage / 'release.json').read_text(), '{}')
        self.assertEqual(self.retired(), [])

    def test_no_earlier_attempt_starts_fresh(self):
        self.assertEqual(self.attempt(version='1.0.262')[0], 'fresh')

    def test_a_flaky_failure_is_continued_once_then_refused(self):
        self.assertEqual(self.attempt()[0], 'resume')
        how, why = self.attempt()
        self.assertEqual(how, 'refuse')
        self.assertIn('nothing changed', why)
        self.assertTrue(self.stage.is_dir())
        # Asked for by name, it is continued whatever happened before.
        self.assertEqual(self.attempt(resume=True)[0], 'resume')

    def test_main_moving_starts_the_version_over_from_main(self):
        self.commit(self.origin, 'the fix, merged to main')
        how, why = self.attempt()
        self.assertEqual(how, 'fresh')
        self.assertIn('starting 1.0.261 over', why)
        self.assertFalse(self.stage.exists())
        # Under the name staging_retention.py sweeps.
        import staging_retention
        self.assertEqual(len(self.retired()), 1)
        self.assertTrue(staging_retention.RETIRED.fullmatch(self.retired()[0]))

    def test_main_moving_also_retires_a_bump_from_before_the_rename(self):
        git(self.build, 'commit', '--amend', '--allow-empty', '-q', '-m', f'Prepare SpecWithCode {VERSION} release')
        self.commit(self.origin, 'the fix, merged to main')
        self.assertEqual(self.attempt()[0], 'fresh')
        self.assertEqual(len(self.retired()), 1)

    def test_a_fix_committed_to_the_release_branch_is_kept_and_continued(self):
        self.commit(self.build, 'Fix the startup check')
        self.commit(self.origin, 'unrelated work on main')
        self.assertEqual(self.attempt()[0], 'resume')
        self.assertTrue(self.stage.is_dir())
        self.assertEqual(self.retired(), [])
        # The same candidate again is refused; a second fix is a new candidate.
        self.assertEqual(self.attempt()[0], 'refuse')
        self.commit(self.build, 'Fix it properly')
        self.assertEqual(self.attempt()[0], 'resume')

    def test_a_published_release_is_always_finished(self):
        (self.stage / 'published.sha').write_text('abc')
        self.commit(self.origin, 'merged after publish')
        for _ in range(3):
            self.assertEqual(self.attempt()[0], 'resume')
        self.assertTrue(self.stage.is_dir())

    def test_a_release_stopped_on_purpose_needs_resume(self):
        release_plan.hold(VERSION, 'drafts', self.staging, 'run 7')
        self.commit(self.origin, 'main moved')
        how, why = self.attempt()
        self.assertEqual(how, 'refuse')
        self.assertIn('after drafts, run 7', why)
        self.assertTrue(self.stage.is_dir())
        self.assertEqual(self.attempt(resume=True)[0], 'resume')
        # The mark outlives a continued run that fails; one that works clears it.
        self.assertEqual(self.attempt()[0], 'refuse')
        release_plan.hold(VERSION, '', self.staging)
        self.assertFalse((self.stage / 'held').exists())
        release_plan.hold('1.0.300', '', self.staging)

    def test_hold_marks_only_a_staging_folder_release_sh_made(self):
        release_plan.hold('1.0.300', 'drafts', self.staging)
        self.assertFalse((self.staging / '1.0.300').exists())

    def test_a_locked_attempt_is_left_to_release_sh(self):
        (self.stage / 'lock').mkdir()
        self.commit(self.origin, 'main moved')
        self.assertEqual(self.attempt()[0], 'resume')
        self.assertTrue(self.stage.is_dir())

    def test_a_missing_build_tree_or_branch_is_left_to_release_sh(self):
        git(self.build, 'checkout', '-q', 'main')
        git(self.build, 'branch', '-q', '-D', f'release/{VERSION}')
        self.commit(self.origin, 'main moved')
        self.assertEqual(self.attempt()[0], 'resume')
        self.assertTrue(self.stage.is_dir())

    def test_a_folder_release_sh_did_not_make_is_not_touched(self):
        (self.stage / 'release.json').unlink()
        self.commit(self.origin, 'main moved')
        self.assertEqual(self.attempt()[0], 'fresh')
        self.assertTrue(self.stage.is_dir())

    def test_resume_with_nothing_on_this_mac_says_what_to_do(self):
        (self.stage / 'release.json').unlink()
        how, why = self.attempt(resume=True)
        self.assertEqual(how, 'refuse')
        self.assertIn(f'merge release/{VERSION} into main', why)

    def test_the_candidate_is_the_build_trees_head_not_the_branch(self):
        # release.sh reads HEAD: with the build tree elsewhere, the branch says nothing.
        git(self.build, 'checkout', '-q', '--detach')
        self.commit(self.origin, 'main moved')
        self.assertEqual(self.attempt()[0], 'resume')
        self.assertTrue(self.stage.is_dir())

    def server(self, *command, ready=None):
        """A stand-in server suite in a process group of its own. ready: a file the stand-in
        writes once it is set up, waited for so no signal reaches it half started."""
        proc = subprocess.Popen(command, start_new_session=True)
        # Reaped as it exits, as launchd reaps the real suite: its group is then gone for good.
        threading.Thread(target=proc.wait, daemon=True).start()
        self.addCleanup(proc.wait)

        def kill_group():
            # Whatever the leader did: a runner of its group may have outlived it.
            with contextlib.suppress(OSError):
                os.killpg(proc.pid, 9)

        self.addCleanup(kill_group)
        (self.stage / 'server.pid').write_text(f'{proc.pid}\n')
        for _ in range(300):
            if ready is None or ready.exists():
                break
            time.sleep(0.1)
        else:
            self.fail(f'the stand-in server suite never wrote {ready}')
        return proc

    def test_starting_over_stops_the_earlier_attempts_server_suite(self):
        proc = self.server('bash', '-c', f'exec -a "release.sh --internal-server {VERSION}" sleep 60')
        self.commit(self.origin, 'main moved')
        self.assertEqual(self.attempt()[0], 'fresh')
        self.assertIsNotNone(proc.wait(timeout=5))

    def test_starting_over_waits_for_the_whole_group_not_only_its_leader(self):
        # The leader goes at once on TERM; a runner in its group ignores it and closes 2s later,
        # leaving a file as it goes. No clock is read: the file is there only if the wait was
        # for the runner too, and the runner is signalled only once it says it ignores TERM.
        marks = pathlib.Path(self.tmp.name)
        ready, closed = marks / 'runner-ready', marks / 'runner-closed'
        proc = self.server('bash', '-c', (
            f"(trap '' TERM; : > '{ready}'; sleep 2; : > '{closed}') & "
            f"exec -a 'release.sh --internal-server {VERSION}' sleep 60"), ready=ready)
        self.commit(self.origin, 'main moved')
        self.assertEqual(self.attempt()[0], 'fresh')
        self.assertTrue(closed.exists(), 'the staging folder was retired while the runner still ran')
        self.assertIsNotNone(proc.wait(timeout=5))

    def test_a_group_that_outlives_the_wait_keeps_the_attempt(self):
        marks = pathlib.Path(self.tmp.name)
        ready = marks / 'runner-ready'
        self.server('bash', '-c', (
            f"(trap '' TERM; : > '{ready}'; sleep 30) & "
            f"exec -a 'release.sh --internal-server {VERSION}' sleep 60"), ready=ready)
        self.assertFalse(release_plan.stop_server(self.stage, VERSION, wait=1))

    def runner_without_leader(self, trap):
        """The suite's runner alone in the group: its leader died before the attempt is looked at."""
        ready = pathlib.Path(self.tmp.name) / 'runner-ready'
        proc = self.server('bash', '-c', (
            f"({trap} : > '{ready}'; exec -a 'node scripts/release/test-sharded.mjs --shards 8' sleep 30) & "
            f"exec -a 'release.sh --internal-server {VERSION}' sleep 60"), ready=ready)
        os.kill(proc.pid, 9)
        proc.wait(timeout=5)

    def test_a_runner_left_by_a_dead_leader_is_stopped_too(self):
        self.runner_without_leader('')
        self.assertTrue(release_plan.stop_server(self.stage, VERSION, wait=5))
        with self.assertRaises(ProcessLookupError):
            os.killpg(int((self.stage / 'server.pid').read_text()), 0)

    def test_a_runner_left_by_a_dead_leader_that_will_not_stop_keeps_the_attempt(self):
        self.runner_without_leader("trap '' TERM;")
        self.assertFalse(release_plan.stop_server(self.stage, VERSION, wait=1))

    def test_a_pid_that_is_not_this_versions_server_suite_is_left_alone(self):
        for command in (('sleep', '60'),
                        ('bash', '-c', f'exec -a "release.sh --internal-server {VERSION}0" sleep 60')):
            proc = self.server(*command)
            self.assertTrue(release_plan.stop_server(self.stage, VERSION, wait=1))
            self.assertIsNone(proc.poll())
        self.commit(self.origin, 'main moved')
        self.assertEqual(self.attempt()[0], 'fresh')
        self.assertIsNone(proc.poll())

    def test_a_server_suite_that_will_not_stop_keeps_the_attempt(self):
        self.commit(self.origin, 'main moved')
        with mock.patch.object(release_plan, 'stop_server', return_value=False):
            how, why = self.attempt()
        self.assertEqual(how, 'refuse')
        self.assertIn('server suite', why)
        self.assertTrue(self.stage.is_dir())


class Cli(unittest.TestCase):
    def run_cli(self, argv, run):
        out = io.StringIO()
        with tempfile.TemporaryDirectory() as tmp:
            output, summary = os.path.join(tmp, 'output'), os.path.join(tmp, 'summary')
            env = dict(os.environ, GITHUB_OUTPUT=output, GITHUB_STEP_SUMMARY=summary)
            with mock.patch.object(release_plan, 'gh', run), mock.patch.dict(os.environ, env), \
                    contextlib.redirect_stdout(out):
                # gather() takes its reader as a default argument, bound at import.
                with mock.patch.object(release_plan.gather, '__defaults__', (run,)):
                    code = release_plan.main(argv)
            lines = pathlib.Path(output).read_text().splitlines() if os.path.exists(output) else []
            written = dict(line.split('=', 1) for line in lines)
            said = pathlib.Path(summary).read_text() if os.path.exists(summary) else ''
            return code, written, said, out.getvalue()

    def test_attempt_writes_resumed_for_the_release_step(self):
        with tempfile.TemporaryDirectory() as tmp:
            env = {'RELEASE_STAGING_ROOT': os.path.join(tmp, 'staging'), 'RELEASE_TREES': os.path.join(tmp, 'trees')}
            with mock.patch.dict(os.environ, env):
                code, written, _, _ = self.run_cli(['attempt', '--repo', 'o/r', '--version', VERSION], None)
                self.assertEqual((code, written['resumed']), (0, 'false'))
                code, _, _, out = self.run_cli(
                    ['attempt', '--repo', 'o/r', '--version', VERSION, '--resume'], None)
                self.assertEqual(code, 1)
                self.assertIn('nothing of', out)
                stage = pathlib.Path(env['RELEASE_STAGING_ROOT'], VERSION)
                stage.mkdir(parents=True)
                (stage / 'release.json').write_text('{}')
                code, written, _, _ = self.run_cli(
                    ['attempt', '--repo', 'o/r', '--version', VERSION, '--resume'], None)
                self.assertEqual((code, written['resumed']), (0, 'true'))
                code, _, _, out = self.run_cli(['attempt', '--repo', 'o/r', '--version', 'next'], None)
                self.assertEqual(code, 1)
                self.assertIn('::error::', out)

    def test_a_request_writes_the_version_for_the_release_job(self):
        run = fake_gh(TAGS, {'main': 't1', 'v1.0.260': 't0'})
        code, written, summary, out = self.run_cli(['plan', '--repo', 'o/r'], run)
        self.assertEqual(code, 0)
        self.assertEqual((written['action'], written['version'], written['resume'], written['mode'],
                          written['main_sha']), ('release', '1.0.261', 'false', 'request', 'sha-main'))
        self.assertIn('1.0.261', summary)
        self.assertIn('::notice::', out)

    def test_a_released_main_ends_green_with_nothing_to_do(self):
        run = fake_gh(TAGS, {'main': 't0', 'v1.0.260': 't0'})
        code, written, _, out = self.run_cli(['plan', '--repo', 'o/r'], run)
        self.assertEqual((code, written['action']), (0, 'noop'))
        self.assertIn('already released as v1.0.260', out)

    def test_a_refusal_fails_the_job(self):
        run = fake_gh(TAGS, {})
        code, written, _, out = self.run_cli(['plan', '--repo', 'o/r', '--version', '1.0.260'], run)
        self.assertEqual((code, written['action']), (1, 'refuse'))
        self.assertIn('::error::', out)


GH_STUB = r'''#!/bin/bash
# Tags v1.0.1 to v1.0.20; a commit is in every release from v1.0.$GH_FIRST on.
printf '%s\n' "$*" >> "$GH_LOG"
# The answer to the nth call of a kind: $1 holds the answers, separated by $2; the last one repeats.
nth() { printf '%s' "$1" | awk -v RS="$2" -v n="$(grep -c -e "$3" "$GH_LOG")" '{ last = $0 } NR == n { print; found = 1 } END { if (!found) print last }'; }
case "$1 $2" in
  "api --paginate") [ "${GH_TAGS:-}" != broken ] || { echo "HTTP 502" >&2; exit 1; }; for patch in $(seq 20 -1 1); do echo "refs/tags/v1.0.$patch"; done; echo refs/tags/v1.0.5-rc1 ;;
  "api repos/"*/commits/*)
    case "$*" in
      *tree.sha*) [ "${GH_TREES:-}" != broken ] || exit 1; if [ "${GH_TREES:-}" = same ]; then echo tree; else echo "tree of ${2##*/}"; fi ;;
      *) echo sha ;;
    esac ;;
  "api repos/"*...sha)
    # What the newest release lacks of the head a --wait request saw, as a number of files.
    [ "${GH_LEFT:-0}" != broken ] || exit 1
    nth "${GH_LEFT:-0}" , '\.\.\.sha' ;;
  "api repos/"*)
    version="${2#*compare/v}" version="${version%%...*}"
    if [ "${version##*.}" = "${GH_BROKEN:-}" ]; then echo "HTTP 502" >&2; exit 1; fi
    if [ "${version##*.}" -ge "$GH_FIRST" ]; then echo behind; else echo ahead; fi ;;
  "workflow run") ;;
  "run list")
    case "$*" in
      *"--status pending"*)
        # The waiting runs as "id title" lines, newest first, as the helper's --jq prints them;
        # one list per call, separated by |, and "none" for an empty one.
        [ "${GH_WAITING:-}" != broken ] || exit 1
        nth "${GH_WAITING:-}" '|' '--status pending' | grep -v '^none$' | grep . || true ;;
      *) label="$(sed -n 's/.*requested_by=//p' "$GH_LOG" | tail -1)"
         case "$*" in *"endswith(\"$label\")"*) echo 777 ;; esac ;;
    esac ;;
  "run view")
    case "$*" in
      *status,conclusion*) [ "${GH_RESULT:-}" != broken ] || exit 1; echo "${GH_RESULT:-completed failure}" ;;
      *) [ "${GH_STATE:-}" != broken ] || exit 1; echo "${GH_STATE:-pending 1 0}" ;;
    esac ;;
  "run watch") exit "$(nth "${GH_WATCH:-0}" , '^run watch')" ;;
  *) exit 1 ;;
esac
'''

# Waiting runs as gh lists them, newest first. Only 555 and 444 are requests this helper made.
WAITING = '\n'.join((
    '999 Release macOS 1.0.21 (resume) · x 101010-1',
    '888 Release macOS next (resume) · x 101010-2',
    '666 Release macOS next',
    '555 Release macOS next · thread b 101010-3',
    '444 Release macOS next · thread a 090909-4',
    '333 Release macOS next · typed by hand',
    '222 Release macOS 1.0.21',
))


class RequestHelper(unittest.TestCase):
    """request-release.sh, with gh replaced by a stub on PATH."""

    def run_helper(self, *args, first=7, broken='', now_utc='', **gh):
        with tempfile.TemporaryDirectory() as tmp:
            stub, log = pathlib.Path(tmp, 'gh'), pathlib.Path(tmp, 'log')
            stub.write_text(GH_STUB)
            stub.chmod(0o755)
            log.touch()
            env = dict(os.environ, PATH=f"{tmp}{os.pathsep}{os.environ['PATH']}", GH_LOG=str(log),
                       GH_FIRST=str(first), GH_BROKEN=broken, RELEASE_REPO='o/r',
                       REQUEST_POLL_SECONDS='0', REQUEST_RETRY_SECONDS='0', **({'REQUEST_NOW_UTC': now_utc} if now_utc else {}),
                       **{f'GH_{name.upper()}': value for name, value in gh.items()})
            done = subprocess.run(['bash', str(HERE / 'request-release.sh'), *args],
                                  capture_output=True, text=True, env=env, check=False)
            return done.returncode, done.stdout + done.stderr, log.read_text().splitlines()

    def test_released_names_the_first_release_that_holds_the_commit(self):
        for first in (1, 7, 20):
            code, said, calls = self.run_helper('--released', 'abc1234', first=first)
            self.assertEqual((code, said.strip()), (0, f'abc1234 is released in v1.0.{first}'))
            # A search, not a walk over every tag.
            self.assertLessEqual(sum('compare' in call for call in calls), 6)

    def test_released_exits_2_while_no_release_holds_it(self):
        code, said, _ = self.run_helper('--released', 'abc1234', first=99)
        self.assertEqual(code, 2)
        self.assertIn('not in a release yet (newest: v1.0.20)', said)
        self.assertEqual(self.run_helper('--released', 'main')[0], 1)

    def test_released_never_takes_a_failed_lookup_for_an_answer(self):
        # v1.0.20 is the first tag asked about, v1.0.10 the first inside the search.
        for broken in ('20', '10'):
            code, said, _ = self.run_helper('--released', 'abc1234', broken=broken)
            self.assertEqual(code, 1, said)
            self.assertIn(f'cannot compare abc1234 with v1.0.{broken}', said)

    def test_a_request_dispatches_without_a_version_and_finds_its_run(self):
        code, said, calls = self.run_helper('--scheduled', '--by', 'thread "x"; $(id) \\')
        self.assertEqual(code, 0, said)
        self.assertIn('run 777', said)
        dispatch = [call for call in calls if call.startswith('workflow run')]
        self.assertEqual(len(dispatch), 1)
        self.assertNotIn('version=', dispatch[0])
        self.assertRegex(dispatch[0], r'requested_by=thread x id  \d{6}-\d+$')

    def test_hotfix_is_a_plain_request_now(self):
        code, said, calls = self.run_helper('--hotfix', '123', '--by', 'x', '--urgent', 'update loop')
        self.assertEqual(code, 0, said)
        self.assertIn('--hotfix does nothing now', said)
        self.assertIn('Use --urgent', said)
        dispatch = [call for call in calls if call.startswith('workflow run')]
        self.assertEqual(len(dispatch), 1)
        self.assertIn('release-macos.yml', dispatch[0])
        self.assertNotIn('hotfix_pr', dispatch[0])

    def dispatched(self, calls):
        return sum(call.startswith('workflow run') for call in calls)

    def watched(self, calls):
        return [call.split()[2] for call in calls if call.startswith('run watch')]

    def test_a_request_joins_the_oldest_waiting_run_this_helper_made(self):
        code, said, calls = self.run_helper('--scheduled', '--by', 'x', waiting=WAITING)
        self.assertEqual(code, 0, said)
        self.assertIn('Joined run 444', said)
        self.assertEqual(self.dispatched(calls), 0)
        listing = next(call for call in calls if '--status pending' in call)
        self.assertIn('--branch main --event workflow_dispatch', listing)

    def test_a_run_made_by_hand_or_for_a_version_is_never_joined(self):
        # Their titles do not show stop_after, and a resume or a named version does not release main.
        by_hand = '\n'.join(line for line in WAITING.splitlines() if line[:3] not in ('555', '444'))
        code, said, calls = self.run_helper('--scheduled', waiting=by_hand)
        self.assertEqual(code, 0, said)
        self.assertIn('Requested a release of main: run 777', said)
        self.assertEqual(self.dispatched(calls), 1)

    def test_a_run_that_started_or_could_not_be_read_is_not_joined(self):
        # Listed as waiting, but it has jobs, left the wait, or is a rerun: it may hold an older plan.
        for gh in ({'state': 'in_progress 1 1'}, {'state': 'pending 1 1'}, {'state': 'in_progress 1 0'},
                   {'state': 'queued 1 0'}, {'state': 'pending 2 0'}, {'state': 'broken'}, {'waiting': 'broken'}):
            code, said, calls = self.run_helper('--scheduled', **{'waiting': WAITING, **gh})
            self.assertEqual(code, 0, said)
            self.assertIn('Requested a release of main: run 777', said, gh)
            self.assertEqual(self.dispatched(calls), 1, gh)

    def test_waiting_on_a_joined_run_ends_with_it_when_it_released_the_commit(self):
        code, said, calls = self.run_helper('--urgent', 'crash on start', '--wait', waiting=WAITING)
        self.assertEqual(code, 0, said)
        self.assertIn('Run 444 finished; sha is released, newest release v1.0.20', said)
        self.assertEqual((self.dispatched(calls), self.watched(calls)), (0, ['444']))

    def test_waiting_asks_again_when_a_run_left_the_commit_out(self):
        # The joined run finished without the commit and nothing waits now: a run of its own.
        code, said, calls = self.run_helper('--urgent', 'crash on start', '--wait', waiting=WAITING + '|none', left='3,0')
        self.assertEqual(code, 0, said)
        self.assertIn('Run 444 finished as v1.0.20 without sha; asking once more.', said)
        self.assertIn('Run 777 finished; sha is released', said)
        self.assertEqual((self.dispatched(calls), self.watched(calls)), (1, ['444', '777']))
        # Its own run finished an older release first: the same, and it may join the next one.
        code, said, calls = self.run_helper('--urgent', 'crash on start', '--wait', waiting='none|' + WAITING, left='3,0')
        self.assertEqual(code, 0, said)
        self.assertEqual((self.dispatched(calls), self.watched(calls)), (1, ['777', '444']))

    def test_waiting_gives_up_after_three_runs_without_the_commit(self):
        code, said, calls = self.run_helper('--urgent', 'crash on start', '--wait', left='3')
        self.assertEqual(code, 1)
        self.assertIn('sha is still not released after 3 runs', said)
        self.assertEqual((self.dispatched(calls), len(self.watched(calls))), (3, 3))

    def test_waiting_takes_a_release_with_the_same_tree_as_holding_the_commit(self):
        # A squashed release pull request: the tag is no ancestor of main, the content is equal.
        code, said, calls = self.run_helper('--urgent', 'crash on start', '--wait', left='2', trees='same')
        self.assertEqual(code, 0, said)
        self.assertEqual((self.dispatched(calls), len(self.watched(calls))), (1, 1))

    def test_waiting_reports_a_run_that_failed_or_a_check_github_did_not_answer(self):
        code, said, _ = self.run_helper('--urgent', 'crash on start', '--wait', waiting=WAITING, watch='1')
        self.assertEqual(code, 1)
        self.assertIn('run 444 did not succeed', said)
        code, said, _ = self.run_helper('--urgent', 'crash on start', '--wait', watch='1')
        self.assertEqual(code, 1)
        self.assertIn('run 777 did not succeed', said)
        for gh in ({'left': 'broken'}, {'left': '2', 'trees': 'broken'}):
            code, said, calls = self.run_helper('--urgent', 'crash on start', '--wait', **gh)
            self.assertEqual((code, self.dispatched(calls)), (1, 1), said)
            self.assertIn('could not be compared with v1.0.20; check with --released', said)
        code, said, calls = self.run_helper('--urgent', 'crash on start', '--wait', tags='broken')
        self.assertEqual((code, self.dispatched(calls)), (1, 1), said)
        self.assertIn('run 777 finished, but the v1.x.y tags of o/r could not be read', said)

    def test_a_watch_github_broke_off_is_not_a_failed_run(self):
        # The watch failed, the run goes on: watch again. It ended green meanwhile: done.
        for gh in ({'watch': '1,0', 'result': 'in_progress '}, {'watch': '1', 'result': 'completed success'},
                   {'watch': '1,1,0', 'result': 'broken'}):
            code, said, calls = self.run_helper('--urgent', 'crash on start', '--wait', **gh)
            self.assertEqual(code, 0, said)
            self.assertIn('Run 777 finished; sha is released', said)
            self.assertEqual((self.dispatched(calls), len(self.watched(calls))), (1, gh['watch'].count(',') + 1), gh)
        code, said, calls = self.run_helper('--urgent', 'crash on start', '--wait', watch='1', result='in_progress ')
        self.assertEqual((code, len(self.watched(calls))), (1, 20), said)
        self.assertIn('run 777 could not be watched and may still be running', said)

    def test_a_plain_request_dispatches_nothing_and_names_the_next_window(self):
        for args in ((), ('--by', 'thread a'), ('--hotfix', '12')):
            code, said, calls = self.run_helper(*args, now_utc='04:00')
            self.assertEqual((code, calls), (0, []), said)
            self.assertIn('No release was started', said)
            self.assertIn('Next window: 05:07 UTC today, in 1 h 7 min.', said)
            self.assertIn('Windows: 05:07 11:07 17:07 23:07 UTC', said)
            self.assertIn('--urgent "<reason>"', said)
        # A window that has just begun is not the next one, and the last one wraps to tomorrow.
        for now, window in (('05:07', '11:07 UTC today, in 6 h 0 min'), ('23:06', '23:07 UTC today, in 0 h 1 min'),
                            ('23:30', '05:07 UTC tomorrow, in 5 h 37 min'), ('08:09', '11:07 UTC today, in 2 h 58 min')):
            self.assertIn(f'Next window: {window}.', self.run_helper(now_utc=now)[1])

    def test_a_plain_request_for_a_branch_says_only_main_is_scheduled(self):
        code, said, calls = self.run_helper('--ref', 'feature')
        self.assertEqual((code, calls), (0, []), said)
        self.assertIn('only main is released on a schedule', said)
        self.assertNotIn('Next window', said)
        self.assertEqual(self.run_helper('--ref', 'feature', '--wait')[0], 2)

    def test_an_option_is_never_taken_as_another_option_s_value(self):
        # "--by --dry-run --urgent x" once read --dry-run as the name and released for real.
        for args in (('--by', '--dry-run', '--urgent', 'startup crash'), ('--hotfix', '--dry-run', '--urgent', 'x'),
                     ('--urgent', 'x', '--by', '--wait'), ('--ref', '--scheduled'), ('--released', '--dry-run'),
                     ('--scheduled', '--by', '--dry-run'), ('--scheduled', '--hotfix')):
            code, said, calls = self.run_helper(*args)
            self.assertEqual((code, calls), (1, []), (args, said))
            self.assertIn(' needs ', said)

    def test_the_schedule_asks_only_for_unreleased_work_and_keeps_a_refusal_s_reason(self):
        workflow = (HERE.parent.parent / '.github' / 'workflows' / 'release-daily.yml').read_text()
        step = workflow[workflow.index('Decide and request'):]
        # Caught up: it stops before the request. A dry run too.
        nothing, dry, ask = (step.index(text) for text in ('nothing to release', '(dry run): would request', 'request-release.sh --scheduled'))
        self.assertLess(nothing, dry)
        self.assertLess(dry, ask)
        self.assertIn("'.reason // empty'", step)
        self.assertIn('printf \'%s\\n\' "$planned"', step)

    def test_the_schedule_never_skips_a_window_for_a_running_release(self):
        workflow = (HERE.parent.parent / '.github' / 'workflows' / 'release-daily.yml').read_text()
        self.assertNotIn('gh run list', workflow)

    def test_waiting_without_urgent_says_not_released_yet(self):
        code, said, calls = self.run_helper('--wait', '--by', 'x', waiting=WAITING)
        self.assertEqual((code, calls), (2, []), said)
        self.assertIn('not released yet', said)

    def test_an_urgent_request_dispatches_with_its_reason_in_the_title(self):
        code, said, calls = self.run_helper('--by', 'thread a', '--urgent', 'update loop; $(id) on Windows')
        self.assertEqual(code, 0, said)
        self.assertIn('Requested a release of main: run 777', said)
        dispatch = [call for call in calls if call.startswith('workflow run')]
        self.assertEqual(len(dispatch), 1)
        self.assertRegex(dispatch[0], r'requested_by=thread a urgent: update loop id on Windows \d{6}-\d+$')
        # It joins a run that waits, like every request, and a run it made can be joined in turn.
        code, said, calls = self.run_helper('--urgent', 'x', waiting=WAITING)
        self.assertIn('Joined run 444', said)
        self.assertEqual(self.dispatched(calls), 0)
        urgent = '321 Release macOS next · thread a urgent: update loop 101010-9'
        self.assertIn('Joined run 321', self.run_helper('--scheduled', waiting=urgent)[1])

    def test_urgent_needs_a_reason(self):
        # An option where the reason belongs is a missing reason, never a dispatch.
        for args in (('--urgent',), ('--urgent', ''), ('--urgent', ' $;" '), ('--urgent', '--wait'),
                     ('--urgent', '--dry-run'), ('--by', 'x', '--urgent', '--scheduled'), ('--urgent', '-x')):
            code, said, calls = self.run_helper(*args)
            self.assertEqual((code, calls), (1, []), said)
            self.assertIn('--urgent needs a reason', said)

    def test_the_schedule_asks_as_scheduled(self):
        code, said, calls = self.run_helper('--scheduled')
        self.assertEqual(code, 0, said)
        dispatch = [call for call in calls if call.startswith('workflow run')]
        self.assertRegex(dispatch[0], r'requested_by=scheduled \d{6}-\d+$')

    def test_the_helper_and_the_workflow_name_the_same_windows(self):
        helper = (HERE / 'request-release.sh').read_text()
        workflow = (HERE.parent.parent / '.github' / 'workflows' / 'release-daily.yml').read_text()
        hours = re.search(r'^RELEASE_WINDOW_HOURS_UTC="([0-9 ]+)"$', helper, re.M).group(1).split()
        minute = re.search(r'^RELEASE_WINDOW_MINUTE=(\d+)$', helper, re.M).group(1)
        crons = re.findall(r'^\s*- cron: "([^"]+)"$', workflow, re.M)
        self.assertEqual(crons, [f"{minute} {','.join(hours)} * * *"])
        self.assertEqual(hours, sorted(hours, key=int))
        self.assertIn('request-release.sh --scheduled', workflow)
        # Every window is in the helper's own --help.
        said = self.run_helper('--help')[1]
        for hour in hours:
            self.assertIn(f'{int(hour):02d}:{int(minute):02d}', said)

    def test_help_prints_only_the_header(self):
        code, said, calls = self.run_helper('--help')
        self.assertEqual((code, calls), (0, []))
        self.assertIn('--released COMMIT', said)
        self.assertNotIn('set -euo', said)


if __name__ == '__main__':
    unittest.main()
