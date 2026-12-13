import { ProviderInstanceId, RunId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  limitSwitchReason,
  resolveHandoffEndpoints,
  sameProviderModelChanges,
  type HandoffTimelineRun,
} from "./handoff.ts";

const from = ProviderInstanceId.make("codex_personal");
const to = ProviderInstanceId.make("claudeAgent");
const item = {
  runId: RunId.make("target"),
  fromProviderInstanceIds: [from],
  toProviderInstanceId: to,
};
const run = (
  id: string,
  ordinal: number,
  instanceId: ProviderInstanceId,
  model: string,
): HandoffTimelineRun => ({
  id: RunId.make(id),
  ordinal,
  providerInstanceId: instanceId,
  modelSelection: { instanceId, model },
});

describe("handoff endpoints shared by web and mobile", () => {
  it("preserves stamped models including several models from the same provider", () => {
    const fromModelSelections = [
      { instanceId: from, model: "source-a" },
      { instanceId: from, model: "source-b" },
    ];
    expect(
      resolveHandoffEndpoints({ ...item, fromModelSelections, toModel: "destination" }, [
        run("target", 2, to, "later-model"),
      ]),
    ).toEqual({
      from: fromModelSelections,
      to: { instanceId: to, model: "destination" },
    });
  });

  it("recovers legacy models from the handoff run and latest earlier source run", () => {
    const runs = [
      run("later", 4, from, "wrong-later-model"),
      run("old", 1, from, "old-model"),
      run("target", 3, to, "destination"),
      run("source", 2, from, "source-model"),
    ];
    expect(resolveHandoffEndpoints(item, runs)).toEqual({
      from: [{ instanceId: from, model: "source-model" }],
      to: { instanceId: to, model: "destination" },
    });
  });

  it("retains provider identities when historical runs are not loaded", () => {
    expect(resolveHandoffEndpoints(item, [])).toEqual({
      from: [{ instanceId: from, model: undefined }],
      to: { instanceId: to, model: undefined },
    });
  });

  it("does not borrow a target model from another provider", () => {
    expect(
      resolveHandoffEndpoints(item, [run("target", 2, from, "wrong-model")]).to.model,
    ).toBeUndefined();
  });
});

describe("sameProviderModelChanges", () => {
  const onRun = (
    ordinal: number,
    instanceId: ProviderInstanceId,
    model: string,
    extra: {
      readonly status?: "queued" | "cancelled" | "completed";
      readonly startedAt?: null;
    } = {},
  ) =>
    ({
      id: RunId.make(`run-${ordinal}`),
      ordinal,
      providerInstanceId: instanceId,
      modelSelection: { instanceId, model },
      userMessageId: `message-${ordinal}`,
      status: "completed",
      startedAt: "2026-11-02T00:00:00.000Z",
      ...extra,
    }) as never;

  it("marks a model change within one provider at the message that started it", () => {
    expect(sameProviderModelChanges([onRun(1, to, "opus"), onRun(2, to, "sonnet")])).toEqual([
      {
        runId: "run-2",
        messageId: "message-2",
        instanceId: to,
        fromModel: "opus",
        toModel: "sonnet",
      },
    ]);
  });

  it("keeps the message that started the run after a steer into it (1579)", () => {
    const steered = {
      ...(onRun(2, to, "opus") as object),
      userMessageId: "message-steer",
      startMessageId: "limit-fallback:t1:run-1",
    } as never;
    expect(sameProviderModelChanges([onRun(1, to, "fable"), steered])[0]?.messageId).toBe(
      "limit-fallback:t1:run-1",
    );
  });

  it("leaves a move between providers to its handoff row", () => {
    expect(sameProviderModelChanges([onRun(1, to, "opus"), onRun(2, from, "sol")])).toEqual([]);
  });

  it("ignores rows that never ran", () => {
    expect(
      sameProviderModelChanges([
        onRun(1, to, "opus"),
        onRun(2, to, "sonnet", { status: "cancelled", startedAt: null }),
        onRun(3, to, "opus"),
        onRun(4, to, "sonnet", { status: "queued" }),
      ]),
    ).toEqual([]);
  });
});

describe("why the server switched a thread's model (1579)", () => {
  const claude = ProviderInstanceId.make("claudeAgent");
  const now = Date.parse("2026-11-30T19:26:00.000Z");
  const reset = "2026-12-05T13:00:00.000Z";
  const providers = [
    {
      instanceId: claude,
      usageLimits: {
        checkedAt: "2026-11-30T19:26:00.000Z",
        windows: [
          { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 58, resetsAt: reset },
          {
            id: "seven_day_fable",
            kind: "weekly",
            label: "Weekly · Fable",
            usedPercent: 100,
            resetsAt: reset,
            modelScope: "fable",
          },
        ],
      },
    },
  ] as never;
  const from = { instanceId: claude, model: "claude-fable-5-2" };

  it("names the limit and its reset for a limit fallback", () => {
    expect(
      limitSwitchReason({ messageId: "limit-fallback:t1:r1", from, providers, nowMs: now }),
    ).toEqual({ resetAt: Date.parse(reset) });
    // A later hop moved on because the stand-in could not open or overflowed.
    expect(
      limitSwitchReason({ messageId: "limit-fallback:t1:hop-1:r1", from, providers, nowMs: now }),
    ).toBeNull();
    // Opus was never limited: no reset for it.
    expect(
      limitSwitchReason({
        messageId: "limit-fallback:t1:r1",
        from: { instanceId: claude, model: "claude-opus-5-5" },
        providers,
        nowMs: now,
      }),
    ).toEqual({ resetAt: null });
  });

  it("says nothing for a person's pick or another kind of move", () => {
    for (const messageId of [
      undefined,
      "message:abc",
      "limit-return:t1:r2",
      "provider-fallback:t1:r1",
    ])
      expect(limitSwitchReason({ messageId, from, providers, nowMs: now })).toBeNull();
  });
});
