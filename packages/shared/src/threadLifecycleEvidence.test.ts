import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { LifecycleReceipt as LifecycleReceiptSchema } from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import {
  lifecycleGoalUpdateError,
  pendingLifecycleGoalObligations,
  currentLifecycleRequest,
  evaluateLifecycleEvidence,
  lifecycleDeliveryStatus,
  lifecycleWaitGroup,
  summarizeLifecycleReceipt,
  type LifecycleReceipt,
  type LifecycleObligation,
} from "./threadLifecycleEvidence.ts";

const request = {
  requestId: "request-1",
  runId: "run-1",
  acceptanceRevision: "acceptance-1",
  requestedAt: "2026-10-25T00:00:00Z",
};
const now = Date.parse("2026-10-25T02:00:00Z");
const evidence = {
  status: "verified" as const,
  reference: "receipt://delivery/1",
  observedAt: "2026-10-25T01:00:00Z",
  scopeRevision: "revision-1",
};
const ready: LifecycleReceipt = {
  ...request,
  kind: "code",
  scope: "Deploy and verify requested feature",
  scopeRevision: "revision-1",
  recordedAt: "2026-10-25T01:30:00Z",
  validUntil: "2026-10-26T00:00:00Z",
  reportedBy: "completion-owner",
  obligations: [],
  push: evidence,
  merge: evidence,
  deployment: evidence,
  deliverable: evidence,
  verification: evidence,
};
const decide = (receipt: LifecycleReceipt | null) =>
  evaluateLifecycleEvidence(request, receipt, now);

describe("request-bound lifecycle evidence", () => {
  it("requires affirmative delivery evidence, not a terminal turn", () => {
    expect(decide(null)).toBe("missing_evidence");
    expect(decide(ready)).toBe("accepted");
  });
  it.each(["push", "merge", "deployment", "deliverable", "verification"] as const)(
    "does not accept code work missing %s",
    (gate) => {
      expect(decide({ ...ready, [gate]: { status: "pending", reason: "Not yet verified" } })).toBe(
        "incomplete_evidence",
      );
      expect(decide({ ...ready, [gate]: { ...evidence, scopeRevision: "old-source" } })).toBe(
        "incomplete_evidence",
      );
    },
  );
  it("accepts delivered research with justified N/A code gates", () => {
    const na = { status: "not_applicable" as const, rationale: "Research answer; no code changed" };
    const receipt = { ...ready, kind: "no_code" as const, push: na, merge: na, deployment: na };
    expect(decide(receipt)).toBe("accepted");
    expect(decide({ ...receipt, push: { ...na, rationale: " " } })).toBe("incomplete_evidence");
    expect(decide({ ...receipt, verification: na })).toBe("incomplete_evidence");
    expect(decide({ ...ready, push: na })).toBe("incomplete_evidence");
  });
  it.each(["requestId", "runId", "acceptanceRevision", "requestedAt"] as const)(
    "rejects superseded %s even after restart",
    (key) => {
      const restored = JSON.parse(JSON.stringify(ready)) as LifecycleReceipt;
      expect(evaluateLifecycleEvidence({ ...request, [key]: "new" }, restored, now)).toBe(
        "superseded_request",
      );
    },
  );
  it("rejects expired, future and malformed evidence", () => {
    for (const patch of [
      { validUntil: "2026-10-25T02:00:00Z" },
      { recordedAt: "2026-10-25T03:00:00Z" },
      { recordedAt: "2026-10-24T23:00:00Z" },
      { validUntil: "invalid" },
    ])
      expect(decide({ ...ready, ...patch })).toBe("stale_evidence");
    expect(
      decide({ ...ready, verification: { ...evidence, observedAt: "2026-10-24T23:00:00Z" } }),
    ).toBe("incomplete_evidence");
    expect(decide({ ...ready, verification: { ...evidence, reference: " " } })).toBe(
      "incomplete_evidence",
    );
  });
  it("preserves unfinished acceptance after disk recovery and restart", () => {
    const disk: LifecycleObligation = {
      kind: "resource",
      reason:
        "ENOSPC: no space left on device stopped testing; 162 MiB remains. Please free disk space before resuming. 1006 stays open.",
      owner: "cleanup-owner",
      nextEvent: "Verify recovered test capacity",
      needsUserOutput: false,
    };
    expect(lifecycleWaitGroup(disk)).toBe("Operational wait");
    expect(decide({ ...ready, obligations: [disk] })).toBe("outstanding_obligations");
    const recovered = JSON.parse(
      JSON.stringify({
        ...ready,
        obligations: [
          {
            kind: "deployment",
            reason: "Compatibility and installed checks remain",
            owner: "release-owner",
            nextEvent: "Installed acceptance receipt",
            needsUserOutput: false,
          },
        ],
      }),
    ) as LifecycleReceipt;
    expect(decide(recovered)).toBe("outstanding_obligations");
    expect(lifecycleWaitGroup(recovered.obligations[0]!)).toBe("Operational wait");
  });
  it("never turns Stop or unknown state into recovery permission", () => {
    const wait = { reason: "Wait", owner: "owner", nextEvent: "Evidence", needsUserOutput: false };
    for (const kind of [
      "stopped",
      "unknown",
      "nested_work",
      "authentication",
      "provider",
      "usage_limit",
      "review",
      "dependency",
      "network",
      "tool",
    ] as const) {
      expect(decide({ ...ready, obligations: [{ ...wait, kind }] })).toBe(
        "outstanding_obligations",
      );
    }
    expect(lifecycleWaitGroup({ ...wait, kind: "stopped", needsUserOutput: true })).toBe("Stopped");
    expect(lifecycleWaitGroup({ ...wait, kind: "unknown" })).toBe("Unknown");
    expect(lifecycleWaitGroup({ ...wait, kind: "authentication" })).toBe("Operational wait");
    expect(lifecycleWaitGroup({ ...wait, kind: "authentication", needsUserOutput: true })).toBe(
      "Needs you",
    );
  });
});

