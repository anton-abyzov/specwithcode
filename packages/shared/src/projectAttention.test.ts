import { describe, expect, it } from "vite-plus/test";
import {
  classifyProjectActions,
  projectActionIsCurrent,
  supersededMessageUserInputRequest,
  type AttentionObservation,
} from "./projectAttention.js";
const base: AttentionObservation = {
  environmentId: "a",
  projectId: "p",
  threadId: "t",
  generation: "r1",
  revision: "v1",
  freshness: "live",
  excluded: false,
  settled: false,
  settledAt: null,
  active: false,
  requests: [{ id: "q1", reason: "input", createdAt: 10 }],
};
describe("current user actions", () => {
  it("invalidates answered, dismissed, archived, deleted, superseded and disconnected actions", () => {
    const action = classifyProjectActions(base)[0]!;
    for (const next of [
      { ...base, requests: [] },
      { ...base, excluded: true },
      { ...base, generation: "r2" },
      { ...base, freshness: "cached" as const },
      { ...base, settled: true, settledAt: 20 },
    ])
      expect(projectActionIsCurrent(action, next)).toBe(false);
    expect(projectActionIsCurrent(action, base)).toBe(true);
  });
  it("reopens only for a newer authoritative request", () => {
    expect(classifyProjectActions({ ...base, settled: true, settledAt: 5 })).toHaveLength(1);
    expect(
      classifyProjectActions({
        ...base,
        settled: true,
        settledAt: 5,
        requests: [{ id: "legacy", reason: "input", createdAt: null }],
      }),
    ).toHaveLength(0);
  });
  it("held messages need explicit resume or discard and never count during a run", () => {
    const held = {
      ...base,
      settled: true,
      requests: [{ id: "held", reason: "held" as const, createdAt: null }],
    };
    expect(classifyProjectActions(held)).toHaveLength(1);
    expect(classifyProjectActions({ ...held, active: true })).toHaveLength(0);
  });
});

