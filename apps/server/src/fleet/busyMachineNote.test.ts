import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, type OrchestratorMcpMachineLoad } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import { busyMachineNote, formatBusyMachineNote } from "./busyMachineNote.ts";
import * as RemoteWorkers from "./RemoteWorkers.ts";

const load = (busyReasons: ReadonlyArray<string>): OrchestratorMcpMachineLoad => ({
  observedAt: "2026-12-11T05:40:00.000Z",
  activeRuns: 0,
  busy: busyReasons.length > 0,
  busyReasons: [...busyReasons],
});

type Status = "ready" | "grant_expiring" | "needs_grant" | "unreachable";

const run = (options: {
  readonly local?: OrchestratorMcpMachineLoad;
  readonly peers: ReadonlyArray<{
    readonly label: string;
    readonly status: Status;
    readonly load?: OrchestratorMcpMachineLoad;
    /** False: the machine has no copy of the project. */
    readonly holdsProject?: boolean;
  }>;
}) => {
  let probes = 0;
  const env = (label: string) => EnvironmentId.make(`env-${label}`);
  const remote: RemoteWorkers.RemoteWorkersShape = {
    ...RemoteWorkers.RemoteWorkers.defaultValue(),
    enabled: true,
    listMachines: (input) =>
      Effect.sync(() => {
        if (input.probe) probes += 1;
        return {
          local: { id: "local", label: "M5", environmentId: env("local") },
          machines: options.peers.map((peer) => ({
            id: peer.label,
            label: peer.label,
            environmentId: env(peer.label),
            status: peer.status,
            access: "full-access" as const,
            grantExpiresAt: null,
          })),
          projectWorkerMachine: null,
        };
      }),
    cachedMachineFacts: Effect.succeed(
      new Map(
        options.peers.flatMap((peer) =>
          peer.load === undefined ? [] : [[env(peer.label) as string, { load: peer.load }]],
        ),
      ),
    ),
    localMachineFacts: Effect.succeed(options.local === undefined ? {} : { load: options.local }),
  };
  const holders = new Set<string>(
    options.peers.filter((peer) => peer.holdsProject !== false).map((peer) => env(peer.label)),
  );
  return busyMachineNote(holders).pipe(
    Effect.provideService(RemoteWorkers.RemoteWorkers, remote),
    Effect.map((note) => ({ note, probes })),
  );
};

describe("busyMachineNote", () => {
  it.effect("says nothing while this machine is free or its load is unknown", () =>
    Effect.gen(function* () {
      const peers = [{ label: "M4", status: "ready" as const, load: load([]) }];
      expect((yield* run({ local: load([]), peers })).note).toBeUndefined();
      expect((yield* run({ peers })).note).toBeUndefined();
    }),
  );

  it.effect("names only machines that allow workers, hold the project and read free", () =>
    Effect.gen(function* () {
      const result = yield* run({
        local: load(["high CPU load (1.20/core)"]),
        peers: [
          { label: "M4", status: "ready", load: load([]) },
          { label: "Mini", status: "grant_expiring", load: load([]) },
          { label: "M1", status: "ready", load: load(["high CPU load (9.27/core)"]) },
          { label: "M3", status: "ready" },
          { label: "Win", status: "unreachable", load: load([]) },
          { label: "New", status: "needs_grant", load: load([]) },
          { label: "Bare", status: "ready", load: load([]), holdsProject: false },
        ],
      });
      expect(result.note).toBe(
        formatBusyMachineNote({
          label: "M5",
          busyReasons: ["high CPU load (1.20/core)"],
          free: ["M4", "Mini"],
        }),
      );
      expect(result.note).toContain("M5 is busy (high CPU load (1.20/core)).");
      expect(result.note).toContain(
        "Free now, with this project and allowing workers from here: M4, Mini.",
      );
      // A launch never waits on another machine for this note.
      expect(result.probes).toBe(0);
    }),
  );

  it.effect("leaves out a machine the launch just tried and could not use", () =>
    Effect.gen(function* () {
      const remote: RemoteWorkers.RemoteWorkersShape = {
        ...RemoteWorkers.RemoteWorkers.defaultValue(),
        enabled: true,
        listMachines: () =>
          Effect.succeed({
            local: { id: "local", label: "M5", environmentId: EnvironmentId.make("env-local") },
            machines: ["M4", "Mini"].map((label) => ({
              id: label,
              label,
              environmentId: EnvironmentId.make(`env-${label}`),
              status: "ready" as const,
              access: "full-access" as const,
              grantExpiresAt: null,
            })),
            projectWorkerMachine: null,
          }),
        cachedMachineFacts: Effect.succeed(
          new Map([
            ["env-M4", { load: load([]) }],
            ["env-Mini", { load: load([]) }],
          ]),
        ),
        localMachineFacts: Effect.succeed({ load: load(["high CPU load (1.20/core)"]) }),
      };
      const note = yield* busyMachineNote(new Set(["env-M4", "env-Mini"]), ["M4"]).pipe(
        Effect.provideService(RemoteWorkers.RemoteWorkers, remote),
      );
      expect(note).toContain("allowing workers from here: Mini.");
    }),
  );

  it.effect("points to studio_machine_list when no free machine is known", () =>
    Effect.gen(function* () {
      const result = yield* run({
        local: load(["9/9 active runs"]),
        peers: [{ label: "M3", status: "ready" }],
      });
      expect(result.note).toContain("studio_machine_list shows which machines");
      expect(result.note).not.toContain("Free now");
    }),
  );

  it.effect("says nothing on a machine with no other machine", () =>
    Effect.gen(function* () {
      const result = yield* run({ local: load(["high CPU load (1.20/core)"]), peers: [] });
      expect(result.note).toBeUndefined();
    }),
  );
});
