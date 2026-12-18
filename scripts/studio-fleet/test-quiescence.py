#!/usr/bin/env python3
"""Synthetic process/argv fixtures only: never enumerate or stop live processes (one test reads
the executable of a child process it starts and stops itself)."""
import copy
import json
import os
import pathlib
import struct
import subprocess
import sys
import unittest
from unittest.mock import patch
import quiescence

NODE = '/verified/node22'
ARGS = ['/usr/bin/caffeinate', '-s', '/private/owned/m4/launch.sh']
START = 'Thu Oct 8 13:26:00 2026'


def process(pid, parent, executable, uid=501, started=START):
    return {'pid': pid, 'parent': parent, 'uid': uid, 'startedAt': started, 'executable': executable}


def fixture():
    return {1: process(1, 0, '/sbin/launchd', 0),
            100: process(100, 1, NODE), 101: process(101, 100, '/usr/bin/caffeinate'),
            200: process(200, 1, '/private/unrelated/node')}


class QuiescenceProof(unittest.TestCase):
    def test_optimized_python_refuses_both_helpers_before_operations(self):
        for helper in ('quiescence', 'update'):
            for args, environment in [(['-O'], {}), ([], {'PYTHONOPTIMIZE': '1'})]:
                with self.subTest(helper=helper, args=args):
                    result = subprocess.run([sys.executable, *args, '-c', 'import ' + helper],
                        cwd=pathlib.Path(__file__).parent, capture_output=True, text=True,
                        env={**os.environ, **environment}, timeout=5)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn('Optimized Python is unsupported', result.stderr)

    def capture(self, first=None, second=None, argv=None):
        first = first if first is not None else fixture()
        second = second if second is not None else copy.deepcopy(first)
        values = iter([first, second])
        return quiescence.capture_quiescence(100, 501, NODE, ARGS,
            process_reader=lambda: next(values), argv_reader=lambda pid: ARGS if argv is None else argv)

    def test_only_exact_owned_leaf_supervisor_is_allowed_and_receipt_contains_no_paths_or_argv(self):
        proof = self.capture()
        self.assertEqual(proof['root']['pid'], 100)
        self.assertEqual(proof['supervisor']['pid'], 101)
        self.assertEqual(proof['descendantCount'], 1)
        text = json.dumps(proof)
        for secret in [NODE, *ARGS, '/sbin/launchd', '/private/unrelated/node']:
            self.assertNotIn(secret, text)
        self.assertEqual(len(proof['treeSha256']), 64)

    def test_every_additional_direct_or_nested_child_is_rejected_even_if_db_were_idle(self):
        for executable in ['/bin/sh', '/usr/bin/git', '/Applications/Chromium',
                           '/verified/node_repl', '/verified/codex', '/private/mcp-server']:
            for parent in [100, 101]:
                with self.subTest(executable=executable, parent=parent):
                    values = fixture(); values[102] = process(102, parent, executable)
                    with self.assertRaises(AssertionError): self.capture(values)

    def test_missing_duplicate_reparented_or_foreign_owner_supervisor_is_rejected(self):
        for change in ['missing', 'duplicate', 'reparented', 'owner', 'basename']:
            with self.subTest(change=change):
                values = fixture()
                if change == 'missing': del values[101]
                if change == 'duplicate': values[102] = process(102, 100, '/usr/bin/caffeinate')
                if change == 'reparented': values[101]['parent'] = 200
                if change == 'owner': values[101]['uid'] = 0
                if change == 'basename': values[101]['executable'] = '/private/caffeinate'
                with self.assertRaises(AssertionError): self.capture(values)

    def test_supervisor_arguments_require_exact_vector_without_extra_or_merged_arguments(self):
        for argv in [ARGS + ['extra'], [ARGS[0], '-w', '100'],
                     [ARGS[0], '-s', '/private/another/launch.sh'],
                     [ARGS[0], '-s ' + ARGS[2]]]:
            with self.subTest(argv=argv), self.assertRaises(AssertionError): self.capture(argv=argv)

    def test_root_owner_executable_missing_parent_and_cycles_are_rejected(self):
        for change in ['missing', 'owner', 'executable', 'parent', 'cycle']:
            with self.subTest(change=change):
                values = fixture()
                if change == 'missing': del values[100]
                if change == 'owner': values[100]['uid'] = 0
                if change == 'executable': values[100]['executable'] = '/foreign/node'
                if change == 'parent': values[100]['parent'] = 999
                if change == 'cycle': values[100]['parent'] = 101
                with self.assertRaises(AssertionError): self.capture(values)

    def test_identity_reuse_reparenting_and_parent_change_between_samples_fail_closed(self):
        for pid, key, value in [(100, 'startedAt', 'Thu Oct 8 13:26:01 2026'),
                                (101, 'startedAt', 'Thu Oct 8 13:26:01 2026'),
                                (100, 'parent', 200), (1, 'startedAt', 'Thu Oct 8 13:26:01 2026')]:
            with self.subTest(pid=pid, key=key):
                second = fixture(); second[pid][key] = value
                with self.assertRaises(AssertionError): self.capture(second=second)

    def test_new_child_between_samples_is_rejected(self):
        second = fixture(); second[102] = process(102, 100, '/bin/sh')
        with self.assertRaises(AssertionError): self.capture(second=second)

    def test_pre_restart_cas_rejects_same_pid_with_new_start_time_or_parent(self):
        expected = self.capture()
        for pid, key, value in [(100, 'startedAt', 'Thu Oct 8 14:00:00 2026'),
                                (100, 'parent', 200), (101, 'startedAt', 'Thu Oct 8 14:00:00 2026')]:
            changed = fixture(); changed[pid][key] = value
            with self.subTest(pid=pid, key=key), patch.object(quiescence, 'read_processes', return_value=changed), patch.object(quiescence, 'read_argv', return_value=ARGS):
                with self.assertRaisesRegex(AssertionError, 'prestate changed'):
                    quiescence.assert_quiescence(expected, NODE, ARGS)

    PS_LINE = '  100     1   501 Thu Oct  8 13:26:00 2026 /verified/node22\n'

    def test_process_inventory_retries_one_timeout_then_succeeds(self):
        calls = []
        def run(command, **kwargs):
            calls.append(kwargs['timeout'])
            if len(calls) == 1:
                raise subprocess.TimeoutExpired(command, kwargs['timeout'])
            return subprocess.CompletedProcess(command, 0, stdout=self.PS_LINE, stderr='')
        with patch.object(quiescence.subprocess, 'run', side_effect=run):
            processes = quiescence.read_processes()
        self.assertEqual(calls, [30, 30])
        self.assertEqual(processes[100]['executable'], '/verified/node22')

    def test_process_inventory_raises_after_a_second_timeout(self):
        calls = []
        def run(command, **kwargs):
            calls.append(kwargs['timeout'])
            raise subprocess.TimeoutExpired(command, kwargs['timeout'])
        with patch.object(quiescence.subprocess, 'run', side_effect=run):
            with self.assertRaises(subprocess.TimeoutExpired):
                quiescence.read_processes()
        self.assertEqual(calls, [30, 30])

    def test_process_inventory_does_not_retry_a_failed_ps(self):
        calls = []
        def run(command, **kwargs):
            calls.append(command)
            return subprocess.CompletedProcess(command, 1, stdout='', stderr='private detail')
        with patch.object(quiescence.subprocess, 'run', side_effect=run):
            with self.assertRaisesRegex(AssertionError, 'Process inventory unavailable'):
                quiescence.read_processes()
        self.assertEqual(len(calls), 1)

    def test_ps_parser_normalizes_start_time_and_keeps_absolute_executable(self):
        value = quiescence.parse_processes(' 100 1 501 Thu Oct  8 13:26:00 2026 /verified/node22\n')
        self.assertEqual(value[100], process(100, 1, NODE))

    def test_nobody_is_valid_only_as_an_unrelated_inventory_owner(self):
        line = '200 1 -2 Thu Oct 8 13:26:00 2026 /private/unrelated/nobody\n'
        parsed = quiescence.parse_processes(line)
        self.assertEqual(parsed[200]['uid'], -2)
        values = fixture(); values.update(parsed)
        self.assertEqual(self.capture(values)['root']['uid'], 501)
        for pid in (100, 101):
            changed = fixture(); changed[pid]['uid'] = -2
            with self.subTest(pid=pid), self.assertRaises(AssertionError):
                self.capture(changed)
        for invalid in ('-1', '-3', '--2', '+501', 'nobody'):
            with self.subTest(owner=invalid), self.assertRaises(AssertionError):
                quiescence.parse_processes(line.replace(' -2 ', ' ' + invalid + ' '))

    def test_ps_parser_rejects_empty_duplicate_and_invalid_identity_or_time(self):
        line = '100 1 501 Thu Oct 8 13:26:00 2026 /verified/node22\n'
        for value in ['', line + line, line.replace('501', 'unknown'), line.replace('13:26:00', 'unknown'), '100 1 501']:
            with self.subTest(value=value), self.assertRaises(AssertionError): quiescence.parse_processes(value)

    def test_kernel_parser_preserves_empty_arguments_and_never_returns_environment(self):
        argv = ARGS + ['']
        data = struct.pack('=i', len(argv)) + b'/usr/bin/caffeinate\0\0\0' + b'\0'.join(item.encode() for item in argv) + b'\0PRIVATE_SECRET=never-return\0'
        self.assertEqual(quiescence.parse_procargs2(data), argv)
        self.assertNotIn('PRIVATE_SECRET', json.dumps(quiescence.parse_procargs2(data)))

    def test_kernel_parser_rejects_truncated_invalid_and_empty_vectors(self):
        for value in [b'', struct.pack('=i', 0) + b'x\0', struct.pack('=i', 3) + b'/usr/bin/caffeinate\0\0one\0', struct.pack('=i', 1) + b'/usr/bin/caffeinate\0\0\xff\0']:
            with self.subTest(value=value), self.assertRaises(AssertionError): quiescence.parse_procargs2(value)


