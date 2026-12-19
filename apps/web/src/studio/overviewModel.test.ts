import { describe, expect, it } from "vite-plus/test";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@specweave-studio/client-runtime/state/shell";
import { ProviderInstanceId, ThreadId, type ServerProvider } from "@specweave-studio/contracts";
import type {
  StudioCapacityAccount,
  StudioCapacitySnapshot,
} from "@specweave-studio/contracts/studio";
import type { SessionView } from "./overviewModel";
import {
  attentionLabel,
  canSelectCapacity,
  capacityLabel,
  capacitySummary,
  dayGroup,
  deriveSessions,
  groupAttention,
  quotaFresh,
  resolveNativeModel,
  resolvePolicyDraft,
  sessionStateSince,
  splitRaisedAttention,
  verifiedPoolId,
} from "./overviewModel";

const now = Date.parse("2026-10-07T18:00:00Z");
const recent = new Date(now - 60_000).toISOString();
const old = new Date(now - 16 * 60_000).toISOString();
const pool = `codex:sha256:${"a".repeat(64)}`;
function account(overrides: Partial<StudioCapacityAccount> = {}): StudioCapacityAccount {
  return {
    id: "codex-1",
    provider: "codex",
    label: "Codex 1",
    authenticated: true,
    status: "ready",
    authError: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    quotaPoolId: pool,
    quotaPoolObservedAt: recent,
    quota: {
      window: { usedPercent: 25, resetsAt: now / 1_000 + 3_600 },
      weekly: null,
      observedAt: recent,
      expiresAt: new Date(now + 10 * 60_000).toISOString(),
      source: "native-app-server",
      freshness: "fresh",
    },
    ...overrides,
  };
}
function snapshot(accounts: StudioCapacityAccount[], available = true): StudioCapacitySnapshot {
  return {
    schemaVersion: 1,
    observedAt: recent,
    source: "specweave-switch",
    scope: "environment-local",
    available,
    error: available ? null : "switch-unavailable",
    quotaPoolIdentity: "partial",
    verifiedQuotaPoolCount: 1,
    accounts,
    policy: null,
    recommendations: [],
  };
}
function shell(overrides: Partial<EnvironmentThreadShell> = {}): EnvironmentThreadShell {
  return {
    id: "thread",
    environmentId: "host",
    projectId: "project",
    title: "Real session",
    runtime: null,
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceId: "codex",
    updatedAt: recent,
    createdAt: recent,
    settledOverride: null,
    settledAt: null,
    archivedAt: null,
    deletedAt: null,
    ...overrides,
  } as EnvironmentThreadShell;
}
function provider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: "codex",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: recent,
    models: [
      {
        slug: "model-real",
        name: "Configured model",
        isCustom: false,
        isDefault: true,
        capabilities: null,
      },
    ],
    ...overrides,
  } as ServerProvider;
}

