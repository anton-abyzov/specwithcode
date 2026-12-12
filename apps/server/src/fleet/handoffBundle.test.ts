import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import {
  EnvironmentId,
  MACHINE_HANDOFF_BUNDLE_MAX_BYTES,
  MACHINE_HANDOFF_MAX_BYTES,
  type MachineHandoffBundle,
  type MachineHandoffContext,
  ProjectId,
  ProjectLinkError,
  ProjectWorkspaceError,
  ThreadId,
} from "@specweave-studio/contracts";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@specweave-studio/contracts";
import { applyServerSettingsPatch } from "@specweave-studio/shared/serverSettings";
import { stringifyJson } from "../json.ts";
import type { LinkedMemorySync } from "../project/LinkedMemorySync.ts";
import type * as ProjectWorkspaceService from "../project/ProjectWorkspaceService.ts";
import {
  carryNoteVersions,
  destinationModelPolicy,
  notesLeftToImport,
  checkBundle,
  comparableContext,
  contextWithinLimits,
  importDestinationNotes,
  machineHandoffDigest,
  planDestinationNotes,
  planNoteImport,
} from "./handoffBundle.ts";

const projectId = ProjectId.make("destination");
const operationId = "11111111-1111-4111-8111-111111111111";
const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.result,
    Effect.map((result) => {
      if (Result.isFailure(result)) return result.failure;
      throw new Error("Expected a failure");
    }),
  );
const bundleWith = (notes: ReadonlyArray<{ name: string; content: string }>) => {
  const value: Omit<MachineHandoffBundle, "digest"> = {
    manifest: {
      version: 1,
      operationId,
      repositories: [
        {
          relativePath: ".",
          identity: "github.com/owner/repository",
          head: "a".repeat(40),
          ref: `refs/heads/codex/handoff/${operationId}/${"a".repeat(40)}`,
        },
      ],
    },
    sourceEnvironmentId: EnvironmentId.make("source-env"),
    sourceProjectId: ProjectId.make("source"),
    sourceThreadId: ThreadId.make("source-thread"),
    createdAt: "2026-10-28T00:00:00Z",
    context: { goal: "", instructions: "", notes, threads: [] },
  };
  return { ...value, digest: machineHandoffDigest(value) };
};
/** One project's memory as the workspace service reads and writes it. */
const workspaceOver = (
  files: Map<string, string>,
  options: { readFailure?: string; corrupt?: boolean } = {},
) =>
  ({
    readWorkspace: () =>
      Effect.succeed({
        settings: {},
        memory: {
          files: [...files].map(([name, content]) => ({
            name,
            revision: 1,
            updatedAt: "2026-10-28T00:00:00Z",
            byteLength: Buffer.byteLength(content),
          })),
          totalBytes: [...files.values()].reduce((sum, c) => sum + Buffer.byteLength(c), 0),
        },
      }),
    readMemory: (input: { name: string }) =>
      input.name === options.readFailure
        ? Effect.fail(new ProjectWorkspaceError({ projectId, code: "operation_failed" }))
        : files.has(input.name)
          ? Effect.succeed({ name: input.name, content: files.get(input.name)! })
          : Effect.fail(new ProjectWorkspaceError({ projectId, code: "not_found" })),
    writeMemory: (input: { name: string; content: string }) =>
      Effect.sync(() => {
        files.set(input.name, options.corrupt ? `${input.content}!` : input.content);
        return input;
      }),
    deleteMemory: (input: { name: string }) => Effect.sync(() => void files.delete(input.name)),
  }) as unknown as ProjectWorkspaceService.ProjectWorkspaceService["Service"];
const plan = (
  workspace: ProjectWorkspaceService.ProjectWorkspaceService["Service"],
  notes: ReadonlyArray<{ name: string; content: string }>,
) =>
  planDestinationNotes(workspace, {
    projectId,
    notes,
    sourceEnvironmentId: "source-env",
    nicknames: { "source-env": { name: "M4" } } as never,
  });

