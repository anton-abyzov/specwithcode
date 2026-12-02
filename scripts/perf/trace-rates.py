#!/usr/bin/env python3
"""Per-minute rates from SpecWithCode service trace files.

The service samples its busiest spans (1 kept in 50), so counting kept spans
undercounts them. This adds the counts in each `trace.sampling.summary` record
to the kept spans, then prints per-minute rates for git processes, SQL
statements, HTTP requests and RPC calls, and the time lost to gaps between
service spans (a rough reading of how long the event loop was held).

Usage:
  trace-rates.py <folder-or-files...> [--from HH:MM] [--to HH:MM] [--top N] [--json]
  trace-rates.py --self-test

Copy the trace files first (they rotate every few minutes) and never point this
at a running service's database folder.
"""

import argparse
import collections
import datetime
import glob
import json
import os
import sys
import tempfile

SUMMARY = "trace.sampling.summary"
GROUPS = (
    ("git processes", lambda name: name == "runGitCommand"),
    ("SQL statements", lambda name: name == "sql.execute"),
    ("HTTP requests served", lambda name: name.startswith("http.server ")),
    ("RPC calls served", lambda name: name.startswith("ws.rpc.")),
)


def read_records(paths):
    for path in paths:
        with open(path, encoding="utf-8", errors="replace") as handle:
            for line in handle:
                try:
                    record = json.loads(line)
                    record["_end"] = int(record["endTimeUnixNano"]) / 1e9
                except (ValueError, KeyError, TypeError):
                    continue
                yield record


def minute_of_day(value):
    hours, minutes = value.split(":")
    return int(hours) * 60 + int(minutes)


def in_window(end, start, stop):
    local = datetime.datetime.fromtimestamp(end)
    minute = local.hour * 60 + local.minute
    if start is not None and stop is not None and start > stop:
        # A window that crosses midnight.
        return minute >= start or minute < stop
    return (start is None or minute >= start) and (stop is None or minute < stop)


def rates(records, start=None, stop=None):
    counts = collections.Counter()
    git_operations = collections.Counter()
    server_ends = []
    first = last = None
    for record in records:
        end = record["_end"]
        if not in_window(end, start, stop):
            continue
        first = end if first is None else min(first, end)
        last = end if last is None else max(last, end)
        name = record.get("name", "")
        attributes = record.get("attributes") or {}
        if name == SUMMARY:
            for dropped_name, value in (attributes.get("sampling.dropped") or {}).items():
                counts[dropped_name] += value[0] if isinstance(value, list) else int(value)
            continue
        counts[name] += 1
        if record.get("type") == "effect-span":
            server_ends.append(end)
        operation = attributes.get("git.operation")
        if operation:
            git_operations[operation] += 1
    minutes = max((last - first) / 60, 1 / 60) if first is not None else 0
    server_ends.sort()
    gap_seconds = sum(
        later - earlier
        for earlier, later in zip(server_ends, server_ends[1:])
        if later - earlier > 0.5
    )
    return {
        "minutes": round(minutes, 2),
        "counts": counts,
        "gitOperationsKept": git_operations,
        "gapSecondsPerMinute": round(gap_seconds / minutes, 1) if minutes else 0,
    }


def report(result, top):
    minutes = result["minutes"]
    counts = result["counts"]
    lines = [f"window: {minutes} minutes"]
    if not minutes:
        return lines + ["no spans in the window"]
    lines.append(f"time in gaps over 0.5 s between service spans: {result['gapSecondsPerMinute']} s/min")
    for label, matches in GROUPS:
        total = sum(count for name, count in counts.items() if matches(name))
        lines.append(f"{label}: {total / minutes:.0f}/min")
    lines.append("")
    lines.append(f"top {top} span names, per minute (kept plus sampled out):")
    for name, count in counts.most_common(top):
        lines.append(f"  {count / minutes:8.0f}  {name}")
    kept = result["gitOperationsKept"]
    if kept:
        total = sum(kept.values())
        lines.append("")
        lines.append("git operations among kept spans (slow ones are over-represented):")
        for name, count in kept.most_common(top):
            lines.append(f"  {100 * count / total:5.1f}%  {name}")
    return lines


def expand(paths):
    files = []
    for path in paths:
        if os.path.isdir(path):
            files.extend(sorted(glob.glob(os.path.join(path, "server.trace.ndjson*"))))
        else:
            files.append(path)
    return files


def self_test():
    base = 1_800_000_000

    def span(name, offset, kind="effect-span", attributes=None):
        nanos = str(int((base + offset) * 1e9))
        return json.dumps(
            {
                "type": kind,
                "name": name,
                "startTimeUnixNano": nanos,
                "endTimeUnixNano": nanos,
                "attributes": attributes or {},
            }
        )

    lines = [
        span("runGitCommand", 0),
        span("GitVcsDriver.readConfigValue", 0, attributes={"git.operation": "GitVcsDriver.readConfigValue"}),
        span("ws.rpc.server.probe", 10),
        span("RpcClient.server.probe", 10, kind="otlp-span"),
        span("runGitCommand", 60),
        span(SUMMARY, 120, attributes={"sampling.dropped": {"runGitCommand": [98, 1.5], "sql.execute": [400, 2]}}),
        "not json",
    ]
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "server.trace.ndjson")
        with open(path, "w", encoding="utf-8") as handle:
            handle.write("\n".join(lines) + "\n")
        result = rates(read_records(expand([folder])))
    assert result["minutes"] == 2.0, result["minutes"]
    assert result["counts"]["runGitCommand"] == 100, result["counts"]
    assert result["counts"]["sql.execute"] == 400
    assert result["gitOperationsKept"]["GitVcsDriver.readConfigValue"] == 1
    # Gaps of 10 s and 50 s between service spans over two minutes; the browser's span
    # and the summary record are not service work.
    assert result["gapSecondsPerMinute"] == 30.0, result["gapSecondsPerMinute"]
    text = "\n".join(report(result, 5))
    assert "git processes: 50/min" in text, text
    assert "SQL statements: 200/min" in text, text
    print("trace-rates self-test passed")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("paths", nargs="*")
    parser.add_argument("--from", dest="start")
    parser.add_argument("--to", dest="stop")
    parser.add_argument("--top", type=int, default=25)
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--self-test", action="store_true")
    arguments = parser.parse_args()
    if arguments.self_test:
        return self_test()
    files = expand(arguments.paths)
    if not files:
        parser.error("no trace files found")
    result = rates(
        read_records(files),
        minute_of_day(arguments.start) if arguments.start else None,
        minute_of_day(arguments.stop) if arguments.stop else None,
    )
    if arguments.json:
        print(json.dumps({**result, "counts": dict(result["counts"]), "gitOperationsKept": dict(result["gitOperationsKept"])}))
    else:
        print("\n".join(report(result, arguments.top)))


if __name__ == "__main__":
    sys.exit(main())
