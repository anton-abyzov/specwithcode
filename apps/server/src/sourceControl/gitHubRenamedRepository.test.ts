import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { branchPullRequestInRepository, matchesBranchHeadContext } from "../git/GitManager.ts";
import { repositoryCurrentName, withPreviousHeadName } from "./gitHubRenamedRepository.ts";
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

const remoteNamed = (headRepositoryNameWithOwner: string) => ({
  headBranch: "feat/jarvis",
  headRepositoryNameWithOwner,
  headRepositoryOwnerLogin: headRepositoryNameWithOwner.split("/")[0]!,
  isCrossRepository: false,
});
const oldRemote = remoteNamed("anton-abyzov/specwithcode");
const newRemote = remoteNamed("anton-abyzov/persi");
const queried = { owner: "anton-abyzov", name: "specwithcode" };

describe("withPreviousHeadName", () => {
  it("lets a checkout whose remote still uses the old name recognize its own pull request", () => {
    const raw = row("anton-abyzov/persi", false);
    // Before: the old remote name rejects the pull request GitHub reports under the new one.
    assert.isFalse(matchesBranchHeadContext(raw, oldRemote));
    const [marked] = withPreviousHeadName([raw], queried, "anton-abyzov/persi");
    assert.strictEqual(marked?.headRepositoryNameWithOwner, "anton-abyzov/persi");
    assert.strictEqual(marked?.headRepositoryPreviousNameWithOwner, "anton-abyzov/specwithcode");
    assert.isTrue(matchesBranchHeadContext(marked!, oldRemote));
    // A remote already on the new name still matches, as before (mixed old and new remotes).
    assert.isTrue(matchesBranchHeadContext(marked!, newRemote));
  });

  it("follows a transfer to another owner", () => {
    const [marked] = withPreviousHeadName([row("new-org/persi", false)], queried, "New-Org/Persi");
    assert.strictEqual(marked?.headRepositoryPreviousNameWithOwner, "anton-abyzov/specwithcode");
    assert.isTrue(matchesBranchHeadContext(marked!, oldRemote));
  });

  it("leaves forks, other repositories and unrenamed reads alone", () => {
    const fork = row("someone/persi", true);
    assert.deepStrictEqual(withPreviousHeadName([fork], queried, "anton-abyzov/persi"), [fork]);
    assert.isFalse(matchesBranchHeadContext(fork, oldRemote));
    const other = row("other/persi", false);
    assert.deepStrictEqual(withPreviousHeadName([other], queried, "anton-abyzov/persi"), [other]);
    const unchanged = [row("anton-abyzov/specwithcode", false)];
    assert.strictEqual(
      withPreviousHeadName(unchanged, queried, "Anton-Abyzov/SpecWithCode"),
      unchanged,
    );
    assert.strictEqual(withPreviousHeadName(unchanged, queried, null), unchanged);
  });

  it("accepts remotes that name the repository under its old and new names", () => {
    // The base remote says `specwithcode`, the branch's remote says `persi`: one repository.
    const mixed = { ...newRemote, isCrossRepository: true };
    const raw = row("anton-abyzov/persi", false);
    assert.isFalse(matchesBranchHeadContext(raw, mixed));
    const [marked] = withPreviousHeadName([raw], queried, "anton-abyzov/persi");
    assert.isTrue(matchesBranchHeadContext(marked!, mixed));
    // A real fork's branch still never matches the base repository's own pull request.
    assert.isFalse(
      matchesBranchHeadContext(marked!, {
        ...remoteNamed("someone/persi"),
        isCrossRepository: true,
      }),
    );
  });

  it("reads the repository's current name next to its aliases", () => {
    assert.strictEqual(
      repositoryCurrentName({ nameWithOwner: " anton-abyzov/persi ", h0: { nodes: [] } }),
      "anton-abyzov/persi",
    );
    assert.isNull(repositoryCurrentName({ h0: { nodes: [] } }));
  });
});

describe("branchPullRequestInRepository", () => {
  it("places a renamed repository's pull request in the project its old remote names", () => {
    const pullRequest = {
      repositoryKey: "github.com/anton-abyzov/persi",
      repositoryAliasKeys: ["github.com/anton-abyzov/specwithcode"],
    };
    assert.isTrue(
      branchPullRequestInRepository(pullRequest, "github.com/anton-abyzov/specwithcode"),
    );
    assert.isTrue(branchPullRequestInRepository(pullRequest, "github.com/anton-abyzov/persi"));
    assert.isFalse(branchPullRequestInRepository(pullRequest, "github.com/anton-abyzov/other"));
    assert.isFalse(
      branchPullRequestInRepository(
        { repositoryKey: "github.com/anton-abyzov/persi" },
        "github.com/anton-abyzov/specwithcode",
      ),
    );
    assert.isFalse(branchPullRequestInRepository({ repositoryKey: null }, "github.com/a/b"));
  });
});