describe("thread view delivery status", () => {
  const at = (iso: string) => DateTime.makeUnsafe(iso);
  const projection = (
    extra: {
      runStatus?: string;
      laterMessage?: boolean;
      steer?: boolean;
      extraRuns?: ReadonlyArray<Record<string, unknown>>;
    } = {},
  ) =>
    ({
      thread: { lifecycleRevision: undefined },
      runs: [
        {
          id: "run-1",
          ordinal: 1,
          status: extra.runStatus ?? "completed",
          userMessageId: "request-1",
          requestedAt: at("2026-10-25T00:00:00Z"),
          startedAt: at("2026-10-25T00:00:01Z"),
          completedAt: at("2026-10-25T00:30:00Z"),
        },
        ...(extra.extraRuns ?? []),
      ],
      messages: [
        { id: "request-1", runId: "run-1", role: "user", createdAt: at("2026-10-25T00:00:00Z") },
        ...(extra.steer
          ? [{ id: "steer-1", runId: "run-1", role: "user", createdAt: at("2026-10-25T00:10:00Z") }]
          : []),
        {
          id: "answer-1",
          runId: "run-1",
          role: "assistant",
          createdAt: at("2026-10-25T00:30:00Z"),
        },
        ...(extra.laterMessage
          ? [{ id: "request-2", runId: null, role: "user", createdAt: at("2026-10-25T01:00:00Z") }]
          : []),
      ],
    }) as unknown as Parameters<typeof currentLifecycleRequest>[0];

  it("binds the latest completed turn and its acceptance revision", () => {
    expect(currentLifecycleRequest(projection())).toEqual({
      requestId: "request-1",
      runId: "run-1",
      acceptanceRevision: "run-1",
      requestedAt: "2026-10-25T00:00:00.000Z",
    });
    expect(currentLifecycleRequest(projection({ runStatus: "running" }))).toBeNull();
    expect(currentLifecycleRequest(projection({ laterMessage: true }))).toBeNull();
  });

  it("only accepts a deployment exemption for an app-owned delegated worker", () => {
    const completed = projection();
    const worker: typeof completed.thread = {
      ...completed.thread,
      creationSource: "mcp",
      lineage: {
        parentThreadId: "coordinator",
        rootThreadId: "coordinator",
        relationshipToParent: "subagent",
      } as typeof completed.thread.lineage,
      forkedFrom: { type: "node", nodeId: "delegation" } as typeof completed.thread.forkedFrom,
    };
    const workerRequest = currentLifecycleRequest({ ...completed, thread: worker })!;
    const deployment = {
      status: "not_applicable",
      rationale: "The assigned work ends at merge. The parent owns release.",
    } as const;
    const receipt = { ...ready, ...workerRequest, deployment };
    expect(evaluateLifecycleEvidence(workerRequest, receipt, now)).toBe("accepted");
    for (const patch of [
      { creationSource: "provider" as const },
      { forkedFrom: null },
      { lineage: { ...worker.lineage, parentThreadId: null } },
    ]) {
      const unqualified = currentLifecycleRequest({
        ...completed,
        thread: { ...worker, ...patch },
      })!;
      expect(evaluateLifecycleEvidence(unqualified, receipt, now)).toBe("incomplete_evidence");
    }
    for (const patch of [
      { deployment: { ...deployment, rationale: " " } },
      { deployment: { status: "pending" as const, reason: "Release required" } },
      { push: deployment },
      { merge: deployment },
    ]) {
      expect(evaluateLifecycleEvidence(workerRequest, { ...receipt, ...patch }, now)).toBe(
        "incomplete_evidence",
      );
    }
  });

  it("keeps a steer into the turn with its request", () => {
    expect(currentLifecycleRequest(projection({ steer: true }))?.runId).toBe("run-1");
  });

  it("binds the turn that ran last and waits while another is pending", () => {
    // A queued turn cancelled before it started never ran.
    expect(
      currentLifecycleRequest(
        projection({
          extraRuns: [
            { id: "run-2", ordinal: 2, status: "cancelled", startedAt: null, completedAt: null },
          ],
        }),
      )?.runId,
    ).toBe("run-1");
    // A delegated completion delivered before an older queued request ran last.
    expect(
      currentLifecycleRequest(
        projection({
          extraRuns: [
            {
              id: "run-0",
              ordinal: 0,
              status: "completed",
              userMessageId: "request-1",
              requestedAt: at("2026-10-24T23:00:00Z"),
              startedAt: at("2026-10-25T00:40:00Z"),
              completedAt: at("2026-10-25T00:50:00Z"),
            },
          ],
        }),
      )?.runId,
    ).toBe("run-0");
    expect(
      currentLifecycleRequest(
        projection({ extraRuns: [{ id: "run-2", ordinal: 2, status: "queued" }] }),
      ),
    ).toBeNull();
  });

  const bound = { ...request, requestedAt: "2026-10-25T00:00:00Z" };
  it("names owned waits, the most urgent first, and never shows superseded evidence", () => {
    const waits: LifecycleObligation[] = [
      {
        kind: "resource",
        reason: "ENOSPC stopped the test run.",
        owner: "cleanup-owner",
        nextEvent: "verify free space",
        needsUserOutput: false,
      },
      {
        kind: "user_action",
        reason: "Choose the release channel.",
        owner: "Anton",
        nextEvent: "his answer",
        needsUserOutput: true,
      },
    ];
    const status = lifecycleDeliveryStatus({ ...ready, obligations: waits }, bound, now);
    expect(status?.title).toBe("Needs you");
    expect(status?.lines).toEqual([
      "Operational wait: ENOSPC stopped the test run. Owner: cleanup-owner. Next: verify free space.",
      "Choose the release channel. Owner: Anton. Next: his answer.",
    ]);
    expect(lifecycleDeliveryStatus(ready, null, now)).toBeNull();
    expect(lifecycleDeliveryStatus(null, bound, now)).toBeNull();
    expect(lifecycleDeliveryStatus(ready, { ...bound, runId: "run-2" }, now)).toBeNull();
  });

  it("reports verified, expired and pending gates", () => {
    expect(lifecycleDeliveryStatus(ready, bound, now)?.tone).toBe("verified");
    expect(
      lifecycleDeliveryStatus({ ...ready, validUntil: "2026-10-25T01:45:00Z" }, bound, now)?.title,
    ).toBe("Delivery evidence expired");
    expect(
      lifecycleDeliveryStatus(
        { ...ready, deployment: { status: "pending", reason: "Release held" } },
        bound,
        now,
      ),
    ).toEqual({
      tone: "unverified",
      title: "Delivery not verified",
      lines: ["Deployment: Release held"],
    });
  });
});

