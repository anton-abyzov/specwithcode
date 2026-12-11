import { describe, expect, it } from "vite-plus/test";
import * as Result from "effect/Result";
import type { PullRequestCheck } from "@specweave-studio/contracts";

import { decodePullRequestCoreJson, pullRequestCoreGraphQlQuery } from "./gitHubPullRequestJson.ts";
import {
  checkSuitesSelection,
  toWorkflowSuites,
  withPendingWorkflows,
  type RawCheckSuites,
} from "./gitHubWorkflowSuites.ts";

const run = (id: number, name: string) => ({
  url: `https://github.com/anton-abyzov/specwithcode/actions/runs/${id}`,
  workflow: { name },
});

// The head of PR #1530 at 00:46:50 UTC: four app suites queued with no run, the report-only
// workflows done and skipped, and the main workflow still queued with no job yet.
const incident: RawCheckSuites = {
  nodes: [
    { status: "QUEUED", app: { slug: "stainless-app" }, workflowRun: null },
    { status: "QUEUED", app: { slug: "claude" }, workflowRun: null },
    { status: "QUEUED", app: { slug: "cloudflare-workers-and-pages" }, workflowRun: null },
    { status: "QUEUED", app: { slug: "cursor" }, workflowRun: null },
    { status: "COMPLETED", app: { slug: "github-actions" }, workflowRun: run(1, "PR Labels") },
    { status: "COMPLETED", app: { slug: "github-actions" }, workflowRun: run(2, "Chaos rigs") },
    { status: "QUEUED", app: { slug: "github-actions" }, workflowRun: run(3, "Checks") },
  ],
};

const skipped = (name: string): PullRequestCheck => ({
  name,
  status: "skipped",
  description: null,
  url: null,
});

describe("toWorkflowSuites", () => {
  it("keeps Actions suites with a workflow run and drops app suites that never run", () => {
    expect(toWorkflowSuites(incident).map((suite) => [suite.workflowName, suite.status])).toEqual([
      ["PR Labels", "COMPLETED"],
      ["Chaos rigs", "COMPLETED"],
      ["Checks", "QUEUED"],
    ]);
  });

  it("reads a missing or partial answer as no suites", () => {
    expect(toWorkflowSuites(undefined)).toEqual([]);
    expect(toWorkflowSuites(null)).toEqual([]);
    expect(toWorkflowSuites({ nodes: null })).toEqual([]);
    expect(
      toWorkflowSuites({
        nodes: [
          null,
          { status: null, app: { slug: "github-actions" }, workflowRun: run(4, "Lint") },
          { status: "QUEUED", app: null, workflowRun: run(5, "Lint") },
          { status: "QUEUED", app: { slug: "github-actions" }, workflowRun: { workflow: null } },
        ],
      }),
    ).toEqual([{ status: "QUEUED", workflowName: "GitHub Actions workflow", url: null }]);
  });
});

describe("withPendingWorkflows", () => {
  it("adds the queued workflow the rollup cannot show yet", () => {
    const checks = [skipped("Chaos rigs"), skipped("Load benchmark")];
    expect(withPendingWorkflows(checks, toWorkflowSuites(incident))).toEqual([
      ...checks,
      {
        name: "Checks",
        status: "pending",
        description: "Workflow queued; its jobs have not all reported yet.",
        url: "https://github.com/anton-abyzov/specwithcode/actions/runs/3",
      },
    ]);
  });

  it("adds one row per unfinished workflow and nothing for a finished one", () => {
    const suites = ["QUEUED", "IN_PROGRESS", "WAITING", "COMPLETED"].map((status) => ({
      status,
      workflowName: `wf-${status}`,
      url: null,
    }));
    expect(
      withPendingWorkflows([], suites).map((check) => [
        check.name,
        check.status,
        check.description,
      ]),
    ).toEqual([
      ["wf-QUEUED", "pending", "Workflow queued; its jobs have not all reported yet."],
      ["wf-IN_PROGRESS", "pending", "Workflow running; its jobs have not all reported yet."],
      ["wf-WAITING", "pending", "Workflow waiting; its jobs have not all reported yet."],
    ]);
    // Two runs of one workflow on the head give one row.
    const twice = [suites[0]!, { ...suites[0]!, url: "https://example.com/2" }];
    expect(withPendingWorkflows([], twice)).toHaveLength(1);
    const done = [skipped("a")];
    expect(withPendingWorkflows(done, [suites[3]!])).toBe(done);
  });
});