HOME = '/private/owned/m4'
CHS = HOME + '/tools/chrome-headless-shell/mac-arm64/154.0.8037.92/chrome-headless-shell'
PROFILE = '--user-data-dir=' + HOME + '/userdata/server-browser/profiles/default'
BROWSER_ARGV = [CHS, '--disable-gpu', '--headless', '--remote-debugging-pipe', PROFILE, 'about:blank']


def with_browser(values=None):
    """The M4 shape that blocked 0.2.9: the service's own browser and its helpers."""
    values = values if values is not None else fixture()
    values[300] = process(300, 100, CHS)
    values[301] = process(301, 300, CHS)
    values[302] = process(302, 300, CHS)
    return values


class Table:
    """A process table that a fake signal can change; reads return copies."""
    def __init__(self, values, on_signal=None, on_sleep=None):
        self.values, self.on_signal, self.on_sleep, self.signals, self.now = values, on_signal, on_sleep, [], 0.0
        self.kernel = {}  # pid -> executable the kernel reports, when it differs from ps.

    def read(self):
        return copy.deepcopy(self.values)

    def executable(self, pid):
        assert pid in self.values, 'Process arguments unavailable'
        return self.kernel.get(pid, self.values[pid]['executable'])

    def signal(self, pid, number):
        self.signals.append((pid, number))
        if self.on_signal: self.on_signal(self, pid, number)

    def sleep(self, seconds):
        self.now += seconds
        if self.on_sleep: self.on_sleep(self)


def stop_tree_on(number):
    def handle(table, pid, received):
        if received == number:
            for child in [300, 301, 302]: table.values.pop(child, None)
    return handle


