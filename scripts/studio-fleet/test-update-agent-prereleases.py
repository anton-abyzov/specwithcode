#!/usr/bin/env python3
""""Include pre-releases" in the macOS service agent (increment 1730, AC-05, AC-09, AC-11, AC-13).

The agent reads includePrereleases from the service's own userdata/settings.json on every pass.
Off: only a promoted build is taken, as before. On: an unpromoted build is taken after the same
plan, SHA256SUMS and helper checks, unless the release train holds it. Nothing ever goes below the
installed version, and a request bound to an exact version still installs it. The rule matches
packages/shared/src/releasePromotion.cases.json. Temporary homes and the loopback fixture only.

Run: python3 -B scripts/studio-fleet/test-update-agent-prereleases.py
"""
import datetime
import importlib.util
import json
import os
import pathlib
import sys
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

_spec = importlib.util.spec_from_file_location('agent_tests_for_prereleases', str(HERE / 'test-update-agent.py'))
fixture = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(fixture)
update_agent = fixture.update_agent
recovery = update_agent.recovery

CASES = HERE.parent.parent / 'packages' / 'shared' / 'src' / 'releasePromotion.cases.json'
HOLD = '<!-- release-train: hold: Windows files failed to attach -->\n**Held:** Windows files failed to attach\n\n'


class PrereleaseCase(fixture.AgentCase):
    def setUp(self):
        fixture.AgentCase.setUp(self)
        self.write_installation('1.2.4', fixture.OLD_COMMIT)

    def setting(self, value):
        """Writes this machine's server settings the way the service does (defaults left out)."""
        userdata = self.own / 'userdata'
        userdata.mkdir(mode=0o700, exist_ok=True)
        settings = {'enableAssistantStreaming': True}
        if value is not None:
            settings['includePrereleases'] = value
        (userdata / 'settings.json').write_text(json.dumps(settings))

    def release(self, version, prerelease, held=False, **values):
        added = self.fake.add_release(version=version, prerelease=prerelease, **values)
        if held:
            added['release']['body'] = HOLD + added['release']['body']
        return added['release']

    def recheck(self):
        self.config(checkRequestedAt=update_agent.iso(update_agent.utcnow()))

    def api_calls(self):
        return len([request for request in self.fake.requests if request[0] == 'api'])


