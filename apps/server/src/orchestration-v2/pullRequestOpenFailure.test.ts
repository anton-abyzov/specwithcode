import { describe, expect, it } from "@effect/vitest";
import { GitManagerError, SourceControlProviderError } from "@specweave-studio/contracts";

import * as GitHubApi from "../sourceControl/GitHubApi.ts";
import { GitHubCliCommandError, GitHubCliRateLimitError } from "../sourceControl/GitHubCli.ts";
import { explainPullRequestOpenFailure } from "./pullRequestOpenFailure.ts";
import { failureNotice, worktreeSetFailureNotice } from "./ThreadFinishActionService.ts";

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
  it("names the refused login, the repository and the fix for a collaborator refusal", () => {
    const explained = explainPullRequestOpenFailure(refused(collaboratorRefusal()));
    expect(explained?.cause).toBe(
      "GitHub login abycrash cannot write to anton-abyzov/specweave-umb",
    );
    expect(explained?.fix).toBe(
      "Pick a GitHub account that can write to anton-abyzov/specweave-umb in Settings → Source Control (run `gh auth login` on this machine first if gh does not hold one), or give abycrash access to anton-abyzov/specweave-umb on GitHub.",
    );
  });

  it("tells a Settings or environment token apart from a gh login", () => {
    const settings = explainPullRequestOpenFailure(
      refused(collaboratorRefusal({ account: "Settings", credentialSource: "settings" })),
    );
    expect(settings?.cause).toBe(
      "The GitHub token saved in Settings cannot write to anton-abyzov/specweave-umb",
    );
    expect(settings?.fix).toContain("Settings → Source Control");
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
    expect(message.split("\n")[0]).toBe(
      "Could not open every pull request: specweave-umb: GitHub login abycrash cannot write to anton-abyzov/specweave-umb; repositories/anton-abyzov/specwithcode: GitHub login abycrash cannot write to anton-abyzov/specwithcode",
    );
    // The second block starts on its own line, never after the first block's `Command:`.
    expect(message).toContain("\n\nrepositories/anton-abyzov/specwithcode: GitHub login");
    expect(message).not.toMatch(/Command: gh; /);
  });
});