describe("goal obligations independent of the latest assignment", () => {
  const goal = {
    id: "disk",
    scope: "Cleanup and activate",
    scopeRevision: "disk-v1",
    obligations: [
      {
        id: "cleanup",
        kind: "dependency" as const,
        reason: "Remove eligible worktrees",
        owner: "HOME-DISK",
        nextEvent: "Removal receipt",
        needsUserOutput: false,
        completion: { status: "pending" as const, reason: "Still required" },
      },
    ],
  };
  it("keeps pending goal owner/reason visible after a new run supersedes the receipt", () => {
    const restored = JSON.parse(JSON.stringify({ ...ready, goal }));
    for (const bound of [null, { ...request, runId: "new-run" }]) {
      const status = lifecycleDeliveryStatus(restored, bound, now);
      expect(status?.title).toBe("Goal still open");
      expect(status?.lines.join(" ")).toContain("HOME-DISK");
    }
    expect(decide({ ...ready, goal })).toBe("outstanding_obligations");
  });
  it("requires goal-revision evidence, not N/A or a future/malformed reference", () => {
    for (const completion of [
      { status: "not_applicable" as const, rationale: "Source milestone complete" },
      { ...evidence, scopeRevision: "source-only" },
      { ...evidence, scopeRevision: goal.scopeRevision, observedAt: "invalid" },
      { ...evidence, scopeRevision: goal.scopeRevision, observedAt: "2026-10-26T01:00:00Z" },
      { ...evidence, scopeRevision: goal.scopeRevision, reference: " " },
    ])
      expect(
        pendingLifecycleGoalObligations(
          { ...goal, obligations: [{ ...goal.obligations[0]!, completion }] },
          now,
        ),
      ).toHaveLength(1);
    expect(
      pendingLifecycleGoalObligations(
        {
          ...goal,
          obligations: [
            {
              ...goal.obligations[0]!,
              completion: { ...evidence, scopeRevision: goal.scopeRevision },
            },
          ],
        },
        now,
      ),
    ).toEqual([]);
  });
  it("inherits omitted goals and permits explicit valid requirement updates", () => {
    expect(lifecycleGoalUpdateError(goal, undefined, now)).toBeNull();
    expect(lifecycleGoalUpdateError(goal, { ...goal, obligations: [] }, now)).not.toBeNull();
    expect(lifecycleGoalUpdateError(goal, { ...goal, scope: "Source only" }, now)).not.toBeNull();
    expect(
      lifecycleGoalUpdateError(
        goal,
        {
          ...goal,
          obligations: [
            {
              ...goal.obligations[0]!,
              completion: { ...evidence, scopeRevision: goal.scopeRevision },
            },
          ],
        },
        now,
      ),
    ).toBeNull();
    expect(pendingLifecycleGoalObligations(undefined, now)).toEqual([]);
  });
});