class Selection(PrereleaseCase):
    def test_off_by_default_an_unpromoted_build_is_passed_by(self):
        self.release('1.2.5', prerelease=True)
        self.config()
        self.assertEqual(self.run_agent(), 0, self.log)
        state = self.state()
        self.assertIsNone(state['availableVersion'])
        self.assertEqual(state['status'], 'up-to-date')
        self.assertEqual(self.fake.blob_requests(), [])
        self.assertEqual(self.apply_calls(), [])

    def test_off_in_settings_takes_only_the_promoted_build(self):
        self.setting(False)
        self.release('1.2.5', prerelease=False)
        self.release('1.2.6', prerelease=True)
        self.config(downloadInBackground=False)
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertEqual(self.state()['availableVersion'], '1.2.5')

    def test_on_installs_an_unpromoted_build_after_full_verification(self):
        self.setting(True)
        self.release('1.2.5', prerelease=False)
        added = self.fake.add_release(version='1.2.6', prerelease=True)
        self.control(newVersion='1.2.6')
        # "Install now" without a bound version (installRequest None): the setting alone admits 1.2.6.
        self.config(installAutomatically=False, installRequestedAt=update_agent.iso(update_agent.utcnow()))
        self.assertEqual(self.run_agent(), 0, self.log)
        state = self.state()
        self.assertEqual(state['status'], 'installed', self.log)
        self.assertEqual(state['installedVersion'], '1.2.6')
        (call,) = self.apply_calls()
        self.assertIn(added['runtimeSha'], call['argv'])  # update.py is handed the plan's runtime digest.

    def test_on_still_rejects_an_unpromoted_build_that_fails_its_checksum(self):
        self.setting(True)
        self.release('1.2.6', prerelease=True, corrupt_runtime=True)
        self.config()
        self.run_agent()
        state = self.state()
        self.assertEqual(state['installedVersion'], '1.2.4')
        self.assertEqual(state['status'], 'error')
        self.assertEqual(self.apply_calls(), [])

    def test_on_skips_a_held_build_and_takes_the_next_eligible_one(self):
        self.setting(True)
        self.release('1.2.5', prerelease=True)
        self.release('1.2.6', prerelease=True, held=True)
        self.config(downloadInBackground=False)
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertEqual(self.state()['availableVersion'], '1.2.5')

    def test_the_highest_eligible_version_wins_over_a_stranded_prerelease(self):
        self.setting(True)
        self.release('1.2.5', prerelease=True)
        self.release('1.2.7', prerelease=False)
        self.config(downloadInBackground=False)
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertEqual(self.state()['availableVersion'], '1.2.7')

    def test_a_request_bound_to_a_held_unpromoted_version_installs_it_with_the_setting_off(self):
        self.release('1.2.6', prerelease=True, held=True)
        self.control(newVersion='1.2.6')
        at = update_agent.iso(update_agent.utcnow())
        self.config(installAutomatically=False, installRequestedAt=at, installRequest={'at': at, 'version': '1.2.6'})
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertEqual(self.state()['installedVersion'], '1.2.6', self.log)
        self.assertEqual(len(self.apply_calls()), 1)

    def test_reads_the_settings_file_exactly_as_the_service_writes_it(self):
        # Byte for byte what ServerSettingsService saves (apps/server/src/serverSettings.test.ts,
        # "writes Include pre-releases in the shape the updaters read"): pretty-printed, a top-level
        # boolean among other keys, and the key left out once it is back at its default, off.
        written_on = (
            '{\n'
            '  "storageCleanup": {\n'
            '    "worktreeOnMerge": true\n'
            '  },\n'
            '  "responseStreamingMode": "turn",\n'
            '  "includePrereleases": true,\n'
            '  "threadModelModeMigrated": true,\n'
            '  "projectSettingsSimplified": true,\n'
            '  "providers": {\n'
            '    "cursor": {\n'
            '      "enabled": false\n'
            '    },\n'
            '    "grok": {\n'
            '      "enabled": false\n'
            '    },\n'
            '    "pi": {\n'
            '      "enabled": false\n'
            '    },\n'
            '    "opencode": {\n'
            '      "enabled": false\n'
            '    }\n'
            '  }\n'
            '}\n'
        )
        written_off = written_on.replace('  "includePrereleases": true,\n', '')
        self.assertNotIn('includePrereleases', written_off)
        userdata = self.own / 'userdata'
        userdata.mkdir(mode=0o700, exist_ok=True)
        path = userdata / 'settings.json'
        self.release('1.2.6', prerelease=True)
        path.write_text(written_on)
        self.config(downloadInBackground=False)
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertEqual(self.state()['availableVersion'], '1.2.6', self.log)
        path.write_text(written_off)
        self.recheck()
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertIsNone(self.state()['availableVersion'], self.log)

    def test_an_unreadable_or_garbage_settings_file_is_off(self):
        self.release('1.2.6', prerelease=True)
        userdata = self.own / 'userdata'
        userdata.mkdir(mode=0o700)
        path = userdata / 'settings.json'
        outside = self.home / 'elsewhere.json'
        outside.write_text('{"includePrereleases": true}')
        for label, write in (
                ('broken JSON', lambda: path.write_text('{"includePrereleases": true')),
                ('a string', lambda: path.write_text('{"includePrereleases": "true"}')),
                ('a number', lambda: path.write_text('{"includePrereleases": 1}')),
                ('an array', lambda: path.write_text('[true]')),
                ('a link', lambda: os.symlink(str(outside), str(path))),
                ('a folder', lambda: path.mkdir())):
            with self.subTest(label):
                write()
                self.recheck()
                self.assertEqual(self.run_agent(), 0, self.log)
                self.assertIsNone(self.state()['availableVersion'])
                self.assertEqual(self.fake.blob_requests(), [])
                if path.is_dir() and not path.is_symlink():
                    path.rmdir()
                else:
                    path.unlink()


