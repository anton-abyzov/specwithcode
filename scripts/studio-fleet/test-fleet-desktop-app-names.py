#!/usr/bin/env python3
"""A worker desktop-app update across the app's names: desktop_app_update_remote.sh runs for real against
test-fleet-desktop-app.py's fake worker Mac.

The old release's code makes every transition: the old app's own updater installs a Persi release at its own
path, SpecWithCode.app, where it runs the Persi executable until its first launch renames it. The worker script
therefore finds the app by name and bundle id among Persi.app and SpecWithCode.app, matches either executable,
puts the new app in under the name of the bundle in the release zip, and leaves no second copy with the id.

Run: cd scripts/studio-fleet && python3 -B test-fleet-desktop-app-names.py
"""
import importlib.util
import os
import pathlib
import threading
import time
import unittest

HERE = pathlib.Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location('desktop_app_tests_for_names', str(HERE / 'test-fleet-desktop-app.py'))
desktop_tests = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(desktop_tests)
REPO, OLD, NEW = desktop_tests.REPO, desktop_tests.OLD, desktop_tests.NEW
make_app, bundle_version = desktop_tests.make_app, desktop_tests.bundle_version
desktop_app_rollout = desktop_tests.desktop_app_rollout
PERSI_ZIP = 'Persi-%s-arm64.zip' % NEW