describe("observed native capacity", () => {
  it("deduplicates a shared pool across hosts while retaining unverified profiles", () => {
    const result = capacitySummary(
      [
        snapshot([account()]),
        snapshot([
          account(),
          account({ id: "codex-2", quotaPoolId: null, quotaPoolObservedAt: null }),
        ]),
      ],
      now,
    );
    expect(result).toEqual({ profiles: 3, eligible: 3, verifiedPools: 1, unknownPools: 1 });
  });
  it("does not renew identity through a fresh turn quota observation", () => {
    const a = account({ quotaPoolObservedAt: old });
    expect(quotaFresh(a, now)).toBe(true);
    expect(verifiedPoolId(a, now)).toBeNull();
  });
  it("rejects future and malformed native identity without guessing a subscription", () => {
    expect(
      verifiedPoolId(account({ quotaPoolObservedAt: new Date(now + 6_000).toISOString() }), now),
    ).toBeNull();
    expect(verifiedPoolId(account({ quotaPoolId: "codex:sha256:invalid" }), now)).toBeNull();
    expect(verifiedPoolId(account({ authError: "subscription-auth-unverified" }), now)).toBeNull();
    expect(verifiedPoolId(account({ provider: "claude" }), now)).toBeNull();
  });
  it("expires a formerly ready snapshot at display time", () => {
    const a = account();
    expect(canSelectCapacity(a, now + 20 * 60_000)).toBe(false);
    expect(capacityLabel(a, now + 20 * 60_000)).toBe("Stale observation");
  });
  it("expires capacity when its observed reset passes even before the cache expiry", () => {
    const a = account({
      quota: { ...account().quota, window: { usedPercent: 25, resetsAt: now / 1_000 } },
    });
    expect(quotaFresh(a, now)).toBe(false);
    expect(canSelectCapacity(a, now)).toBe(false);
  });
  it("keeps unknown quota unknown even for a signed-in profile", () => {
    const a = account({
      status: "unknown",
      quota: {
        window: null,
        weekly: null,
        observedAt: null,
        expiresAt: null,
        source: null,
        freshness: "unknown",
      },
      quotaPoolId: null,
      quotaPoolObservedAt: null,
    });
    expect(capacityLabel(a, now)).toBe("Capacity unknown");
    expect(canSelectCapacity(a, now)).toBe(false);
    expect(capacitySummary([snapshot([a])], now).verifiedPools).toBeNull();
  });
  it("excludes exhausted, auth-required and legacy ambiguous accounts from preference", () => {
    for (const a of [
      account({ status: "exhausted" }),
      account({ authenticated: false, status: "auth-required" }),
      account({ authError: "subscription-auth-unverified" }),
      account({ authenticated: null, authError: "profile-isolation-unverified" }),
    ]) {
      expect(canSelectCapacity(a, now)).toBe(false);
      expect(capacitySummary([snapshot([a])], now).eligible).toBe(0);
    }
  });
  it("never uses unavailable-host payloads or an absent binding as ready capacity", () => {
    expect(capacitySummary([snapshot([account()], false)], now)).toEqual({
      profiles: 0,
      eligible: 0,
      verifiedPools: null,
      unknownPools: 0,
    });
    expect(canSelectCapacity(account({ providerInstanceId: null }), now)).toBe(false);
  });
});
describe("explicit capacity policy drafts", () => {
  function policySnapshot(): StudioCapacitySnapshot {
    return {
      ...snapshot([
        account(),
        account({
          id: "codex-2",
          label: "Codex 2",
          providerInstanceId: ProviderInstanceId.make("native-second"),
        }),
      ]),
      policy: { mode: "spend-first", preferredProvider: "codex", selectedAccount: null },
      recommendations: [
        {
          provider: "any",
          id: "codex-1",
          providerInstanceId: ProviderInstanceId.make("codex"),
          reason: "Observed",
        },
        {
          provider: "codex",
          id: "codex-2",
          providerInstanceId: ProviderInstanceId.make("native-second"),
          reason: "Observed",
        },
      ],
    };
  }
  function providers() {
    return [
      provider(),
      provider({
        instanceId: ProviderInstanceId.make("native-second"),
        models: [
          {
            slug: "second-real-model",
            name: "Second model",
            isCustom: false,
            isDefault: true,
            capabilities: null,
          },
        ],
      }),
    ];
  }
  it("uses the exact host recommendation for its provider policy and configured native model", () => {
    expect(resolvePolicyDraft(policySnapshot(), providers(), now)).toEqual({
      accountId: "codex-2",
      label: "Codex 2",
      model: { instanceId: "native-second", model: "second-real-model" },
    });
  });
  it("never falls back from an ineligible pin to another otherwise-ready account", () => {
    const s = {
      ...policySnapshot(),
      policy: { mode: "balanced", preferredProvider: null, selectedAccount: "codex-2" },
    } as StudioCapacitySnapshot;
    expect(
      resolvePolicyDraft(
        {
          ...s,
          accounts: s.accounts.map((a) => (a.id === "codex-2" ? { ...a, status: "exhausted" } : a)),
        },
        providers(),
        now,
      ),
    ).toBeNull();
    // An inconsistent server recommendation still cannot ignore the pin.
    expect(resolvePolicyDraft(s, providers(), now)).toBeNull();
  });
  it("requires fresh DTO, quota, native authentication and exact instance binding at click time", () => {
    const s = policySnapshot();
    expect(resolvePolicyDraft({ ...s, observedAt: old }, providers(), now)).toBeNull();
    expect(resolvePolicyDraft({ ...s, available: false }, providers(), now)).toBeNull();
    expect(resolvePolicyDraft(s, providers(), now + 20 * 60_000)).toBeNull();
    expect(
      resolvePolicyDraft(
        s,
        [
          provider(),
          provider({
            instanceId: ProviderInstanceId.make("native-second"),
            checkedAt: old,
          }),
        ],
        now,
      ),
    ).toBeNull();
    expect(
      resolvePolicyDraft(
        {
          ...s,
          recommendations: [
            {
              provider: "codex",
              id: "codex-2",
              providerInstanceId: ProviderInstanceId.make("codex"),
              reason: "Mismatched",
            },
          ],
        },
        providers(),
        now,
      ),
    ).toBeNull();
  });
});
describe("native shells and explicit instance selection", () => {
  it("uses exact instance/model and rejects similar guessed IDs", () => {
    expect(resolveNativeModel([provider()], "codex")).toEqual({
      instanceId: "codex",
      model: "model-real",
    });
    expect(resolveNativeModel([provider()], "codex-1")).toBeNull();
    expect(resolveNativeModel([provider()], null)).toBeNull();
  });
  it("requires an enabled installed authenticated native instance", () => {
    for (const p of [
      provider({ enabled: false }),
      provider({ installed: false }),
      provider({ auth: { status: "unknown" } }),
      provider({ status: "error" }),
      provider({ models: [] }),
    ])
      expect(resolveNativeModel([p], "codex")).toBeNull();
  });
  it("preserves real approval/input priority and background waiting semantics", () => {
    const views = deriveSessions(
      [
        shell({
          id: ThreadId.make("waiting"),
          runtime: { status: "idle" } as EnvironmentThreadShell["runtime"],
        }),
        shell({
          id: ThreadId.make("approval"),
          hasPendingApprovals: true,
          runtime: { status: "running" } as EnvironmentThreadShell["runtime"],
        }),
        shell({ id: ThreadId.make("input"), hasPendingUserInput: true }),
      ],
      [],
      new Set(["host"]),
    );
    expect(views[0]?.attention).toBe("approval");
    expect(views[0]?.working).toBe(true);
    expect(views.find((s) => s.thread.id === "input")?.attention).toBe("input");
    expect(views.find((s) => s.thread.id === "waiting")?.state).toBe("Waiting for background work");
  });
  // December 1, 2026: a held queue names itself but no longer asks the person.
  it("names a held queue on a quiet thread without asking the user", () => {
    const views = deriveSessions(
      [
        shell({
          id: ThreadId.make("held"),
          heldQueuedCount: 13,
          settledOverride: "settled",
          latestRun: { status: "completed" } as EnvironmentThreadShell["latestRun"],
        }),
        shell({
          id: ThreadId.make("held-working"),
          heldQueuedCount: 1,
          runtime: { status: "running" } as EnvironmentThreadShell["runtime"],
        }),
      ],
      [],
      new Set(["host"]),
    );
    const held = views.find((s) => s.thread.id === "held");
    expect(held?.attention).toBeNull();
    expect(held?.state).toBe("13 queued messages held · Resume or discard");
    expect(attentionLabel("held")).toBe("Queued messages held");
    // While it works the run speaks for the thread; the held row shows once it stops.
    expect(views.find((s) => s.thread.id === "held-working")?.attention).not.toBe("held");
  });
  it("shows actionable native plans and scoped projects without marking a successful run settled", () => {
    const projects = [
      { environmentId: "other", id: "project", title: "Wrong host" },
      { environmentId: "host", id: "project", title: "Correct host" },
    ] as EnvironmentProject[];
    const [view] = deriveSessions(
      [
        shell({
          hasActionableProposedPlan: true,
          latestRun: { status: "completed" } as EnvironmentThreadShell["latestRun"],
        }),
      ],
      projects,
      new Set(["host"]),
    );
    expect(view?.attention).toBe("plan");
    expect(view?.project?.title).toBe("Correct host");
    expect(view?.settled).toBe(false);
  });
  it("lists a quiet running thread as stalled and names what a long one waits on", () => {
    const now = Date.parse("2026-10-15T12:00:00.000Z");
    const running = { status: "running" } as EnvironmentThreadShell["runtime"];
    const views = deriveSessions(
      [
        shell({
          id: "stuck" as never,
          runtime: running,
          updatedAt: "2026-10-15T11:30:00.000Z",
          activeWork: null,
        }),
        shell({
          id: "tests" as never,
          runtime: running,
          updatedAt: "2026-10-15T11:30:00.000Z",
          activeWork: { label: "pnpm test", startedAt: "2026-10-15T11:48:00.000Z" },
        }),
      ],
      [],
      new Set(["host"]),
      now,
    );
    const stuck = views.find((s) => s.thread.id === "stuck");
    expect(stuck?.attention).toBeNull();
    expect(stuck?.state).toBe("No activity for 30m");
    const tests = views.find((s) => s.thread.id === "tests");
    expect(tests?.attention).toBeNull();
    // A server older than the step's kind: still words, never the command.
    expect(tests?.state).toBe("Using a tool · 12m");
    expect(tests?.stateDetail).toBe("pnpm test");
  });
  it("lists a run as stalled only after half an hour with nothing in flight", () => {
    const now = Date.parse("2026-10-15T12:00:00.000Z");
    const running = { status: "running" } as EnvironmentThreadShell["runtime"];
    const views = deriveSessions(
      [
        shell({
          id: "quiet" as never,
          runtime: running,
          updatedAt: "2026-10-15T11:25:00.000Z",
          activeWork: null,
        }),
        // Quiet past the classifier's ten minutes, but not yet half an hour.
        shell({
          id: "briefly-quiet" as never,
          runtime: running,
          updatedAt: "2026-10-15T11:45:00.000Z",
          activeWork: null,
        }),
        shell({
          id: "quiet-build" as never,
          runtime: running,
          updatedAt: "2026-10-15T11:00:00.000Z",
          activeWork: {
            label: "cd /Users/anton/app && pnpm build",
            kind: "command",
            startedAt: "2026-10-15T10:55:00.000Z",
          },
        }),
        shell({
          id: "waits-on-worker" as never,
          runtime: running,
          updatedAt: "2026-10-15T09:00:00.000Z",
          activeWork: {
            label: "another thread",
            startedAt: "2026-10-15T09:00:00.000Z",
            waitThreadId: "worker",
          },
        }),
      ],
      [],
      new Set(["host"]),
      now,
    );
    const byId = (id: string) => views.find((s) => s.thread.id === id);
    expect(byId("quiet")).toMatchObject({ attention: null, state: "No activity for 35m" });
    expect(byId("briefly-quiet")?.attention).toBeNull();
    // Its own command keeps the long-command allowance.
    expect(byId("quiet-build")).toMatchObject({
      attention: null,
      state: "Running a command · 1h 5m",
      stateDetail: "cd /Users/anton/app && pnpm build",
    });
    // Another thread's work is that thread's progress, not this one stalling.
    expect(byId("waits-on-worker")).toMatchObject({
      attention: null,
      state: "Waiting on another thread · 3h 0m",
      stateDetail: "another thread",
    });
  });
  it("lists a worker held for hours on a request as needing you, never as stalled", () => {
    const now = Date.parse("2026-10-15T12:00:00.000Z");
    const running = { status: "running" } as EnvironmentThreadShell["runtime"];
    const asked = "2026-10-14T21:00:00.000Z";
    const views = deriveSessions(
      [
        // A worker the project coordinator started, quiet 15 hours on a command approval.
        shell({
          id: "worker" as never,
          runtime: running,
          updatedAt: asked,
          hasPendingApprovals: true,
          activeWork: { label: "pnpm install", startedAt: asked },
          lineage: {
            rootThreadId: "worker",
            parentThreadId: "coordinator",
            relationshipToParent: "subagent",
          } as EnvironmentThreadShell["lineage"],
        }),
        shell({
          id: "question" as never,
          runtime: running,
          updatedAt: asked,
          hasPendingUserInput: true,
          activeWork: null,
        }),
        shell({
          id: "sign-in" as never,
          runtime: running,
          updatedAt: asked,
          activeWork: null,
          source: {
            pendingRuntimeRequest: { id: "request", kind: "auth_refresh", createdAt: asked },
          } as never,
        }),
        shell({
          id: "access" as never,
          runtime: running,
          updatedAt: asked,
          hasPendingApprovals: true,
          activeWork: null,
          source: {
            pendingRuntimeRequest: {
              id: "turn-item:access-request:1",
              kind: "permission",
              createdAt: asked,
              access: { accessTitle: "Use Notes", reason: "", subjects: [] },
            },
          } as never,
        }),
      ],
      [],
      new Set(["host"]),
      now,
    );
    const byId = (id: string) => views.find((s) => s.thread.id === id);
    expect(byId("worker")).toMatchObject({ attention: "approval", state: "Approval requested" });
    expect(byId("question")).toMatchObject({ attention: "input", state: "Answer needed" });
    expect(byId("sign-in")).toMatchObject({ attention: "signin", state: "Sign-in needed" });
    expect(byId("access")).toMatchObject({ attention: "approval", state: "Access requested" });
    expect(views.slice(0, 3).map((s) => s.attention)).not.toContain("stalled");
  });
  it("keeps the time a limited run stopped when the service restart bumps the thread", () => {
    const limited = shell({
      updatedAt: recent,
      runtime: {
        status: "failed",
        lastErrorClass: "usage_limit",
      } as EnvironmentThreadShell["runtime"],
      latestRun: { status: "failed", completedAt: old } as EnvironmentThreadShell["latestRun"],
    });
    expect(sessionStateSince(limited)).toBe(old);
    expect(sessionStateSince(shell({ updatedAt: recent }))).toBe(recent);
    expect(
      sessionStateSince(
        shell({
          updatedAt: recent,
          runtime: { status: "failed" } as EnvironmentThreadShell["runtime"],
        }),
      ),
    ).toBe(recent);
  });
  it("excludes archived/deleted shells and keeps native usage failure actionable", () => {
    const views = deriveSessions(
      [
        shell({ archivedAt: recent }),
        shell({ deletedAt: recent }),
        shell({
          id: ThreadId.make("limited"),
          runtime: {
            status: "failed",
            lastErrorClass: "usage_limit",
          } as EnvironmentThreadShell["runtime"],
        }),
      ],
      [],
      new Set(["host"]),
    );
    expect(views).toHaveLength(1);
    // November 30, 2026: a usage-limit stop needs the person until a run continues it.
    expect(views[0]?.attention).toBe("limited");
    expect(views[0]?.attentionLabel).toBe("Usage limit reached");
  });
  it("keeps disconnected cached work and approvals as history until the host reconnects", () => {
    const shells = [
      shell({
        id: ThreadId.make("working"),
        runtime: { status: "running" } as EnvironmentThreadShell["runtime"],
      }),
      shell({ id: ThreadId.make("approval"), hasPendingApprovals: true }),
    ];
    const disconnected = deriveSessions(shells, [], new Set());
    expect(disconnected).toHaveLength(2);
    expect(disconnected.filter((view) => view.working || view.attention)).toHaveLength(0);
    expect(disconnected.find((view) => view.thread.id === "working")?.state).toBe(
      "Disconnected · Last observed: Working",
    );
    expect(disconnected.find((view) => view.thread.id === "approval")?.state).toBe(
      "Disconnected · Last observed: Approval requested",
    );
    expect(disconnected.map((view) => view.thread.updatedAt)).toEqual([recent, recent]);

    const reconnected = deriveSessions(shells, [], new Set(["host"]), now);
    expect(reconnected.find((view) => view.thread.id === "working")?.working).toBe(true);
    expect(reconnected.find((view) => view.thread.id === "working")?.state).toBe("Working");
    expect(reconnected.find((view) => view.thread.id === "approval")?.attention).toBe("approval");
  });

  it("surfaces Out of memory, Stopped, and watched PR wait labels in Overview", () => {
    const views = deriveSessions(
      [
        shell({
          id: ThreadId.make("oom"),
          runtime: {
            status: "failed",
            lastError: "JavaScript heap out of memory (exit code 137)",
          } as EnvironmentThreadShell["runtime"],
        }),
        shell({
          id: ThreadId.make("stopped"),
          latestRun: {
            runId: "run-stop",
            status: "interrupted",
            requestedAt: recent,
            startedAt: recent,
            completedAt: recent,
            assistantMessageId: null,
          } as never,
        }),
        shell({
          id: ThreadId.make("watching"),
          pullRequests: [
            {
              number: 91,
              watch: { startedAt: recent, nextCheckAt: recent },
              snapshot: { state: "open" },
            },
          ] as never,
        }),
      ],
      [],
      new Set(["host"]),
      now,
    );
    const oom = views.find((view) => view.thread.id === "oom");
    const stopped = views.find((view) => view.thread.id === "stopped");
    const watching = views.find((view) => view.thread.id === "watching");
    expect(oom?.state).toBe("Out of memory");
    expect(oom?.stateDetail).toContain("Out of memory");
    expect(stopped?.state).toBe("Interrupted");
    expect(watching?.state).toBe("Waiting on PR #91");
  });

  it("surfaces delegated subagent waits and preserves waiting step duration in Overview", () => {
    const at = Date.parse("2026-10-15T12:00:00.000Z");
    const parent = shell({
      id: "parent-del" as never,
      title: "Feature Lead",
      runtime: null,
    });
    const subagent = shell({
      id: "sub-del" as never,
      title: "Lint Worker",
      updatedAt: "2026-10-15T11:59:00.000Z",
      lineage: {
        rootThreadId: "parent-del" as never,
        parentThreadId: "parent-del" as never,
        relationshipToParent: "subagent",
      },
      runtime: { status: "running", activeRunId: "r-sub" } as EnvironmentThreadShell["runtime"],
    });
    const waitingTurn = shell({
      id: "waiting-step" as never,
      title: "Build Step",
      updatedAt: "2026-10-15T11:45:00.000Z",
      runtime: { status: "waiting", activeRunId: "r-wait" } as EnvironmentThreadShell["runtime"],
      activeWork: {
        kind: "command",
        label: "pnpm verify",
        startedAt: "2026-10-15T11:45:00.000Z",
      },
    });
    const views = deriveSessions([parent, subagent, waitingTurn], [], new Set(["host"]), at);
    expect(views.find((v) => v.thread.id === "parent-del")?.state).toBe("Waiting on Lint Worker");
    expect(views.find((v) => v.thread.id === "waiting-step")).toMatchObject({
      state: "Running a command · 15m",
      stateDetail: "pnpm verify",
    });
  });

  it("surfaces non-owner usage-limit failures, recorded obligations, and expired receipts in Overview", () => {
    const at = Date.parse("2026-12-18T12:00:00.000Z");
    const handedOffLimited = shell({
      id: "handed-off-limit" as never,
      title: "Moved worker",
      executionMachineId: "other-host" as never,
      runtime: {
        status: "failed",
        lastErrorClass: "usage_limit",
      } as EnvironmentThreadShell["runtime"],
    });
    const cleanGates = {
      push: "verified",
      merge: "verified",
      deployment: "verified",
      deliverable: "verified",
      verification: "verified",
    } as const;
    const waitingObligation = shell({
      id: "ob-wait" as never,
      title: "Release coordinator",
      latestRun: {
        runId: "run-1",
        status: "completed",
        requestedAt: "2026-12-18T11:00:00.000Z",
      } as never,
      lifecycleSummary: {
        threadLifecycleRevision: "rev-1",
        runId: "run-1",
        acceptanceRevision: "rev-1",
        requestedAt: "2026-12-18T11:00:00.000Z",
        recordedAt: "2026-12-18T11:10:00.000Z",
        validUntil: "2026-12-19T00:00:00.000Z",
        kind: "code",
        scope: "Release",
        reportedBy: "coordinator",
        obligationCount: 1,
        obligations: [
          {
            kind: "dependency",
            reason: "Wait for merge checks",
            owner: "ci-runner",
            nextEvent: "Merge checks pass",
            needsUserOutput: false,
          },
        ],
        goalObligationCount: 0,
        goalObligations: [],
        gates: cleanGates,
        pendingGates: [],
        scopedDeploymentExempt: false,
      },
    });
    const expiredReceipt = shell({
      id: "expired-1" as never,
      title: "Stale check",
      latestRun: {
        runId: "run-2",
        status: "completed",
        requestedAt: "2026-12-18T08:00:00.000Z",
      } as never,
      lifecycleSummary: {
        threadLifecycleRevision: "rev-2",
        runId: "run-2",
        acceptanceRevision: "rev-2",
        requestedAt: "2026-12-18T08:00:00.000Z",
        recordedAt: "2026-12-18T08:05:00.000Z",
        validUntil: "2026-12-18T09:00:00.000Z",
        kind: "code",
        scope: "Check",
        reportedBy: "worker",
        obligationCount: 0,
        obligations: [],
        goalObligationCount: 0,
        goalObligations: [],
        gates: cleanGates,
        pendingGates: [],
        scopedDeploymentExempt: false,
      },
    });
    const views = deriveSessions(
      [handedOffLimited, waitingObligation, expiredReceipt],
      [],
      new Set(["host"]),
      at,
    );
    expect(views.find((v) => v.thread.id === "handed-off-limit")?.state).toBe(
      "Usage limit reached",
    );
    expect(views.find((v) => v.thread.id === "ob-wait")?.state).toContain("ci-runner");
    expect(views.find((v) => v.thread.id === "ob-wait")?.stateDetail).toContain(
      "Wait for merge checks",
    );
    expect(views.find((v) => v.thread.id === "expired-1")?.state).toBe("Receipt expired");
  });
});

