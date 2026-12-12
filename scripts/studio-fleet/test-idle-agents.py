#!/usr/bin/env python3
"""A normal update past the provider servers an idle service keeps open (idle_agents.py).

M3, 2026-10-19: an automatic update waited forever with "Waiting for open SpecWithCode
terminals and agent processes to close (codex, codex-code-mode-host, node x3, node_repl x4)":
the shared Codex app-server and its helpers, idle, with nothing running. Covers which processes
count as an idle provider server (quiescence), the selective reap, update.py's snapshot
fallback (idle_agent_refusal: settings, database, quiet window, record) and the agent's text.
Temporary homes and synthetic process tables; no real service.

Run: cd scripts/studio-fleet && python3 -B test-idle-agents.py
"""
import contextlib
import copy
import datetime
import functools
import importlib.util
import io
import json
import os
import pathlib
import signal
import sqlite3
import sys
import tempfile
import time
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import idle_agents  # noqa: E402
import quiescence  # noqa: E402
import update_agent  # noqa: E402

spec = importlib.util.spec_from_file_location('owned_update_idle_agents', HERE / 'update.py')
update = importlib.util.module_from_spec(spec)
spec.loader.exec_module(update)

NODE = '/verified/node22'
CODEX = '/Users/someone/.specwithcode/m4/userdata/providers/codex/0.130.0/bin/codex'
START = 'Mon Oct 19 09:00:00 2026'
APP_SERVER = [CODEX, 'app-server', '-c', 'model_provider="openai_token_sharing"']
CLAUDE = ('/Users/someone/.local/share/specweave/provider-releases/claude-2.1.332-7QUCWk/node_modules/'
          '@anthropic-ai/claude-code-darwin-arm64/claude')
# How the Claude Agent SDK starts Claude Code for a thread (sdk.mjs: the fixed arguments first).
SDK_CLAUDE = [CLAUDE, '--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json',
              '--model', 'claude-opus-5-5']


# quiescence.kernel_process: (birth in epoch seconds, has a terminal). Processes default to old
# and terminal-free; a test sets KERNEL[pid] for anything else.
KERNEL = {}
GONE = set()
quiescence.KERNEL_PROCESS = lambda pid: KERNEL.get(pid, (0.0, False))
quiescence.PROCESS_GONE = lambda pid: pid in GONE


def process(pid, parent, executable, uid=501, started=START):
    return {'pid': pid, 'parent': parent, 'uid': uid, 'startedAt': started, 'executable': executable}


def m3_tree():
    """What M3 showed: the service (100), its supervisor, the shared Codex app-server (110) with
    codex-code-mode-host, three node MCP servers and four node_repl, and the server browser."""
    table = {1: process(1, 0, '/sbin/launchd', 0), 100: process(100, 1, NODE),
             101: process(101, 100, '/usr/bin/caffeinate'), 110: process(110, 100, CODEX),
             111: process(111, 110, CODEX[:-len('codex')] + 'codex-code-mode-host')}
    for pid in (112, 113, 114):
        table[pid] = process(pid, 110, '/opt/homebrew/bin/node')
    for pid in (115, 116, 117, 118):
        table[pid] = process(pid, 114, '/Users/someone/.cache/node_repl')
    table[200] = process(200, 1, CODEX)  # Codex the person runs in their own Terminal app.
    return table


class FakeHost(object):
    """A process table that signals change; an exited process's children go to launchd."""

    def __init__(self, table, home):
        self.table, self.signals, self.now, self.before_signal = table, [], 0.0, None
        KERNEL.clear()
        GONE.clear()
        self.argv = {101: ['/usr/bin/caffeinate', '-s', home + '/launch.sh'], 110: list(APP_SERVER)}
        self.args = self.argv[101]

    def processes(self):
        return copy.deepcopy(self.table)

    def argv_of(self, pid):
        if pid not in self.table:
            raise AssertionError('Supervisor arguments unavailable')
        return list(self.argv.get(pid, [self.table[pid]['executable']]))

    def executable(self, pid):
        if pid not in self.table:
            raise AssertionError('Process executable unavailable')
        return self.table[pid]['executable']

    def kill(self, pid, number):
        if self.before_signal:
            self.before_signal(pid, number)
        if pid not in self.table:
            raise ProcessLookupError(pid)
        self.signals.append((pid, signal.Signals(number).name))
        del self.table[pid]
        for item in self.table.values():
            if item['parent'] == pid:
                item['parent'] = 1

    def sleep(self, seconds):
        self.now += seconds

    def readers(self):
        return dict(process_reader=self.processes, argv_reader=self.argv_of, executable_reader=self.executable)

    def reap(self, **extra):
        return quiescence.reap_descendants(100, 501, NODE, self.args, signaler=self.kill, clock=lambda: self.now,
                                           sleeper=self.sleep, select=quiescence.idle_provider_trees,
                                           **dict(self.readers(), **extra))

    def providers(self):
        return quiescence.idle_providers(100, 501, NODE, self.args, **self.readers())


