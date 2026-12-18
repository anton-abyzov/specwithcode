import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { matchesBranchHeadContext } from "../git/GitManager.ts";
import { reportUnderQueriedName, repositoryCurrentName } from "./gitHubRenamedRepository.ts";
import type { NormalizedGitHubPullRequestRecord } from "./gitHubPullRequests.ts";

const row = (
  head: string,
  isCrossRepository: boolean,
  number = 1782,
): NormalizedGitHubPullRequestRecord => ({
  number,
  title: "Jarvis speed",
  url: `https://github.com/anton-abyzov/persi/pull/${number}`,
  baseRefName: "main",
  headRefName: "feat/jarvis",
  state: "open",
  updatedAt: Option.none(),
  isCrossRepository,
  headRepositoryNameWithOwner: head,
  headRepositoryOwnerLogin: head.split("/")[0]!,
});

const oldRemote = {
  headBranch: "feat/jarvis",
  headRepositoryNameWithOwner: "anton-abyzov/specwithcode",
  headRepositoryOwnerLogin: "anton-abyzov",
  isCrossRepository: false,
};

describe("reportUnderQueriedName", () => {
  const queried = { owner: "anton-abyzov", name: "specwithcode" };

  it("reports a renamed repository's own pull request under the old name the remote uses", () => {
    const raw = row("anton-abyzov/persi", false);
    // Before: the checkout's old remote name rejects its own pull request.
    assert.isFalse(matchesBranchHeadContext(raw, oldRemote));
    const [reported] = reportUnderQueriedName([raw], queried, "anton-abyzov/persi");
    assert.strictEqual(reported?.headRepositoryNameWithOwner, "anton-abyzov/specwithcode");
    assert.strictEqual(reported?.url, raw.url);
    assert.isTrue(matchesBranchHeadContext(reported!, oldRemote));
  });

  it("follows a transfer to another owner", () => {
    const [reported] = reportUnderQueriedName(
      [row("new-org/persi", false)],
      queried,
      "New-Org/Persi",
    );
    assert.strictEqual(reported?.headRepositoryNameWithOwner, "anton-abyzov/specwithcode");
    assert.strictEqual(reported?.headRepositoryOwnerLogin, "anton-abyzov");
  });

  it("leaves forks, other repositories and unrenamed reads alone", () => {
    const fork = row("someone/persi", true);
    assert.deepStrictEqual(reportUnderQueriedName([fork], queried, "anton-abyzov/persi"), [fork]);
    // A fork can't be the base repository itself, even when GitHub omits the flag.
    const other = row("other/persi", false);
    assert.deepStrictEqual(reportUnderQueriedName([other], queried, "anton-abyzov/persi"), [other]);
    const same = row("anton-abyzov/specwithcode", false);
    const unchanged = [same];
    assert.strictEqual(
      reportUnderQueriedName(unchanged, queried, "Anton-Abyzov/SpecWithCode"),
      unchanged,
    );
    assert.strictEqual(reportUnderQueriedName(unchanged, queried, null), unchanged);
    // A fork's pull request in the renamed repository still fails the head match.
    const [still] = reportUnderQueriedName([fork], queried, "anton-abyzov/persi");
    assert.isFalse(matchesBranchHeadContext(still!, oldRemote));
  });

  it("reads the repository's current name next to its aliases", () => {
    assert.strictEqual(
      repositoryCurrentName({ nameWithOwner: " anton-abyzov/persi ", h0: { nodes: [] } }),
      "anton-abyzov/persi",
    );
    assert.isNull(repositoryCurrentName({ h0: { nodes: [] } }));
  });
});