it("fresh explicit native allowance supports missing windows without treating credit metadata as permission", () => {
  const a = account();
  Object.assign(a.quota, { window: null, weekly: null, ordinaryUsageAllowed: true });
  expect(quotaFresh(a, now)).toBe(true);
  expect(canSelectCapacity(a, now)).toBe(true);
  Object.assign(a.quota, {
    ordinaryUsageAllowed: null,
    credits: { hasCredits: true, unlimited: true },
  });
  expect(quotaFresh(a, now)).toBe(false);
  expect(canSelectCapacity(a, now)).toBe(false);
});

describe("Needs you groups", () => {
  const view = (id: string, attention: SessionView["attention"]) =>
    ({ thread: { id }, attention }) as unknown as SessionView;
  it("puts a failed run first and keeps each group's own order", () => {
    const groups = groupAttention([
      view("reply-new", "message"),
      view("answer", "input"),
      view("reply-old", "message"),
      view("idle", null),
      view("failed", "failed"),
    ]);
    expect(groups.map((group) => group.kind)).toEqual(["failed", "input", "message"]);
    expect(groups[2]!.sessions.map((s) => s.thread.id)).toEqual(["reply-new", "reply-old"]);
  });
});

describe("day groups", () => {
  it("splits by local calendar day", () => {
    const at = new Date(2026, 10, 7, 9, 30).getTime();
    expect(dayGroup(new Date(2026, 10, 7, 0, 5).toISOString(), at)).toBe("today");
    expect(dayGroup(new Date(2026, 10, 6, 23, 50).toISOString(), at)).toBe("yesterday");
    expect(dayGroup(new Date(2026, 10, 5, 12, 0).toISOString(), at)).toBe("earlier");
    expect(dayGroup(null, at)).toBe("earlier");
  });
});

describe("splitRaisedAttention", () => {
  const session = (id: string, environmentId: string, needs: boolean) =>
    ({
      thread: { id, environmentId } as EnvironmentThreadShell,
      project: null,
      state: needs ? "Answer needed" : "Ready",
      attention: needs ? "input" : null,
      attentionLabel: needs ? "Answer needed" : null,
      working: false,
      settled: false,
    }) as SessionView;
  const sessions = [
    session("mine", "laptop", true),
    session("theirs-1", "desk", true),
    session("theirs-2", "desk", true),
    session("idle", "desk", false),
  ];
  const raised = (s: SessionView) => s.thread.environmentId === "laptop";

  it("lists what this app raises and counts the rest per machine", () => {
    const { here, elsewhere } = splitRaisedAttention(sessions, raised, null);
    expect(here.map((s) => s.thread.id)).toEqual(["mine"]);
    expect(elsewhere).toEqual([{ environmentId: "desk", count: 2 }]);
  });

  it("shows every item of the machine the person scoped to", () => {
    const { here, elsewhere } = splitRaisedAttention(sessions, raised, "desk");
    expect(here.map((s) => s.thread.id)).toEqual(["mine", "theirs-1", "theirs-2"]);
    expect(elsewhere).toEqual([]);
  });
});