class IdleProviderServer(unittest.TestCase):
    def test_codex_app_server_as_studio_starts_it(self):
        cases = {
            'managed binary': (APP_SERVER, CODEX),
            'homebrew cask': (['/opt/homebrew/bin/codex', 'app-server'],
                              '/opt/homebrew/Caskroom/codex/0.130.0/codex-aarch64-apple-darwin'),
            'npm script': (['node', '/opt/homebrew/bin/codex', 'app-server'], '/opt/homebrew/Cellar/node/24/bin/node'),
            'npm script by its file name': (['/usr/local/bin/node', '/x/@openai/codex/bin/codex.js', 'app-server', '-c', 'a=b'],
                                            '/usr/local/bin/node'),
        }
        for name, (arguments, kernel) in cases.items():
            with self.subTest(case=name):
                self.assertEqual(quiescence.idle_provider_server(arguments, kernel), 'codex')

    def test_claude_as_the_agent_sdk_starts_it(self):
        self.assertEqual(quiescence.idle_provider_server(SDK_CLAUDE, CLAUDE), 'claude')

    def test_anything_else_is_not_a_provider_server(self):
        cases = {
            'a terminal': (['-zsh'], '/bin/zsh'),
            'a login shell': (['/bin/zsh', '-l', '-o', 'nopromptsp'], '/bin/zsh'),
            'codex run for one task': ([CODEX, 'exec', 'npm test'], CODEX),
            'codex without a subcommand': ([CODEX], CODEX),
            'app-server not first': ([CODEX, '-c', 'x', 'app-server'], CODEX),
            'named codex, runs a shell': ([CODEX, 'app-server'], '/bin/zsh'),
            'named codex, runs another program': ([CODEX, 'app-server'], '/usr/local/bin/codexx'),
            'claude not started by the agent SDK': ([CLAUDE, '-p', 'hello'], CLAUDE),
            'claude with only part of the SDK arguments': ([CLAUDE, '--output-format', 'stream-json'], CLAUDE),
            'named claude, runs another program': (SDK_CLAUDE, '/Users/someone/.local/share/claude/versions/2.1.0'),
            'node running something else': (['node', '/srv/app/server.js', 'app-server'], '/usr/local/bin/node'),
            'node with no script': (['node'], '/usr/local/bin/node'),
            'no arguments': ([], CODEX),
        }
        for name, (arguments, kernel) in cases.items():
            with self.subTest(case=name):
                self.assertIsNone(quiescence.idle_provider_server(arguments, kernel))


HOME = '/private/owned/m3'


@unittest.skipUnless(sys.platform == 'darwin', 'Darwin kernel reader')
class KernelProcess(unittest.TestCase):
    """quiescence.kernel_process on real processes: birth and terminal from the kernel."""

    def test_a_process_on_a_terminal_and_one_without(self):
        import pty
        import subprocess
        started = time.time()
        plain = subprocess.Popen(['/bin/sleep', '5'], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                 stderr=subprocess.DEVNULL, start_new_session=True)
        self.addCleanup(plain.wait)
        self.addCleanup(plain.kill)
        child, descriptor = pty.fork()
        if child == 0:
            # pty.fork has made the terminal this child's own by now: say so on it, then sleep.
            os.write(1, b'R')
            os.execv('/bin/sleep', ['/bin/sleep', '5'])
        self.addCleanup(os.close, descriptor)
        self.addCleanup(os.waitpid, child, 0)
        self.addCleanup(os.kill, child, signal.SIGKILL)
        birth, terminal = quiescence.kernel_process(plain.pid)
        self.assertFalse(terminal)
        self.assertLess(abs(birth - started), 5)
        # pty.fork returns in this process before the child has taken the terminal as its own:
        # its first byte on the terminal says it has.
        self.assertEqual(os.read(descriptor, 1), b'R')
        self.assertTrue(quiescence.kernel_process(child)[1])
        self.assertIsNone(quiescence.kernel_process(2 ** 22 + 7))


class SelectiveReap(unittest.TestCase):
    def test_the_idle_codex_tree_is_stopped_and_nothing_else(self):
        table = m3_tree()
        browser = HOME + '/tools/chrome-headless-shell/mac-arm64/131.0.6778/chrome-headless-shell'
        table[120] = process(120, 100, browser)
        host = FakeHost(table, HOME)
        host.argv[120] = [browser, '--headless', '--remote-debugging-pipe']
        self.assertEqual(host.providers(), {'codex': 1})
        self.assertEqual(host.signals, [])
        record = host.reap()
        self.assertEqual(sorted({pid for pid, _ in host.signals}), [110, 111, 112, 113, 114, 115, 116, 117, 118])
        self.assertEqual({name for _, name in host.signals}, {'SIGTERM'})
        self.assertEqual((record['processCount'], record['sparedBrowserCount'], record['survivors']), (9, 1, []))
        for pid in (1, 100, 101, 120, 200):
            self.assertIn(pid, host.table)
        self.assertNotIn(CODEX, json.dumps(record))

    def test_the_service_s_own_tunnel_beside_idle_codex_is_neither_named_nor_stopped(self):
        table = m3_tree()
        tunnel = HOME + '/tools/cloudflared/2026.5.2/darwin-arm64/cloudflared'
        table[140] = process(140, 100, tunnel)
        host = FakeHost(table, HOME)
        host.argv[140] = [tunnel, 'tunnel', '--no-autoupdate', '--loglevel', 'info', '--output', 'default', 'run']
        self.assertEqual(host.providers(), {'codex': 1})
        host.reap()
        self.assertEqual(sorted({pid for pid, _ in host.signals}), [110, 111, 112, 113, 114, 115, 116, 117, 118])
        self.assertIn(140, host.table)
        for pid in list(host.table):  # Only the tunnel is left: nothing for the fallback to name.
            if pid not in (1, 100, 101, 140, 200):
                del host.table[pid]
        self.assertEqual(host.providers(), {})

    def test_a_terminal_or_anything_unnamed_keeps_every_process_running(self):
        cases = {
            'an open terminal': {130: process(130, 100, '/bin/zsh')},
            'a command left in a terminal': {130: process(130, 100, '/bin/zsh'),
                                             131: process(131, 130, '/opt/homebrew/bin/node')},
            'another provider': {130: process(130, 100, '/Users/someone/.local/bin/claude')},
            'a root-owned helper': {130: process(130, 100, '/usr/libexec/helper', uid=0)},
            'another owner beneath codex': {130: process(130, 110, '/opt/homebrew/bin/node', uid=502)},
            'a work caffeinate': {130: process(130, 100, '/usr/bin/caffeinate')},
        }
        for name, extra in cases.items():
            with self.subTest(case=name):
                table = m3_tree()
                table.update(copy.deepcopy(extra))
                host = FakeHost(table, HOME)
                if 'caffeinate' in name:
                    host.argv[130] = ['/usr/bin/caffeinate', '-i', 'npm', 'test']
                with self.assertRaisesRegex(AssertionError, 'descendants'):
                    host.providers()
                with self.assertRaisesRegex(AssertionError, 'descendants'):
                    host.reap()
                self.assertEqual(host.signals, [])

    def test_codex_run_for_a_task_is_not_an_idle_server(self):
        host = FakeHost(m3_tree(), HOME)
        host.argv[110] = [CODEX, 'exec', '--json', 'fix the build']
        with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
            host.reap()
        self.assertEqual(host.signals, [])

    def test_the_guard_stops_the_reap_before_the_next_signal(self):
        host = FakeHost(m3_tree(), HOME)
        report, guarded = {}, []

        def guard():
            guarded.append(len(host.signals))
            if len(host.signals) == 2:
                raise AssertionError(idle_agents.NOT_ALLOWED)
        with self.assertRaisesRegex(AssertionError, 'normal update'):
            host.reap(report=report, guard=guard)
        self.assertEqual([pid for pid, _ in host.signals], [110, 111])
        self.assertEqual(len(report['signals']), 2)

    def test_a_restarted_service_stops_the_reap(self):
        host = FakeHost(m3_tree(), HOME)

        def restart(pid, number):
            if pid == 112:
                host.table[100] = process(100, 1, NODE, started='Mon Oct 19 10:00:00 2026')
        host.before_signal = restart
        with self.assertRaisesRegex(AssertionError, 'Owned service process identity changed'):
            host.reap()


