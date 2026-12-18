import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { describe, expect, it } from "vite-plus/test";

import { boardCardWaits, boardThreadWait, type BoardWait } from "./boardNeedsYou";

const shell = (extra: object = {}): EnvironmentThreadShell =>
  ({
    id: "thread-1",
    environmentId: "desk",
    projectId: "atlas",
    title: "Watch app build",
    runtime: null,
    latestRun: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    pullRequests: [],
    updatedAt: "2026-12-06T10:00:00.000Z",
    createdAt: "2026-12-06T09:00:00.000Z",
    settledOverride: null,
    settledAt: null,
    archivedAt: null,
    deletedAt: null,
    ...extra,
  }) as unknown as EnvironmentThreadShell;

const request = (kind: string, extra: object = {}) => ({
  source: {
    pendingRuntimeRequest: {
      id: `request-${kind}`,
      kind,
      createdAt: "2026-12-06T09:30:00.000Z",
      ...extra,
    },
  },
});

describe("boardThreadWait", () => {
  it("is null for a thread that asks nothing: idle, working, resolved or out of reach", () => {
    expect(boardThreadWait(shell())).toBeNull();
    expect(boardThreadWait(shell({ runtime: { status: "running" } }))).toBeNull();
    expect(
      boardThreadWait(shell({ ...request("user_input"), settledOverride: "settled" })),
    ).toBeNull();
    expect(boardThreadWait(shell(request("user_input")), true)).toBeNull();
  });

  it("names an open question in its own words, with Answer", () => {
    expect(
      boardThreadWait(
        shell(request("user_input", { prompt: "  Ship the Watch app   in this build?  " })),
      ),
    ).toEqual({
      reason: "input",
      what: "Answer needed",
      detail: "Ship the Watch app in this build?",
      action: "Answer",
      how: "Open the thread and answer its question card.",
    });
  });

  it("names a permission or access request, and a sign-in", () => {
    expect(boardThreadWait(shell(request("permission")))).toMatchObject({
      reason: "approval",
      what: "Approval requested",
      action: "Review the request",
    });
    expect(
      boardThreadWait(
        shell(
          request("permission", {
            access: { accessTitle: "Use App Store Connect", reason: "upload", subjects: [] },
          }),
        ),
      ),
    ).toMatchObject({ what: "Access requested", detail: "Use App Store Connect" });
  });

  it("names a plan, a report's Blockers line and a usage-limit stop", () => {
    expect(boardThreadWait(shell({ hasActionableProposedPlan: true }))).toMatchObject({
      reason: "plan",
      action: "Review the plan",
    });
    expect(
      boardThreadWait(shell({ reportedBlocker: "Which TestFlight group gets the build?" })),
    ).toMatchObject({
      reason: "message",
      what: "Reply needed",
      detail: "Which TestFlight group gets the build?",
      action: "Reply",
    });
    expect(
      boardThreadWait(
        shell({
          runtime: { status: "failed", lastErrorClass: "usage_limit", activeRunId: "run-1" },
        }),
      ),
    ).toMatchObject({ reason: "limit", what: "Usage limit reached" });
  });

  it("suppresses nested subagent lead-handled questions, unreadable pages, plans, and advisors while keeping genuine approvals", () => {
    const parent = shell({
      id: "worker-parent",
      runtime: { status: "running" },
    });
    const nested = (extra: object) =>
      shell({
        id: "nested-sub",
        lineage: {
          rootThreadId: "worker-parent",
          parentThreadId: "worker-parent",
          relationshipToParent: "subagent",
        },
        ...extra,
      });
    expect(boardThreadWait(nested(request("user_input")), false, { lead: parent })).toBeNull();
    expect(
      boardThreadWait(
        nested(
          request("user_input", {
            id: `payment:v1:${"e".repeat(64)}:1`,
            unreadablePage: true,
          }),
        ),
        false,
        { lead: parent },
      ),
    ).toBeNull();
    expect(
      boardThreadWait(nested({ hasActionableProposedPlan: true }), false, { lead: parent }),
    ).toBeNull();
    expect(
      boardThreadWait(
        nested({
          source: {
            purpose: "advisor",
            pendingRuntimeRequest: {
              id: "adv-q",
              kind: "user_input",
              createdAt: "2026-12-06T09:30:00.000Z",
            },
          },
        }),
        false,
        { lead: parent },
      ),
    ).toBeNull();
    expect(boardThreadWait(nested(request("command")), false, { lead: parent })).toMatchObject({
      reason: "approval",
    });
  });

  it("lists a card's waits most pressing first and leaves out threads that wait for nothing", () => {
    const limit = { name: "limit", wait: boardThreadWait(shell({ reportedBlocker: "Pick one?" })) };
    const ask = { name: "ask", wait: boardThreadWait(shell(request("user_input"))) };
    const idle = { name: "idle", tone: "idle", wait: null as BoardWait | null };
    expect(
      boardCardWaits([idle, { ...limit, tone: "waiting" }, { ...ask, tone: "waiting" }]).map(
        (entry) => entry.name,
      ),
    ).toEqual(["ask", "limit"]);
    // Waiting without a reason this module reads: its status word, and Open thread.
    expect(
      boardCardWaits([
        { tone: "waiting", status: "Needs approval", wait: null as BoardWait | null },
      ])[0]?.wait,
    ).toMatchObject({ reason: "other", what: "Needs approval", action: "Open thread" });
  });
});