class CachedBuild(PrereleaseCase):
    def stage(self):
        """Downloads 1.2.6, unpromoted, with the setting on and installs left to a person."""
        self.setting(True)
        release = self.release('1.2.6', prerelease=True)
        self.config(installAutomatically=False)
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertEqual(self.state()['downloadedVersion'], '1.2.6')
        return release

    def test_a_cached_prerelease_is_reused_while_the_setting_stays_on(self):
        self.stage()
        before = self.api_calls()
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertEqual(self.api_calls(), before)
        self.assertEqual(self.state()['downloadedVersion'], '1.2.6')

    def test_turning_it_off_refuses_the_cached_prerelease(self):
        self.stage()
        self.setting(False)
        self.config(installAutomatically=True)
        before = self.api_calls()
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertGreater(self.api_calls(), before)  # The agent asked GitHub again.
        state = self.state()
        self.assertIsNone(state['availableVersion'])
        self.assertIsNone(state['downloadedVersion'])
        self.assertEqual(state['installedVersion'], '1.2.4')
        self.assertEqual(self.apply_calls(), [])

    def hold_on_github_only(self, **values):
        """Holds the cached 1.2.6 on GitHub only (release.json still says it was not held), then runs."""
        release = self.stage()
        self.control(newVersion='1.2.6')
        release['body'] = HOLD + release['body']
        self.config(**values)
        self.assertEqual(self.run_agent(), 0, self.log)
        state = self.state()
        self.assertIsNone(state['availableVersion'], self.log)
        self.assertEqual(state['installedVersion'], '1.2.4')
        self.assertEqual(self.apply_calls(), [])

    def test_install_now_refuses_a_build_held_after_it_was_cached(self):
        self.hold_on_github_only(installRequestedAt=update_agent.iso(update_agent.utcnow()))

    def test_automatic_install_refuses_a_build_held_after_it_was_cached(self):
        self.hold_on_github_only(installAutomatically=True)

    def test_an_unheld_cached_build_still_installs_after_the_new_look(self):
        self.stage()
        self.control(newVersion='1.2.6')
        before = self.api_calls()
        self.config(installRequestedAt=update_agent.iso(update_agent.utcnow()))
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertGreater(self.api_calls(), before)  # It asked GitHub whether 1.2.6 is held now.
        self.assertEqual(self.state()['installedVersion'], '1.2.6', self.log)
        self.assertEqual(len(self.apply_calls()), 1)

    def test_a_cached_prerelease_without_the_held_key_is_checked_again(self):
        self.stage()
        record = self.updates / 'downloads' / '1.2.6' / 'release.json'
        meta = json.loads(record.read_text())
        del meta['held']  # As an agent before this setting wrote it.
        record.write_text(json.dumps(meta))
        before = self.api_calls()
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertGreater(self.api_calls(), before)
        self.assertIs(json.loads(record.read_text())['held'], False)


class NeverDowngrade(PrereleaseCase):
    def test_an_installed_prerelease_stays_until_a_higher_promoted_release(self):
        self.write_installation('1.2.6', fixture.OLD_COMMIT)
        self.setting(False)
        self.release('1.2.5', prerelease=False)
        self.release('1.2.6', prerelease=True)
        self.release('1.2.7', prerelease=True)
        self.config(downloadInBackground=False)
        self.assertEqual(self.run_agent(), 0, self.log)
        state = self.state()
        self.assertIsNone(state['availableVersion'])
        self.assertEqual(state['installedVersion'], '1.2.6')
        self.assertEqual(self.fake.blob_requests(), [])
        self.release('1.2.8', prerelease=False)
        self.config(downloadInBackground=False, checkRequestedAt=update_agent.iso(update_agent.utcnow()))
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertEqual(self.state()['availableVersion'], '1.2.8')


class Discovery(PrereleaseCase):
    """The managed remote status check (managed_updates.execute 'check')."""

    def discover(self, releases):
        checker = update_agent.Agent(self.home, 'm4', False, lambda _: None)
        checker.inst = {'version': '1.2.4'}
        with mock.patch.object(checker, 'fetch_bytes', return_value=json.dumps(releases).encode()):
            return checker.discover_version()

    def test_discovery_honors_the_setting_and_the_hold(self):
        promoted = {'tag_name': 'v1.2.5', 'prerelease': False}
        fresh = {'tag_name': 'v1.2.6', 'prerelease': True, 'body': 'notes'}
        held = {'tag_name': 'v1.2.6', 'prerelease': True, 'body': HOLD + 'notes'}
        self.assertEqual(self.discover([promoted, fresh]), ('available', '1.2.5'))
        self.assertEqual(self.discover([fresh]), ('up-to-date', None))
        self.setting(True)
        self.assertEqual(self.discover([promoted, fresh]), ('available', '1.2.6'))
        self.assertEqual(self.discover([promoted, held]), ('available', '1.2.5'))
        self.setting('yes')
        self.assertEqual(self.discover([promoted, fresh]), ('available', '1.2.5'))


class SharedRuleParity(unittest.TestCase):
    """The agent's rule gives the shared module's answer for every case the agent can see.

    may_take receives versions and flags after check() and discover_version have already dropped
    drafts, so a draft case is checked through that filter: it is never taken either way."""

    def test_cases_match_release_promotion(self):
        cases = [case for case in json.loads(CASES.read_text()) if case.get('agent')]
        self.assertGreater(len(cases), 0)
        agent = type('Agent', (), {'serving': None, '__module__': update_agent.__name__})()
        for case in cases:
            for include, expected in ((False, case['stable']), (True, case['optedIn'])):
                with self.subTest(case['name'], include=include):
                    self.assertIsNotNone(update_agent.version_tuple(case['version']))
                    body = (HOLD if case['held'] else '') + 'notes'
                    self.assertEqual(recovery.held(body), case['held'])
                    taken = not case['draft'] and recovery.may_take(
                        agent, case['version'], case['prerelease'], recovery.held(body), include)
                    self.assertEqual(taken, expected)


if __name__ == '__main__':
    unittest.main()
