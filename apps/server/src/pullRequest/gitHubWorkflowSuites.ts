import * as Schema from "effect/Schema";
import type { PullRequestCheck } from "@specweave-studio/contracts";

/**
 * A GitHub Actions workflow run on the head commit, read from its check suite. A queued run has
 * no jobs yet, so it is missing from the status check rollup until its first job starts.
 */
export interface GitHubWorkflowSuite {
  /** GitHub's suite status: QUEUED, IN_PROGRESS, WAITING, REQUESTED, PENDING or COMPLETED. */
  readonly status: string;
  readonly workflowName: string;
  readonly url: string | null;
}

const GITHUB_ACTIONS_SLUG = "github-actions";
const FALLBACK_WORKFLOW_NAME = "GitHub Actions workflow";

/**
 * Asked for on github.com only, like `isRequired`: an older Enterprise server that does not know a
 * field fails the whole read. Every level is nullable, so a partial answer still decodes.
 */
export function checkSuitesSelection(host: string): string {
  return host.toLowerCase() === "github.com"
    ? " checkSuites(first: 50) { nodes { status app { slug } workflowRun { url workflow { name } } } }"
    : "";
}

export const RawCheckSuitesSchema = Schema.Struct({
  nodes: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.NullOr(
          Schema.Struct({
            status: Schema.optional(Schema.NullOr(Schema.String)),
            app: Schema.optional(
              Schema.NullOr(Schema.Struct({ slug: Schema.optional(Schema.NullOr(Schema.String)) })),
            ),
            workflowRun: Schema.optional(
              Schema.NullOr(
                Schema.Struct({
                  url: Schema.optional(Schema.NullOr(Schema.String)),
                  workflow: Schema.optional(
                    Schema.NullOr(
                      Schema.Struct({ name: Schema.optional(Schema.NullOr(Schema.String)) }),
                    ),
                  ),
                }),
              ),
            ),
          }),
        ),
      ),
    ),
  ),
});
export type RawCheckSuites = typeof RawCheckSuitesSchema.Type;

/**
 * Keeps the Actions suites that belong to a workflow run. Other apps (review bots, deploy
 * previews) leave suites queued with no run for good, so they would never stop looking pending.
 */
export function toWorkflowSuites(
  raw: RawCheckSuites | null | undefined,
): ReadonlyArray<GitHubWorkflowSuite> {
  return (raw?.nodes ?? []).flatMap((node): ReadonlyArray<GitHubWorkflowSuite> => {
    const status = node?.status?.trim().toUpperCase();
    if (
      node == null ||
      node.workflowRun == null ||
      node.app?.slug !== GITHUB_ACTIONS_SLUG ||
      status === undefined ||
      status === ""
    ) {
      return [];
    }
    const name = node.workflowRun.workflow?.name?.trim();
    return [
      {
        status,
        workflowName: name === undefined || name === "" ? FALLBACK_WORKFLOW_NAME : name,
        url: node.workflowRun.url?.trim() || null,
      },
    ];
  });
}

const stateWord = (status: string) =>
  status === "IN_PROGRESS" ? "running" : status === "WAITING" ? "waiting" : "queued";

/**
 * Adds one pending row per workflow run that has not completed, even when other checks are
 * pending: between two jobs of a running workflow the rollup can show only finished ones. A
 * completed run adds nothing, since its jobs are in the rollup already.
 *
 * When the head has required checks, a row is marked required too: a required job that has not
 * started is absent from the rollup, so only the row holds "passed" back. A WAITING run is the
 * exception: it waits on a deployment approval, and its waiting job is in the rollup already
 * with its own required flag, so the row must not hold "passed" until someone approves.
 */
export function withPendingWorkflows(
  checks: ReadonlyArray<PullRequestCheck>,
  suites: ReadonlyArray<GitHubWorkflowSuite>,
): ReadonlyArray<PullRequestCheck> {
  const gated = checks.some((check) => check.required === true);
  const byName = new Map<string, GitHubWorkflowSuite>();
  for (const suite of suites) {
    if (suite.status === "COMPLETED") continue;
    const existing = byName.get(suite.workflowName);
    if (existing === undefined || (existing.status === "WAITING" && suite.status !== "WAITING")) {
      byName.set(suite.workflowName, suite);
    }
  }
  const pending: Array<PullRequestCheck> = [];
  for (const suite of byName.values()) {
    pending.push({
      name: suite.workflowName,
      status: "pending",
      description: `Workflow ${stateWord(suite.status)}; its jobs have not all reported yet.`,
      url: suite.url,
      ...(gated && suite.status !== "WAITING" ? { required: true } : {}),
    });
  }
  return pending.length === 0 ? checks : [...checks, ...pending];
}