describe("handoff bundle memory", () => {
  it("moves a project holding its full 16 MiB of memory, and refuses more", () => {
    const full = Array.from({ length: 64 }, (_, i) => ({
      name: `topic_${i}.md`,
      content: "x".repeat(262_144),
    }));
    const bundle = bundleWith(full);
    expect(() => checkBundle(bundle)).not.toThrow();
    expect(Buffer.byteLength(JSON.stringify(bundle))).toBeLessThan(
      MACHINE_HANDOFF_BUNDLE_MAX_BYTES,
    );
    const over = bundleWith([...full, { name: "one_more.md", content: "x" }]);
    expect(() => checkBundle(over)).toThrow(expect.objectContaining({ code: "too_large" }));
  });

  it("keeps the destination file and writes a changed note as a conflict copy", () => {
    const existing = new Map<string, string | null>([
      ["MEMORY.md", "Destination index"],
      ["same.md", "Same everywhere"],
      ["other.md", null],
    ]);
    const result = planNoteImport(
      [
        { name: "MEMORY.md", content: "Source index" },
        { name: "same.md", content: "Same everywhere" },
        { name: "new.md", content: "Only on the source" },
      ],
      existing,
      "m4",
    );
    expect(result.steps.map((step) => [step.target, step.write])).toEqual([
      ["MEMORY.conflict-m4.md", true],
      ["same.md", false],
      ["new.md", true],
    ]);
    expect(result).toMatchObject({ files: 2, bytes: "Source index".length + 18 });
    // A retry finds the copy already holding the note and writes nothing.
    const retried = planNoteImport(
      [{ name: "MEMORY.md", content: "Source index" }],
      new Map([...existing, ["MEMORY.conflict-m4.md", "Source index"]]),
      "m4",
    );
    expect(retried.steps).toEqual([
      expect.objectContaining({ target: "MEMORY.conflict-m4.md", write: false }),
    ]);
    // A copy name holding something else moves on to the next free one.
    const taken = planNoteImport(
      [{ name: "MEMORY.md", content: "Source index" }],
      new Map([...existing, ["MEMORY.conflict-m4.md", "Older copy"]]),
      "m4",
    );
    expect(taken.steps[0]?.target).toBe("MEMORY.conflict-m4-2.md");
  });

  it.effect("names copies for the source machine and verifies every note after import", () =>
    Effect.gen(function* () {
      const files = new Map([["MEMORY.md", "Destination index"]]);
      const workspace = workspaceOver(files);
      const notes = [
        { name: "MEMORY.md", content: "Source index" },
        { name: "decision.md", content: "Ship on Fridays" },
      ];
      const steps = yield* plan(workspace, notes);
      expect(yield* importDestinationNotes(workspace, projectId, steps)).toBe(2);
      expect(Object.fromEntries(files)).toEqual({
        "MEMORY.md": "Destination index",
        "MEMORY.conflict-m4.md": "Source index",
        "decision.md": "Ship on Fridays",
      });
    }),
  );

  it.effect("fails the import when a note does not read back intact", () =>
    Effect.gen(function* () {
      const files = new Map([["kept.md", "Destination note"]]);
      const workspace = workspaceOver(files, { corrupt: true });
      const notes = [{ name: "decision.md", content: "Ship on Fridays" }];
      const steps = yield* plan(workspace, notes);
      expect((yield* failure(importDestinationNotes(workspace, projectId, steps))).code).toBe(
        "memory_mismatch",
      );
      // The bad file the import created is removed; the destination's own note stays.
      expect(Object.fromEntries(files)).toEqual({ "kept.md": "Destination note" });
    }),
  );

  it.effect("refuses an import the destination limits cannot hold before writing", () =>
    Effect.gen(function* () {
      const files = new Map(
        Array.from({ length: 4_095 }, (_, i) => [`kept_${i}.md`, "x"] as [string, string]),
      );
      const workspace = workspaceOver(files);
      const notes = [
        { name: "a.md", content: "a" },
        { name: "b.md", content: "b" },
      ];
      expect((yield* failure(plan(workspace, notes))).code).toBe("destination_memory_full");
      const big = new Map([["big.md", "x".repeat(16_777_000)]]);
      expect(
        (yield* failure(plan(workspaceOver(big), [{ name: "c.md", content: "x".repeat(300) }])))
          .code,
      ).toBe("destination_memory_full");
      expect(files.size).toBe(4_095);
    }),
  );

  it.effect("treats a read error as a failure, never as a missing file to create", () =>
    Effect.gen(function* () {
      const files = new Map([["decision.md", "Destination decision"]]);
      const workspace = workspaceOver(files, { readFailure: "decision.md" });
      const notes = [{ name: "decision.md", content: "Source decision" }];
      expect((yield* failure(plan(workspace, notes))).code).toBe("storage_failed");
      expect(files.get("decision.md")).toBe("Destination decision");
    }),
  );
});
describe("handoff context limit", () => {
  it("counts a worker summary toward the 2 MiB and still leaves notes out", () => {
    const context = {
      goal: "g",
      instructions: "i",
      notes: [{ name: "MEMORY.md", content: "n".repeat(3_000_000) }],
      threads: [],
    };
    const retention = (note: string) => ({
      note,
      coordinatorMessages: 0,
      omittedMessages: 0,
      truncatedMessages: 0,
      totalThreads: 0,
      workers: [],
      omittedThreads: 0,
    });
    expect(contextWithinLimits({ ...context, retention: retention("fits") })).toBe(true);
    const frame = Buffer.byteLength(
      stringifyJson({ ...context, notes: [], retention: retention("") }),
    );
    expect(
      contextWithinLimits({
        ...context,
        retention: retention("x".repeat(MACHINE_HANDOFF_MAX_BYTES - frame + 1)),
      }),
    ).toBe(false);
  });
});
describe("comparing a retained context with its preview", () => {
  const retention = (lastActivityAt: string) => ({
    note: "n",
    coordinatorMessages: 1,
    omittedMessages: 5,
    truncatedMessages: 0,
    totalThreads: 1,
    workers: [
      {
        threadId: ThreadId.make("w"),
        title: "Worker",
        branch: null,
        worktreePath: null,
        status: "completed",
        archived: false,
        lastActivityAt,
      },
    ],
    omittedThreads: 0,
  });
  const context = {
    goal: "g",
    instructions: "i",
    runtimeMode: "full-access" as const,
    notes: [],
    threads: [],
  };
  it("compares thread mode only when the saved preview carried it", () => {
    const current = { ...context, threadModelMode: "tracks" as const };
    expect(comparableContext(current, context)).toEqual(context);
    const saved = { ...context, threadModelMode: "model" as const };
    expect(comparableContext(current, saved)).toEqual(current);
  });
  it("keeps the previewed worker summary but still sees a summary appear or vanish", () => {
    const saved = { ...context, retention: retention("2026-10-30T00:00:00.000Z") };
    const later = { ...context, retention: retention("2026-10-30T00:05:00.000Z") };
    expect(comparableContext(later, saved)).toEqual(saved);
    expect(comparableContext(context, saved)).toEqual(context);
    expect(comparableContext(later, context)).toEqual(later);
  });
  it("does not call a change in note versions alone a changed source", () => {
    const versions = (hash: string) => ({ "MEMORY.md": { history: [hash], updatedAt: "now" } });
    const saved = { ...context, noteVersions: versions("a") };
    expect(comparableContext({ ...context, noteVersions: versions("b") }, saved)).toEqual(saved);
    expect(comparableContext(saved, context)).toEqual(context);
  });
  it.effect("moves without note versions when the conversation leaves them no room", () =>
    Effect.gen(function* () {
      const noteVersions = { "MEMORY.md": { history: ["a".repeat(64)], updatedAt: "now" } };
      const memory = Option.some({
        noteVersions: () => Effect.succeed(noteVersions),
      } as unknown as LinkedMemorySync["Service"]);
      const carried = yield* carryNoteVersions(memory, { noteVersions: 1, projectId }, context);
      expect(carried.noteVersions).toEqual(noteVersions);
      const full = { ...context, goal: "x".repeat(MACHINE_HANDOFF_MAX_BYTES - 200) };
      expect(contextWithinLimits(full)).toBe(true);
      const left = yield* carryNoteVersions(memory, { noteVersions: 1, projectId }, full);
      expect(left.noteVersions).toBeUndefined();
    }),
  );
});

