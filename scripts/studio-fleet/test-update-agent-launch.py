#!/usr/bin/env python3
"""Launch agent installation and repair in temporary homes with a fake launchctl."""
import fcntl
import importlib.util
import json
import os
import pathlib
import plistlib
import re
import subprocess
import sys
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import update_agent  # noqa: E402

_spec = importlib.util.spec_from_file_location('agent_tests_for_launch', str(HERE / 'test-update-agent.py'))
agent_tests = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(agent_tests)
AgentCase = agent_tests.AgentCase


class LaunchAgent(AgentCase):
    def test_install_is_idempotent_and_uninstall_removes_plist(self):
        calls = []
        loaded = {'value': False}

        def fake_launchctl(args, output=None):
            calls.append(list(args))
            if args[0] == 'print':
                return 0 if loaded['value'] else 113
            if args[0] == 'bootstrap':
                loaded['value'] = True
            if args[0] == 'bootout':
                loaded['value'] = False
            return 0

        with mock.patch.object(update_agent, 'launchctl', fake_launchctl), \
                mock.patch.object(update_agent, 'current_uid', return_value=501):
            self.assertEqual(self.run_agent('--install-launch-agent'), 0)
            label = 'com.specweave.studio.m4.updater'
            self.assertIn('"result": "installed"', self.log)
            plist_path = self.home / 'Library' / 'LaunchAgents' / (label + '.plist')
            content = plistlib.loads(plist_path.read_bytes())
            script = self.home / '.specwithcode/install/updater/update_agent.py'
            self.assertEqual(content['ProgramArguments'], ['/usr/bin/python3', str(script), '--identity', 'm4'])
            self.assertEqual(content['StartInterval'], 600)
            self.assertTrue(content['RunAtLoad'] and content['LowPriorityIO'])
            self.assertEqual(content['ProcessType'], 'Standard')
            self.assertEqual(content['StandardOutPath'], str(self.updates / 'agent.log'))
            self.assertEqual(content['WorkingDirectory'], str(self.updates))
            self.assertEqual(script.read_bytes(), (HERE / 'update_agent.py').read_bytes())
            self.assertEqual(script.with_name('update_request.py').read_bytes(), (HERE / 'update_request.py').read_bytes())
            self.assertEqual(oct(script.parent.stat().st_mode & 0o777), '0o700')
            self.assertIn(['bootstrap', 'gui/501', str(plist_path)], calls)
            self.log = ''
            self.assertEqual(self.run_agent('--install-launch-agent'), 0)
            self.assertIn('"result": "unchanged"', self.log)
            self.assertEqual(len([c for c in calls if c[0] == 'bootstrap']), 1)
            self.assertEqual(self.run_agent('--uninstall-launch-agent'), 0)
            self.assertFalse(plist_path.exists())
            self.assertIn(['bootout', 'gui/501/' + label], calls)

    def launchd(self, calls, disabled=False, loaded=False, fail=None):
        """A launchd stub: `fail` maps a verb to (exit status, stderr)."""
        job = {'loaded': loaded, 'disabled': disabled}
        label = 'com.specweave.studio.m4.updater'

        def launchctl(args, output=None):
            calls.append(list(args))
            stdout, stderr, code = '', '', 0
            if args[0] in (fail or {}):
                code, stderr = fail[args[0]]
            elif args[0] == 'print':
                code = 0 if job['loaded'] else 113
            elif args[0] == 'print-disabled':
                stdout = '{\n\t"%s" => %s\n}\n' % (label, 'disabled' if job['disabled'] else 'enabled')
            elif args[0] == 'enable':
                job['disabled'] = False
            elif args[0] == 'bootstrap':
                code, stderr = (5, 'Bootstrap failed: 5: Input/output error') if job['disabled'] else (0, '')
                job['loaded'] = code == 0
            elif args[0] == 'bootout':
                job['loaded'] = False
            if output is not None:
                output.extend((stdout, stderr))
            return code
        return mock.patch.object(update_agent, 'launchctl', launchctl), job

    def test_a_disabled_label_is_never_booted_out_and_reports_disabled(self):
        # Another tool ran `launchctl disable`: booting the job out would lose it for good.
        calls = []
        patch, job = self.launchd(calls, disabled=True, loaded=False)
        plist = self.home / 'Library/LaunchAgents/com.specweave.studio.m4.updater.plist'
        with patch, mock.patch.object(update_agent, 'current_uid', return_value=501):
            self.assertEqual(self.run_agent('--install-launch-agent'), 3)
        self.assertEqual(json.loads(self.log.strip().splitlines()[-1]),
                         {'result': 'disabled', 'label': 'com.specweave.studio.m4.updater',
                          'message': 'Update agent is turned off in launchd'})
        self.assertEqual([call[0] for call in calls], ['print-disabled'])  # No bootout, no bootstrap.
        self.assertTrue(job['disabled'])  # Never re-enabled on its own.
        self.assertTrue(plist.is_file())  # Current, for a later Repair to load.

    def test_a_failed_bootstrap_reports_launchctl_reason(self):
        calls = []
        patch, _ = self.launchd(calls, fail={'bootstrap': (5, 'Bootstrap failed: 5: Input/output error')})
        with patch, mock.patch.object(update_agent, 'current_uid', return_value=501):
            self.assertEqual(self.run_agent('--install-launch-agent'), 1)
        self.assertIn('launchctl could not load the update agent: Bootstrap failed: 5: Input/output error (exit 5)',
                      self.log)

    def test_repair_turns_the_label_on_loads_the_job_and_starts_a_pass(self):
        calls = []
        patch, job = self.launchd(calls, disabled=True, loaded=False)
        target = 'gui/501/com.specweave.studio.m4.updater'
        with patch, mock.patch.object(update_agent, 'current_uid', return_value=501):
            self.assertEqual(self.run_agent('--repair-launch-agent'), 0)
        self.assertEqual([call[0] for call in calls],
                         ['enable', 'print-disabled', 'bootout', 'bootstrap', 'kickstart'])
        self.assertEqual((calls[0], calls[-1]), (['enable', target], ['kickstart', target]))
        self.assertEqual(job, {'loaded': True, 'disabled': False})
        self.assertEqual(json.loads(self.log.strip().splitlines()[-1]),
                         {'result': 'repaired', 'label': 'com.specweave.studio.m4.updater'})

    def test_repair_fails_with_launchctl_reason(self):
        for verb, words in (('enable', 'could not turn the update agent back on'),
                            ('kickstart', 'could not start the update agent')):
            calls, self.log = [], ''
            patch, _ = self.launchd(calls, fail={verb: (1, 'Operation not permitted')})
            with patch, mock.patch.object(update_agent, 'current_uid', return_value=501):
                self.assertEqual(self.run_agent('--repair-launch-agent'), 1)
            self.assertIn('launchctl %s: Operation not permitted (exit 1)' % words, self.log)
            if verb == 'enable':
                self.assertEqual(calls, [['enable', 'gui/501/com.specweave.studio.m4.updater']])

    def fake_launchctl(self, calls):
        def launchctl(args, output=None):
            calls.append(list(args))
            return 0
        return mock.patch.object(update_agent, 'launchctl', launchctl)

    def test_a_new_script_alone_is_written_without_reloading_the_agent(self):
        calls = []
        script = self.home / '.specwithcode/install/updater/update_agent.py'
        with self.fake_launchctl(calls), mock.patch.object(update_agent, 'current_uid', return_value=501):
            self.run_agent('--install-launch-agent')
            script.write_bytes(b'# an older agent\n')
            del calls[:]
            self.log = ''
            self.assertEqual(self.run_agent('--install-launch-agent'), 0)
        self.assertIn('"result": "installed"', self.log)
        self.assertEqual(script.read_bytes(), (HERE / 'update_agent.py').read_bytes())
        self.assertEqual([call[0] for call in calls], ['print'])

    def run_installed(self, script):
        runner = '''import os,pathlib,pwd,runpy,sys,types
account = pwd.getpwuid(os.getuid())
pwd.getpwuid = lambda uid: types.SimpleNamespace(pw_name=account.pw_name, pw_dir=str(pathlib.Path.cwd()))
script = sys.argv.pop(1)
sys.path.insert(0, str(pathlib.Path(script).parent))
sys.argv[0] = script
runpy.run_path(script, run_name='__main__')
'''
        return subprocess.run([sys.executable, '-B', '-c', runner, str(script), '--identity', 'm4', '--home', str(self.home),
                               '--status'], cwd=str(self.home), capture_output=True, text=True, timeout=60)

    def test_the_installed_agent_imports_its_modules_from_where_it_was_installed(self):
        script = self.home / '.specwithcode/install/updater/update_agent.py'
        with self.fake_launchctl([]), mock.patch.object(update_agent, 'current_uid', return_value=501):
            self.assertEqual(self.run_agent('--install-launch-agent'), 0)
        result = self.run_installed(script)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['installedVersion'], '0.1.4')
        # A copy without its module cannot start: this is what the install guards against.
        alone = self.home / 'alone' / 'update_agent.py'
        alone.parent.mkdir()
        alone.write_bytes(script.read_bytes())
        result = self.run_installed(alone)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("No module named 'update_", result.stderr)

    def test_a_changed_module_alone_is_written(self):
        module = self.home / '.specwithcode/install/updater/update_request.py'
        with self.fake_launchctl([]), mock.patch.object(update_agent, 'current_uid', return_value=501):
            self.run_agent('--install-launch-agent')
            module.write_bytes(b'# an older module\n')
            self.log = ''
            self.assertEqual(self.run_agent('--install-launch-agent'), 0)
        self.assertIn('"result": "installed"', self.log)
        self.assertEqual(module.read_bytes(), (HERE / 'update_request.py').read_bytes())

    def test_the_desktop_build_ships_every_module_the_agent_imports(self):
        local = sorted(path.stem for path in HERE.glob('*.py'))
        source = (HERE / 'update_agent.py').read_text()
        imported = sorted(set(re.findall(r'^import ([a-z_]+)', source, re.M)) & set(local))
        build = (HERE.parent / 'lib/studio-service-updater.ts').read_text()
        shipped = re.search(r'MAC_SERVICE_UPDATER_FILES = \[([^\]]*)\]', build).group(1)
        # migrate_home is its own entry point, shipped and installed beside the agent; service_hold,
        # update_policy, service_handles and its live_database are update_agent_pause's own imports.
        self.assertEqual(sorted(re.findall(r'"([a-z_]+)\.py"', shipped)),
                         sorted(['update_agent', 'managed_updates', 'migrate_home', 'service_hold', 'service_handles',
                                 'live_database', 'relay_ownership', 'update_policy'] + imported))
        self.assertEqual(imported, ['installation_descriptor', 'studio_paths', 'update_agent_cache', 'update_agent_pause',
                                    'update_agent_reap', 'update_agent_recovery', 'update_agent_run', 'update_request'])

    def hold_lock_and_install(self):
        holder = os.open(str(self.updates / 'agent.lock'), os.O_RDWR | os.O_CREAT, 0o600)
        try:
            fcntl.flock(holder, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return self.run_agent('--install-launch-agent')
        finally:
            os.close(holder)

    def test_a_running_pass_gets_the_new_files_but_its_job_is_not_reloaded(self):
        # "Update now" kicks the agent, which takes the lock: the new agent and its modules must
        # still land, or the old agent handles the request and every later one.
        calls = []
        script = self.home / '.specwithcode/install/updater/update_agent.py'
        plist = self.home / 'Library/LaunchAgents/com.specweave.studio.m4.updater.plist'
        with self.fake_launchctl(calls), mock.patch.object(update_agent, 'current_uid', return_value=501):
            self.run_agent('--install-launch-agent')
            script.write_bytes(b'# an older agent\n')
            for name in ('update_request.py', 'update_agent_reap.py'):
                script.with_name(name).write_bytes(b'# an older module\n')
            plist.write_bytes(b'stale')
            del calls[:]
            self.log = ''
            self.assertEqual(self.hold_lock_and_install(), 0)
        self.assertEqual(json.loads(self.log.strip().splitlines()[-1]),
                         {'result': 'busy', 'written': True, 'label': 'com.specweave.studio.m4.updater'})
        self.assertEqual(calls, [])  # No bootout: it would stop the pass mid-snapshot or mid-install.
        self.assertEqual(plist.read_bytes(), b'stale')
        for name in ('update_agent.py', 'update_request.py', 'update_agent_reap.py'):
            self.assertEqual(script.with_name(name).read_bytes(), (HERE / name).read_bytes(), name)

    def test_a_running_pass_with_current_files_reports_nothing_written(self):
        calls = []
        with self.fake_launchctl(calls), mock.patch.object(update_agent, 'current_uid', return_value=501):
            self.run_agent('--install-launch-agent')
            del calls[:]
            self.log = ''
            self.assertEqual(self.hold_lock_and_install(), 0)
        self.assertIn('"result": "busy", "written": false', self.log)
        self.assertEqual(calls, [])


if __name__ == '__main__':
    unittest.main()