SCHEMA = """
CREATE TABLE projection_projects(project_id TEXT PRIMARY KEY);
CREATE TABLE projection_threads(thread_id TEXT PRIMARY KEY);
CREATE TABLE orchestration_events(stream_id TEXT, payload TEXT);
CREATE TABLE orchestration_v2_events(thread_id TEXT, payload TEXT);
CREATE TABLE orchestration_v2_projection_runs(run_id TEXT PRIMARY KEY, thread_id TEXT, status TEXT);
CREATE TABLE orchestration_v2_projection_runtime_requests(request_id TEXT, status TEXT);
CREATE TABLE orchestration_v2_effect_outbox(effect_id TEXT, status TEXT);
CREATE TABLE orchestration_v2_projection_provider_sessions(session_id TEXT, status TEXT);
CREATE TABLE orchestration_v2_projection_nodes(node_id TEXT PRIMARY KEY, thread_id TEXT, run_id TEXT, kind TEXT, status TEXT, started_at TEXT);
CREATE TABLE orchestration_v2_projection_provider_threads(provider_thread_id TEXT PRIMARY KEY, thread_id TEXT, payload_json TEXT);
CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT PRIMARY KEY, deleted_at TEXT, archived_at TEXT);
CREATE TABLE orchestration_v2_projection_turn_items(turn_item_id TEXT PRIMARY KEY, thread_id TEXT, run_id TEXT, type TEXT, status TEXT, payload_json TEXT);
CREATE TABLE orchestration_v2_thread_history_compactions(thread_id TEXT PRIMARY KEY, kind TEXT);
CREATE TABLE unguarded_cache(value TEXT);
"""
T0 = datetime.datetime(2026, 10, 19, 9, 0, tzinfo=datetime.timezone.utc)


def m1_tree(table):
    """What m1 showed on December 1, 2026, beside M3's Codex tree: warm Claude Code processes
    the service keeps for idle threads, directly beneath it, with nothing beneath them."""
    for pid in (150, 151, 152):
        table[pid] = process(pid, 100, CLAUDE)
    return table


