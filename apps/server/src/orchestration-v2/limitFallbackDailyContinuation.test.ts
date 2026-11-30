/**
 * The November 30, 2026 stop on M5 (1579), end to end through the sweep's
 * pure rules: a worker on Claude Fable 5.2 stops on Fable's own weekly limit
 * while the Claude account still has room. The switch rule continues it on
 * Opus 5.5, the way back goes home to Fable once Fable resets (Opus room on
 * the same login is no reason to go back), and the track still reads as out
 * here, so a machine that has Complex takes the thread first.
 */
import {
  type ModelSelection,
  ProviderInstanceId,
  RunId,
  type ServerProvider,
  type ServerProviderUsageWindow,
  ThreadId,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { provider } from "../studio/fixtures.ts";
import { limitHandoffTrackState } from "./limitHandoffTrack.ts";
import { limitChainOnInstance } from "./unopenableFallback.ts";
import {
  inheritedRunsLeftOnPreviousSelection,
  queuedRunStartSelection,
} from "./QueueFollowsThread.ts";
import {
  apiCreditOrigin,
  LIMIT_FALLBACK_MESSAGE_PREFIX,
  limitFallbackReturnCommand,
  providerFallbackCommand,
} from "./ProviderFallbackWorker.ts";

const now = Date.parse("2026-11-30T19:26:00.000Z");
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const fableReset = "2026-12-05T13:00:00.000Z";
const claudeId = ProviderInstanceId.make("claudeAgent");
const codexId = ProviderInstanceId.make("codex");
const FABLE = "claude-fable-5-2";
const OPUS = "claude-opus-5-5";
const SONNET = "claude-sonnet-5-5";

const window = (
  id: string,
  usedPercent: number,
  extra: Partial<ServerProviderUsageWindow> = {},
): ServerProviderUsageWindow => ({
  id,
  kind: "weekly",
  label: id,
  usedPercent,
  resetsAt: fableReset,
  ...extra,
});

function source(
  id: ProviderInstanceId,
  driver: string,
  models: ReadonlyArray<string>,
  windows: ReadonlyArray<ServerProviderUsageWindow>,
  readAt = now,
  extraLimits: Record<string, unknown> = {},
): ServerProvider {
  const base = provider(id, driver, now);
  return {
    ...base,
    models: models.map((slug, index) => ({
      slug,
      name: slug,
      isCustom: false,
      isDefault: index === 0,
      capabilities: null,
    })),
    usageLimits: {
      ...base.usageLimits!,
      checkedAt: iso(readAt),
      windows: [...windows],
      ...extraLimits,
    },
  } as ServerProvider;
}

// The Claude read at the stop: the account weekly at 58%, Fable's own spent,
// and the denial the rejection wrote provider-wide.
const claudeAtStop = source(
  claudeId,
  "claudeAgent",
  [OPUS, FABLE, SONNET],
  [window("seven_day", 58), window("seven_day_fable", 100, { modelScope: "fable" })],
  now,
  { ordinaryUsageAllowed: false, rateLimitReachedType: "seven_day_fable" },
);
// Codex lists GPT-6.2 Astra but its last read is an hour old.
const codexUnread = source(
  codexId,
  "codex",
  ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6-luna"],
  [window("five_hour", 10, { kind: "session" })],
  now - 60 * 60_000,
);
const providers = [claudeAtStop, codexUnread];

const opus: ModelSelection = { instanceId: claudeId, model: OPUS };
const rule = {
  threadModelMode: "tracks" as const,
  providerLimitAction: "switch" as const,
  providerLimitFallbackModelSelection: null,
  providerLimitFallbackModels: [],
  providerLimitSwitchAtPercent: null,
  defaultModelSelection: opus,
  modelLanes: {
    routine: [
      { ...opus, options: [{ id: "effort", value: "medium" }] },
      { instanceId: codexId, model: "gpt-6.2-sol" },
      { instanceId: claudeId, model: SONNET },
      { instanceId: codexId, model: "gpt-6-luna" },
    ],
  },
  adversarialReview: { reviewers: [] },
};

const stopped = {
  id: ThreadId.make("t1"),
  providerInstanceId: claudeId,
  modelSelection: {
    instanceId: claudeId,
    model: FABLE,
    options: [{ id: "effort", value: "high" }],
  },
  status: "failed" as const,
  lastErrorClass: "usage_limit" as const,
  latestRunId: RunId.make("r1"),
  activeRunId: null,
  pendingRuntimeRequest: null,
  settledOverride: null,
  usageLimitResetAt: fableReset,
  latestRunCompletedAt: DateTime.makeUnsafe(now),
};

describe("a Fable-only limit on a Tracks project (1579)", () => {
  it("continues the stopped turn on Opus on the same Claude login", () => {
    const command = providerFallbackCommand(stopped as never, providers, rule as never, now);
    expect(command).toMatchObject({
      type: "message.dispatch",
      commandId: "limit-fallback:t1:r1",
      manualContinuationOfRunId: "r1",
      // A Daily row that names its own level keeps it.
      modelSelection: {
        instanceId: claudeId,
        model: OPUS,
        options: [{ id: "effort", value: "medium" }],
      },
    });
  });

  it("goes home to Fable once Fable resets, and not before", () => {
    const onOpus = {
      ...stopped,
      modelSelection: opus,
      status: "completed" as const,
      lastErrorClass: null,
      latestRunId: RunId.make("r2"),
    };
    const run = (id: string, ordinal: number, model: string, message: string) => ({
      id: RunId.make(id),
      ordinal,
      providerInstanceId: claudeId,
      modelSelection: { instanceId: claudeId, model },
      userMessageId: message as never,
    });
    const runs = [
      run("r1", 1, FABLE, "message:delegated-task:t1"),
      run("r2", 2, OPUS, `${LIMIT_FALLBACK_MESSAGE_PREFIX}t1:r1`),
    ];
    const found = apiCreditOrigin(onOpus, runs as never, LIMIT_FALLBACK_MESSAGE_PREFIX);
    expect(found).toMatchObject({
      stoppedRunId: "r1",
      continuedByRunId: "r2",
      modelSelection: { instanceId: claudeId, model: FABLE },
    });
    const origin = { ...found!, resetAt: fableReset };
    // Opus has room on the same login: that is no reason to go back yet.
    const opusRoom = source(
      claudeId,
      "claudeAgent",
      [OPUS, FABLE, SONNET],
      [window("seven_day", 60), window("seven_day_fable", 100, { modelScope: "fable" })],
    );
    expect(limitFallbackReturnCommand(onOpus as never, origin, [opusRoom], now)).toBeNull();
    // A read that names only the stand-in's windows says nothing about Fable.
    const opusOnly = source(
      claudeId,
      "claudeAgent",
      [OPUS, FABLE, SONNET],
      [window("seven_day", 58), window("seven_day_opus", 20, { modelScope: "opus" })],
    );
    expect(limitFallbackReturnCommand(onOpus as never, origin, [opusOnly], now)).toBeNull();
    // An expired Fable window is no reading of Fable now.
    const expiredFable = source(
      claudeId,
      "claudeAgent",
      [OPUS, FABLE, SONNET],
      [
        window("seven_day", 58),
        window("seven_day_fable", 3, {
          modelScope: "fable",
          resetsAt: iso(now - 60_000),
        }),
      ],
    );
    expect(limitFallbackReturnCommand(onOpus as never, origin, [expiredFable], now)).toBeNull();
    // Continued on another provider: a Claude read without Fable's window
    // still proves nothing before Fable's recorded reset.
    const onSol = {
      ...onOpus,
      providerInstanceId: codexId,
      modelSelection: { instanceId: codexId, model: "gpt-6.2-sol" },
    };
    const accountOnly = source(
      claudeId,
      "claudeAgent",
      [OPUS, FABLE, SONNET],
      [window("seven_day", 58)],
    );
    expect(limitFallbackReturnCommand(onSol as never, origin, [accountOnly], now)).toBeNull();
    // Fable's recorded reset passing is enough on its own.
    expect(
      limitFallbackReturnCommand(onOpus as never, origin, [opusOnly], Date.parse(fableReset) + 1),
    ).toMatchObject({ modelSelection: { model: FABLE } });
    // Fable's window reads as reset: the idle thread's next turn is Fable again.
    const fableBack = source(
      claudeId,
      "claudeAgent",
      [OPUS, FABLE, SONNET],
      [window("seven_day", 60), window("seven_day_fable", 3, { modelScope: "fable" })],
    );
    expect(limitFallbackReturnCommand(onOpus as never, origin, [fableBack], now)).toMatchObject({
      type: "thread.model-selection.set",
      modelSelection: { instanceId: claudeId, model: FABLE },
    });
    // With Fable read and back, the thread on Sol goes home too.
    expect(limitFallbackReturnCommand(onSol as never, origin, [fableBack], now)).toMatchObject({
      modelSelection: { model: FABLE },
    });
    // A person's pick of Opus is theirs: no origin, so no way back.
    const picked = [run("r1", 1, FABLE, "message:delegated-task:t1"), run("r2", 2, OPUS, "m2")];
    expect(apiCreditOrigin(onOpus, picked as never, LIMIT_FALLBACK_MESSAGE_PREFIX)).toBeNull();
    // Without the thread's model the old instance-only reading holds.
    expect(
      apiCreditOrigin(
        { id: onOpus.id, providerInstanceId: claudeId },
        runs as never,
        LIMIT_FALLBACK_MESSAGE_PREFIX,
      ),
    ).toBeNull();
  });

  it("takes the README thread's shape: a failed Fable run with a wake and a send queued on Fable", () => {
    // The README thread had a delegated wake queued 20 seconds before the stop.
    const fable = { instanceId: claudeId, model: FABLE };
    const queued = (id: string, ordinal: number, message: string) => ({
      id: RunId.make(id),
      ordinal,
      status: "queued" as const,
      providerInstanceId: claudeId,
      modelSelection: fable,
      userMessageId: message as never,
    });
    const wake = queued("r2", 2, "message:delegated-completion:t1");
    const send = queued("r3", 3, "message:person:t1");
    // Queued runs do not hold the stopped thread: the switch still dispatches.
    expect(providerFallbackCommand(stopped as never, providers, rule as never, now)).toMatchObject({
      commandId: "limit-fallback:t1:r1",
      modelSelection: { model: OPUS },
    });
    const messages = [
      {
        id: "message:delegated-completion:t1",
        createdBy: "agent",
        creationSource: "server",
        delegatedCompletion: { taskId: "task-1" },
        text: "Task finished",
        attachments: [],
      },
      {
        id: "message:person:t1",
        createdBy: "user",
        creationSource: "client",
        text: "Also check the badges",
        attachments: [],
      },
    ];
    const projection = {
      thread: { modelSelection: fable },
      runs: [wake, send],
      messages,
    } as never;
    // A send that took the thread's Fable goes with the thread to Opus on the same login.
    expect(inheritedRunsLeftOnPreviousSelection(projection, opus).map(({ run }) => run.id)).toEqual(
      ["r3"],
    );
    // The wake follows the thread's selection when it starts, so it starts on Opus, not Fable.
    const moved = { thread: { modelSelection: opus }, messages } as never;
    expect(queuedRunStartSelection(moved, wake as never)).toEqual(opus);
  });

  it("keeps the way back when a later Opus turn moves on again", () => {
    // Fable stopped, the limit move put the thread on Opus on the same login,
    // and a later Opus turn failed (context overflow or an open failure).
    const run = (id: string, ordinal: number, model: string, message: string) => ({
      id: RunId.make(id),
      ordinal,
      status: "completed" as const,
      providerInstanceId: claudeId,
      modelSelection: { instanceId: claudeId, model },
      userMessageId: message as never,
    });
    const runs = [
      run("r1", 1, FABLE, "message:delegated-task:t1"),
      run("r2", 2, OPUS, `${LIMIT_FALLBACK_MESSAGE_PREFIX}t1:r1`),
      run("r3", 3, OPUS, "message:person:t1"),
    ];
    expect(
      limitChainOnInstance(ThreadId.make("t1"), claudeId, runs[2] as never, runs as never),
    ).toEqual({ originRunId: "r1", nextHop: 1 });
  });

  it("never loops home on readings once a way back hit the limit again", () => {
    const run = (
      id: string,
      ordinal: number,
      instance: ProviderInstanceId,
      model: string,
      message: string,
    ) => ({
      id: RunId.make(id),
      ordinal,
      status: "failed" as const,
      providerInstanceId: instance,
      modelSelection: { instanceId: instance, model },
      userMessageId: message as never,
    });
    // Fable stopped with no reset, Sol failed, the way back sent it home on a
    // Claude read without Fable's window, and Fable stopped again.
    const runs = [
      run("r1", 1, claudeId, FABLE, "message:delegated-task:t1"),
      run("r2", 2, codexId, "gpt-6.2-sol", `${LIMIT_FALLBACK_MESSAGE_PREFIX}t1:r1`),
      run("r3", 3, claudeId, FABLE, "limit-return:t1:r2"),
      run("r4", 4, codexId, "gpt-6.2-sol", `${LIMIT_FALLBACK_MESSAGE_PREFIX}t1:r3`),
    ];
    const onSol = {
      ...stopped,
      providerInstanceId: codexId,
      modelSelection: { instanceId: codexId, model: "gpt-6.2-sol" },
      latestRunId: RunId.make("r4"),
      lastErrorClass: "provider_error" as const,
      usageLimitResetAt: null,
    };
    const withStop = runs.map((entry) =>
      entry.id === "r3" ? { ...entry, completedAt: DateTime.makeUnsafe(now - 10 * 60_000) } : entry,
    );
    const found = apiCreditOrigin(onSol, withStop as never, LIMIT_FALLBACK_MESSAGE_PREFIX);
    expect(found).toMatchObject({
      stoppedRunId: "r3",
      stoppedOnWayBack: true,
      wayBackStoppedAtMs: now - 10 * 60_000,
    });
    const accountOnly = source(
      claudeId,
      "claudeAgent",
      [OPUS, FABLE, SONNET],
      [window("seven_day", 58)],
    );
    const origin = { ...found!, resetAt: null };
    expect(limitFallbackReturnCommand(onSol as never, origin, [accountOnly], now)).toBeNull();
    // A live reading of Fable's own window with room does.
    const fableRoom = source(
      claudeId,
      "claudeAgent",
      [OPUS, FABLE, SONNET],
      [window("seven_day", 58), window("seven_day_fable", 0, { modelScope: "fable" })],
    );
    // Too soon after the failed way back: the snapshot may still carry the
    // window that was wrong.
    expect(limitFallbackReturnCommand(onSol as never, origin, [fableRoom], now)).toBeNull();
    // A session window later, a reading of Fable's own window with room does.
    const later = now - 10 * 60_000 + 5 * 60 * 60_000 + 1;
    const fableRoomLater = source(
      claudeId,
      "claudeAgent",
      [OPUS, FABLE, SONNET],
      [window("seven_day", 58), window("seven_day_fable", 0, { modelScope: "fable" })],
      later,
    );
    expect(
      limitFallbackReturnCommand(onSol as never, origin, [fableRoomLater], later),
    ).toMatchObject({ modelSelection: { model: FABLE } });
    // A later Sol turn that failed after the refused way back, now over five
    // hours old, is still continued on Fable rather than left in place.
    const muchLater = later + 6 * 60 * 60_000;
    const laterFailure = {
      ...onSol,
      status: "failed" as const,
      latestRunId: RunId.make("r6"),
      latestRunCompletedAt: DateTime.makeUnsafe(now + 60_000),
    };
    const fableRoomMuchLater = source(
      claudeId,
      "claudeAgent",
      [OPUS, FABLE, SONNET],
      [window("seven_day", 58), window("seven_day_fable", 0, { modelScope: "fable" })],
      muchLater,
    );
    expect(
      limitFallbackReturnCommand(laterFailure as never, origin, [fableRoomMuchLater], muchLater),
    ).toMatchObject({
      type: "message.dispatch",
      messageId: "limit-return:t1:r6",
      modelSelection: { model: FABLE },
    });
    // The same reading taken before the way back stopped is the one that was wrong.
    const staleFableRoom = source(
      claudeId,
      "claudeAgent",
      [OPUS, FABLE, SONNET],
      [window("seven_day", 58), window("seven_day_fable", 0, { modelScope: "fable" })],
      now - 20 * 60_000,
    );
    expect(limitFallbackReturnCommand(onSol as never, origin, [staleFableRoom], now)).toBeNull();
    // A recorded reset that has passed still sends it home.
    expect(
      limitFallbackReturnCommand(
        onSol as never,
        { ...origin, resetAt: iso(now - 60_000) },
        [accountOnly],
        now,
      ),
    ).toMatchObject({ modelSelection: { model: FABLE } });
  });

  it("still counts Complex as out here, so another machine with Complex goes first", () => {
    expect(
      limitHandoffTrackState({
        thread: stopped as never,
        rule: { ...rule, defaultModelProviders: [], providerLimitExcludedModels: [] } as never,
        providers,
        nowMs: now,
      }),
    ).toMatchObject({ kind: "track", track: "complex", outHere: true });
  });
});