describe("supersededMessageUserInputRequest", () => {
  it("supersedes a Run 1 blocked-preview card after later normal runs complete (Jarvis M5 replay)", () => {
    const request = {
      id: "payment:v1:8dc1b4b2:1",
      kind: "user_input",
      nodeId: "node:payment:v1:8dc1b4b2:1",
      createdAt: "2026-12-18T00:29:44.000Z",
      responseCapability: { type: "message" },
    };
    expect(
      supersededMessageUserInputRequest(request, {
        runs: [
          { id: "run-1", status: "completed", ordinal: 1, rootNodeId: "root-1" },
          { id: "run-2", status: "completed", ordinal: 2, rootNodeId: "root-2" },
          { id: "run-3", status: "completed", ordinal: 3, rootNodeId: "root-3" },
          { id: "run-4", status: "running", ordinal: 4, rootNodeId: "root-4" },
        ],
        nodes: [{ id: "node:payment:v1:8dc1b4b2:1", runId: "run-1" }],
        runtimeRequests: [request],
      }),
    ).toBe(true);
  });

  it("keeps a live checkPayment card active when Run 2 is still running or only continuations ran", () => {
    const request = {
      id: "payment:v1:live:1",
      kind: "user_input",
      nodeId: "node:payment:v1:live:1",
      createdAt: "2026-12-18T00:29:44.000Z",
      responseCapability: { type: "message" },
    };
    expect(
      supersededMessageUserInputRequest(request, {
        runs: [
          { id: "run-1", status: "completed", ordinal: 1, rootNodeId: "root-1" },
          {
            id: "run-2",
            status: "completed",
            ordinal: 2,
            rootNodeId: "root-2",
            restartContinuationOfRunId: "run-1",
          },
          {
            id: "run-3",
            status: "completed",
            ordinal: 3,
            rootNodeId: "root-3",
            usageLimitContinuationOfRunId: "run-2",
          },
          {
            id: "run-4",
            status: "completed",
            ordinal: 4,
            rootNodeId: "root-4",
            delegatedCompletion: { childThreadId: "child-1" },
          },
          { id: "run-5", status: "running", ordinal: 5, rootNodeId: "root-5" },
        ],
        nodes: [{ id: "node:payment:v1:live:1", runId: "run-1" }],
        runtimeRequests: [request],
      }),
    ).toBe(false);
  });

  it("never supersedes live blocking approvals or live user_input requests", () => {
    const runs = [
      { id: "run-1", status: "completed", ordinal: 1, rootNodeId: "root-1" },
      { id: "run-2", status: "completed", ordinal: 2, rootNodeId: "root-2" },
    ];
    const nodes = [{ id: "node-1", runId: "run-1" }];
    for (const kind of [
      "command",
      "file-read",
      "file-change",
      "permission",
      "mcp-elicitation",
      "auth_refresh",
    ]) {
      const request = {
        id: `req-${kind}`,
        kind,
        nodeId: "node-1",
        responseCapability: { type: "message" },
      };
      expect(
        supersededMessageUserInputRequest(request, { runs, nodes, runtimeRequests: [request] }),
      ).toBe(false);
    }
    const liveQuestion = {
      id: "req-live-q",
      kind: "user_input",
      nodeId: "node-1",
      responseCapability: { type: "live" },
    };
    expect(
      supersededMessageUserInputRequest(liveQuestion, {
        runs,
        nodes,
        runtimeRequests: [liveQuestion],
      }),
    ).toBe(false);
  });

  it("does not supersede when the later completed run re-asked the same request family", () => {
    const original = {
      id: "ask-user:same",
      kind: "user_input",
      nodeId: "node-1",
      responseCapability: { type: "message" },
    };
    const reasked = {
      id: "ask-user:same",
      kind: "user_input",
      nodeId: "node-2",
      responseCapability: { type: "message" },
    };
    expect(
      supersededMessageUserInputRequest(
        { ...original, id: "update-reopen:ask-user:same" },
        {
          runs: [
            { id: "run-1", status: "completed", ordinal: 1, rootNodeId: "root-1" },
            { id: "run-2", status: "completed", ordinal: 2, rootNodeId: "root-2" },
          ],
          nodes: [
            { id: "node-1", runId: "run-1" },
            { id: "node-2", runId: "run-2" },
          ],
          runtimeRequests: [{ ...original, id: "update-reopen:ask-user:same" }, reasked],
        },
      ),
    ).toBe(false);
  });

  it("supersedes an update-reopen copy whose original Run 1 question was superseded by Runs 2-8 (Character pipeline M5 replay)", () => {
    const original = {
      id: "codex-req-1",
      kind: "user_input",
      nodeId: "node-run-1",
      createdAt: "2026-12-16T20:16:14.000Z",
      responseCapability: { type: "message" },
    };
    const reopened = {
      id: "update-reopen:codex-req-1",
      kind: "user_input",
      nodeId: "node-run-9",
      createdAt: "2026-12-18T00:16:51.000Z",
      responseCapability: { type: "message" },
    };
    expect(
      supersededMessageUserInputRequest(reopened, {
        runs: [
          { id: "run-1", status: "completed", ordinal: 1, rootNodeId: "node-run-1" },
          { id: "run-2", status: "completed", ordinal: 2, rootNodeId: "node-run-2" },
          {
            id: "run-9",
            status: "completed",
            ordinal: 9,
            rootNodeId: "node-run-9",
            restartContinuationOfRunId: "run-8",
          },
        ],
        nodes: [
          { id: "node-run-1", runId: "run-1" },
          { id: "node-run-9", runId: "run-9" },
        ],
        runtimeRequests: [original, reopened],
      }),
    ).toBe(true);
  });

  it("does not supersede when a later completed run is a usage-limit continuation by message id prefix", () => {
    const request = {
      id: "ask-user:before-limit",
      kind: "user_input",
      nodeId: "node-1",
      responseCapability: { type: "message" },
    };
    for (const prefix of [
      "limit-resume:",
      "limit-fallback:",
      "limit-reset:",
      "limit-credits:",
      "limit-billing:",
      "limit-api:",
      "limit-return:",
    ]) {
      expect(
        supersededMessageUserInputRequest(request, {
          runs: [
            { id: "run-1", status: "completed", ordinal: 1, rootNodeId: "root-1" },
            {
              id: "run-2",
              status: "completed",
              ordinal: 2,
              rootNodeId: "root-2",
              userMessageId: `${prefix}run-1:1`,
            },
          ],
          nodes: [{ id: "node-1", runId: "run-1" }],
          runtimeRequests: [request],
        }),
      ).toBe(false);
      expect(
        supersededMessageUserInputRequest(request, {
          runs: [
            { id: "run-1", status: "completed", ordinal: 1, rootNodeId: "root-1" },
            {
              id: "run-2",
              status: "completed",
              ordinal: 2,
              rootNodeId: "root-2",
              startMessageId: `${prefix}run-1:2`,
            },
          ],
          nodes: [{ id: "node-1", runId: "run-1" }],
          runtimeRequests: [request],
        }),
      ).toBe(false);
    }
  });
});
