#!/usr/bin/env python3
"""release_unstick.py: only a lock that names the given dead pid is removed."""
import os
import pathlib
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import release_unstick  # noqa: E402

VERSION = '1.9.9'


def dead_pid():
    child = subprocess.Popen([sys.executable, '-c', 'pass'])
    child.wait()
    return child.pid


class Unstick(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = pathlib.Path(folder.name)
        self.stage = self.root / VERSION
        self.stage.mkdir()
        (self.stage / 'release.json').write_text('{}\n')

    def lock(self, pid):
        (self.stage / 'lock').mkdir()
        (self.stage / 'lock' / 'pid').write_text('%s\n' % pid)

    def run_it(self, pid, **options):
        return release_unstick.unstick(self.root, VERSION, pid, **{'processes': [], **options})

    def refused(self, pid, **options):
        with self.assertRaises(release_unstick.Refused) as caught:
            release_unstick.unstick(self.root, VERSION, pid, **{'processes': [], **options})
        return str(caught.exception)

    def test_a_dead_holder_named_by_the_caller_is_removed(self):
        pid = dead_pid()
        self.lock(pid)
        self.assertEqual(self.run_it(pid), {'version': VERSION, 'lock': 'removed'})
        self.assertEqual(sorted(path.name for path in self.stage.iterdir()), ['release.json'])

    def test_no_lock_is_not_an_error(self):
        self.assertEqual(self.run_it(dead_pid())['lock'], 'none')

    def test_another_holder_stays(self):
        pid = dead_pid()
        self.lock(pid + 1)
        self.assertIn('names pid', self.refused(pid))
        self.assertTrue((self.stage / 'lock' / 'pid').is_file())

    def test_a_living_holder_stays(self):
        self.lock(os.getpid())
        self.assertIn('still running', self.refused(os.getpid()))
        self.assertTrue((self.stage / 'lock' / 'pid').is_file())

    def test_a_running_release_for_the_version_keeps_the_lock(self):
        pid = dead_pid()
        self.lock(pid)
        running = ['/bin/bash scripts/release/release.sh %s --ci --resume' % VERSION]
        self.assertIn('is running', self.refused(pid, processes=running))
        other = ['/bin/bash scripts/release/release.sh 1.9.10 --ci', 'vim release.sh']
        self.assertEqual(self.run_it(pid, processes=other)['lock'], 'removed')

    def test_a_lock_without_a_record_stays(self):
        (self.stage / 'lock').mkdir()
        self.assertIn('no readable pid', self.refused(dead_pid()))

    def test_only_a_staging_folder_release_sh_made(self):
        (self.stage / 'release.json').unlink()
        self.assertIn('no release.sh staging folder', self.refused(dead_pid()))
        for version in ('../x', '1.9', '2.0.0', '1.9.9/..', ''):
            with self.assertRaises(release_unstick.Refused):
                release_unstick.unstick(self.root, version, dead_pid(), processes=[])

    def test_the_command_prints_a_refusal_and_exits_1(self):
        self.lock(os.getpid())
        done = subprocess.run([sys.executable, '-B', str(pathlib.Path(__file__).with_name('release_unstick.py')),
                               '--version', VERSION, '--pid', str(os.getpid()), '--staging-root', str(self.root)],
                              capture_output=True, text=True)
        self.assertEqual(done.returncode, 1)
        self.assertIn('"refused"', done.stdout)


if __name__ == '__main__':
    unittest.main()
