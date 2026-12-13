#!/usr/bin/env python3
"""Frees a release that a lost runner left stuck on the release Mac.

    release_unstick.py --version 1.x.y --pid N [--staging-root DIR]

One thing, and nothing else: the stage lock. release.sh never takes over a lock whose holder is
gone ("review and remove that lock before resuming"). This is that review, done on the Mac itself:
the lock is moved aside only when it names exactly the pid the failed run printed (--pid), that
process no longer exists, and no release.sh for the version is running. The move is one rename, so
of two recoveries only one wins and a release that starts meanwhile makes its own new lock.

Prints one JSON object. Exit 0 when the stage is free to resume, 1 when it refuses.
"""
import argparse
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import uuid

VERSION = re.compile(r'1\.\d{1,4}\.\d{1,4}')


class Refused(Exception):
    pass


def alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except OSError:
        return True
    return True


def release_running(version, processes=None):
    """True when a release.sh for `version` is in the process table."""
    if processes is None:
        listed = subprocess.run(['ps', '-axo', 'command='], capture_output=True, text=True)
        if listed.returncode != 0:
            raise Refused('could not read the process table')
        processes = listed.stdout.splitlines()
    wanted = re.compile(r'release\.sh\s+(?:\S+\s+)*?%s(?:\s|$)' % re.escape(version))
    return any(wanted.search(line) for line in processes)


def free_lock(stage, pid, version, processes=None):
    lock = stage / 'lock'
    if not os.path.lexists(lock):
        return 'none'
    if lock.is_symlink() or not lock.is_dir():
        raise Refused('the lock is not a plain folder')
    try:
        holder = (lock / 'pid').read_text().strip()
    except OSError:
        raise Refused('the lock has no readable pid record; a run may be starting')
    if holder != str(pid):
        raise Refused('the lock names pid %s, not %s' % (holder or '(empty)', pid))
    if alive(pid):
        raise Refused('pid %s is still running' % pid)
    if release_running(version, processes):
        raise Refused('a release.sh for %s is running' % version)
    aside = stage / ('lock.stale-' + uuid.uuid4().hex)
    try:
        os.rename(lock, aside)
    except OSError:
        raise Refused('the lock changed while it was judged')
    # Judged again on the copy only this run holds: a holder that changed in between is put back.
    try:
        moved = (aside / 'pid').read_text().strip()
    except OSError:
        moved = ''
    if moved != str(pid):
        try:
            os.rename(aside, lock)
        except OSError:
            pass
        raise Refused('the lock changed while it was judged')
    shutil.rmtree(aside)
    return 'removed'


def unstick(root, version, pid, processes=None):
    if VERSION.fullmatch(version) is None:
        raise Refused('the version must look like 1.x.y')
    if pid < 2:
        raise Refused('the pid must be the one the failed run printed')
    root = pathlib.Path(root)
    stage = root / version
    if stage.is_symlink() or not stage.is_dir() or not (stage / 'release.json').is_file():
        raise Refused('no release.sh staging folder for %s on this machine' % version)
    return {'version': version, 'lock': free_lock(stage, pid, version, processes)}


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument('--version', required=True)
    parser.add_argument('--pid', required=True, type=int)
    parser.add_argument('--staging-root',
                        default=os.environ.get('RELEASE_STAGING_ROOT')
                        or str(pathlib.Path.home() / '.specwithcode' / 'release-staging'))
    args = parser.parse_args(argv)
    try:
        result = unstick(args.staging_root, args.version, args.pid)
    except Refused as error:
        print(json.dumps({'version': args.version, 'refused': str(error)}))
        return 1
    print(json.dumps(result))
    return 0


if __name__ == '__main__':
    sys.exit(main())
