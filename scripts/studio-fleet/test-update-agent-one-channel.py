#!/usr/bin/env python3
"""One release channel: the agent never installs an older build, whatever channel its config names.

A machine that ran the retired Insiders track can hold a build newer than GitHub's Latest release.
It stays on that build until Latest passes it. Temporary homes and the loopback fixture only."""
import importlib.util
import json
import pathlib
import sys
import unittest

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

_spec = importlib.util.spec_from_file_location('agent_tests_for_one_channel', str(HERE / 'test-update-agent.py'))
fixture = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(fixture)


class NeverDowngrade(fixture.AgentCase):
    def installed_newer_than_latest(self, channel, unpromoted=()):
        """Installed 1.1.5; Latest is 1.1.3. Nothing is offered, downloaded or installed."""
        self.write_installation('1.1.5', fixture.OLD_COMMIT)
        self.fake.add_release(version='1.1.3', prerelease=False)
        self.fake.add_release(version='1.1.5', prerelease=True)
        for version in unpromoted:
            self.fake.add_release(version=version, prerelease=True)
        self.config(channel=channel)
        self.assertEqual(self.run_agent(), 0, self.log)
        state = self.state()
        self.assertIsNone(state['availableVersion'])
        self.assertIsNone(state['downloadedVersion'])
        self.assertEqual(self.apply_calls(), [])
        self.assertEqual(self.fake.blob_requests(), [])

    def test_never_downgrades_when_installed_is_newer_than_latest_on_stable(self):
        self.installed_newer_than_latest('stable')

    def test_never_downgrades_when_installed_is_newer_than_latest_after_insiders(self):
        self.installed_newer_than_latest('preview')

    def test_a_saved_preview_channel_no_longer_takes_an_unpromoted_build(self):
        self.installed_newer_than_latest('preview', unpromoted=('1.1.6',))

    def test_updates_again_once_latest_passes_the_installed_build(self):
        self.write_installation('1.1.5', fixture.OLD_COMMIT)
        self.fake.add_release(version='1.1.6', prerelease=False)
        self.config(channel='preview', downloadInBackground=False)
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertEqual(self.state()['availableVersion'], '1.1.6')


class CachedBuild(fixture.AgentCase):
    """A build staged while it was unpromoted (or by the Insiders track, whose records carry no
    prerelease key) is never installed from the cache: the agent checks the feed again first."""

    def stage(self):
        self.write_installation('1.1.5', fixture.OLD_COMMIT)
        added = self.fake.add_release(version='1.1.6', prerelease=False)
        self.config(channel='stable', downloadInBackground=True, installAutomatically=False)
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertEqual(self.state()['downloadedVersion'], '1.1.6')
        return added['release']

    def test_a_legacy_cached_build_that_is_unpromoted_now_is_not_installed(self):
        release = self.stage()
        record = self.updates / 'downloads' / '1.1.6' / 'release.json'
        meta = json.loads(record.read_text())
        del meta['prerelease']  # As the Insiders track wrote it.
        record.write_text(json.dumps(meta))
        release['prerelease'] = True
        self.config(channel='stable', downloadInBackground=True, installAutomatically=True)
        api_before = len([r for r in self.fake.requests if r[0] == 'api'])
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertEqual(self.apply_calls(), [])
        self.assertGreater(len([r for r in self.fake.requests if r[0] == 'api']), api_before)
        self.assertIsNone(self.state()['availableVersion'])

    def test_a_cached_build_found_after_promotion_is_reused(self):
        self.stage()
        record = self.updates / 'downloads' / '1.1.6' / 'release.json'
        self.assertIs(json.loads(record.read_text())['prerelease'], False)
        api_before = len([r for r in self.fake.requests if r[0] == 'api'])
        self.assertEqual(self.run_agent(), 0, self.log)
        self.assertEqual(len([r for r in self.fake.requests if r[0] == 'api']), api_before)
        self.assertEqual(self.state()['downloadedVersion'], '1.1.6')


if __name__ == '__main__':
    unittest.main()