it("decodes legacy receipts without inventing goal evidence and round-trips optional goals", () => {
  const decode = Schema.decodeUnknownSync(LifecycleReceiptSchema);
  expect(decode(ready)).toEqual(ready);
  expect(decode(ready).goal).toBeUndefined();
  const goal = {
    id: "disk",
    scope: "Cleanup",
    scopeRevision: "goal-1",
    obligations: [
      {
        id: "cleanup",
        kind: "dependency",
        reason: "Retire worktrees",
        owner: "HOME-DISK",
        nextEvent: "Removal receipt",
        needsUserOutput: false,
        completion: { status: "pending", reason: "Not removed" },
      },
    ],
  };
  expect(decode(JSON.parse(JSON.stringify({ ...ready, goal }))).goal).toEqual(goal);
  expect(() => decode({ ...ready, goal: { ...goal, obligations: [] } })).toThrow();
  expect(() =>
    decode({
      ...ready,
      goal: {
        ...goal,
        obligations: [{ ...goal.obligations[0], completion: { status: "verified" } }],
      },
    }),
  ).toThrow();
});

it("future goal evidence cannot mature with time without a new valid report", () => {
  const goal = {
    id: "disk",
    scope: "Cleanup",
    scopeRevision: "goal-1",
    obligations: [
      {
        id: "cleanup",
        kind: "dependency" as const,
        reason: "Retire worktrees",
        owner: "HOME-DISK",
        nextEvent: "Removal receipt",
        needsUserOutput: false,
        completion: { ...evidence, scopeRevision: "goal-1", observedAt: "2026-10-25T03:00:00Z" },
      },
    ],
  };
  expect(lifecycleGoalUpdateError(undefined, goal, now)).not.toBeNull();
  const future = Date.parse("2026-10-25T04:00:00Z");
  expect(evaluateLifecycleEvidence(request, { ...ready, goal }, future)).toBe(
    "outstanding_obligations",
  );
  expect(lifecycleDeliveryStatus({ ...ready, goal }, request, future)?.title).toBe(
    "Goal still open",
  );
});