describe("a coordinator moving to a copy that already has its own setup", () => {
  const resolved = {
    defaultModelSelection: { instanceId: "claudeAgent", model: "opus" },
    defaultRuntimeMode: "approval-required",
    threadModelMode: "model",
    providerLimitExcludedModels: [],
    providerLimitSwitchAtPercent: 90,
    providerLimitWaitUnderMinutes: 5,
    providerLimitAction: "switch",
  } as unknown as Parameters<typeof destinationModelPolicy>[0];

  it("pins a safe limit policy only where this machine has none", () => {
    expect(destinationModelPolicy(resolved, undefined, undefined)).toMatchObject({
      providerLimitAction: "switch",
      providerLimitRedeemResets: false,
      providerLimitSpendCredits: false,
      providerLimitUseApiCredits: false,
      providerLimitFallbackModels: [],
      providerLimitMachineTargets: [],
    });
    expect(
      destinationModelPolicy({ ...resolved, providerLimitAction: "ask" }, undefined, undefined),
    ).toMatchObject({ providerLimitAction: "ask" });
    const kept = destinationModelPolicy(
      resolved,
      { providerLimitAction: "switch" } as Parameters<typeof destinationModelPolicy>[1],
      "full-access",
    );
    expect(kept).toEqual({
      defaultModelSelection: resolved.defaultModelSelection,
      defaultRuntimeMode: "full-access",
      threadModelMode: "model",
    });
  });

  it("pins the thread-model mode the project ran in on the source", () => {
    // The bundle carries the source's mode; without one (an older bundle) the
    // destination's resolved mode is pinned, and a copy moving back keeps its own.
    expect(destinationModelPolicy(resolved, undefined, undefined)).toMatchObject({
      threadModelMode: "model",
    });
    expect(destinationModelPolicy(resolved, undefined, undefined, "tracks")).toMatchObject({
      threadModelMode: "tracks",
    });
    const own = { threadModelMode: "tracks" } as Parameters<typeof destinationModelPolicy>[1];
    expect(destinationModelPolicy(resolved, own, undefined, "model")).not.toHaveProperty(
      "threadModelMode",
    );
  });

  it("merges the pinned policy per key, keeping the destination's own override keys", () => {
    const current = {
      ...DEFAULT_SERVER_SETTINGS,
      projectSettingsOverrides: {
        [ProjectId.make("project")]: { threadModelMode: "tracks", defaultAutoPull: true },
      },
    } as unknown as ServerSettings;
    const merged = applyServerSettingsPatch(current, {
      projectSettingsOverrideChanges: {
        [ProjectId.make("project")]: {
          set: destinationModelPolicy(resolved, undefined, undefined, "model"),
        },
      },
    });
    expect(merged.projectSettingsOverrides?.[ProjectId.make("project")]).toMatchObject({
      threadModelMode: "model",
      defaultAutoPull: true,
      defaultModelSelection: resolved.defaultModelSelection,
    });
  });

  const notes = [
    { name: "merged.md", content: "merged" },
    { name: "copied.md", content: "copied" },
  ];
  const context = (noteVersions?: object) =>
    ({ notes, ...(noteVersions ? { noteVersions } : {}) }) as unknown as MachineHandoffContext;
  const input = (noteVersions?: object) => ({
    projectId: ProjectId.make("project"),
    logicalProjectId: "logical",
    sourceEnvironmentId: "source",
    sourceLabel: "M4",
    context: context(noteVersions),
  });
  const service = (result: Effect.Effect<ReadonlySet<string>, ProjectLinkError>) =>
    Option.some({ mergeMovedNotes: () => result } as unknown as LinkedMemorySync["Service"]);

  it.effect("imports only the notes the merge did not settle", () =>
    Effect.gen(function* () {
      const left = yield* notesLeftToImport(
        service(Effect.succeed(new Set(["merged.md"]))),
        input({}),
      );
      expect(left.map((note) => note.name)).toEqual(["copied.md"]);
    }),
  );

  it.effect("imports every note when the merge cannot run or the bundle has no versions", () =>
    Effect.gen(function* () {
      const failed = yield* notesLeftToImport(
        service(Effect.fail(new ProjectLinkError({ code: "storage_failed" }))),
        input({}),
      );
      expect(failed).toEqual(notes);
      expect(yield* notesLeftToImport(service(Effect.succeed(new Set())), input())).toEqual(notes);
      expect(yield* notesLeftToImport(Option.none(), input({}))).toEqual(notes);
    }),
  );
});
