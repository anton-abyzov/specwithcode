import { describe, expect, it } from "@effect/vitest";
import { GitManagerError, SourceControlProviderError } from "@specweave-studio/contracts";

import * as GitHubApi from "../sourceControl/GitHubApi.ts";
import { GitHubCliCommandError, GitHubCliRateLimitError } from "../sourceControl/GitHubCli.ts";
import {
  explainPullRequestOpenFailure,
  failureNotice,
  RESOLVED_NOTICE_PREFIX,
  resolvedNoticeMessage,
  withBranchLine,
  worktreeSetFailureNotice,
  worktreeSetOpenedSummary,
} from "./ThreadFinishActionService.ts";

const WORKTREE = "/Users/me/.specwithcode/worktrees/specweave-umb/server-access-hardening";

/** The chain the finish action receives: provider error, gh error, GitHub's answer. */
function refused(api: GitHubApi.GitHubApiError, cwd = WORKTREE) {
  const cli = new GitHubCliCommandError({ command: "gh", cwd, cause: api });
  return new SourceControlProviderError({
    provider: "github",
    operation: "createChangeRequest",
    command: "gh",
    cwd,
    reference: "server-access-hardening",
    detail: cli.message,
    cause: cli,
  });
}

const collaboratorRefusal = (extra: Partial<GitHubApi.GitHubApiResponseError> = {}) =>
  new GitHubApi.GitHubApiResponseError({
    host: "github.com",
    operation: "createPullRequest",
    status: 422,
    githubErrors: ["Validation Failed", "must be a collaborator"],
    repository: "anton-abyzov/specweave-umb",
    account: "abycrash",
    credentialSource: "gh",
    ...extra,
  });

describe("explainPullRequestOpenFailure", () => {
  it("tells a Settings or environment token apart from a gh login", () => {
    const settings = explainPullRequestOpenFailure(
      refused(collaboratorRefusal({ account: "Settings", credentialSource: "settings" })),
    );
    expect(settings?.cause).toBe(
      "The GitHub token saved in Settings cannot write to anton-abyzov/specweave-umb",
    );
    expect(settings?.fix).toContain("Settings → Projects → Source Control");
    const env = explainPullRequestOpenFailure(
      refused(collaboratorRefusal({ account: "GITHUB_TOKEN", credentialSource: "env" })),
    );
    expect(env?.cause).toBe("The GITHUB_TOKEN token cannot write to anton-abyzov/specweave-umb");
    expect(env?.fix).toContain("Set GITHUB_TOKEN to a token that can write to");
  });

  it("explains a repository the login cannot see", () => {
    const explained = explainPullRequestOpenFailure(
      refused(
        new GitHubApi.GitHubApiNotFoundError({
          host: "github.com",
          operation: "createPullRequest",
          repository: "acme/private",
          account: "abycrash",
          credentialSource: "gh",
        }),
      ),
    );
    expect(explained?.cause).toBe("GitHub login abycrash cannot see acme/private");
  });

  it("explains a branch with nothing to propose", () => {
    const explained = explainPullRequestOpenFailure(
      refused(
        collaboratorRefusal({
          githubErrors: ["Validation Failed", "No commits between main and feature"],
        }),
      ),
    );
    expect(explained?.cause).toBe("The branch has no commits ahead of its base branch");
  });

  it("explains a rate limit and a refused sign-in", () => {
    const limited = new GitHubCliRateLimitError({
      command: "gh",
      cwd: WORKTREE,
      cause: new GitHubApi.GitHubApiRateLimitError({ host: "github.com", operation: "x" }),
    });
    expect(explainPullRequestOpenFailure(limited)?.cause).toBe(
      "GitHub's API rate limit is used up for this login",
    );
    expect(
      explainPullRequestOpenFailure(
        refused(new GitHubApi.GitHubApiAuthenticationError({ host: "github.com", operation: "x" })),
      )?.fix,
    ).toBe(
      "Run `gh auth login --hostname github.com` on this machine, then finish the thread again.",
    );
  });

  it("leaves other failures to the existing text", () => {
    expect(
      explainPullRequestOpenFailure(
        refused(collaboratorRefusal({ githubErrors: ["A pull request already exists"] })),
      ),
    ).toBeNull();
    expect(
      explainPullRequestOpenFailure(
        new GitManagerError({ operation: "runPrStep", cwd: "/w", detail: "not pushed" }),
      ),
    ).toBeNull();
  });
});

