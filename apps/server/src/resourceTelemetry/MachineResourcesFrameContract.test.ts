import { describe, expect, it } from "@effect/vitest";
import {
  MachineResourcesFrame,
  type MachineProcessRow,
  type ResourceMonitorMachineSnapshotEvent,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";

// The web's pure helpers, fed what the socket delivers: the server's frame after the JSON codec.
import {
  leaderboardNotice,
  leaderboardRows,
  ownerActionItems,
  pillState,
  processesByOwner,
} from "../../../web/src/components/machineResources/machineResources.logic.ts";
import {
  advanceMachineResources,
  emptyMachineResourcesState,
  frameFor,
  type MachineResourcesContext,
  type MachineResourcesReading,
  type MachineResourcesState,
} from "./MachineResourceModel.ts";

const SERVER = 100;
const AGENT = 200;
const TERMINAL = 300;
const T0 = 1_000_000;
const INTERVAL = 5_000;

const row = (pid: number, ppid: number, cpuTimeMs: number): MachineProcessRow => ({
  pid,
  ppid,
  startTimeMs: T0 - 60_000 + pid,
  name: `proc-${pid}`,
  readable: true,
  cpuTimeMs,
  childCpuTimeMs: 0,
  memoryBytes: 1_000_000,
});

const sample = (index: number): ResourceMonitorMachineSnapshotEvent => ({
  version: 4,
  type: "machineSnapshot",
  requestId: `r-${index}`,
  sampledAtUnixMs: T0 + index * INTERVAL,
  collectionDurationMicros: 1,
  memoryMetric: "footprint",
  host: {
    cpuCount: 8,
    cpuUtilization: 3 / 8,
    totalMemoryBytes: 16_000_000_000,
    availableMemoryBytes: 10_000_000_000,
  },
  unreadableProcessCount: 0,
  processes: [
    row(SERVER, 1, 0),
    // Three cores busy from the second sample on: hot after 15 s.
    row(AGENT, SERVER, index * 3 * INTERVAL),
    row(TERMINAL, SERVER, 0),
  ],
});

const context: MachineResourcesContext = {
  roots: [
    {
      key: "agent",
      pid: AGENT,
      registeredAtMs: T0,
      owner: { kind: "thread", threadId: "t-1", role: "agent" },
    },
    {
      key: "term",
      pid: TERMINAL,
      registeredAtMs: T0,
      owner: { kind: "thread", threadId: "t-1", role: "terminal", terminalId: "term-1" },
    },
  ],
  threads: new Map([
    [
      "t-1",
      {
        threadId: "t-1",
        title: "Thread one",
        projectId: "project-1",
        worktreePath: null,
        working: true,
        activeRunId: "run-1",
      },
    ],
  ]),
  persi: { serverPid: SERVER },
  previewRoots: [],
  platform: "darwin",
  intervalMs: INTERVAL,
};

const codec = Schema.toCodecJson(MachineResourcesFrame);
const encode = Schema.encodeSync(codec);
const decode = Schema.decodeUnknownSync(codec);

/** What the web receives: encoded, sent as JSON text, parsed and decoded. */
const overTheWire = (frame: MachineResourcesFrame): MachineResourcesFrame =>
  decode(JSON.parse(JSON.stringify(encode(frame))));

function hotReading(): MachineResourcesReading {
  let state: MachineResourcesState = emptyMachineResourcesState;
  let reading: MachineResourcesReading | undefined;
  for (let index = 0; index < 5; index += 1) {
    const next = advanceMachineResources(state, sample(index), context);
    state = next.state;
    reading = { status: "ok", model: next.model };
  }
  return reading!;
}

describe("machine resource frames across the socket (AC-09, AC-11, AC-12)", () => {
  it("a summary frame decodes and drives the pill's hot-thread state", () => {
    const frame = overTheWire(frameFor("summary", hotReading()));
    if (!("summary" in frame)) throw new Error("expected a summary frame");
    expect(frame.summary.hotOwnerId).toBe("thread:t-1");
    const pill = pillState(frame.summary);
    expect(pill?.tone).toBe("hot-persi");
    expect(pill?.hotOwner?.id).toBe("thread:t-1");
    expect(pill?.ariaLabel).toContain("of 8 cores");
  });

  it("a snapshot frame decodes into leaderboard rows and the server's own actions", () => {
    const frame = overTheWire(frameFor("full", hotReading()));
    if (!("snapshot" in frame)) throw new Error("expected a snapshot frame");
    const rows = leaderboardRows(frame.snapshot, "cpu", "all");
    expect(rows[0]?.owner.id).toBe("thread:t-1");
    expect(rows[0]?.flagged).toBe(true);
    expect(rows.some((entry) => entry.owner.kind === "system")).toBe(true);

    const owner = rows[0]!.owner;
    expect(owner.actions).toEqual(expect.arrayContaining(["stop-thread", "close-terminal"]));
    const processes = processesByOwner(frame.snapshot.processes, "cpu").get(owner.id) ?? [];
    const items = ownerActionItems(owner, processes, true);
    // Every button the web offers is an action the server listed, with the ids it checks.
    for (const item of items) expect(owner.actions).toContain(item.action);
    expect(items.find((item) => item.action === "close-terminal")?.terminalId).toBe("term-1");
    expect(items.map((item) => item.action)).toContain("stop-thread");
  });

  it("an unavailable frame decodes into the leaderboard's plain reason and no pill", () => {
    const reading: MachineResourcesReading = {
      status: "unavailable",
      reason: "The resource monitor stopped.",
      readAtMs: T0,
      intervalMs: INTERVAL,
      memoryMetric: "footprint",
    };
    const frame = overTheWire(frameFor("full", reading));
    if (!("snapshot" in frame)) throw new Error("expected a snapshot frame");
    expect(pillState(frame.snapshot)).toBeNull();
    expect(
      leaderboardNotice({
        machineName: "Machine A",
        connected: true,
        capability: true,
        diagnosticsAccess: "granted",
        error: null,
        summary: frame.snapshot,
      }),
    ).toBe("Machine A cannot read its resources right now: The resource monitor stopped.");
  });
});
