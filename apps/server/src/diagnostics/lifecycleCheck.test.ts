import { describe, expect, it } from "vite-plus/test";

import { checkServerLifecycle } from "./lifecycleCheck.ts";

const line = (record: Record<string, unknown>) => JSON.stringify(record);
const options = { timeZone: "America/New_York" };

describe("doctor: server process", () => {
  it("is fine with no record", () => {
    expect(checkServerLifecycle("")).toEqual({
      level: "ok",
      title: "Server process: no fatal errors, stalls or forced exits",
      details: [],
    });
  });

  it("fails on a fatal error whose exit had to be forced, naming the error", () => {
    const text = [
      line({
        time: "2026-12-05T20:37:29.820Z",
        pid: 82293,
        kind: "fatal",
        role: "server",
        errorName: "Error",
        message: "read ECONNRESET",
        stack:
          "Error: read ECONNRESET\n    at Pipe.onStreamRead (node:internal/stream_base_commons:216:20)",
      }),
      line({ time: "2026-12-05T20:37:29.821Z", pid: 82293, kind: "exit-unexpected", code: 1 }),
      line({ time: "2026-12-05T20:37:35Z", pid: 82293, kind: "forced-exit", reason: "exit" }),
    ].join("\n");

    const check = checkServerLifecycle(text, options);

    expect(check.level).toBe("fail");
    // The fatal error and the exit it caused are one crash.
    expect(check.title).toBe("Server process: 1 fatal error, 1 forced exit");
    expect(check.details).toEqual([
      "Dec 5, 3:37:29 PM (pid 82293): ended by Error: read ECONNRESET (at Pipe.onStreamRead (node:internal/stream_base_commons:216:20))",
      "Dec 5, 3:37:29 PM (pid 82293): exited with code 1 without being asked to stop",
      "Dec 5, 3:37:35 PM (pid 82293): began to exit, did not finish, and was ended from outside",
    ]);
  });

  it("fails on a stall, whether it ended or ended the server", () => {
    const stall = line({
      time: "2026-12-05T20:00:10Z",
      pid: 7,
      kind: "stall",
      stalledMs: 10_020,
      sample: "/home/logs/stalls/stall-7.sample.txt",
    });
    const recovered = line({
      time: "2026-12-05T20:00:14Z",
      pid: 7,
      kind: "stall-recovered",
      stalledMs: 14_200,
    });
    const exit = line({
      time: "2026-12-05T20:01:00Z",
      pid: 7,
      kind: "stall-exit",
      stalledMs: 60_050,
    });

    const ended = checkServerLifecycle([stall, recovered].join("\n"), options);
    expect(ended.level).toBe("fail");
    expect(ended.title).toBe("Server process: 1 stall");
    expect(ended.details).toEqual([
      "Dec 5, 3:00:10 PM (pid 7): event loop stalled for 10 s and counting; process sample: stalls/stall-7.sample.txt in the logs folder",
      "Dec 5, 3:00:14 PM (pid 7): the stall ended after 14 s",
    ]);

    const killed = checkServerLifecycle([stall, exit].join("\n"), options);
    expect(killed.level).toBe("fail");
    expect(killed.title).toBe("Server process: 1 exit after a stall, 1 stall");
    expect(killed.details.at(-1)).toBe(
      "Dec 5, 3:01:00 PM (pid 7): event loop stalled for 60 s; the server ended itself so it could be restarted",
    );
  });

  it("names a stall's end when its start is outside the window", () => {
    const text = [
      line({ time: "2026-12-05T19:59:50Z", pid: 7, kind: "stall", stalledMs: 10_020 }),
      line({ time: "2026-12-05T20:00:14Z", pid: 7, kind: "stall-recovered", stalledMs: 34_200 }),
    ].join("\n");

    const check = checkServerLifecycle(text, {
      ...options,
      sinceMs: Date.parse("2026-12-05T20:00:00Z"),
    });

    expect(check.level).toBe("fail");
    expect(check.title).toBe("Server process: 1 stall that ended");
    // Inside the window both lines are one stall, counted once.
    expect(checkServerLifecycle(text, options).title).toBe("Server process: 1 stall");
  });

  it("looks only at the window and never at one-shot commands", () => {
    const text = [
      line({ time: "2026-12-05T10:00:00Z", pid: 1, kind: "forced-exit", reason: "stop" }),
      line({
        time: "2026-12-05T20:30:00Z",
        pid: 2,
        kind: "fatal",
        role: "cli",
        message: "bad flag",
      }),
    ].join("\n");

    expect(checkServerLifecycle(text, { sinceMs: Date.parse("2026-12-05T20:00:00Z") }).level).toBe(
      "ok",
    );
    expect(checkServerLifecycle(text, options).details).toEqual([
      "Dec 5, 5:00:00 AM (pid 1): did not finish stopping and was ended from outside",
    ]);
  });

  it("names its window, and counts an exit with no error behind it", () => {
    const text = [
      line({ time: "2026-12-04T10:00:00Z", pid: 1, kind: "forced-exit", reason: "stop" }),
      line({ time: "2026-12-05T20:30:00Z", pid: 2, kind: "exit-unexpected", code: 1 }),
      line({
        time: "2026-12-05T20:31:00Z",
        pid: 3,
        kind: "stall",
        stalledMs: 10_000,
        sample: "stalls/2026-12-05T20-31-00-000Z-stall-3.sample.txt",
      }),
    ].join("\n");
    const window = { sinceMs: Date.parse("2026-12-05T00:00:00Z"), window: "last 24 hours" };

    const check = checkServerLifecycle(text, { ...options, ...window });

    expect(check.title).toBe("Server process, last 24 hours: 1 unexpected exit, 1 stall");
    expect(check.details.at(-1)).toContain(
      "process sample: stalls/2026-12-05T20-31-00-000Z-stall-3.sample.txt in the logs folder",
    );
    expect(checkServerLifecycle("", window).title).toBe(
      "Server process, last 24 hours: no fatal errors, stalls or forced exits",
    );
  });

  it("shows the newest eight records", () => {
    const text = Array.from({ length: 12 }, (_, index) =>
      line({
        time: `2026-12-05T20:00:${String(index).padStart(2, "0")}Z`,
        pid: index,
        kind: "forced-exit",
        reason: "exit",
      }),
    ).join("\n");

    const check = checkServerLifecycle(text, options);

    expect(check.title).toBe("Server process: 12 forced exits");
    expect(check.details[0]).toBe("Showing the last 8 of 12 records.");
    expect(check.details).toHaveLength(9);
    expect(check.details.at(-1)).toContain("(pid 11)");
  });
});
