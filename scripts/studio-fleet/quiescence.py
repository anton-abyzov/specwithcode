"""Fail-closed process proof for an exact owned macOS service.

A capture is read-only. Argument bytes stay in memory; receipts contain only
identities and hashes. Two inventories bracket the argv lookups.

The one process an update may stop is the service's own headless server browser:
chrome-headless-shell from the service's own tools directory, started directly by
the owned service on one of its own profiles, plus that browser's helpers.
`assert_quiescence` stops it gracefully right before the restart and reports it.
The service's own SpecWithCode Connect tunnel (the managed cloudflared, see
_managed_tunnels) is infrastructure the restart replaces: it never keeps an update
waiting and is never signalled. Nor is the service's own resource monitor (the helper
of the release it runs, see _resource_monitors). Anything else beneath the service still
refuses the update. Two fallbacks stop more,
each between snapshots and never as part of one: `reap_descendants` for a held service
(Update now), and, with `select=idle_provider_trees`, the provider servers an idle
service keeps open between turns (a normal update, update.py idle_agent_refusal).
"""
if not __debug__:
    raise RuntimeError('Optimized Python is unsupported for owned-service safety checks')

import ctypes
import hashlib
import json
import os
import posixpath
import re
import signal
import struct
import subprocess
import sys
import time

import relay_ownership

UNEXPECTED_DESCENDANTS = 'Owned service has unexpected descendants'
OFFENDERS_SHOWN = 8


class UnexpectedDescendants(AssertionError):
    """A refusal that names the processes that tripped it: pid, parent pid and the executable's
    basename from ps comm, never argv. str() stays the fixed message every caller matches."""

    def __init__(self, offenders=(), message=UNEXPECTED_DESCENDANTS):
        super().__init__(message)
        offenders = list(offenders)
        self.total = len(offenders)
        self.offenders = [{'pid': item['pid'], 'parent': item['parent'],
                           'name': re.sub(r'[^A-Za-z0-9._+-]', '_', posixpath.basename(item['executable']))[:40] or '_'}
                          for item in offenders[:OFFENDERS_SHOWN]]

    def detail(self):
        shown = ', '.join('pid %d %s (parent %d)' % (item['pid'], item['name'], item['parent']) for item in self.offenders)
        more = self.total - len(self.offenders)
        return shown + (' and %d more' % more if more > 0 else '')


def offender_names(error):
    """`name=count ... pid:N ...` for a refusal that names its processes (UnexpectedDescendants), as
    update.py's REFUSAL line carries them; '' for any other error."""
    offenders = getattr(error, 'offenders', None) or []
    names = {}
    for item in offenders:
        names[item['name']] = names.get(item['name'], 0) + 1
    pairs = ' '.join('%s=%d' % pair for pair in sorted(names.items()))
    return (pairs + ' ' + ' '.join('pid:%d' % item['pid'] for item in offenders)).strip()


def parse_processes(value):
    processes = {}
    for line in value.splitlines():
        fields = line.split(None, 8)
        assert len(fields) == 9, 'Invalid process inventory'
        assert all(re.fullmatch(r'\d+', item) for item in fields[:2]), 'Invalid process identity'
        # macOS ps renders the built-in nobody account as -2. It is valid in
        # the machine inventory; the owned root and supervisor must match the installing UID.
        assert re.fullmatch(r'(?:\d+|-2)', fields[2]), 'Invalid process owner'
        pid, parent, uid = map(int, fields[:3])
        started = ' '.join(fields[3:8])
        assert re.fullmatch(r'[A-Za-z]{3} [A-Za-z]{3} \d{1,2} \d{2}:\d{2}:\d{2} \d{4}', started), 'Invalid process start time'
        assert pid not in processes and fields[8], 'Duplicate or missing process identity'
        processes[pid] = {'pid': pid, 'parent': parent, 'uid': uid,
                          'startedAt': started, 'executable': fields[8]}
    assert processes, 'Empty process inventory'
    return processes


# A loaded Mac (load average ~95 on M4) took more than 5 s to list processes and
# failed an install. Each attempt gets 30 s; one timed-out attempt is retried and a
# second timeout is raised unchanged, so callers still write their failure receipt.
PS_TIMEOUT_SECONDS = 30
PS_ATTEMPTS = 2