class SnapshotFallback(unittest.TestCase):
    """update.py idle_agent_refusal and the --snapshot command line around it."""

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.home = pathlib.Path(temporary.name).resolve()
        self.own = self.home / '.specwithcode' / 'm3'
        (self.own / 'updates').mkdir(parents=True)
        (self.own / 'userdata').mkdir()
        self.db = self.own / 'userdata' / 'statev2.sqlite'
        self.sql(SCHEMA + "INSERT INTO orchestration_v2_projection_runs VALUES ('r0', 't', 'completed');"
                 "INSERT INTO orchestration_v2_projection_provider_sessions VALUES ('s0', 'ready');")
        self.settings(installAutomatically=True, installMode='normal', quietMinutes=10)
        self.runtime(100)
        patcher = mock.patch.object(update.pathlib.Path, 'home', return_value=self.home)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.host = FakeHost(m3_tree(), str(self.own))
        self.service = {'owner': mock.Mock(uid=501), 'home': self.home, 'own': self.own, 'node': pathlib.Path(NODE),
                        'content': {'ProgramArguments': self.host.args}, 'runtime': {'pid': 100}}
        for name, value in (('_service', mock.Mock(return_value=self.service)),
                            ('read_processes', self.host.processes),
                            ('idle_providers', functools.partial(quiescence.idle_providers, **self.host.readers())),
                            ('reap_descendants', mock.Mock(side_effect=functools.partial(
                                quiescence.reap_descendants, signaler=self.host.kill, clock=lambda: self.host.now,
                                sleeper=self.host.sleep, **self.host.readers())))):
            patcher = mock.patch.object(update, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def sql(self, script):
        db = sqlite3.connect(str(self.db))
        db.executescript(script)
        db.commit()
        db.close()

    def settings(self, **values):
        (self.own / 'updates/config.json').write_text(json.dumps(values))

    def runtime(self, pid):
        (self.own / 'userdata/server-runtime.json').write_text(json.dumps({'pid': pid, 'host': '127.0.0.1', 'port': 8319}))

    @property
    def marker(self):
        return self.own / 'updates' / idle_agents.MARKER

    def refuse(self, minutes=0, error='Owned service has unexpected descendants', report=None):
        return update.idle_agent_refusal('m3', AssertionError(error), report,
                                         now=T0 + datetime.timedelta(minutes=minutes))

    def records(self):
        receipts = self.own / 'updates' / 'receipts'
        return [json.loads(path.read_text()) for path in sorted(receipts.glob('idle-agents-*.json'))] \
            if receipts.exists() else []

    def test_idle_codex_is_stopped_after_the_quiet_window_then_the_snapshot_decides(self):
        self.assertEqual(self.refuse(0), 'REFUSAL idle-agents codex=1 wait=600')
        marker = json.loads(self.marker.read_text())
        self.assertEqual((marker['servicePid'], marker['idleSince']), (100, T0.isoformat()))
        self.assertEqual(self.marker.stat().st_mode & 0o777, 0o600)
        self.assertEqual(self.refuse(4), 'REFUSAL idle-agents codex=1 wait=360')
        self.assertEqual(json.loads(self.marker.read_text())['idleSince'], T0.isoformat())
        update.reap_descendants.assert_not_called()
        self.assertEqual(self.host.signals, [])
        self.assertEqual(self.refuse(10), 'REFUSAL idle-agents codex=1 stopped=9')
        call = update.reap_descendants.call_args
        self.assertEqual(call.args, (100, 501, NODE, self.host.args))
        select = call.kwargs['select']
        self.assertIs(select.func, quiescence.idle_provider_trees)
        self.assertEqual(select.keywords, {'leftovers': True})
        self.assertEqual(sorted({pid for pid, _ in self.host.signals}), [110, 111, 112, 113, 114, 115, 116, 117, 118])
        for pid in (100, 101, 200):
            self.assertIn(pid, self.host.table)
        self.assertFalse(self.marker.exists())
        [record] = self.records()
        self.assertEqual((record['result'], record['reason'], record['servicePid'], record['providers']),
                         ('reaped', 'idle-agents', 100, {'codex': 1}))
        self.assertEqual(len(record['signals']), 9)
        # Nothing left beneath the service: the next snapshot no longer refuses for processes.
        quiescence._owned_tree(self.host.processes(), 100, 501, NODE, str(self.own))

    def test_a_first_sighting_never_stops_anything_even_with_no_quiet_time(self):
        self.settings(installAutomatically=True, installMode='normal', quietMinutes=0)
        self.assertEqual(self.refuse(0), 'REFUSAL idle-agents codex=1 wait=1')
        self.assertEqual(self.refuse(0), 'REFUSAL idle-agents codex=1 stopped=9')

    def test_new_rows_or_another_service_start_the_quiet_window_again(self):
        changes = {
            'a new message': lambda: self.sql("INSERT INTO orchestration_v2_events VALUES ('t', 'x');"),
            'a new thread': lambda: self.sql("INSERT INTO projection_threads VALUES ('t2');"),
            # The record is from an earlier service process (the same pid's start differs).
            'another service': lambda: self.marker.write_text(json.dumps(
                dict(json.loads(self.marker.read_text()), servicePid=4242))),
            'a malformed record': lambda: self.marker.write_text('[]'),
            'a future-dated record': lambda: self.marker.write_text(json.dumps(
                dict(json.loads(self.marker.read_text()), idleSince='2026-10-19T10:00:00+00:00'))),
        }
        for name, change in changes.items():
            with self.subTest(change=name):
                self.setUp()
                self.refuse(0)
                change()
                self.assertEqual(self.refuse(10), 'REFUSAL idle-agents codex=1 wait=600')
                self.assertEqual(json.loads(self.marker.read_text())['idleSince'],
                                 (T0 + datetime.timedelta(minutes=10)).isoformat())
                self.assertEqual(self.host.signals, [])

    def test_bookkeeping_and_unguarded_rows_do_not_restart_it(self):
        self.refuse(0)
        # A thread waiting on a usage limit checks availability every five minutes.
        self.sql("INSERT INTO orchestration_events VALUES ('t', 'availability'); INSERT INTO unguarded_cache VALUES ('x');")
        # History retention folds an idle thread: it writes a marker and no session runs.
        self.sql("INSERT INTO orchestration_v2_thread_history_compactions VALUES ('t', 'horizon');")
        self.assertEqual(self.refuse(10), 'REFUSAL idle-agents codex=1 stopped=9')

    def test_work_in_the_database_keeps_waiting_and_restarts_the_window(self):
        cases = {
            'a running run': "INSERT INTO orchestration_v2_projection_runs VALUES ('r1', 't', 'running');",
            'a queued message': "INSERT INTO orchestration_v2_projection_runs VALUES ('r1', 't', 'queued');",
            'a pending request': "INSERT INTO orchestration_v2_projection_runtime_requests VALUES ('q', 'pending');",
            'an unfinished effect': "INSERT INTO orchestration_v2_effect_outbox VALUES ('e', NULL);",
            'an active session': "INSERT INTO orchestration_v2_projection_provider_sessions VALUES ('s1', 'working');",
        }
        for name, script in cases.items():
            with self.subTest(work=name):
                self.setUp()
                self.refuse(0)
                self.sql(script)
                with self.assertRaisesRegex(AssertionError, idle_agents.NOT_ALLOWED):
                    self.refuse(10)
                self.assertFalse(self.marker.exists())
                update.reap_descendants.assert_not_called()
                self.assertEqual(self.host.signals, [])

    def test_only_a_normal_update_that_may_install_now_stops_anything(self):
        cases = {
            'automatic installs off': dict(installAutomatically=False, installMode='normal'),
            'update now (forced)': dict(installAutomatically=True, installMode='force',
                                        installRequestedAt='2026-10-19T08:00:00Z'),
            'request cancelled': dict(installAutomatically=False, installMode='normal',
                                      installRequestedAt='2026-10-19T08:00:00Z', installCancelledAt='2026-10-19T08:01:00Z'),
            'no settings': None,
        }
        for name, settings in cases.items():
            with self.subTest(case=name):
                self.setUp()
                self.refuse(0)
                if settings is None:
                    (self.own / 'updates/config.json').unlink()
                else:
                    self.settings(**settings)
                with self.assertRaisesRegex(AssertionError, idle_agents.NOT_ALLOWED):
                    self.refuse(10)
                self.assertFalse(self.marker.exists())
                self.assertEqual(self.host.signals, [])
        # A pending normal request may install even with automatic installs off.
        self.setUp()
        self.settings(installAutomatically=False, installMode='normal', installRequestedAt='2026-10-19T08:00:00Z',
                      installCancelledAt='2026-10-19T07:00:00Z')
        self.refuse(0)
        self.assertEqual(self.refuse(10), 'REFUSAL idle-agents codex=1 stopped=9')

    def m1(self):
        m1_tree(self.host.table)
        for pid in (150, 151, 152):
            self.host.argv[pid] = list(SDK_CLAUDE)

    def test_warm_idle_codex_and_claude_with_no_active_turn_is_quiet(self):
        """m1: Pause running work off, a requested install, nothing running, waiting or queued."""
        self.m1()
        self.settings(installAutomatically=True, installMode='normal', quietMinutes=10,
                      installRequestedAt='2026-10-19T08:00:00Z', installCancelledAt='2026-10-18T08:00:00Z')
        self.assertEqual(self.refuse(0), 'REFUSAL idle-agents claude=3 codex=1 wait=600')
        self.assertEqual(self.host.signals, [])
        self.assertEqual(self.refuse(10), 'REFUSAL idle-agents claude=3 codex=1 stopped=12')
        self.assertEqual(sorted({pid for pid, _ in self.host.signals}),
                         [110, 111, 112, 113, 114, 115, 116, 117, 118, 150, 151, 152])
        for pid in (100, 101, 200):
            self.assertIn(pid, self.host.table)
        quiescence._owned_tree(self.host.processes(), 100, 501, NODE, str(self.own))

    def test_an_active_turn_is_busy(self):
        self.m1()
        self.refuse(0)
        self.sql("INSERT INTO orchestration_v2_projection_runs VALUES ('r1', 't', 'running');")
        with self.assertRaisesRegex(AssertionError, idle_agents.NOT_ALLOWED):
            self.refuse(10)
        self.assertFalse(self.marker.exists())
        update.reap_descendants.assert_not_called()
        self.assertEqual(self.host.signals, [])

    def test_an_open_user_terminal_beside_warm_providers_is_busy(self):
        self.m1()
        self.refuse(0)
        self.host.table[130] = process(130, 100, '/bin/zsh')  # node-pty shell the person has open.
        self.host.argv[130] = ['-zsh']
        with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
            self.refuse(10)
        self.assertFalse(self.marker.exists())
        self.assertEqual(self.host.signals, [])

    def test_a_subagent_or_background_task_after_its_turn_is_busy(self):
        """A Claude subagent can outlive its root turn with no process of its own and no
        pendingBackgroundTasks entry (review of #1169, rounds 1 to 4): every live one counts."""
        cases = {
            'a live subagent of a working run': (
                "INSERT INTO orchestration_v2_projection_runs VALUES ('r2', 't2', 'waiting');"
                "INSERT INTO orchestration_v2_projection_nodes VALUES ('n', 't2', 'r2', 'subagent', 'running', NULL);"),
            'a live subagent of a completed run': (
                "INSERT INTO orchestration_v2_projection_nodes VALUES ('n', 't', 'r0', 'subagent', 'running', NULL);"
                "INSERT INTO orchestration_v2_projection_provider_threads VALUES ('p', 't', '{\"pendingBackgroundTasks\": []}');"),
            'a pending subagent dated before the service started': (
                "INSERT INTO orchestration_v2_projection_nodes VALUES ('n', 't', 'r0', 'subagent', 'pending', '2020-01-01T00:00:00Z');"),
            'pending background tasks': (
                "INSERT INTO orchestration_v2_projection_provider_threads VALUES "
                "('p', 't', '{\"pendingBackgroundTasks\": [{\"id\": \"a\"}]}');"),
        }
        for name, script in cases.items():
            with self.subTest(work=name):
                self.setUp()
                self.m1()
                self.refuse(0)
                self.sql(script)
                with self.assertRaisesRegex(AssertionError, idle_agents.NOT_ALLOWED):
                    self.refuse(10)
                update.reap_descendants.assert_not_called()
                self.assertEqual(self.host.signals, [])
        # Finished subagents and empty background rosters do not count.
        self.setUp()
        self.m1()
        self.sql("INSERT INTO orchestration_v2_projection_nodes VALUES ('n1', 't', 'r0', 'subagent', 'completed', NULL);"
                 "INSERT INTO orchestration_v2_projection_provider_threads VALUES ('p', 't', '{\"pendingBackgroundTasks\": []}');")
        self.refuse(0)
        self.assertEqual(self.refuse(10), 'REFUSAL idle-agents claude=3 codex=1 stopped=12')

    def test_a_provider_with_a_controlling_terminal_is_a_person_s_terminal(self):
        """Review round 4: a shell in an app terminal can exec Claude (or Codex) with the SDK's
        arguments and keep its pid, parent and terminal."""
        for pid in (152, 110):
            with self.subTest(pid=pid):
                self.setUp()
                self.m1()
                KERNEL[pid] = (0.0, True)
                with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
                    self.refuse(0)
                self.assertEqual(self.host.signals, [])

    def test_a_command_on_a_terminal_beneath_codex_is_live_work(self):
        """Review round 5: Codex keeps a command running on a PTY after its turn completes."""
        self.m1()
        self.refuse(0)
        KERNEL[115] = (time.time() - quiescence.IDLE_CODEX_LEFTOVER_MIN_AGE + 60, True)
        with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
            self.refuse(10)
        self.assertFalse(self.marker.exists())
        self.assertEqual(self.host.signals, [])

    def test_only_codex_s_own_helpers_may_sit_beneath_it(self):
        """Review round 6: an MCP helper can start a command that outlives its tool call, with no
        terminal and no item; only the helpers an idle Codex keeps are stopped with it."""
        for pid, parent, executable in ((160, 114, '/bin/sleep'), (160, 110, '/bin/sleep'),
                                        (160, 114, '/opt/homebrew/bin/node'), (160, 110, '/bin/zsh')):
            with self.subTest(parent=parent, executable=executable):
                self.setUp()
                self.m1()
                self.refuse(0)
                self.host.table[pid] = process(pid, parent, executable)
                KERNEL[pid] = (time.time() - 3600, False)  # An hour old: may still be someone's preview.
                with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
                    self.refuse(10)
                self.assertEqual(self.host.signals, [])

    def test_an_old_leftover_beneath_idle_codex_is_stopped_with_it(self):
        """m1, 2026-12-08: two `python3 -m http.server` previews a finished turn left beneath a
        Codex app-server up for 26 hours kept 1.1.63 waiting for quiet forever. With no work in
        the database, a leftover older than IDLE_CODEX_LEFTOVER_MIN_AGE, on a terminal or not,
        is stopped with its idle server after the quiet window."""
        old = time.time() - 26 * 3600
        for terminal in (False, True):
            with self.subTest(terminal=terminal):
                self.setUp()
                self.m1()
                for pid, parent in ((160, 110), (161, 114), (162, 160)):
                    self.host.table[pid] = process(pid, parent, '/usr/bin/python3')
                    KERNEL[pid] = (old, terminal)
                self.assertEqual(self.refuse(0), 'REFUSAL idle-agents claude=3 codex=1 wait=600')
                self.assertEqual(self.host.signals, [])
                self.assertEqual(self.refuse(10), 'REFUSAL idle-agents claude=3 codex=1 stopped=15')
                for pid in (110, 160, 161, 162):
                    self.assertNotIn(pid, self.host.table)
                for pid in (100, 101, 200):
                    self.assertIn(pid, self.host.table)

    def test_an_old_leftover_waits_while_thread_work_is_live(self):
        """Age alone never stops anything: an active turn or a running item keeps it."""
        self.m1()
        self.host.table[160] = process(160, 110, '/usr/bin/python3')
        KERNEL[160] = (time.time() - 26 * 3600, False)
        self.refuse(0)
        self.sql("INSERT INTO orchestration_v2_projection_runs VALUES ('r1', 't', 'running');")
        with self.assertRaisesRegex(AssertionError, idle_agents.NOT_ALLOWED):
            self.refuse(10)
        self.assertEqual(self.host.signals, [])
        self.assertIn(160, self.host.table)

    def test_only_the_idle_agents_fallback_admits_old_leftovers(self):
        """Review of #1422: database_restart reads no background items, so idle_providers (its
        default) never admits a leftover, however old."""
        self.m1()
        self.host.table[160] = process(160, 110, '/usr/bin/python3')
        KERNEL[160] = (time.time() - 26 * 3600, False)
        with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
            self.host.providers()
        self.assertEqual(quiescence.idle_providers(100, 501, NODE, self.host.args, leftovers=True,
                                                   **self.host.readers()), {'codex': 1, 'claude': 3})

    def test_a_non_helper_that_exits_before_its_kernel_read_still_waits(self):
        """Review of #1422: only a known helper that exited is skipped; a short-lived command
        beneath Codex restarts the quiet window as before."""
        self.m1()
        self.host.table[160] = process(160, 114, '/usr/bin/git')
        quiescence.KERNEL_PROCESS, saved = (lambda pid: None if pid == 160 else (0.0, False)), quiescence.KERNEL_PROCESS
        self.addCleanup(setattr, quiescence, 'KERNEL_PROCESS', saved)
        GONE.add(160)
        with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
            self.refuse(0)
        self.assertEqual(self.host.signals, [])

    def test_an_old_process_beneath_a_claude_server_still_waits(self):
        """The leftover rule is Codex's only: a Claude server with a background shell keeps waiting."""
        self.m1()
        self.host.table[160] = process(160, 150, '/usr/bin/python3')
        KERNEL[160] = (time.time() - 26 * 3600, False)
        with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
            self.refuse(0)
        self.assertEqual(self.host.signals, [])

    def test_a_helper_the_kernel_cannot_read_waits_unless_it_exited(self):
        self.m1()
        quiescence.KERNEL_PROCESS, saved = (lambda pid: None if pid == 116 else (0.0, False)), quiescence.KERNEL_PROCESS
        self.addCleanup(setattr, quiescence, 'KERNEL_PROCESS', saved)
        with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
            self.refuse(0)
        GONE.add(116)  # It exited between ps and the kernel read: nothing to stop.
        self.assertEqual(self.refuse(1), 'REFUSAL idle-agents claude=3 codex=1 wait=600')

    def test_running_background_items_after_the_turn_are_busy(self):
        cases = {
            'a command Codex keeps running': ('command_execution', 'running', '{}', 'r0'),
            'a dynamic tool': ('dynamic_tool', 'running', '{"input": {}}', 'r0'),
            'a persistent monitor (it keeps the session open)': (
                'dynamic_tool', 'running', '{"input": {"persistent": true}}', 'r0'),
            'an archived thread': ('command_execution', 'running', '{}', 'r0'),
            'a deleted thread (its detach may have failed)': ('dynamic_tool', 'running', '{"input": {"persistent": true}}', 'r0'),
            'a subagent item': ('subagent', 'waiting', '{}', None),
        }
        for name, (kind, status, payload, run) in cases.items():
            with self.subTest(item=name):
                self.setUp()
                self.m1()
                self.refuse(0)
                db = sqlite3.connect(str(self.db))
                if name == 'an archived thread':  # Its work may still run.
                    db.execute("INSERT INTO orchestration_v2_projection_threads VALUES ('t', NULL, '2026-10-19T08:00:00Z')")
                if name.startswith('a deleted thread'):
                    db.execute("INSERT INTO orchestration_v2_projection_threads VALUES ('t', '2026-10-19T08:00:00Z', NULL)")
                db.execute("INSERT INTO orchestration_v2_projection_turn_items VALUES ('i', 't', ?, ?, ?, ?)",
                           (run, kind, status, payload))
                db.commit()
                db.close()
                with self.assertRaisesRegex(AssertionError, idle_agents.NOT_ALLOWED):
                    self.refuse(10)
                self.assertEqual(self.host.signals, [])
        # Finished items and a rolled-back run's item do not count.
        self.setUp()
        self.m1()
        self.sql("INSERT INTO orchestration_v2_projection_runs VALUES ('rb', 't', 'rolled_back');"
                 "INSERT INTO orchestration_v2_projection_turn_items VALUES ('a', 't', 'r0', 'command_execution', 'completed', '{}');"
                 "INSERT INTO orchestration_v2_projection_turn_items VALUES ('b', 't', 'rb', 'command_execution', 'running', '{}');")
        self.refuse(0)
        self.assertEqual(self.refuse(10), 'REFUSAL idle-agents claude=3 codex=1 stopped=12')

    def test_a_server_started_during_the_window_starts_it_again(self):
        """Review round 5: a capability probe that starts late in the window, even with a clock
        step that makes its birth look old, is a new server: the window starts again."""
        self.m1()
        self.assertEqual(self.refuse(0), 'REFUSAL idle-agents claude=3 codex=1 wait=600')
        self.host.table[153] = process(153, 100, CLAUDE)
        self.host.argv[153] = list(SDK_CLAUDE)
        KERNEL[153] = (time.time() - 3600, False)
        self.assertEqual(self.refuse(10), 'REFUSAL idle-agents claude=4 codex=1 wait=600')
        self.assertEqual(self.host.signals, [])

    def test_a_server_started_during_the_reap_stops_it(self):
        self.m1()
        self.refuse(0)

        def server_appears(pid, number):
            if 153 not in self.host.table:
                self.host.table[153] = process(153, 100, CLAUDE)
                self.host.argv[153] = list(SDK_CLAUDE)
        self.host.before_signal = server_appears
        with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
            self.refuse(10)
        self.assertIn(153, self.host.table)
        self.assertNotIn(153, {pid for pid, _ in self.host.signals})

    def test_a_provider_the_kernel_cannot_read_keeps_waiting(self):
        self.m1()
        quiescence.KERNEL_PROCESS, saved = (lambda pid: None if pid == 151 else (0.0, False)), quiescence.KERNEL_PROCESS
        self.addCleanup(setattr, quiescence, 'KERNEL_PROCESS', saved)
        with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
            self.refuse(0)
        self.assertEqual(self.host.signals, [])

    def test_a_shell_that_starts_during_the_reap_stops_it(self):
        self.m1()
        self.refuse(0)
        started = []

        def shell_appears(pid, number):
            if not started and pid in (110, 111, 112, 113, 114, 115, 116, 117, 118, 150, 151, 152):
                started.append(pid)
                self.host.table[160] = process(160, 152, '/bin/zsh')
        self.host.before_signal = shell_appears
        with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
            self.refuse(10)
        for pid in (152, 160):
            self.assertIn(pid, self.host.table)
        self.assertNotIn(152, {pid for pid, _ in self.host.signals})

    def test_a_claude_that_just_started_is_not_idle(self):
        """The capability probe also runs as the SDK starts Claude; it lasts at most 25 s."""
        self.m1()
        KERNEL[152] = (time.time() - 5, False)
        with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
            self.refuse(0)
        # Its age comes from the kernel's UTC birth: a TZ override changes nothing.
        with mock.patch.dict(os.environ, {'TZ': 'JST-9'}):
            with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
                self.refuse(0)
        self.assertEqual(self.host.signals, [])

    def test_a_background_shell_beneath_a_warm_claude_is_busy(self):
        """m1: idle Claude threads held `sleep` loops and a merge watcher a turn left running."""
        self.m1()
        self.host.table[160] = process(160, 151, '/bin/zsh')
        self.host.table[161] = process(161, 160, '/usr/bin/python3')
        for minutes in (0, 10):
            with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
                self.refuse(minutes)
        self.assertFalse(self.marker.exists())
        self.assertEqual(self.host.signals, [])
        for pid in (150, 151, 152, 160, 161):
            self.assertIn(pid, self.host.table)

    def test_a_terminal_keeps_waiting_and_restarts_the_window(self):
        self.refuse(0)
        self.host.table[130] = process(130, 100, '/bin/zsh')
        with self.assertRaisesRegex(AssertionError, 'unexpected descendants'):
            self.refuse(10)
        self.assertFalse(self.marker.exists())
        del self.host.table[130]
        self.assertEqual(self.refuse(11), 'REFUSAL idle-agents codex=1 wait=600')
        self.assertEqual(self.host.signals, [])

    def test_other_refusals_restart_the_window_only_for_work(self):
        self.refuse(0)
        for error in (AssertionError('Owned process identities changed during inventory'),
                      AssertionError('Process executable unavailable'), sqlite3.OperationalError('database is locked')):
            with self.subTest(error=repr(error)):
                self.assertIsNone(update.idle_agent_refusal('m3', error, now=T0))
                self.assertTrue(self.marker.exists())
        self.assertIsNone(self.refuse(5, error='Native work is not idle'))
        self.assertFalse(self.marker.exists())
        update._service.assert_called_once_with('m3')

    def test_work_that_starts_during_the_reap_stops_it_and_the_record_says_what_was_sent(self):
        self.refuse(0)

        def work_starts(pid, number):
            if pid == 112:
                self.sql("INSERT INTO orchestration_v2_projection_runs VALUES ('r9', 't', 'running');")
        self.host.before_signal = work_starts
        report = {}
        with self.assertRaisesRegex(AssertionError, idle_agents.NOT_ALLOWED):
            self.refuse(10, report=report)
        self.assertEqual([pid for pid, _ in self.host.signals], [110, 111, 112])
        [record] = self.records()
        self.assertEqual((record['result'], len(record['signals'])), ('refused', 3))

    def test_a_service_that_restarts_during_the_reap_gets_no_further_signal(self):
        self.refuse(0)

        def restart(pid, number):
            if pid == 111:
                self.runtime(4242)
        self.host.before_signal = restart
        with self.assertRaisesRegex(AssertionError, 'Owned service process identity changed'):
            self.refuse(10)
        self.assertEqual([pid for pid, _ in self.host.signals], [110, 111])

    def snapshot_cli(self):
        target = self.home / 'snapshot.json'
        err = io.StringIO()
        with mock.patch.object(update, 'snapshot', side_effect=AssertionError('Owned service has unexpected descendants')), \
                mock.patch.object(update, 'refusal_line', return_value='REFUSAL descendants codex=1 node=3'), \
                mock.patch('sys.argv', ['update.py', '--identity', 'm3', '--snapshot', str(target)]), \
                contextlib.redirect_stderr(err):
            with self.assertRaises(SystemExit) as caught:
                update.main()
        self.assertEqual(caught.exception.code, 1)
        self.assertFalse(target.exists())
        return err.getvalue().strip().splitlines()

    def test_the_snapshot_command_prints_the_idle_agents_line_last(self):
        lines = self.snapshot_cli()
        self.assertIn('AssertionError: Owned service has unexpected descendants', lines)
        self.assertRegex(lines[-1], r'^REFUSAL idle-agents codex=1 wait=\d+$')
        # A terminal: the usual line, nothing stopped.
        self.host.table[130] = process(130, 100, '/bin/zsh')
        self.assertEqual(self.snapshot_cli()[-1], 'REFUSAL descendants codex=1 node=3')
        self.assertEqual(self.host.signals, [])


class AgentText(unittest.TestCase):
    def test_the_agent_says_what_the_update_waits_for(self):
        reason = update_agent.refusal_reason
        self.assertEqual(reason('Traceback ...\nREFUSAL idle-agents codex=1 wait=540\n', 'failed'),
                         ('waiting-for-quiet', 'Waiting for a quiet moment, then closing idle agent processes '
                          'so the update can install (codex)'))
        self.assertEqual(reason('REFUSAL idle-agents codex=2 stopped=9', 'failed'),
                         ('waiting-for-quiet', 'Closed idle agent processes; installing after a quiet moment (codex x2)'))
        self.assertEqual(reason('REFUSAL descendants codex=1 node=3 node_repl=4 zsh=1', 'failed'),
                         ('waiting-for-quiet', 'Waiting for open SpecWithCode terminals and agent processes to close '
                          '(codex, node x3, node_repl x4, zsh)'))

    def test_an_older_agent_still_shows_its_waiting_text(self):
        # Agents from before this change know no idle-agents code; the helper's traceback names
        # the descendants, so they keep saying what they said before.
        tail = ('AssertionError: Owned service has unexpected descendants\nREFUSAL idle-agents codex=1 wait=600\n')
        phrase = next(message for key, message in update_agent.WAITING_REASONS if key in tail)
        self.assertEqual(phrase, update_agent.WAITING_REASONS[1][1])


if __name__ == '__main__':
    unittest.main()