class Names(desktop_tests.Machine):
    def setUp(self):
        super().setUp()
        self.persi = self.apps / 'Persi.app'

    def serve_persi(self, version=NEW, **marks):
        return self.serve(version, folder='Persi.app', executable='Persi', **marks)

    def test_a_persi_release_replaces_a_running_specwithcode_app_as_persi(self):
        make_app(self.app, OLD)
        self.serve_persi()
        app = self.start()
        code, lines = self.run_script(ZIP_NAME=PERSI_ZIP)
        self.assertEqual(code, 0, lines)
        self.assertEqual(self.result(lines), {'before': OLD, 'after': NEW, 'how': 'swapped', 'relaunched': 'yes'})
        self.assertIsNotNone(app.poll())
        self.assertEqual(self.log('curl'), ['https://github.com/%s/releases/download/v%s/%s' % (REPO, NEW, PERSI_ZIP)])
        self.assertEqual(bundle_version(self.persi), NEW)
        self.assertFalse(self.app.exists())
        self.assertEqual(self.trash(), [OLD])
        self.assertEqual(sorted(path.name for path in self.apps.iterdir()), ['Persi.app'])
        self.assertEqual(self.log('open'), [str(self.persi)])

    def test_an_old_bundle_running_the_new_executable_is_quit_and_found(self):
        """Updated by its own updater and not opened since: SpecWithCode.app holds the Persi executable."""
        make_app(self.app, OLD, executable='Persi')
        self.serve_persi()
        app = self.start('Persi', self.app / 'Contents' / 'MacOS' / 'Persi')
        code, lines = self.run_script(ZIP_NAME=PERSI_ZIP)
        self.assertEqual(code, 0, lines)
        self.assertIn('quitting the app (TERM to pid %d)' % app.pid, lines)
        self.assertEqual(self.result(lines)['how'], 'swapped')
        self.assertEqual(sorted(path.name for path in self.apps.iterdir()), ['Persi.app'])

    def test_an_old_bundle_already_on_the_release_is_kept_as_it_is(self):
        make_app(self.app, NEW, executable='Persi')
        self.serve_persi()
        code, lines = self.run_script(ZIP_NAME=PERSI_ZIP)
        self.assertEqual(code, 0, lines)
        self.assertEqual(self.result(lines), {'before': NEW, 'after': NEW, 'how': 'already-current', 'relaunched': 'no'})
        self.assertEqual(self.log('curl'), [])
        self.assertEqual(bundle_version(self.app), NEW)

    def test_what_the_old_updater_installed_under_the_old_name_takes_the_new_name(self):
        make_app(self.app, OLD)
        staged = make_app(self.fake / 'staged' / 'SpecWithCode.app', NEW, executable='Persi')
        self.serve_persi()
        thread = self.shipit_on_quit(self.start(), staged)
        code, lines = self.run_script(ZIP_NAME=PERSI_ZIP, SWC_SHIPIT_GRACE='3')
        thread.join(10)
        self.assertEqual(code, 0, lines)
        self.assertEqual(self.result(lines), {'before': OLD, 'after': NEW, 'how': 'updater-on-quit', 'relaunched': 'yes'})
        self.assertIn('renamed %s to %s, the name of %s\'s bundle' % (self.app, self.persi, NEW), lines)
        self.assertEqual(sorted(path.name for path in self.apps.iterdir()), ['Persi.app'])
        self.assertEqual(self.log('open'), [str(self.persi)])

    def test_an_app_its_updater_reopened_that_renamed_itself_counts_as_installed_by_the_updater(self):
        """ShipIt installs the Persi build at SpecWithCode.app and opens it; the new app renames itself to Persi.app
        as it starts, before this run looks again."""
        make_app(self.app, OLD)
        staged = make_app(self.fake / 'staged' / 'SpecWithCode.app', NEW, executable='Persi')
        self.serve_persi()
        app = self.start()
        shipit_path = self.app / 'Contents/Frameworks/Squirrel.framework/Resources/ShipIt'
        relaunched = []

        def shipit():
            app.wait()
            runner = self.start('ShipIt', shipit_path)
            time.sleep(0.5)
            os.rename(str(self.app), str(self.fake / 'shipit-previous.app'))
            os.rename(str(staged), str(self.app))
            os.rename(str(self.app), str(self.persi))  # The new app's first-launch rename.
            relaunched.append(self.start('Persi', self.persi / 'Contents' / 'MacOS' / 'Persi'))
            runner.kill()

        thread = threading.Thread(target=shipit, daemon=True)
        thread.start()
        code, lines = self.run_script(ZIP_NAME=PERSI_ZIP, SWC_SHIPIT_GRACE='3')
        thread.join(10)
        self.assertEqual(code, 0, lines)
        self.assertEqual(self.result(lines)['how'], 'updater-on-quit')
        self.assertEqual(self.result(lines)['after'], NEW)
        self.assertEqual(sorted(path.name for path in self.apps.iterdir()), ['Persi.app'])
        self.assertIsNone(relaunched[0].poll())  # Left running, never quit again.

    def test_a_second_copy_with_the_bundle_id_goes_and_the_nightly_and_other_apps_stay(self):
        make_app(self.persi, OLD, executable='Persi')
        make_app(self.app, OLD)
        make_app(self.apps / 'SpecWithCode (Nightly).app', OLD, executable='SpecWithCode (Nightly)')
        make_app(self.apps / 'Other.app', OLD, bundle_id='com.example.other')
        self.serve_persi()
        code, lines = self.run_script(ZIP_NAME=PERSI_ZIP)
        self.assertEqual(code, 0, lines)
        self.assertEqual(self.result(lines)['how'], 'swapped')
        self.assertEqual(bundle_version(self.persi), NEW)
        self.assertEqual(self.trash(), [OLD, OLD])  # The previous Persi.app and the SpecWithCode.app beside it.
        self.assertEqual(sorted(path.name for path in self.apps.iterdir()),
                         ['Other.app', 'Persi.app', 'SpecWithCode (Nightly).app'])

    def test_a_release_before_the_rename_still_goes_in_under_its_own_name(self):
        make_app(self.app, OLD)
        self.serve()
        code, lines = self.run_script(ZIP_NAME='SpecWithCode-%s-arm64.zip' % NEW)
        self.assertEqual(code, 0, lines)
        self.assertEqual(bundle_version(self.app), NEW)
        self.assertFalse(self.persi.exists())

    def test_a_run_cut_short_under_the_old_name_is_repaired_beside_the_new_one(self):
        make_app(self.persi, NEW, executable='Persi')
        make_app(self.apps / 'SpecWithCode.app.release-old', OLD)
        (self.apps / ('.SpecWithCode.app-%s-unpack' % NEW)).mkdir()
        self.serve_persi()
        code, lines = self.run_script(ZIP_NAME=PERSI_ZIP)
        self.assertEqual(code, 0, lines)
        self.assertEqual(self.result(lines)['how'], 'already-current')
        self.assertEqual(self.trash(), [OLD])
        self.assertEqual(sorted(path.name for path in self.apps.iterdir()), ['Persi.app'])

    def test_a_zip_name_for_another_version_or_product_is_refused(self):
        make_app(self.app, OLD)
        self.serve_persi()
        for name in ('Persi-1.0.1-arm64.zip', 'Other-%s-arm64.zip' % NEW, '../%s' % PERSI_ZIP):
            with self.subTest(name=name):
                code, lines = self.run_script(ZIP_NAME=name)
                self.assertEqual(code, 2, lines)
                self.assertIn('ZIP_NAME must be', self.failure(code, lines))
        self.assertEqual(bundle_version(self.app), OLD)

    def test_the_rollout_passes_the_name_the_sums_list(self):
        make_app(self.app, OLD)
        self.serve_persi()
        said = []
        sums = ('%s  %s\n%s  SpecWithCode-%s-arm64.zip\n' % (self.served, PERSI_ZIP, '1' * 64, NEW)).encode()
        desktop = desktop_app_rollout.DesktopApps(
            NEW, {'m1': ['/bin/bash', '-s']}, repo=REPO, env=self.env(),
            sums=lambda: desktop_app_rollout.expected_zip(NEW, REPO, self.root / 'none', lambda url: sums))
        result = desktop('m1', said.append)
        self.assertEqual(result, {'result': 'swapped', 'before': OLD, 'after': NEW, 'relaunched': 'no'})
        self.assertIn('desktop apps: %s %s from https://github.com/%s/releases/download/v%s/SHA256SUMS'
                      % (PERSI_ZIP, self.served[:12], REPO, NEW), said)
        self.assertEqual(bundle_version(self.persi), NEW)


if __name__ == '__main__':
    unittest.main()