describe("withPendingWorkflows on a head with required checks", () => {
  const suite = (status: string, workflowName: string) => ({ status, workflowName, url: null });

  it("marks the rows required so they join the required gate", () => {
    const checks: ReadonlyArray<PullRequestCheck> = [
      { name: "Tests", status: "success", description: null, url: null, required: true },
      skipped("Chaos rigs"),
    ];
    const rows = withPendingWorkflows(checks, [
      suite("QUEUED", "Checks"),
      suite("IN_PROGRESS", "Smoke"),
      suite("WAITING", "Deploy preview"),
    ]).slice(2);
    expect(rows.map((check) => [check.name, check.required])).toEqual([
      ["Checks", true],
      ["Smoke", true],
      // A run waiting on a deployment approval shows its waiting job in the rollup already.
      ["Deploy preview", undefined],
    ]);
  });

  it("leaves the rows unmarked where nothing is required", () => {
    const rows = withPendingWorkflows([skipped("a")], [suite("QUEUED", "Checks")]);
    expect(rows[1]).not.toHaveProperty("required");
  });

  it("keeps required: true when a WAITING run precedes a running run of the same workflow", () => {
    const checks: ReadonlyArray<PullRequestCheck> = [
      { name: "Tests", status: "success", description: null, url: null, required: true },
    ];
    const rows = withPendingWorkflows(checks, [
      { status: "WAITING", workflowName: "Checks", url: "https://example.com/waiting" },
      { status: "IN_PROGRESS", workflowName: "Checks", url: "https://example.com/running" },
    ]).slice(1);
    expect(rows).toEqual([
      {
        name: "Checks",
        status: "pending",
        description: "Workflow running; its jobs have not all reported yet.",
        url: "https://example.com/running",
        required: true,
      },
    ]);
  });
});

describe("check suites in the core read", () => {
  it("asks for check suites on github.com only", () => {
    expect(checkSuitesSelection("GitHub.com")).toContain("checkSuites(first: 50)");
    expect(checkSuitesSelection("github.example.com")).toBe("");
    expect(pullRequestCoreGraphQlQuery("github.com")).toContain(
      "checkSuites(first: 50) { nodes { status app { slug } workflowRun { url workflow { name } } } }",
    );
    expect(pullRequestCoreGraphQlQuery("github.example.com")).not.toContain("checkSuites");
  });

  const core = (commit: Record<string, unknown>) =>
    JSON.stringify({
      data: {
        repository: {
          mergeCommitAllowed: true,
          squashMergeAllowed: true,
          rebaseMergeAllowed: true,
          viewerPermission: "WRITE",
          pullRequest: {
            number: 7,
            title: "Pull request 7",
            url: "https://github.com/acme/web/pull/7",
            headRefName: "feature",
            baseRefName: "main",
            headRefOid: "abc123",
            state: "OPEN",
            createdAt: "2026-07-01T00:00:00Z",
            updatedAt: "2026-07-02T00:00:00Z",
            viewerCanUpdate: true,
            viewerDidAuthor: false,
            viewerCanUpdateBranch: true,
            baseRef: null,
            reviewRequests: { nodes: [] },
            labels: { nodes: [] },
            commits: {
              nodes: [
                {
                  commit: {
                    statusCheckRollup: {
                      contexts: {
                        nodes: [
                          {
                            __typename: "CheckRun",
                            name: "Chaos rigs",
                            status: "COMPLETED",
                            conclusion: "SKIPPED",
                          },
                        ],
                        pageInfo: { hasNextPage: false },
                      },
                    },
                    ...commit,
                  },
                },
              ],
            },
          },
        },
      },
    });

  it("decodes the suites, and a pull request without them still decodes", () => {
    const withSuites = Result.getOrThrow(
      decodePullRequestCoreJson(core({ checkSuites: incident })),
    );
    expect(withSuites.workflowSuites?.map((suite) => suite.workflowName)).toEqual([
      "PR Labels",
      "Chaos rigs",
      "Checks",
    ]);
    expect(withSuites.checks.map((check) => check.status)).toEqual(["skipped"]);
    for (const commit of [{}, { checkSuites: null }, { checkSuites: { nodes: null } }]) {
      const plain = Result.getOrThrow(decodePullRequestCoreJson(core(commit)));
      expect(plain.workflowSuites).toEqual([]);
      expect(plain.checks).toHaveLength(1);
    }
  });
});