describe("summarizeLifecycleReceipt", () => {
  it("returns null when no receipt exists", () => {
    expect(summarizeLifecycleReceipt(null)).toBeNull();
    expect(summarizeLifecycleReceipt(undefined)).toBeNull();
  });

  it("bounds obligations and goal obligations, sorts by urgency, and truncates long fields", () => {
    const longText = "x".repeat(260);
    const longOwner = "owner-".repeat(30);
    const makeObligation = (
      kind: LifecycleObligation["kind"],
      needsUserOutput: boolean,
      label: string,
    ): LifecycleObligation => ({
      kind,
      reason: `${label} ${longText}`,
      owner: `${label}-${longOwner}`,
      nextEvent: `${label} next ${longText}`,
      needsUserOutput,
    });
    const receipt: LifecycleReceipt = {
      ...ready,
      deployment: { status: "pending", reason: `Pending deploy ${longText}` },
      obligations: [
        makeObligation("agent_work", false, "agent"),
        makeObligation("deployment", false, "ops"),
        makeObligation("unknown", false, "unk"),
        makeObligation("stopped", false, "stop"),
        makeObligation("user_action", true, "user"),
      ],
      goal: {
        id: "goal-1",
        scope: `Goal scope ${longText}`,
        scopeRevision: "goal-rev-1",
        obligations: [
          {
            id: "g1",
            ...makeObligation("agent_work", false, "g-agent"),
            completion: { status: "pending", reason: "open" },
          },
          {
            id: "g2",
            ...makeObligation("user_action", true, "g-user"),
            completion: { status: "pending", reason: "open" },
          },
          {
            id: "g3",
            ...makeObligation("dependency", false, "g-dep"),
            completion: { status: "pending", reason: "open" },
          },
          {
            id: "g4",
            ...makeObligation("stopped", false, "g-stop"),
            completion: { status: "pending", reason: "open" },
          },
        ],
      },
    };
    const summary = summarizeLifecycleReceipt(receipt, "rev-2");
    expect(summary).not.toBeNull();
    expect(summary!.threadLifecycleRevision).toBe("rev-2");
    expect(summary!.obligationCount).toBe(5);
    expect(summary!.obligations).toHaveLength(3);
    expect(summary!.obligations.map((o) => o.kind)).toEqual(["user_action", "stopped", "unknown"]);
    expect(summary!.obligations[0]!.reason.length).toBeLessThanOrEqual(200);
    expect(summary!.obligations[0]!.owner.length).toBeLessThanOrEqual(120);
    expect(summary!.obligations[0]!.nextEvent.length).toBeLessThanOrEqual(200);
    expect(summary!.goalObligationCount).toBe(4);
    expect(summary!.goalObligations).toHaveLength(3);
    expect(summary!.goalObligations.map((o) => o.kind)).toEqual([
      "user_action",
      "stopped",
      "dependency",
    ]);
    expect(summary!.goalScope!.length).toBeLessThanOrEqual(200);
    expect(summary!.pendingGates).toHaveLength(1);
    expect(summary!.pendingGates[0]!.gate).toBe("deployment");
    expect(summary!.pendingGates[0]!.reason.length).toBeLessThanOrEqual(200);
    expect(summary!.scopedDeploymentExempt).toBeUndefined();
  });

  it("marks scopedDeploymentExempt only for code receipts with verified push/merge/deliverable/verification and justified deployment N/A", () => {
    const scoped = summarizeLifecycleReceipt({
      ...ready,
      deployment: {
        status: "not_applicable",
        rationale: "Worker scope ends at merge; release train ships separately",
      },
    });
    expect(scoped?.scopedDeploymentExempt).toBe(true);
    expect(scoped?.gates.deployment).toBe("not_applicable");
    expect(scoped?.pendingGates).toEqual([]);

    const missingRationale = summarizeLifecycleReceipt({
      ...ready,
      deployment: { status: "not_applicable", rationale: "   " },
    });
    expect(missingRationale?.scopedDeploymentExempt).toBeUndefined();
    expect(missingRationale?.gates.deployment).toBe("pending");
    expect(missingRationale?.pendingGates).toHaveLength(1);

    const outOfRangeVerified = summarizeLifecycleReceipt({
      ...ready,
      verification: { ...evidence, observedAt: "2026-10-24T23:00:00Z" },
      deployment: { status: "not_applicable", rationale: "Merge only" },
    });
    expect(outOfRangeVerified?.scopedDeploymentExempt).toBeUndefined();
    expect(outOfRangeVerified?.gates.verification).toBe("pending");
    expect(outOfRangeVerified?.pendingGates.map((g) => g.gate)).toEqual(["verification"]);

    const disallowedPushNa = summarizeLifecycleReceipt({
      ...ready,
      push: { status: "not_applicable", rationale: "Not pushed" },
    });
    expect(disallowedPushNa?.pendingGates.map((g) => g.gate)).toEqual(["push"]);
  });

  it("flags verified code gates on a no_code receipt as pending to match evaluateLifecycleEvidence", () => {
    const noCodeWithVerifiedPush: LifecycleReceipt = {
      ...ready,
      kind: "no_code",
      push: evidence,
      merge: { status: "not_applicable", rationale: "No code changes" },
      deployment: { status: "not_applicable", rationale: "No code changes" },
    };
    expect(evaluateLifecycleEvidence(request, noCodeWithVerifiedPush, now)).toBe(
      "incomplete_evidence",
    );
    const summary = summarizeLifecycleReceipt(noCodeWithVerifiedPush);
    expect(summary?.gates.push).toBe("pending");
    expect(summary?.pendingGates.map((g) => g.gate)).toEqual(["push"]);
    expect(summary?.scopedDeploymentExempt).toBeUndefined();
  });
});