describe("pull request refusal notices", () => {
  it("leads with the plain cause and a Fix line, keeping GitHub's words below", () => {
    const message = failureNotice("specweave-umb", refused(collaboratorRefusal()), {
      branch: "server-access-hardening",
      worktree: WORKTREE,
    });
    const lines = message.split("\n");
    expect(lines[0]).toBe(
      "specweave-umb: GitHub login abycrash cannot write to anton-abyzov/specweave-umb",
    );
    expect(lines[1]).toMatch(
      /^Fix: Pick a GitHub account that can write to anton-abyzov\/specweave-umb/,
    );
    expect(message).toContain("Branch: server-access-hardening");
    expect(message).toContain(
      "Source control provider github failed in createChangeRequest: GitHub returned an error: Validation Failed; must be a collaborator",
    );
  });

  it("gives a worktree set one cause per repository, then each repository's own block", () => {
    const umbrella = failureNotice("specweave-umb", refused(collaboratorRefusal()), {
      branch: "server-access-hardening",
      worktree: WORKTREE,
    });
    const app = failureNotice(
      "repositories/anton-abyzov/specwithcode",
      refused(
        collaboratorRefusal({ repository: "anton-abyzov/specwithcode" }),
        `${WORKTREE}/repositories/anton-abyzov/specwithcode`,
      ),
      {
        branch: "server-access-hardening",
        worktree: `${WORKTREE}/repositories/anton-abyzov/specwithcode`,
      },
    );
    const message = worktreeSetFailureNotice([umbrella, app]);
    const [first, ...blocks] = message.split("\n\n");
    const lines = first!.split("\n");
    expect(lines[0]).toBe(
      "Could not open every pull request: specweave-umb: GitHub login abycrash cannot write to anton-abyzov/specweave-umb; repositories/anton-abyzov/specwithcode: GitHub login abycrash cannot write to anton-abyzov/specwithcode",
    );
    // Each repository's fix is in the row, named.
    expect(lines[1]).toMatch(/^Fix for specweave-umb: Pick a GitHub account/);
    expect(lines[2]).toMatch(
      /^Fix for repositories\/anton-abyzov\/specwithcode: Pick a GitHub account/,
    );
    // Each block names its repository on its own line and does not repeat the cause line.
    expect(message).toContain("\n\nRepository: repositories/anton-abyzov/specwithcode\nBranch:");
    expect(
      message.match(/GitHub login abycrash cannot write to anton-abyzov\/specwithcode/g),
    ).toHaveLength(1);
    expect(blocks.join("\n\n")).not.toContain("Fix:");
    expect(message).not.toMatch(/Command: gh; /);
  });

  it("names the pull requests a set opened or found next to the one it could not open (1926)", () => {
    const app = failureNotice(
      "repositories/anton-abyzov/specwithcode",
      {
        message:
          "Text generation failed in generatePrContent: This native subscription profile has no remaining permitted usage under its current usage limit.",
        operation: "generatePrContent",
      },
      { branch: "feat/jarvis", worktree: `${WORKTREE}/repositories/anton-abyzov/specwithcode` },
    );
    const message = worktreeSetFailureNotice(
      [app],
      [{ label: "specweave-umb", number: 523, created: false }],
      ["specweave-umb: not allowed"],
    );
    const [first, ...rest] = message.split("\n\n");
    expect(first).toBe(
      [
        "Could not open every pull request: repositories/anton-abyzov/specwithcode: Text generation failed in generatePrContent: This native subscription profile has no remaining permitted usage under its current usage limit.",
        "Found specweave-umb #523 already open.",
        "Could not link them to each other: specweave-umb: not allowed",
      ].join("\n"),
    );
    // The cause appears once: the row, and no repeat in the block.
    expect(message.match(/Text generation failed/g)).toHaveLength(1);
    expect(rest[0]).toBe(
      `Repository: repositories/anton-abyzov/specwithcode\nBranch: feat/jarvis\nWorktree: ${WORKTREE}/repositories/anton-abyzov/specwithcode\nOperation: generatePrContent`,
    );
  });

  it("reports links it could not add when every pull request was already open (1926)", () => {
    const message = worktreeSetFailureNotice(
      [],
      [
        { label: "app", number: 1, created: false },
        { label: "umbrella", number: 2, created: false },
      ],
      ["app: not allowed"],
    );
    expect(message).toBe(
      "Found app #1, umbrella #2 already open.\nCould not link them to each other: app: not allowed",
    );
    // With the branch, a later clean pass can find it and mark it resolved.
    expect(
      worktreeSetFailureNotice(
        [],
        [{ label: "app", number: 1, created: false }],
        ["app: not allowed"],
        "feat/jarvis",
      ),
    ).toBe(
      "Found app #1 already open.\nCould not link them to each other: app: not allowed\n\nBranch: feat/jarvis",
    );
  });

  it("names the branch once on every blocked notice about opening (1926)", () => {
    expect(withBranchLine("Did not open a pull request: fenced", "feat/x")).toBe(
      "Did not open a pull request: fenced\n\nBranch: feat/x",
    );
    const named =
      "Could not open every pull request: a: x\n\nRepository: a\nBranch: feat/x\nWorktree: /w";
    expect(withBranchLine(named, "feat/x")).toBe(named);
    expect(withBranchLine("x", undefined)).toBe("x");
  });

  it("summarizes opened and found pull requests and rewrites a resolved notice (1926)", () => {
    expect(
      worktreeSetOpenedSummary([
        { label: "repositories/anton-abyzov/specwithcode", number: 1782, created: true },
        { label: "specweave-umb", number: 523, created: false },
      ]),
    ).toBe(
      "Opened repositories/anton-abyzov/specwithcode #1782; found specweave-umb #523 already open",
    );
    expect(worktreeSetOpenedSummary([])).toBeNull();
    const resolved = resolvedNoticeMessage("#1782 is open.", "Could not open a pull request: x");
    expect(resolved.startsWith(RESOLVED_NOTICE_PREFIX)).toBe(true);
    expect(resolved).toBe("Resolved: #1782 is open.\n\nEarlier: Could not open a pull request: x");
  });
});