def read_processes():
    for attempt in range(1, PS_ATTEMPTS + 1):
        try:
            result = subprocess.run(['/bin/ps', '-ww', '-axo', 'pid=,ppid=,uid=,lstart=,comm='],
                                    capture_output=True, text=True, timeout=PS_TIMEOUT_SECONDS,
                                    env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C'})
        except subprocess.TimeoutExpired:
            if attempt == PS_ATTEMPTS:
                raise
            continue
        assert result.returncode == 0, 'Process inventory unavailable; output withheld'
        return parse_processes(result.stdout)


def parse_procargs2(value):
    """Decode actual kernel argv, rather than whitespace-ambiguous ps command text."""
    assert len(value) >= 5, 'Invalid supervisor arguments'
    argc = struct.unpack_from('=i', value)[0]
    assert 1 <= argc <= 4096, 'Invalid supervisor argument count'
    end = value.find(b'\0', 4)  # Kernel executable path, followed by NUL padding.
    assert end > 4, 'Missing supervisor executable'
    offset = end + 1
    while offset < len(value) and value[offset] == 0:
        offset += 1
    arguments = []
    for _ in range(argc):
        end = value.find(b'\0', offset)
        assert end >= offset, 'Truncated supervisor arguments'
        try:
            arguments.append(value[offset:end].decode('utf-8'))
        except UnicodeDecodeError:
            raise AssertionError('Invalid supervisor arguments') from None
        offset = end + 1
    return arguments  # Never inspect or return the environment following argv.


def _procargs2(pid):
    # macOS sys/sysctl.h: CTL_KERN=1, KERN_PROCARGS2=49.
    library = ctypes.CDLL(None, use_errno=True)
    mib = (ctypes.c_int * 3)(1, 49, pid)
    size = ctypes.c_size_t()
    assert library.sysctl(mib, 3, None, ctypes.byref(size), None, 0) == 0, 'Supervisor arguments unavailable'
    assert 0 < size.value <= 4 * 1024 * 1024, 'Invalid supervisor argument size'
    buffer = ctypes.create_string_buffer(size.value)
    assert library.sysctl(mib, 3, buffer, ctypes.byref(size), None, 0) == 0, 'Supervisor arguments unavailable'
    return buffer.raw[:size.value]


def read_argv(pid):
    return parse_procargs2(_procargs2(pid))


PROC_PIDPATHINFO_MAXSIZE = 4096  # macOS sys/proc_info.h: 4 * MAXPATHLEN.
# What a kernel read reports for a process ps listed that exited (or awaits reaping) before
# the read: the read failed, nothing was found wrong. A caller may retry the whole capture.
VANISHED_READS = frozenset({'Process executable unavailable', 'Supervisor arguments unavailable',
                            'Invalid supervisor argument size'})


def read_executable(pid):
    """The file a process actually runs, resolved by the kernel from its executable vnode
    (libproc proc_pidpath). Unlike ps comm or the argv copy on the process's own stack,
    the process cannot change it."""
    library = ctypes.CDLL('/usr/lib/libproc.dylib', use_errno=True)
    buffer = ctypes.create_string_buffer(PROC_PIDPATHINFO_MAXSIZE)
    length = library.proc_pidpath(ctypes.c_int(pid), buffer, ctypes.c_uint32(PROC_PIDPATHINFO_MAXSIZE))
    assert 0 < length < PROC_PIDPATHINFO_MAXSIZE, 'Process executable unavailable'
    try:
        return buffer.raw[:length].decode('utf-8')
    except UnicodeDecodeError:
        raise AssertionError('Process executable unavailable') from None


# Bounds on the server browser an update may stop: the shared browser plus a few
# persistent profiles, and their GPU/network/renderer helpers.
SERVER_BROWSER_MAX_BROWSERS = 8
SERVER_BROWSER_MAX_PROCESSES = 64
# Graceful stop, then a forced stop of the same verified processes, then refusal.
SERVER_BROWSER_STOP_SECONDS = 15
SERVER_BROWSER_KILL_SECONDS = 5


def studio_home_of(supervisor_argv):
    """The service's own home: the directory holding the verified launch.sh."""
    launcher = supervisor_argv[2]
    home = posixpath.dirname(launcher)
    assert posixpath.basename(launcher) == 'launch.sh' and posixpath.isabs(home) and home != '/', \
        'Supervisor launch path is not an owned Studio launcher'
    assert posixpath.normpath(home) == home, 'Supervisor launch path is not normalized'
    return home


def _server_browser_executable(home):
    # PreviewBrowser installs <base-dir>/tools/chrome-headless-shell/<platform>/<version>/.
    return re.compile(re.escape(home) + r'/tools/chrome-headless-shell/(?:mac-arm64|mac-x64)/'
                      r'\d{1,6}(?:\.\d{1,6}){0,3}/chrome-headless-shell')


# Playwright's throwaway profile for the shared browser, under the service's TMPDIR.
_TEMP_PROFILE = re.compile(r'/(?:private/)?(?:tmp|var/folders/[A-Za-z0-9_+-]{1,64}/[A-Za-z0-9_+-]{1,64}/T)'
                           r'/playwright_chromiumdev_profile-[A-Za-z0-9]{1,64}')


def _server_browser_argv(arguments, home):
    """A browser the service launched: headless, driven over a pipe, on its own profile."""
    headless = any(item == '--headless' or item.startswith('--headless=') for item in arguments)
    assert headless and '--remote-debugging-pipe' in arguments, \
        'Server browser was not launched by the owned service'
    profiles = [item[len('--user-data-dir='):] for item in arguments if item.startswith('--user-data-dir=')]
    assert len(profiles) == 1, 'Server browser profile unavailable'
    profile = profiles[0]
    own = home + '/userdata/server-browser/profiles/'
    if profile.startswith(own):
        name = profile[len(own):]
        assert name and '/' not in name and name not in {'.', '..'} and '\0' not in name, \
            'Server browser profile is outside the owned service'
        return
    assert _TEMP_PROFILE.fullmatch(profile), 'Server browser profile is outside the owned service'


def _server_browsers(processes, root_pid, uid, home, candidates):
    """The root's non-supervisor descendants, accepted only as the service's own browser.

    Top-level browsers are direct children of the owned root running the owned
    chrome-headless-shell; every other process must descend from one of them and run
    that same executable. Anything else is rejected.
    """
    executable = _server_browser_executable(home)
    browsers = [item for item in candidates if item['parent'] == root_pid]
    if len(browsers) > SERVER_BROWSER_MAX_BROWSERS or len(candidates) > SERVER_BROWSER_MAX_PROCESSES:
        raise UnexpectedDescendants(candidates)
    wrong = [item for item in browsers if not (item['uid'] == uid and executable.fullmatch(item['executable']))]
    owner = {item['pid'] for item in browsers} - {item['pid'] for item in wrong}
    for item in candidates:
        if item['pid'] in owner or item in wrong:
            continue
        top = item
        while top['parent'] != root_pid:
            top = processes[top['parent']]
        if not (top['pid'] in owner and item['uid'] == uid and item['executable'] == top['executable']):
            wrong.append(item)
    if wrong:
        raise UnexpectedDescendants(sorted(wrong, key=lambda item: item['pid']))
    return browsers


# The service's own SpecWithCode Connect tunnel (apps/server/src/cloud/ManagedEndpointRuntime.ts):
# the managed cloudflared the service installs under its tools directory
# (packages/shared/src/relayClient.ts: <base-dir>/tools/cloudflared/<version>/<platform>-<arch>/cloudflared)
# and starts directly with exactly these arguments; its token is in the environment, never argv.
# It runs for as long as the service does and the restart replaces it, so it is not work: it never
# keeps an update waiting, and no update or reap signals it. A PATH/override binary also needs
# the runtime's versioned relay_ownership record, bound to fresh kernel birth/executable/argv.
# Without that proof, other paths, arguments, terminal ancestry and child processes remain work.
MANAGED_TUNNEL_ARGUMENTS = ['tunnel', '--no-autoupdate', '--loglevel', 'info', '--output', 'default', 'run']
MANAGED_TUNNEL_MAX = 1


def _managed_tunnel_executable(home):
    return re.compile(re.escape(home) + r'/tools/cloudflared/\d{1,6}(?:\.\d{1,6}){0,3}/darwin-(?:arm64|x64)/cloudflared')


def _managed_tunnels(root_pid, uid, home, descendants):
    """The service's own tunnel among its descendants, by structure: a direct child of the root,
    owned by the service's user, running the owned cloudflared, with nothing beneath it. More than
    MANAGED_TUNNEL_MAX such processes are none of them. A capture also proves each one's kernel
    executable and argv (_assert_managed_tunnel). A non-managed path additionally needs the
    service-published receipt and its twice-checked current kernel identities."""
    if home is None:
        return []
    executable = _managed_tunnel_executable(home)
    parents = {item['parent'] for item in descendants}
    found = [item for item in descendants if item['parent'] == root_pid and item['uid'] == uid
             and executable.fullmatch(item['executable']) and item['pid'] not in parents]
    recorded = relay_ownership.recorded_pid(home, root_pid, uid, descendants)
    if recorded is not None and all(item['pid'] != recorded for item in found):
        found.extend(item for item in descendants if item['pid'] == recorded)
    return found if len(found) <= MANAGED_TUNNEL_MAX else []


def _assert_managed_tunnel(arguments, kernel_executable, tunnel, home):
    """The kernel argv and executable of a structurally matched tunnel: exactly the command
    ManagedEndpointRuntime starts, from the file ps listed. The owned download must be the
    listed file itself. A tunnel outside it is here only through relay_ownership.recorded_pid
    (_managed_tunnels), whose PATH binary may be a symlink (Homebrew): ps lists the symlink, the
    kernel the resolved file, so only that listed path is resolved before comparing."""
    listed = tunnel['executable']
    expected = listed if _managed_tunnel_executable(home).fullmatch(listed) else posixpath.realpath(listed)
    if not (isinstance(arguments, list) and len(arguments) == 1 + len(MANAGED_TUNNEL_ARGUMENTS)
            and posixpath.basename(arguments[0]) == 'cloudflared' and arguments[1:] == MANAGED_TUNNEL_ARGUMENTS
            and listed.startswith('/') and kernel_executable == expected):
        raise UnexpectedDescendants([tunnel])


# The service's own resource monitor (apps/server/src/resourceTelemetry/NativeTelemetryClient.ts):
# the helper a service archive carries beside its bin.mjs
# (scripts/studio-fleet/resource-monitor-helper.mjs: resource-monitor/<platform>-<arch>/
# studio-resource-monitor), started directly by the service with no arguments and restarted by
# it when it exits. It reads the machine and answers on a pipe, holds no database and ends when
# the service closes that pipe, so it is not work: it never keeps an update waiting and no
# update or reap signals it. Only the helper of a release in this user's release store counts,
# and a capture, a reap and the idle-provider read also need the kernel to show the helper of
# the release the service itself runs, started with no arguments and no terminal
# (_assert_resource_monitor). The same name anywhere else, a second copy, one started in a
# terminal or one with a process beneath it stays work.
RESOURCE_MONITOR_MAX = 1
_RESOURCE_MONITOR_TAIL = r'/releases/[0-9a-f]{20}/resource-monitor/darwin-(?:arm64|x64)/studio-resource-monitor'


def _release_stores(home):
    """Where this user's releases can be (studio_paths.install_root), from the service's home
    <user home>/<root>/<identity>: the install folder beside the identity homes and the legacy
    store, each also as the file system resolves it."""
    root = posixpath.dirname(home)
    user = posixpath.dirname(root)
    stores = [root + '/install']
    if user not in ('', '/'):
        stores += [user + '/.specwithcode/install', user + '/.local/share/specweave-studio']
    return sorted({item for store in stores for item in (store, posixpath.realpath(store))})


def _resource_monitor_executable(home):
    return re.compile('(?:' + '|'.join(re.escape(store) for store in _release_stores(home)) + ')' + _RESOURCE_MONITOR_TAIL)


def _resource_monitors(root_pid, uid, home, descendants):
    """The service's own resource monitor among its descendants, by structure: a direct child of
    the root, owned by the service's user, running the helper of a release in this user's
    release store, with nothing beneath it. More than RESOURCE_MONITOR_MAX such processes are
    none of them. A capture, a reap and the idle-provider read also prove it by kernel reads
    (_assert_resource_monitor)."""
    if home is None:
        return []
    executable = _resource_monitor_executable(home)
    parents = {item['parent'] for item in descendants}
    found = [item for item in descendants if item['parent'] == root_pid and item['uid'] == uid
             and executable.fullmatch(item['executable']) and item['pid'] not in parents]
    return found if len(found) <= RESOURCE_MONITOR_MAX else []


def _assert_resource_monitor(service_arguments, monitor, arguments, kernel_executable, known):
    """A structurally matched monitor is the helper of the release the service runs, as the
    service starts it: the service's kernel argv names <release>/bin.mjs (the verified launch.sh:
    node, then that file) and the monitor is the file beside it; its own kernel argv is that path
    alone; the kernel runs that file (ps lists the name a process chose, so a command started as
    `exec -a <helper path>` is refused here); and the kernel (`known`, kernel_process) shows it
    without a controlling terminal, so it is not one a person started in an app terminal. Node
    starts the helper by the resolved path of its own bin.mjs, so paths are resolved before
    comparing. Every read is required: one that is missing refuses."""
    listed = monitor['executable']
    release = posixpath.dirname(posixpath.dirname(posixpath.dirname(listed)))
    if not (isinstance(service_arguments, list) and len(service_arguments) >= 2
            and isinstance(service_arguments[1], str) and posixpath.basename(service_arguments[1]) == 'bin.mjs'
            and posixpath.isabs(service_arguments[1])
            and posixpath.realpath(posixpath.dirname(service_arguments[1])) == posixpath.realpath(release)
            and arguments == [listed]
            and isinstance(kernel_executable, str) and kernel_executable == posixpath.realpath(listed)
            and known is not None and known[1] is False):
        raise UnexpectedDescendants([monitor])


# The two ways the recorded service process can be gone. Both refuse. An exited one (stopped,
# booted out or restarted by launchd) is no longer there at all; a changed one is a listed
# process under that pid owned by another user. update.py turns an exit into a retryable refusal.
SERVICE_EXITED = 'Owned service process exited'
SERVICE_CHANGED = 'Owned service process identity changed'


def _owned_tree(processes, pid, uid, executable, home=None, check_browsers=True, supervisor_of=None, passing=None):
    """With a `passing` list (the page proof after a restart, update_apply), the service user's own
    descendants outside its server browser, tunnel and resource monitor go into it instead of
    refusing, for the caller to see exit (update_apply PageMode._children_exit); every other check
    is unchanged. Returns (root, parent, supervisor, browsers, others, tunnels, monitors)."""
    root = processes.get(pid)
    assert pid > 0, SERVICE_CHANGED
    assert root is not None, SERVICE_EXITED
    assert root['uid'] == uid, SERVICE_CHANGED
    assert root['executable'] == executable, 'Owned service executable changed'
    parent = processes.get(root['parent'])
    assert parent and parent['pid'] != pid, 'Owned service parent identity unavailable'
    descendants, pending = [], [pid]
    seen = {pid}
    while pending:
        parent_pid = pending.pop()
        for child in processes.values():
            if child['parent'] != parent_pid:
                continue
            assert child['pid'] not in seen, 'Invalid service process parentage'
            seen.add(child['pid'])
            descendants.append(child)
            pending.append(child['pid'])
    # The verified LaunchAgent requires exactly this supervisor, with no work
    # beneath it. Even idle native/MCP/repl resources require operator review.
    # The service's own server browser (see _server_browsers), its own tunnel (_managed_tunnels)
    # and its own resource monitor (_resource_monitors) are the exceptions.
    # The supervisor is a caffeinate started directly by the service; one started deeper (an
    # agent's `caffeinate -i npm test`) is work like any other. `supervisor_of` (the reap)
    # picks the one with the LaunchAgent's arguments when the service has several.
    caffeinates = [item for item in descendants if item['executable'] == '/usr/bin/caffeinate']
    supervisors = [item for item in caffeinates if item['parent'] == pid] or caffeinates
    if len(supervisors) > 1 and supervisor_of is not None:
        supervisors = supervisor_of(supervisors)
    assert len(supervisors) == 1, 'Owned service has unexpected or missing descendants'
    supervisor = supervisors[0]
    others = [item for item in descendants if item['pid'] != supervisor['pid']]
    assert not others or home is not None, 'Owned service has unexpected or missing descendants'
    assert supervisor['parent'] == pid and supervisor['uid'] == uid, 'Supervisor parent or owner changed'
    # The service's own tunnel is set apart: it is neither work nor stopped (_managed_tunnels).
    tunnels = _managed_tunnels(pid, uid, home, others)
    others = [item for item in others if item not in tunnels]
    # So is its own resource monitor (_resource_monitors): it runs for as long as the service does.
    monitors = _resource_monitors(pid, uid, home, others)
    others = [item for item in others if item not in monitors]
    if passing is not None and others:
        spared = _spared_browsers(processes, pid, uid, home, others)
        passing.extend(item for item in others if item['pid'] not in spared and item['uid'] == uid)
        others = [item for item in others if item['pid'] in spared or item['uid'] != uid]
    browsers = _server_browsers(processes, pid, uid, home, others) if others and check_browsers else []
    return (root, parent, supervisor, browsers, sorted(others, key=lambda item: item['pid']),
            sorted(tunnels, key=lambda item: item['pid']), sorted(monitors, key=lambda item: item['pid']))


def _hash(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def _identity(process):
    return {'pid': process['pid'], 'uid': process['uid'], 'startedAt': process['startedAt'],
            'identitySha256': _hash(process)}


def _capture(pid, uid, executable, supervisor_argv, process_reader, argv_reader, executable_reader=None, passing=None):
    """The verified tree plus the server-browser processes found in it (kept private). With a
    `passing` list, the owned children _owned_tree sets aside in either inventory are added to it."""
    assert type(uid) is int and uid > 0 and isinstance(pid, int) and not isinstance(pid, bool) and pid > 0
    assert executable.startswith('/') and supervisor_argv[:2] == ['/usr/bin/caffeinate', '-s'] and len(supervisor_argv) == 3
    assert supervisor_argv[2].startswith('/'), 'Supervisor launch path must be absolute'
    home = studio_home_of(supervisor_argv)
    process_reader = process_reader or read_processes
    argv_reader = argv_reader or read_argv
    def tree(found=None):
        return _owned_tree(process_reader(), pid, uid, executable, home,
                           passing=None if passing is None else found if found is not None else [])
    seen_first, seen_second = [], []
    first = tree(seen_first)
    executable_reader = executable_reader or read_executable

    def kernel(reader, target):
        try:
            return reader(target)
        except AssertionError:
            # A listed process that exited or was replaced before its read is churn, not a fault.
            assert tree() == first, 'Owned process identities changed during inventory'
            raise
    assert kernel(argv_reader, first[2]['pid']) == supervisor_argv, 'Supervisor arguments differ from the verified LaunchAgent'
    for browser in first[3]:
        _server_browser_argv(kernel(argv_reader, browser['pid']), home)
    for tunnel in first[5]:
        _assert_managed_tunnel(kernel(argv_reader, tunnel['pid']), kernel(executable_reader, tunnel['pid']), tunnel, home)
    for monitor in first[6]:
        _assert_resource_monitor(kernel(argv_reader, pid), monitor, kernel(argv_reader, monitor['pid']),
                                 kernel(executable_reader, monitor['pid']), KERNEL_PROCESS(monitor['pid']))
    for item in first[4]:
        # ps reports a name the process chose; the kernel resolves the file it actually runs.
        if kernel(executable_reader, item['pid']) != item['executable']:
            raise UnexpectedDescendants([item])
    second = tree(seen_second)
    assert first == second, 'Owned process identities changed during inventory'
    if passing is not None:
        known = {(item['pid'], item['startedAt']) for item in passing}
        for item in seen_first + seen_second:
            if (item['pid'], item['startedAt']) not in known:
                known.add((item['pid'], item['startedAt']))
                passing.append(item)
    root, parent, supervisor, browsers, others, _, _ = second
    proof = {'root': _identity(root), 'parentIdentitySha256': _hash(parent),
             'supervisor': _identity(supervisor), 'treeSha256': _hash([root, parent, supervisor]),
             'descendantCount': 1}
    if others:
        # Studio's own browser, safe to stop for the update. Identities only.
        proof['serverBrowser'] = {'browserCount': len(browsers), 'processCount': len(others),
                                  'browsers': [_identity(item) for item in browsers],
                                  'treeSha256': _hash(others)}
    return proof, browsers, others


def capture_quiescence(pid, uid, executable, supervisor_argv, *, process_reader=None, argv_reader=None,
                       executable_reader=None, passing=None):
    return _capture(pid, uid, executable, supervisor_argv, process_reader, argv_reader, executable_reader, passing)[0]


def quiescence_core(value):
    """The part of a proof that must not change before a restart: the service, its parent
    and its supervisor. The server browser may come and go; every capture re-verifies it."""
    if not isinstance(value, dict):
        return value  # Not a proof; compared whole, so any difference still fails.
    return {key: item for key, item in value.items() if key != 'serverBrowser'}


def _same_process(found, recorded):
    # A pid with the same start time, owner and executable is the same process, even
    # after its browser exited and launchd adopted it.
    return found is not None and all(found[key] == recorded[key] for key in ('pid', 'uid', 'startedAt', 'executable'))


def _still_running(processes, recorded):
    return [item for item in recorded if _same_process(processes.get(item['pid']), item)]


def _exited(process):
    # macOS ps names an exited process its parent has not reaped yet <defunct> or (name).
    return process['executable'] == '<defunct>' or bool(re.fullmatch(r'\([^/]{1,64}\)', process['executable']))


def stop_server_browser(pid, uid, executable, supervisor_argv, browsers, others, *, process_reader=None,
                        signaler=None, clock=None, sleeper=None, executable_reader=None, report=None):
    """Stop the verified server-browser trees: SIGTERM each top-level browser, wait, then
    SIGKILL only the tracked processes still running unchanged. Each signal follows a
    fresh inventory and a kernel executable check of the exact process (pid, start time,
    parent, owner and executable). A helper the browser starts while shutting down is
    tracked only when it runs the owned browser beneath a tracked browser process.

    `report`, when given, is filled as the stop proceeds (each signal sent), so a caller
    can record what happened even when this raises. Returns the completed record."""
    process_reader = process_reader or read_processes
    signaler = signaler or os.kill
    clock = clock or time.monotonic
    sleeper = sleeper or time.sleep
    executable_reader = executable_reader or read_executable
    home = studio_home_of(supervisor_argv)
    owned_browser = _server_browser_executable(home)
    started = clock()
    report = {} if report is None else report
    report.update(serverBrowser='stopping', browserCount=len(browsers), processCount=len(others),
                  browsers=[_identity(item) for item in browsers], signals=[])
    tracked = list(others)
    unverified = []  # Late processes whose executable could not be read: waited for, never signalled.

    def known(item):
        return any(all(item[key] == old[key] for key in ('pid', 'uid', 'startedAt')) for old in tracked)

    def late_helper(processes, item):
        """True for the owned browser beneath a tracked browser process; None when its
        executable cannot be read, as while it exits: it is neither tracked nor signalled,
        and the stop succeeds only once it is gone."""
        if item['uid'] != uid or not owned_browser.fullmatch(item['executable']):
            return False
        ancestor = processes.get(item['parent'])
        while ancestor is not None and ancestor['pid'] != pid:
            if _still_running(processes, [old for old in tracked if old['pid'] == ancestor['pid']]):
                try:
                    return executable_reader(item['pid']) == item['executable']
                except (AssertionError, OSError):
                    return None
            ancestor = processes.get(ancestor['parent'])
        return False

    def current():
        processes = process_reader()
        present = _owned_tree(processes, pid, uid, executable, home, check_browsers=False)[4]
        for item in present:
            if _exited(item) or known(item):
                continue
            accepted = late_helper(processes, item)
            assert accepted is not False, 'A new process started beneath the service while its browser stopped'
            if accepted:
                tracked.append(item)
            elif item not in unverified:
                unverified.append(item)
        return processes, present

    def signal_verified(targets, number):
        processes, _ = current()
        for item in _still_running(processes, targets):
            # Still beneath its recorded parent, or orphaned to launchd as its browser exited.
            assert processes[item['pid']]['parent'] in {item['parent'], 1}, \
                'Server browser identity changed before stopping'
            try:
                actual = executable_reader(item['pid'])
            except (AssertionError, OSError):
                # Exiting (the kernel has released its executable) or gone: never signalled
                # unverified; the stop waits for it and refuses if it stays.
                continue
            assert actual == item['executable'], 'Server browser identity changed before stopping'
            try:
                signaler(item['pid'], number)
            except ProcessLookupError:
                continue  # It exited after the check.
            report['signals'].append({'pid': item['pid'], 'startedAt': item['startedAt'],
                                      'signal': signal.Signals(number).name})

    def stopped_within(seconds):
        deadline = clock() + seconds
        while True:
            processes, present = current()
            # Done once no tracked or unverified process runs anywhere and the service has
            # only its supervisor.
            if not present and not _still_running(processes, tracked + unverified):
                return True
            if clock() >= deadline:
                return False
            sleeper(0.25)

    signal_verified(browsers, signal.SIGTERM)
    used = 'SIGTERM'
    if not stopped_within(SERVER_BROWSER_STOP_SECONDS):
        signal_verified(tracked, signal.SIGKILL)
        used = 'SIGKILL'
        assert stopped_within(SERVER_BROWSER_KILL_SECONDS), 'Studio server browser did not stop'
    report.update(serverBrowser='stopped', signal=used, lateHelperCount=len(tracked) - len(others),
                  unverifiedExitedCount=len(unverified),
                  stoppedInSeconds=round(max(0.0, clock() - started), 2))
    return dict(report)


def assert_quiescence(expected, executable, supervisor_argv, *, process_reader=None, argv_reader=None,
                      signaler=None, clock=None, sleeper=None, executable_reader=None, report=None):
    """Re-verify the owned tree right before a restart and stop the service's own server
    browser if one runs. Returns what was stopped, for the receipt; `report` (optional)
    holds the same record as it is built, for a failure receipt."""
    pid, uid = expected['root']['pid'], expected['root']['uid']
    actual, browsers, others = _capture(pid, uid, executable, supervisor_argv, process_reader, argv_reader,
                                        executable_reader)
    assert quiescence_core(actual) == quiescence_core(expected), 'Owned process prestate changed before restart'
    if not others:
        if report is not None:
            report.update(serverBrowser='not-running')
        return {'serverBrowser': 'not-running'}
    record = stop_server_browser(pid, uid, executable, supervisor_argv, browsers, others,
                                 process_reader=process_reader, signaler=signaler, clock=clock, sleeper=sleeper,
                                 executable_reader=executable_reader, report=report)
    after = _capture(pid, uid, executable, supervisor_argv, process_reader, argv_reader, executable_reader)[0]
    assert after == quiescence_core(expected), 'Owned process prestate changed while its browser stopped'
    return record


# Update now's fallback (update.py --reap): a graceful stop, then a forced stop of what is left.
REAP_TERM_SECONDS = 10
REAP_KILL_SECONDS = 5
# The whole reap, inventories included, ends within this; the agent allows the helper 120 s.
REAP_BUDGET_SECONDS = 60


def read_process(pid):
    """One process as read_processes lists it, or None once it is gone. A per-target
    re-check that costs one small ps, not a full inventory."""
    for attempt in range(1, PS_ATTEMPTS + 1):
        try:
            result = subprocess.run(['/bin/ps', '-ww', '-o', 'pid=,ppid=,uid=,lstart=,comm=', '-p', str(int(pid))],
                                    capture_output=True, text=True, timeout=PS_TIMEOUT_SECONDS,
                                    env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C'})
        except subprocess.TimeoutExpired:
            if attempt == PS_ATTEMPTS:
                raise
            continue
        if result.returncode == 1 and not result.stdout.strip():
            return None
        assert result.returncode == 0, 'Process inventory unavailable; output withheld'
        return parse_processes(result.stdout).get(pid)


def _spared_browsers(processes, root_pid, uid, home, others):
    """Pids of the service's own server browser among `others`; the apply step stops it itself."""
    owned_browser = _server_browser_executable(home)
    spared = set()
    for item in others:
        top = item
        while top['parent'] != root_pid:
            top = processes[top['parent']]
        if top['uid'] == uid and owned_browser.fullmatch(top['executable']) \
                and item['uid'] == uid and item['executable'] == top['executable']:
            spared.add(item['pid'])
    return spared


def _reap_inventory(pid, uid, executable, supervisor_argv, process_reader, argv_reader, executable_reader):
    """One inventory of the verified service for a reap: (processes, root, others, spared pids).
    The supervisor is the caffeinate the service started with the LaunchAgent's arguments."""
    home = studio_home_of(supervisor_argv)

    def supervisor_of(candidates):
        chosen = []
        for item in candidates:
            try:
                if argv_reader(item['pid']) == supervisor_argv:
                    chosen.append(item)
            except AssertionError:
                continue  # Exited before its read: not the supervisor.
        return chosen

    processes = process_reader()
    root, _, supervisor, _, others, _, monitors = _owned_tree(processes, pid, uid, executable, home,
                                                              check_browsers=False, supervisor_of=supervisor_of)
    assert argv_reader(supervisor['pid']) == supervisor_argv, 'Supervisor arguments differ from the verified LaunchAgent'
    for monitor in monitors:  # Spared only as the helper of the release the service runs, proved as in a capture.
        try:
            proof = (argv_reader(pid), monitor, argv_reader(monitor['pid']), executable_reader(monitor['pid']),
                     KERNEL_PROCESS(monitor['pid']))
        except (AssertionError, OSError):
            raise UnexpectedDescendants([monitor]) from None  # Unreadable, as while it exits: the next read settles it.
        _assert_resource_monitor(*proof)
    return processes, root, others, _spared_browsers(processes, pid, uid, home, others)


# A normal update's fallback (update.py idle_agent_refusal): the provider servers the service
# keeps open between turns, by the name they run as and the arguments that start them. Studio
# starts Codex as `codex app-server [launch args]` (apps/server/src/provider/codexLaunchArgs.ts),
# the native binary or the npm script run by node; its helpers (codex-code-mode-host, node_repl,
# MCP servers) run beneath it. Claude runs through the Claude Agent SDK as `claude --output-format
# stream-json --verbose --input-format stream-json [...]`, one warm process per thread. Only a
# direct child of the service running one of these may be stopped this way. A Claude process
# with anything beneath it holds a background shell a turn left running (a watcher, a server), so
# it keeps the update waiting, as Codex's helpers do not. A Claude process younger than
# IDLE_CLAUDE_MIN_AGE may be a capability probe still starting (ClaudeProvider: 25 s deadline),
# so it keeps the update waiting too, and so does any server the kernel shows with a controlling
# terminal or cannot read (kernel_process; off macOS nothing qualifies). A terminal is a shell the service
# starts itself (node-pty), so a terminal, and anything a person runs in one, never qualifies,
# nor does any process this table does not name: those keep the update waiting.
# name: (leading arguments, whether processes beneath the server belong to it).
IDLE_PROVIDER_SERVERS = {
    'codex': (('app-server',), True),
    'claude': (('--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json'), False),
}
# The helpers an idle Codex app-server keeps (M3 and m1): its code-mode host, node_repl, and
# node MCP servers directly beneath it; deeper down only the host and node_repl. Anything else
# beneath Codex (a command an MCP helper started after its tool returned) is live work. Helpers
# are known by executable basename only: a live command that names itself node_repl or
# codex-code-mode-host beneath Codex, with no durable item for its work, would still qualify.
CODEX_HELPERS = ({'codex-code-mode-host', 'node_repl', 'node'}, {'codex-code-mode-host', 'node_repl'})
# m1, 2026-12-08: two `python3 -m http.server` previews a finished Codex turn left beneath a
# Codex app-server up for 26 hours kept 1.1.63 waiting for quiet with no end. Anything else
# beneath Codex, or on a terminal there, still keeps an update waiting while it is younger than
# this by its kernel birth; once older it is a leftover of the idle server and is stopped with
# it. The caller has already found no active turn, running item, subagent or background task in
# the database (idle_agents.settled) and the quiet window still applies; only that caller opts
# in (`leftovers`), so database_restart, which reads no background items, never admits one. A process the person
# runs in an app terminal is never beneath Codex, so it never qualifies.
IDLE_CODEX_LEFTOVER_MIN_AGE = 6 * 3600  # seconds
IDLE_CLAUDE_MIN_AGE = 120  # seconds
IDLE_PROVIDER_MAX_SERVERS = 16
IDLE_PROVIDER_MAX_PROCESSES = 256


def idle_provider_server(arguments, kernel):
    """The provider whose server a process runs, from its kernel argv and the executable the
    kernel resolves for it; None for anything else."""
    if not isinstance(arguments, list) or len(arguments) < 2:
        return None
    rest = list(arguments[1:])
    if posixpath.basename(kernel) == 'node':
        name = re.sub(r'\.(?:c|m)?js$', '', posixpath.basename(rest.pop(0)))  # node <provider script> ...
    else:
        name, program = posixpath.basename(arguments[0]), posixpath.basename(kernel)
        if program != name and not program.startswith(name + '-'):  # Homebrew: codex -> codex-aarch64-apple-darwin
            return None
    lead = IDLE_PROVIDER_SERVERS.get(name, ((None,), False))[0]
    return name if tuple(rest[:len(lead)]) == lead else None


def kernel_process(pid):
    """(birth in epoch seconds, has a terminal) from the kernel (Darwin PROC_PIDTBSDINFO), else
    None. Birth is UTC with microseconds, so no time zone or DST reading applies; a process with a
    controlling terminal is one a person may be using (a shell in an app terminal can exec
    anything and keep its pid and parent)."""
    if sys.platform != 'darwin':
        return None
    try:
        library = ctypes.CDLL('/usr/lib/libproc.dylib', use_errno=True)
        value = relay_ownership.BsdInfo()
        if library.proc_pidinfo(pid, 3, 0, ctypes.byref(value), ctypes.sizeof(value)) != ctypes.sizeof(value):
            return None
    except (OSError, AttributeError):
        return None
    if value.pid != pid or value.seconds <= 0:
        return None
    terminal = (value.tdev != relay_ownership.NODEV or value.flags & relay_ownership.TTY_FLAGS != 0
                or value.tpgid != 0)
    return value.seconds + value.micros / 1e6, terminal


def process_gone(pid):
    """True once `pid` no longer exists (a helper that exited between ps and the kernel read)."""
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    except OSError:
        return False
    return False


KERNEL_PROCESS = kernel_process  # Tests replace these two.
PROCESS_GONE = process_gone


def _idle_server(item, name, now):
    """A provider server may be stopped only when the kernel shows it has no terminal, and a
    Claude one only once it is IDLE_CLAUDE_MIN_AGE old (a capability probe ends within 25 s)."""
    known = KERNEL_PROCESS(item['pid'])
    if known is None:
        return None
    birth, terminal = known
    if terminal or (name == 'claude' and now - birth < IDLE_CLAUDE_MIN_AGE):
        return None
    return name


def idle_provider_trees(processes, root_pid, uid, others, spared, argv_reader, executable_reader, now=None,
                        leftovers=False):
    """{pid: provider} for every process beneath the service's own idle provider servers (its
    server browser aside). Raises when anything else runs beneath the service: a terminal, what
    a person started in one, a background shell beneath a Claude server, or a process this
    module cannot name. `leftovers` admits old Codex leftovers (IDLE_CODEX_LEFTOVER_MIN_AGE): only
    for a caller that found no running item or background task in the database first."""
    servers, found = {}, {}
    now = time.time() if now is None else now
    for item in others:
        if item['pid'] in spared or _exited(item):
            continue
        top = item
        while top['parent'] != root_pid:
            top = processes[top['parent']]
        if top['pid'] not in servers:
            if top['uid'] != uid:
                raise UnexpectedDescendants([top])
            name = idle_provider_server(argv_reader(top['pid']), executable_reader(top['pid']))
            if name is not None:
                name = _idle_server(top, name, now)
            servers[top['pid']] = name
        name = servers[top['pid']]
        if name is None or item['uid'] != uid or (item is not top and not IDLE_PROVIDER_SERVERS[name][1]):
            raise UnexpectedDescendants([item])
        if item is not top:  # A helper on a terminal (Codex runs commands on a PTY) is live work,
            helper = name == 'codex' and posixpath.basename(item['executable']) in \
                CODEX_HELPERS[0 if item['parent'] == top['pid'] else 1]  # unless an old Codex leftover.
            if not helper and not (leftovers and name == 'codex'):
                raise UnexpectedDescendants([item])
            known = KERNEL_PROCESS(item['pid'])
            if known is None and helper and PROCESS_GONE(item['pid']):
                continue  # Only a known helper that exited is skipped; anything else waits.
            if known is None:
                raise UnexpectedDescendants([item])
            leftover = leftovers and name == 'codex' and now - known[0] >= IDLE_CODEX_LEFTOVER_MIN_AGE
            if not leftover and (known[1] or not helper):
                raise UnexpectedDescendants([item])
        found[item['pid']] = name
    if len(servers) > IDLE_PROVIDER_MAX_SERVERS or len(found) > IDLE_PROVIDER_MAX_PROCESSES:
        raise UnexpectedDescendants([item for item in others if item['pid'] in found])
    return found


def idle_providers(pid, uid, executable, supervisor_argv, *, process_reader=None, argv_reader=None,
                   executable_reader=None, servers=None, leftovers=False):
    """The idle provider servers beneath a verified service, as {provider: servers}; raises as
    idle_provider_trees does. `servers`, when given, receives {pid: kernel birth} of each
    server, so a caller can tell a server started since. Read-only: nothing is signalled."""
    argv_reader = argv_reader or read_argv
    executable_reader = executable_reader or read_executable
    processes, _, others, spared = _reap_inventory(pid, uid, executable, supervisor_argv,
                                                   process_reader or read_processes, argv_reader, executable_reader)
    found = idle_provider_trees(processes, pid, uid, others, spared, argv_reader, executable_reader,
                                leftovers=leftovers)
    names = {}
    for item_pid, name in found.items():
        if processes[item_pid]['parent'] == pid:
            names[name] = names.get(name, 0) + 1
            if servers is not None:
                known = KERNEL_PROCESS(item_pid)
                if known is None:
                    raise UnexpectedDescendants([processes[item_pid]])
                servers[item_pid] = known[0]
    return names


def managed_tunnel_pids(processes, root_pid, home, descendants):
    """Pids of the service's own tunnel among `descendants`, which never keeps an update waiting:
    a refusal does not name it."""
    return {item['pid'] for item in _managed_tunnels(root_pid, processes[root_pid]['uid'], home, descendants)}


def resource_monitor_pids(processes, root_pid, home, descendants):
    """Pids of the service's own resource monitor among `descendants`, which never keeps an
    update waiting: a refusal does not name it."""
    return {item['pid'] for item in _resource_monitors(root_pid, processes[root_pid]['uid'], home, descendants)}


def server_browser_pids(processes, root_pid, home, descendants):
    """Pids of the service's own server browser among `descendants` (processes beneath
    `root_pid`), which an update stops itself: a refusal names what else keeps it waiting."""
    return _spared_browsers(processes, root_pid, processes[root_pid]['uid'], home, descendants)


def latest_start(started):
    """The latest instant, in epoch seconds, a ps start time can name; None for one it cannot
    place. ps prints lstart to the whole second in the system zone (its environment sets no TZ),
    so the second's end is taken, and in a repeated hour (DST ending) the later reading. A time
    that does not exist there (DST starting) or reads back differently is None."""
    try:
        parsed = time.strptime(started, '%a %b %d %H:%M:%S %Y')
        readings = []
        for dst in (0, 1):
            moment = time.mktime(parsed[:8] + (dst,))
            local = time.localtime(moment)
            if local[:6] == parsed[:6] and local.tm_isdst == dst:
                readings.append(moment)
    except (ValueError, OverflowError):
        return None
    return max(readings) + 1 if readings else None


def started_before(cutoff):
    """A reap_descendants `select` for Update now's early reap (update.py --reap --stale): only
    the processes that started before `cutoff` (the hold's start, epoch seconds), and only when
    nothing beneath them started since. A process that started at or after it, one whose start
    cannot be placed, and every process above either are never chosen: they wait for the full
    reap. With TZ set, this process could read ps's local times in another zone: nothing is chosen."""
    def select(processes, root_pid, uid, others, spared, argv_reader, executable_reader):
        if 'TZ' in os.environ:
            return set()
        later = set()
        for item in others:
            ends = latest_start(item['startedAt'])
            if _exited(item) or (ends is not None and ends <= cutoff):
                continue
            while item['pid'] != root_pid and item['pid'] not in later:
                later.add(item['pid'])
                item = processes[item['parent']]
        return {item['pid'] for item in others} - later
    return select


def reap_descendants(pid, uid, executable, supervisor_argv, *, process_reader=None, argv_reader=None,
                     executable_reader=None, single_reader=None, signaler=None, clock=None, sleeper=None,
                     report=None, guard=None, select=None):
    """Stop what keeps a held service from updating: a provider that never answered its
    interrupt, or a command left running beneath a closed terminal.

    The service and its supervisor are verified as for a snapshot; the supervisor is the
    caffeinate the service started with the LaunchAgent's arguments, and any other caffeinate
    is work. Every other process beneath the service, except its own server browser, its own
    tunnel (_managed_tunnels) and its own resource monitor (_resource_monitors), is recorded by pid, owner, start time and the executable the
    kernel resolves; one whose executable cannot be read is never signalled. SIGTERM, then
    SIGKILL for what is still
    there. Each round takes one inventory; each signal goes to one pid, right after that pid
    alone is read again, and only while it still matches its record and is still beneath its
    recorded parent (or was adopted by launchd as that parent exited). `guard` (update.py:
    the service is still held for this request) runs before every signal and stops the reap
    by raising. The service, its parent and supervisor, and every process outside its tree are
    never signalled. The whole reap ends within REAP_BUDGET_SECONDS. `report` (optional) holds
    the record as it is built, so a failed reap still records what it sent. `select` (a normal
    update: idle_provider_trees; Update now's early reap: started_before) narrows the targets
    to the pids it returns, from the same inventory, and stops the reap by raising. Returns the
    record: identities (no argv), signals sent and survivors."""
    process_reader = process_reader or read_processes
    argv_reader = argv_reader or read_argv
    executable_reader = executable_reader or read_executable
    single_reader = single_reader or (read_process if process_reader is read_processes
                                      else lambda target: process_reader().get(target))
    signaler = signaler or os.kill
    clock = clock or time.monotonic
    sleeper = sleeper or time.sleep
    guard = guard or (lambda: None)
    assert type(uid) is int and uid > 0 and isinstance(pid, int) and not isinstance(pid, bool) and pid > 1
    started = clock()
    report = {} if report is None else report
    report.update(processCount=0, sparedBrowserCount=0, unverifiedCount=0, processes=[], signals=[],
                  survivors=[], budgetExceeded=False)
    processes, root, others, spared = _reap_inventory(pid, uid, executable, supervisor_argv, process_reader, argv_reader,
                                                      executable_reader)
    chosen = select(processes, pid, uid, others, spared, argv_reader, executable_reader) if select else None
    targets, unverified = [], 0
    for item in others:
        if item['pid'] in spared or _exited(item) or item['pid'] == os.getpid():
            continue
        if chosen is not None and item['pid'] not in chosen:
            continue
        try:
            kernel = executable_reader(item['pid']) if item['uid'] == uid else None
        except (AssertionError, OSError):
            kernel = None
        if kernel is None:
            unverified += 1
            continue
        targets.append(dict(item, kernel=kernel))
    report.update(processCount=len(targets), sparedBrowserCount=len(spared), unverifiedCount=unverified,
                  processes=[dict(_identity(item), name=posixpath.basename(item['kernel'])[:40]) for item in targets])

    def running():
        current = process_reader()
        assert _same_process(current.get(pid), root), 'Owned service process identity changed'
        return [item for item in targets if _same_process(current.get(item['pid']), item)]

    def signal_all(number, stop_at):
        for item in running():
            if clock() >= stop_at:
                report['budgetExceeded'] = True
                return
            guard()
            found = single_reader(item['pid'])  # This pid alone, read again right before its signal.
            if not _same_process(found, item) or found['parent'] not in {item['parent'], 1}:
                continue  # Gone, replaced or moved somewhere unproven: never signalled.
            try:
                if executable_reader(item['pid']) != item['kernel']:
                    continue
            except (AssertionError, OSError):
                continue  # Exiting: the kernel released its executable.
            try:
                signaler(item['pid'], number)
            except ProcessLookupError:
                continue
            report['signals'].append({'pid': item['pid'], 'startedAt': item['startedAt'],
                                      'signal': signal.Signals(number).name})

    def left_after(seconds):
        deadline = min(clock() + seconds, started + REAP_BUDGET_SECONDS)
        while True:
            left = running()
            if not left or clock() >= deadline:
                return left
            sleeper(0.25)

    if targets:
        # SIGTERM may use half the budget, so a hung provider always gets its SIGKILL.
        signal_all(signal.SIGTERM, started + REAP_BUDGET_SECONDS / 2)
        if left_after(REAP_TERM_SECONDS):
            signal_all(signal.SIGKILL, started + REAP_BUDGET_SECONDS)
            report['survivors'] = [{'pid': item['pid'], 'startedAt': item['startedAt']}
                                   for item in left_after(REAP_KILL_SECONDS)]
    return dict(report)