class ServerBrowserQuiescence(unittest.TestCase):
    def argv(self, browser_argv=None):
        return lambda pid: ARGS if pid == 101 else (BROWSER_ARGV if browser_argv is None else browser_argv)

    def capture(self, values, browser_argv=None, kernel=None):
        return quiescence.capture_quiescence(100, 501, NODE, ARGS, process_reader=lambda: copy.deepcopy(values),
                                             argv_reader=self.argv(browser_argv),
                                             executable_reader=lambda pid: (kernel or {}).get(pid, values[pid]['executable']))

    def test_own_server_browser_is_recognised_without_changing_the_core_proof(self):
        plain = self.capture(fixture())
        proof = self.capture(with_browser())
        self.assertEqual(quiescence.quiescence_core(proof), plain)
        self.assertEqual(proof['serverBrowser']['browserCount'], 1)
        self.assertEqual(proof['serverBrowser']['processCount'], 3)
        self.assertEqual([item['pid'] for item in proof['serverBrowser']['browsers']], [300])
        text = json.dumps(proof)
        for secret in [CHS, HOME, PROFILE, NODE]:
            self.assertNotIn(secret, text)

    def test_shared_browser_on_a_playwright_temp_profile_is_recognised(self):
        for profile in ['/tmp/playwright_chromiumdev_profile-AbC123',
                        '/private/var/folders/x1/abc_def/T/playwright_chromiumdev_profile-Z9']:
            with self.subTest(profile=profile):
                argv = [CHS, '--headless', '--remote-debugging-pipe', '--user-data-dir=' + profile]
                self.assertEqual(self.capture(with_browser(), argv)['serverBrowser']['browserCount'], 1)

    def test_lookalike_or_unrelated_browsers_are_never_safe(self):
        cases = {
            'other identity tools': lambda v: v[300].update(executable=CHS.replace('/m4/', '/m1/')),
            'user chrome': lambda v: v[300].update(executable='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
            'same name elsewhere': lambda v: v[300].update(executable='/tmp/tools/chrome-headless-shell/mac-arm64/1/chrome-headless-shell'),
            'path traversal': lambda v: v[300].update(executable=HOME + '/tools/chrome-headless-shell/mac-arm64/../../../evil/chrome-headless-shell'),
            'helper runs something else': lambda v: v[301].update(executable='/bin/sh'),
            'helper under the supervisor': lambda v: v[301].update(parent=101),
            'browser under the supervisor': lambda v: [v[item].update(parent=101) for item in [300]],
            'foreign owner': lambda v: v[300].update(uid=502),
            'foreign helper owner': lambda v: v[302].update(uid=0),
            'shell next to the browser': lambda v: v.update({303: process(303, 100, '/bin/sh')}),
            'too many browsers': lambda v: v.update({400 + n: process(400 + n, 100, CHS) for n in range(9)}),
        }
        for name, change in cases.items():
            with self.subTest(name):
                values = with_browser(); change(values)
                with self.assertRaises(AssertionError): self.capture(values)

    def test_browser_not_launched_by_the_service_profile_is_rejected(self):
        for argv in [[CHS, '--remote-debugging-pipe', PROFILE],
                     [CHS, '--headless', PROFILE],
                     [CHS, '--headless', '--remote-debugging-pipe'],
                     [CHS, '--headless', '--remote-debugging-pipe', PROFILE, PROFILE],
                     [CHS, '--headless', '--remote-debugging-pipe', '--user-data-dir=/Users/me/Library/Application Support/Google/Chrome'],
                     [CHS, '--headless', '--remote-debugging-pipe', '--user-data-dir=' + HOME + '/userdata/server-browser/profiles/..'],
                     [CHS, '--headless', '--remote-debugging-pipe', '--user-data-dir=' + HOME + '/userdata/server-browser/profiles/a/b'],
                     [CHS, '--headless', '--remote-debugging-pipe', '--user-data-dir=/tmp/playwright_chromiumdev_profile-x/../y']]:
            with self.subTest(argv=argv), self.assertRaises(AssertionError):
                self.capture(with_browser(), argv)

    def test_browser_change_between_samples_fails_closed(self):
        values = iter([with_browser(), fixture()])
        with self.assertRaises(AssertionError):
            quiescence.capture_quiescence(100, 501, NODE, ARGS, process_reader=lambda: next(values),
                                          argv_reader=self.argv(), executable_reader=lambda pid: CHS)

    def test_a_process_that_exits_before_its_kernel_read_is_inventory_churn(self):
        for reader in ('argv', 'executable'):
            with self.subTest(reader=reader):
                tables = iter([with_browser(), fixture()])
                def vanished(pid):
                    assert pid == 101, 'Supervisor arguments unavailable' if reader == 'argv' else 'Process executable unavailable'
                    return ARGS
                argv = vanished if reader == 'argv' else self.argv()
                executable = vanished if reader == 'executable' else (lambda pid: CHS)
                with self.assertRaisesRegex(AssertionError, '^Owned process identities changed during inventory$'):
                    quiescence.capture_quiescence(100, 501, NODE, ARGS, process_reader=lambda: next(tables),
                                                  argv_reader=argv, executable_reader=executable)

    def test_a_kernel_read_failure_on_an_unchanged_tree_keeps_its_own_message(self):
        # Still listed (exiting or awaiting reaping): the read's own message, which update.py
        # retries for VANISHED_READS only; a malformed vector stays a fault.
        for message, vanished in (('Process executable unavailable', True), ('Invalid supervisor argument count', False)):
            with self.subTest(message=message):
                def executable(pid):
                    assert pid != 301, message
                    return with_browser()[pid]['executable']
                with self.assertRaisesRegex(AssertionError, '^' + message + '$'):
                    quiescence.capture_quiescence(100, 501, NODE, ARGS, process_reader=with_browser,
                                                  argv_reader=self.argv(), executable_reader=executable)
                self.assertEqual(message in quiescence.VANISHED_READS, vanished)

    def guard(self, table, expected=None, report=None):
        expected = expected if expected is not None else self.capture(with_browser())
        return quiescence.assert_quiescence(expected, NODE, ARGS, process_reader=table.read, argv_reader=self.argv(),
                                            signaler=table.signal, clock=lambda: table.now, sleeper=table.sleep,
                                            executable_reader=table.executable, report=report)

    def test_a_process_only_named_like_the_browser_is_never_safe(self):
        # A shell beneath the service can set its own argv[0] (exec -a); the kernel path cannot lie.
        for pid in (300, 301):
            with self.subTest(pid=pid), self.assertRaisesRegex(AssertionError, 'unexpected'):
                self.capture(with_browser(), kernel={pid: '/bin/sleep'})
        table = Table(with_browser(), stop_tree_on(quiescence.signal.SIGTERM))
        table.kernel[300] = '/bin/sleep'
        with self.assertRaises(AssertionError):
            self.guard(table)
        self.assertEqual(table.signals, [])

    def test_a_process_that_turns_into_something_else_before_the_signal_is_not_signalled(self):
        table = Table(with_browser(), stop_tree_on(quiescence.signal.SIGTERM))
        reads = []
        def read():
            reads.append(1)
            if len(reads) == 3: table.kernel[300] = '/bin/sleep'  # After the capture, before the signal.
            return copy.deepcopy(table.values)
        table.read = read
        with self.assertRaisesRegex(AssertionError, 'identity changed'):
            self.guard(table)
        self.assertEqual(table.signals, [])

    def test_exited_helpers_awaiting_reaping_do_not_abort_the_stop(self):
        def handle(table, pid, number):
            # The helpers are gone; the browser has exited but the service has not reaped it yet.
            for helper in (301, 302): table.values.pop(helper, None)
            table.values[300]['executable'] = '<defunct>'
        def reap(table):
            table.values.pop(300, None)
        table = Table(with_browser(), handle, reap)
        record = self.guard(table)
        self.assertEqual(record['signal'], 'SIGTERM')
        self.assertEqual(table.signals, [(300, quiescence.signal.SIGTERM)])
        self.assertEqual(table.values, fixture())

    def test_a_helper_the_browser_starts_while_shutting_down_is_tracked_and_waited_for(self):
        def handle(table, pid, number):
            table.values[303] = process(303, 300, CHS)
        def finish(table):
            for child in (300, 301, 302, 303): table.values.pop(child, None)
        table = Table(with_browser(), handle, finish)
        record = self.guard(table)
        self.assertEqual((record['signal'], record['lateHelperCount']), ('SIGTERM', 1))
        self.assertEqual(table.values, fixture())

    def test_a_late_helper_that_never_exits_is_killed_with_the_rest(self):
        def handle(table, pid, number):
            if number == quiescence.signal.SIGTERM:
                table.values[303] = process(303, 300, CHS)
            else:
                table.values.pop(pid, None)
        table = Table(with_browser(), handle)
        self.assertEqual(self.guard(table)['signal'], 'SIGKILL')
        self.assertEqual(sorted(table.signals[1:]), [(pid, quiescence.signal.SIGKILL) for pid in (300, 301, 302, 303)])

    def test_late_processes_that_are_not_the_owned_browser_still_refuse(self):
        cases = {
            'other program under the browser': process(303, 300, '/bin/sh'),
            'named like the browser only': process(303, 300, CHS),
            'browser binary straight under the service': process(303, 100, CHS),
        }
        for name, late in cases.items():
            with self.subTest(name):
                def handle(table, pid, number, late=late):
                    table.values[late['pid']] = dict(late)
                    if name == 'named like the browser only': table.kernel[303] = '/bin/sleep'
                    if name == 'browser binary straight under the service': table.values.pop(300, None)
                table = Table(with_browser(), handle)
                with self.assertRaisesRegex(AssertionError, 'new process'):
                    self.guard(table)

    def test_a_browser_that_exits_just_before_its_signal_is_not_an_error(self):
        def handle(table, pid, number):
            stop_tree_on(number)(table, pid, number)
            raise ProcessLookupError(pid)
        table = Table(with_browser(), handle)
        record = self.guard(table)
        self.assertEqual(record['serverBrowser'], 'stopped')
        self.assertEqual(record['signals'], [])

    def test_a_browser_that_exits_while_its_executable_is_checked_is_skipped(self):
        table = Table(with_browser())
        checks = []
        def executable(pid):
            checks.append(pid)
            if len(checks) > 3:  # Past the capture: it exits during the check.
                for child in (300, 301, 302): table.values.pop(child, None)
            return Table.executable(table, pid)
        table.executable = executable
        self.assertEqual(self.guard(table)['signals'], [])
        self.assertEqual(table.signals, [])

    def test_a_late_helper_that_exits_while_it_is_checked_does_not_abort_the_stop(self):
        def handle(table, pid, number):
            table.values[303] = process(303, 300, CHS)
        def finish(table):
            for child in (300, 301, 302): table.values.pop(child, None)
        table = Table(with_browser(), handle, finish)
        def executable(pid):
            if pid == 303:  # Gone (and reaped) by the time its executable is read.
                table.values.pop(303, None)
            return Table.executable(table, pid)
        table.executable = executable
        record = self.guard(table)
        self.assertEqual((record['signal'], record['lateHelperCount']), ('SIGTERM', 0))
        self.assertEqual(table.values, fixture())

    def test_an_unreadable_late_helper_is_never_signalled_and_blocks_until_gone(self):
        def handle(table, pid, number):
            if number == quiescence.signal.SIGTERM:
                table.values[303] = process(303, 300, CHS)
            else:
                table.values.pop(pid, None)
        table = Table(with_browser(), handle)
        def executable(pid):
            assert pid != 303, 'Process executable unavailable'
            return Table.executable(table, pid)
        table.executable = executable
        with self.assertRaisesRegex(AssertionError, 'did not stop'):
            self.guard(table)
        self.assertNotIn(303, [pid for pid, _ in table.signals])

    def test_an_exiting_helper_still_listed_does_not_abort_the_stop(self):
        def handle(table, pid, number):
            table.values[303] = process(303, 300, CHS)
        exiting = []
        def finish(table):
            exiting.append(1)
            if len(exiting) > 2:
                for child in (300, 301, 302, 303): table.values.pop(child, None)
        table = Table(with_browser(), handle, finish)
        def executable(pid):
            assert pid != 303, 'Process executable unavailable'  # Exiting: listed, executable released.
            return Table.executable(table, pid)
        table.executable = executable
        self.assertEqual(self.guard(table)['signal'], 'SIGTERM')
        self.assertEqual(table.values, fixture())

    def test_the_kernel_executable_reader_reports_this_process(self):
        if sys.platform != 'darwin': self.skipTest('macOS libproc')
        # A child this test starts and stops itself; argv[0] is set to look like the browser.
        child = subprocess.Popen([CHS, '30'], executable='/bin/sleep')
        try:
            self.assertEqual(quiescence.read_executable(child.pid), '/bin/sleep')
        finally:
            child.kill(); child.wait()
        with self.assertRaisesRegex(AssertionError, 'executable unavailable'):
            quiescence.read_executable(2 ** 31 - 1)

    def test_a_failed_stop_still_reports_each_signal_sent(self):
        report = {}
        with self.assertRaisesRegex(AssertionError, 'did not stop'):
            self.guard(Table(with_browser()), report=report)
        self.assertEqual(report['serverBrowser'], 'stopping')
        self.assertEqual([(item['pid'], item['signal']) for item in report['signals']],
                         [(300, 'SIGTERM'), (300, 'SIGKILL'), (301, 'SIGKILL'), (302, 'SIGKILL')])
        self.assertTrue(all(item['startedAt'] == START for item in report['signals']))
        self.assertNotIn(CHS, json.dumps(report))

    def test_before_restart_the_browser_is_stopped_gracefully_and_reported(self):
        table = Table(with_browser(), stop_tree_on(quiescence.signal.SIGTERM))
        record = self.guard(table)
        self.assertEqual(table.signals, [(300, quiescence.signal.SIGTERM)])
        self.assertEqual(record['serverBrowser'], 'stopped')
        self.assertEqual(record['signal'], 'SIGTERM')
        self.assertEqual((record['browserCount'], record['processCount']), (1, 3))
        self.assertEqual([item['pid'] for item in record['browsers']], [300])
        self.assertNotIn(CHS, json.dumps(record))
        self.assertEqual(table.values, fixture())

    def test_prestate_with_browser_matches_a_later_tree_without_one(self):
        # The browser exited on its own after the snapshot: nothing to stop.
        table = Table(fixture())
        self.assertEqual(self.guard(table), {'serverBrowser': 'not-running'})
        self.assertEqual(table.signals, [])

    def test_a_browser_that_ignores_sigterm_gets_sigkill_on_the_same_verified_processes(self):
        def handle(table, pid, number):
            if number == quiescence.signal.SIGKILL: table.values.pop(pid, None)
        table = Table(with_browser(), handle)
        record = self.guard(table)
        self.assertEqual(record['signal'], 'SIGKILL')
        self.assertEqual(table.signals[0], (300, quiescence.signal.SIGTERM))
        self.assertEqual(sorted(table.signals[1:]), [(pid, quiescence.signal.SIGKILL) for pid in (300, 301, 302)])
        self.assertGreaterEqual(table.now, quiescence.SERVER_BROWSER_STOP_SECONDS)

    def test_a_browser_that_survives_sigkill_refuses_the_restart(self):
        table = Table(with_browser())
        with self.assertRaisesRegex(AssertionError, 'did not stop'):
            self.guard(table)
        self.assertLessEqual(table.now, quiescence.SERVER_BROWSER_STOP_SECONDS + quiescence.SERVER_BROWSER_KILL_SECONDS + 1)

    def test_helpers_orphaned_by_the_exiting_browser_are_still_waited_for_and_stopped(self):
        def handle(table, pid, number):
            if number == quiescence.signal.SIGTERM:
                table.values.pop(300, None)
                for helper in (301, 302): table.values[helper]['parent'] = 1  # Adopted by launchd.
            else:
                table.values.pop(pid, None)
        table = Table(with_browser(), handle)
        record = self.guard(table)
        self.assertEqual(record['signal'], 'SIGKILL')
        self.assertEqual(sorted(table.signals[1:]), [(301, quiescence.signal.SIGKILL), (302, quiescence.signal.SIGKILL)])
        self.assertEqual(table.values, fixture())

    def test_a_reused_helper_pid_outside_the_service_is_never_signalled(self):
        def handle(table, pid, number):
            table.values.pop(300, None); table.values.pop(302, None)
            # pid 301 now belongs to an unrelated process of another program.
            table.values[301] = process(301, 200, '/private/unrelated/tool', started='Thu Oct 8 14:00:00 2026')
        table = Table(with_browser(), handle)
        self.assertEqual(self.guard(table)['signal'], 'SIGTERM')
        self.assertEqual(table.signals, [(300, quiescence.signal.SIGTERM)])

    def test_headless_mode_variants_are_accepted(self):
        argv = [CHS, '--headless=new', '--remote-debugging-pipe', PROFILE]
        self.assertEqual(self.capture(with_browser(), argv)['serverBrowser']['browserCount'], 1)

    def test_core_change_refuses_before_any_signal(self):
        values = with_browser(); values[101]['startedAt'] = 'Thu Oct 8 14:00:00 2026'
        table = Table(values, stop_tree_on(quiescence.signal.SIGTERM))
        with self.assertRaisesRegex(AssertionError, 'prestate changed'):
            self.guard(table)
        self.assertEqual(table.signals, [])

    def test_reused_pid_is_never_signalled(self):
        reads = []
        def read():
            reads.append(1)
            values = with_browser()
            if len(reads) > 2:  # After the capture, pid 300 is a different process.
                values[300]['startedAt'] = 'Thu Oct 8 14:00:00 2026'
            return values
        table = Table(None)
        table.read = read
        table.executable = lambda pid: CHS
        with self.assertRaises(AssertionError):
            self.guard(table)
        self.assertEqual(table.signals, [])

    def test_a_new_process_while_stopping_refuses_the_restart(self):
        def handle(table, pid, number):
            for child in [300, 301, 302]: table.values.pop(child, None)
            table.values[303] = process(303, 100, '/bin/sh')
        with self.assertRaisesRegex(AssertionError, 'unexpected|new process'):
            self.guard(Table(with_browser(), handle))


TUNNEL = HOME + '/tools/cloudflared/2026.5.2/darwin-arm64/cloudflared'
TUNNEL_ARGV = [TUNNEL, 'tunnel', '--no-autoupdate', '--loglevel', 'info', '--output', 'default', 'run']


def with_tunnel(values=None, pid=400, started=START):
    """M1 and M3 on October 26, 2026: the service's own SpecWithCode Connect tunnel, a direct
    child of the service, kept 1.0.92 "waiting-for-quiet ... (cloudflared)" for 30+ minutes."""
    values = values if values is not None else fixture()
    values[pid] = process(pid, 100, TUNNEL, started=started)
    return values


class ManagedTunnelQuiescence(unittest.TestCase):
    def argv(self, tunnel_argv=None):
        def read(pid):
            if pid == 101:
                return ARGS
            if pid in (300, 301, 302):
                return BROWSER_ARGV
            return TUNNEL_ARGV if tunnel_argv is None else tunnel_argv
        return read

    def capture(self, values, tunnel_argv=None, kernel=None):
        return quiescence.capture_quiescence(100, 501, NODE, ARGS, process_reader=lambda: copy.deepcopy(values),
                                             argv_reader=self.argv(tunnel_argv),
                                             executable_reader=lambda pid: (kernel or {}).get(pid, values[pid]['executable']))

    def guard(self, table, expected):
        return quiescence.assert_quiescence(expected, NODE, ARGS, process_reader=table.read, argv_reader=self.argv(),
                                            signaler=table.signal, clock=lambda: table.now, sleeper=table.sleep,
                                            executable_reader=table.executable)

    def test_the_service_s_own_tunnel_is_quiet_and_leaves_the_proof_unchanged(self):
        plain = self.capture(fixture())
        proof = self.capture(with_tunnel())
        self.assertEqual(proof, plain)
        self.assertNotIn(TUNNEL, json.dumps(proof))
        self.assertNotIn('cloudflared', json.dumps(proof))

    def test_the_tunnel_beside_the_server_browser_is_never_signalled(self):
        expected = self.capture(with_tunnel(with_browser()))
        table = Table(with_tunnel(with_browser()), stop_tree_on(quiescence.signal.SIGTERM))
        record = self.guard(table, expected)
        self.assertEqual(table.signals, [(300, quiescence.signal.SIGTERM)])
        self.assertEqual(record['serverBrowser'], 'stopped')
        self.assertEqual(table.values, with_tunnel())

    def test_a_tunnel_that_restarted_or_stopped_after_the_snapshot_does_not_refuse_the_restart(self):
        expected = self.capture(with_tunnel())
        for later in (with_tunnel(pid=401, started='Thu Oct 8 14:00:00 2026'), fixture()):
            table = Table(later)
            with self.subTest(tunnel=sorted(later)):
                self.assertEqual(self.guard(table, expected), {'serverBrowser': 'not-running'})
                self.assertEqual(table.signals, [])

    def test_any_other_cloudflared_still_keeps_the_update_waiting(self):
        cases = {
            'another identity\'s tools': (lambda v: v[400].update(executable=TUNNEL.replace('/m4/', '/m1/')), None, None),
            'cloudflared on PATH': (lambda v: v[400].update(executable='/opt/homebrew/bin/cloudflared'), None, None),
            'same name elsewhere': (lambda v: v[400].update(executable='/tmp/tools/cloudflared/2026.5.2/darwin-arm64/cloudflared'),
                                    None, None),
            'path traversal': (lambda v: v[400].update(executable=HOME + '/tools/cloudflared/2026.5.2/darwin-arm64/../../../../evil/cloudflared'),
                               None, None),
            'started in a terminal': (lambda v: (v.update({110: process(110, 100, '/bin/zsh')}), v[400].update(parent=110)),
                                      None, None),
            'a quick tunnel': (None, [TUNNEL, 'tunnel', '--url', 'http://localhost:3000'], None),
            'extra arguments': (None, TUNNEL_ARGV + ['--metrics', '0.0.0.0:2000'], None),
            'another program named cloudflared in argv': (None, ['/bin/sh'] + TUNNEL_ARGV[1:], None),
            'a process beneath it': (lambda v: v.update({401: process(401, 400, '/bin/sh')}), None, None),
            'another owner': (lambda v: v[400].update(uid=502), None, None),
            'kernel runs something else': (None, None, {400: '/bin/sleep'}),
            'two tunnels': (lambda v: v.update({401: process(401, 100, TUNNEL)}), None, None),
        }
        for name, (change, argv, kernel) in cases.items():
            with self.subTest(case=name):
                values = with_tunnel()
                if change:
                    change(values)
                with self.assertRaisesRegex(AssertionError, 'unexpected'):
                    self.capture(values, argv, kernel)

    def test_a_reap_spares_the_tunnel_and_stops_the_stray_process(self):
        values = with_tunnel()
        values[110] = process(110, 100, '/bin/zsh')

        def exit_on(table, pid, number):
            table.values.pop(pid, None)
        table = Table(values, exit_on)
        record = quiescence.reap_descendants(100, 501, NODE, ARGS, process_reader=table.read, argv_reader=self.argv(),
                                             executable_reader=table.executable, signaler=table.signal,
                                             clock=lambda: table.now, sleeper=table.sleep)
        self.assertEqual(table.signals, [(110, quiescence.signal.SIGTERM)])
        self.assertEqual(record['processCount'], 1)
        self.assertEqual(table.values, with_tunnel())


RELEASE = '/private/owned/install/releases/0123456789abcdef0123'
MONITOR = RELEASE + '/resource-monitor/darwin-arm64/studio-resource-monitor'
SERVICE_ARGV = [NODE, RELEASE + '/bin.mjs', 'start', '--no-browser']


def with_monitor(values=None, pid=500, started=START):
    """The helper a service archive carries beside its bin.mjs: a direct child the service starts
    at boot and restarts when it exits, so an agent that does not know it never finds quiet."""
    values = values if values is not None else fixture()
    values[pid] = process(pid, 100, MONITOR, started=started)
    return values


class ResourceMonitorQuiescence(unittest.TestCase):
    def setUp(self):
        self.terminal = {}  # pid: what the kernel says of it; a monitor has no terminal.
        saved = quiescence.KERNEL_PROCESS
        quiescence.KERNEL_PROCESS = lambda pid: self.terminal.get(pid, (0.0, False))
        self.addCleanup(setattr, quiescence, 'KERNEL_PROCESS', saved)

    def argv(self, service_argv=None, monitor_argv=None):
        def read(pid):
            if pid == 100:
                return SERVICE_ARGV if service_argv is None else service_argv
            if pid in (300, 301, 302):
                return BROWSER_ARGV
            if pid in (500, 501) and monitor_argv is not None:
                return monitor_argv
            return ARGS if pid == 101 else TUNNEL_ARGV if pid == 400 else [MONITOR]
        return read

    def capture(self, values, service_argv=None, kernel=None, passing=None, monitor_argv=None):
        return quiescence.capture_quiescence(100, 501, NODE, ARGS, process_reader=lambda: copy.deepcopy(values),
                                             argv_reader=self.argv(service_argv, monitor_argv), passing=passing,
                                             executable_reader=lambda pid: (kernel or {}).get(pid, values[pid]['executable']))

    # What the kernel can show that ps cannot: each must refuse in a capture, a reap and the idle read.
    KERNEL_LOOKALIKES = {
        'ps lists the helper, the kernel runs something else': dict(kernel={500: '/bin/sleep'}),
        'the service runs another release': dict(service_argv=[NODE, '/private/owned/install/releases/' + 'f' * 20 + '/bin.mjs', 'start']),
        'started with arguments': dict(monitor_argv=[MONITOR, '--serve']),
        'started under another name': dict(monitor_argv=['studio-resource-monitor']),
        'on a terminal': dict(terminal={500: (0.0, True)}),
        'the kernel cannot show it': dict(terminal={500: None}),
    }

    def guard(self, table, expected):
        return quiescence.assert_quiescence(expected, NODE, ARGS, process_reader=table.read, argv_reader=self.argv(),
                                            signaler=table.signal, clock=lambda: table.now, sleeper=table.sleep,
                                            executable_reader=table.executable)

    def test_the_service_s_own_monitor_is_quiet_and_leaves_the_proof_unchanged(self):
        plain = self.capture(fixture())
        for values in (with_monitor(), with_monitor(with_tunnel())):
            proof = self.capture(values)
            self.assertEqual(proof, plain)
            self.assertNotIn('resource-monitor', json.dumps(proof))
        for arch in ('arm64', 'x64'):
            values = with_monitor()
            values[500]['executable'] = MONITOR.replace('darwin-arm64', 'darwin-' + arch)
            self.assertEqual(self.capture(values, monitor_argv=[values[500]['executable']]), plain)

    def test_the_monitor_is_never_a_passing_child_the_page_proof_waits_for(self):
        values = with_monitor(); values[102] = process(102, 100, '/usr/bin/git')
        passing = []
        self.capture(values, passing=passing)
        self.assertEqual([item['pid'] for item in passing], [102])

    def test_the_monitor_beside_the_server_browser_is_never_signalled(self):
        expected = self.capture(with_monitor(with_browser()))
        table = Table(with_monitor(with_browser()), stop_tree_on(quiescence.signal.SIGTERM))
        record = self.guard(table, expected)
        self.assertEqual(table.signals, [(300, quiescence.signal.SIGTERM)])
        self.assertEqual(record['serverBrowser'], 'stopped')
        self.assertEqual(table.values, with_monitor())

    def test_a_monitor_that_restarted_or_stopped_after_the_snapshot_does_not_refuse_the_restart(self):
        expected = self.capture(with_monitor())
        for later in (with_monitor(pid=501, started='Thu Oct 8 14:00:00 2026'), fixture()):
            table = Table(later)
            with self.subTest(monitor=sorted(later)):
                self.assertEqual(self.guard(table, expected), {'serverBrowser': 'not-running'})
                self.assertEqual(table.signals, [])

    def test_anything_else_named_like_the_monitor_still_keeps_the_update_waiting(self):
        other_release = MONITOR.replace('0123456789abcdef0123', 'f' * 20)
        cases = {
            'another store': lambda v: v[500].update(executable='/private/other/install' + MONITOR[len('/private/owned/install'):]),
            'same name elsewhere': lambda v: v[500].update(executable='/tmp/studio-resource-monitor'),
            'the store itself, no release': lambda v: v[500].update(
                executable='/private/owned/install/resource-monitor/darwin-arm64/studio-resource-monitor'),
            'a release name that is not a digest': lambda v: v[500].update(
                executable=MONITOR.replace('0123456789abcdef0123', 'current')),
            'a Linux helper': lambda v: v[500].update(executable=MONITOR.replace('darwin-arm64', 'linux-arm64')),
            'path traversal': lambda v: v[500].update(
                executable=RELEASE + '/resource-monitor/darwin-arm64/../../../../evil/studio-resource-monitor'),
            'another owner': lambda v: v[500].update(uid=502),
            'two monitors': lambda v: v.update({501: process(501, 100, MONITOR)}),
        }
        for name, change in cases.items():
            with self.subTest(case=name):
                values = with_monitor()
                change(values)
                with self.assertRaises(quiescence.UnexpectedDescendants) as caught:
                    self.capture(values)
                self.assertIn(500, [item['pid'] for item in caught.exception.offenders])
        # Another release of the same store matches by structure; the service's own argv refuses it.
        values = with_monitor(); values[500]['executable'] = other_release
        with self.assertRaises(quiescence.UnexpectedDescendants) as caught:
            self.capture(values, monitor_argv=[other_release])
        self.assertEqual([item['pid'] for item in caught.exception.offenders], [500])
        for service_argv in ([NODE, RELEASE + '/other.mjs', 'start'], [NODE], [NODE, 'bin.mjs']):
            with self.subTest(service=service_argv), self.assertRaises(quiescence.UnexpectedDescendants) as caught:
                self.capture(with_monitor(), service_argv)
            self.assertEqual([item['pid'] for item in caught.exception.offenders], [500])

    def test_a_monitor_in_a_terminal_or_with_a_child_is_not_set_apart_anywhere(self):
        """Read through the ps-only pids, so the structure checks themselves are what refuses."""
        terminal = with_monitor(); terminal[110] = process(110, 100, '/bin/zsh'); terminal[500]['parent'] = 110
        parent = with_monitor(); parent[501] = process(501, 500, '/bin/sh')
        for name, values in (('started in a terminal', terminal), ('a process beneath it', parent)):
            with self.subTest(case=name):
                tree = [item for pid, item in values.items() if pid not in (1, 100, 101, 200)]
                self.assertEqual(quiescence.resource_monitor_pids(values, 100, HOME, tree), set())
                with self.assertRaises(quiescence.UnexpectedDescendants) as caught:
                    self.capture(values)
                self.assertIn(500, [item['pid'] for item in caught.exception.offenders])
        self.assertEqual(quiescence.resource_monitor_pids(with_monitor(), 100, HOME, [with_monitor()[500]]), {500})

    def test_what_only_the_kernel_can_tell_refuses_in_a_capture_a_reap_and_the_idle_read(self):
        for name, case in self.KERNEL_LOOKALIKES.items():
            case = dict(case)
            self.terminal = case.pop('terminal', {})
            kernel = case.pop('kernel', {})
            argv = self.argv(case.get('service_argv'), case.get('monitor_argv'))
            values = with_monitor()

            def executable(pid, kernel=kernel, values=values):
                return kernel.get(pid, values[pid]['executable'])
            table = Table(with_monitor())
            readers = dict(process_reader=table.read, argv_reader=argv, executable_reader=executable)
            calls = {
                'capture': lambda: self.capture(values, kernel=kernel, **case),
                'reap': lambda: quiescence.reap_descendants(100, 501, NODE, ARGS, signaler=table.signal,
                                                            clock=lambda: table.now, sleeper=table.sleep, **readers),
                'idle read': lambda: quiescence.idle_providers(100, 501, NODE, ARGS, **readers),
            }
            for reader, call in calls.items():
                with self.subTest(case=name, reader=reader):
                    with self.assertRaises(quiescence.UnexpectedDescendants) as caught:
                        call()
                    self.assertEqual([item['pid'] for item in caught.exception.offenders], [500])
                    self.assertEqual(table.signals, [])

    def test_a_monitor_that_exits_before_its_kernel_read_refuses_a_reap_by_name(self):
        def gone(pid):
            raise AssertionError('Process executable unavailable')
        table = Table(with_monitor())
        with self.assertRaises(quiescence.UnexpectedDescendants) as caught:
            quiescence.reap_descendants(100, 501, NODE, ARGS, process_reader=table.read, argv_reader=self.argv(),
                                        executable_reader=gone, signaler=table.signal, clock=lambda: table.now,
                                        sleeper=table.sleep)
        self.assertEqual([item['pid'] for item in caught.exception.offenders], [500])

    def test_a_store_reached_through_a_link_matches_as_the_file_system_resolves_it(self):
        """The launcher names the path as installed; node starts the helper by the resolved path of
        its own bin.mjs, and ps and the kernel report that one (a home beneath a linked folder)."""
        import tempfile
        with tempfile.TemporaryDirectory() as scratch:
            real = pathlib.Path(os.path.realpath(scratch)) / 'disk'
            release = real / 'person/.specwithcode/install/releases/0123456789abcdef0123'
            (release / 'resource-monitor/darwin-arm64').mkdir(parents=True)
            (real / 'person/.specwithcode/m4').mkdir()
            link = pathlib.Path(os.path.realpath(scratch)) / 'link'
            link.symlink_to(real)
            linked = str(link / 'person/.specwithcode')
            monitor = str(release / 'resource-monitor/darwin-arm64/studio-resource-monitor')
            launcher = ['/usr/bin/caffeinate', '-s', linked + '/m4/launch.sh']
            values = fixture(); values[500] = process(500, 100, monitor)
            argv = {100: [NODE, linked + '/install/releases/0123456789abcdef0123/bin.mjs', 'start'], 101: launcher, 500: [monitor]}
            proof = quiescence.capture_quiescence(100, 501, NODE, launcher, process_reader=lambda: copy.deepcopy(values),
                                                  argv_reader=lambda pid: argv[pid],
                                                  executable_reader=lambda pid: values[pid]['executable'])
            self.assertEqual(proof['descendantCount'], 1)
            # The same tree with the service on another release of that store still refuses.
            argv[100] = [NODE, linked + '/install/releases/' + 'f' * 20 + '/bin.mjs', 'start']
            with self.assertRaises(quiescence.UnexpectedDescendants):
                quiescence.capture_quiescence(100, 501, NODE, launcher, process_reader=lambda: copy.deepcopy(values),
                                              argv_reader=lambda pid: argv[pid],
                                              executable_reader=lambda pid: values[pid]['executable'])

    def test_the_legacy_store_and_the_branded_store_of_a_legacy_home_are_known(self):
        legacy = ['/usr/bin/caffeinate', '-s', '/private/person/.specweave-studio/m4/launch.sh']
        for store in ('/private/person/.specwithcode/install', '/private/person/.local/share/specweave-studio'):
            monitor = store + MONITOR[len('/private/owned/install'):]
            values = fixture(); values[500] = process(500, 100, monitor)
            argv = {100: [NODE, monitor.split('/resource-monitor')[0] + '/bin.mjs', 'start'], 101: legacy, 500: [monitor]}
            with self.subTest(store=store):
                proof = quiescence.capture_quiescence(100, 501, NODE, legacy, process_reader=lambda: copy.deepcopy(values),
                                                      argv_reader=lambda pid: argv[pid],
                                                      executable_reader=lambda pid: values[pid]['executable'])
                self.assertEqual(proof['descendantCount'], 1)

    def reap(self, table, service_argv=None, **extra):
        return quiescence.reap_descendants(100, 501, NODE, ARGS, process_reader=table.read,
                                           argv_reader=self.argv(service_argv), executable_reader=table.executable,
                                           signaler=table.signal, clock=lambda: table.now, sleeper=table.sleep, **extra)

    def test_a_reap_spares_the_monitor_and_stops_the_stray_process(self):
        values = with_monitor()
        values[110] = process(110, 100, '/bin/zsh')

        def exit_on(table, pid, number):
            table.values.pop(pid, None)
        table = Table(values, exit_on)
        record = self.reap(table)
        self.assertEqual(table.signals, [(110, quiescence.signal.SIGTERM)])
        self.assertEqual(record['processCount'], 1)
        self.assertEqual(table.values, with_monitor())

    def test_idle_providers_do_not_see_the_real_monitor(self):
        read = []
        self.assertEqual(quiescence.idle_providers(100, 501, NODE, ARGS, process_reader=lambda: with_monitor(),
                                                   argv_reader=self.argv(),
                                                   executable_reader=lambda pid: read.append(pid) or MONITOR), {})
        self.assertEqual(read, [500])

    def test_refusal_names_leave_the_monitor_out_while_something_else_is_there(self):
        import update_service
        values = with_monitor(); values[110] = process(110, 100, '/bin/zsh')
        self.assertEqual(update_service.descendant_names(100, values, HOME), 'zsh=1')
        self.assertEqual(update_service.descendant_names(100, with_monitor(), HOME), 'studio-resource-monitor=1')
        values[500]['executable'] = '/tmp/studio-resource-monitor'
        self.assertEqual(update_service.descendant_names(100, values, HOME), 'studio-resource-monitor=1 zsh=1')


class PassingChildren(unittest.TestCase):
    """After a restart the page proof sets the service's own short-lived children aside (update_apply
    PageMode._children_exit waits for each); every refusal names the processes that caused it."""

    def capture(self, first, second=None, passing=None):
        values = iter([first, copy.deepcopy(second if second is not None else first)] + [copy.deepcopy(first)] * 4)
        return quiescence.capture_quiescence(100, 501, NODE, ARGS, process_reader=lambda: next(values),
                                             argv_reader=lambda pid: ARGS if pid == 101 else BROWSER_ARGV,
                                             executable_reader=lambda pid: first[pid]['executable'], passing=passing)

    def test_a_refusal_names_the_pid_and_command_but_keeps_its_fixed_text(self):
        values = fixture(); values[102] = process(102, 100, '/usr/bin/git'); values[103] = process(103, 102, '/bin/ps')
        with self.assertRaises(quiescence.UnexpectedDescendants) as caught:
            self.capture(values)
        self.assertEqual(str(caught.exception), quiescence.UNEXPECTED_DESCENDANTS)
        self.assertIsInstance(caught.exception, AssertionError)
        self.assertEqual(caught.exception.detail(), 'pid 102 git (parent 100), pid 103 ps (parent 102)')
        self.assertEqual(quiescence.offender_names(caught.exception), 'git=1 ps=1 pid:102 pid:103')
        self.assertEqual(quiescence.offender_names(AssertionError('x')), '')

    def test_a_named_refusal_never_carries_argv_or_paths(self):
        values = fixture(); values[102] = process(102, 100, '/private/secret dir/tool --token=abc')
        with self.assertRaises(quiescence.UnexpectedDescendants) as caught:
            self.capture(values)
        self.assertNotIn('/', caught.exception.detail())
        self.assertNotIn(' ', quiescence.offender_names(caught.exception).split(' pid:')[0])

    def test_owned_children_are_set_aside_only_when_asked(self):
        values = with_browser(); values[102] = process(102, 100, '/usr/bin/git'); values[103] = process(103, 102, '/bin/ps')
        values[304] = process(304, 300, '/bin/sh')  # Beneath the browser, but not the browser: work too.
        passing = []
        proof = self.capture(values, passing=passing)
        self.assertEqual(sorted(item['pid'] for item in passing), [102, 103, 304])
        self.assertEqual(proof['serverBrowser']['processCount'], 3)
        with self.assertRaises(quiescence.UnexpectedDescendants):
            self.capture(values)

    def test_children_coming_and_going_between_the_inventories_are_all_followed(self):
        first, second = fixture(), fixture()
        first[102] = process(102, 100, '/usr/bin/git')
        second[103] = process(103, 100, '/bin/ps')
        passing = []
        self.capture(first, second, passing=passing)
        self.assertEqual([item['pid'] for item in passing], [102, 103])

    def test_a_child_of_another_user_still_refuses_when_children_pass(self):
        values = fixture(); values[102] = process(102, 100, '/usr/bin/git', uid=0)
        with self.assertRaises(quiescence.UnexpectedDescendants) as caught:
            self.capture(values, passing=[])
        self.assertEqual(caught.exception.offenders[0]['pid'], 102)

    def test_the_supervisor_and_service_checks_are_unchanged_when_children_pass(self):
        for change in ['missing', 'duplicate', 'owner']:
            with self.subTest(change=change):
                values = fixture()
                if change == 'missing': del values[101]
                if change == 'duplicate': values[102] = process(102, 100, '/usr/bin/caffeinate')
                if change == 'owner': values[101]['uid'] = 0
                with self.assertRaises(AssertionError):
                    self.capture(values, passing=[])


if __name__ == '__main__':
    unittest.main()
