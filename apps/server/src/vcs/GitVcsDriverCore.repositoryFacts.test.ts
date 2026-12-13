import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { TestClock } from "effect/testing";

import * as ServerConfig from "../config.ts";
import * as GitVcsDriver from "./GitVcsDriver.ts";
import { canCountGitProcesses, countingGitProcesses } from "./gitProcessCount.testHarness.ts";

const layerTest = GitVcsDriver.layer.pipe(
  Layer.provide(
    ServerConfig.layerTest(process.cwd(), { prefix: "studio-git-vcs-driver-facts-test-" }),
  ),
  Layer.provideMerge(NodeServices.layer),
);

const makeTmpDir = (prefix = "git-vcs-driver-facts-test-") =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    // Git reports resolved paths; on macOS the temp folder is behind a symlink.
    return yield* fileSystem.realPath(yield* fileSystem.makeTempDirectoryScoped({ prefix }));
  });

const git = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const driver = yield* GitVcsDriver.GitVcsDriver;
    const result = yield* driver.execute({
      operation: "GitVcsDriver.test.git",
      cwd,
      args,
      timeoutMs: 30_000,
    });
    return result.stdout.trim();
  });

/** A repository with one commit on `main`, pushed to a bare `origin` whose HEAD is `main`. */
const initRepoWithOrigin = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* makeTmpDir();
  const remote = yield* makeTmpDir("git-vcs-driver-facts-remote-");
  yield* git(remote, ["init", "--bare", "--initial-branch=main"]);
  yield* git(cwd, ["init", "--initial-branch=main"]);
  yield* git(cwd, ["config", "user.email", "test@test.com"]);
  yield* git(cwd, ["config", "user.name", "Test"]);
  yield* fileSystem.writeFileString(path.join(cwd, "README.md"), "# test\n");
  yield* git(cwd, ["add", "."]);
  yield* git(cwd, ["commit", "-m", "initial commit"]);
  yield* git(cwd, ["remote", "add", "origin", remote]);
  yield* git(cwd, ["push", "-u", "origin", "main"]);
  yield* git(cwd, ["remote", "set-head", "origin", "main"]);
  return { cwd, remote };
});

it.layer(layerTest)("GitVcsDriver repository facts", (it) => {
  it.effect.skipIf(!canCountGitProcesses)(
    "reads remote names and the default branch once for a repository's worktrees",
    () =>
      Effect.gen(function* () {
        const driver = yield* GitVcsDriver.GitVcsDriver;
        const { cwd } = yield* initRepoWithOrigin;
        const worktree = `${yield* makeTmpDir("git-vcs-driver-facts-worktree-")}/linked`;
        yield* git(cwd, ["worktree", "add", "-b", "feature/linked", worktree]);

        assert.deepStrictEqual(yield* driver.cachedRemoteNames(cwd), ["origin"]);
        assert.strictEqual(yield* driver.cachedDefaultBranchName(cwd, "origin"), "main");

        const again = yield* countingGitProcesses(
          Effect.all([
            driver.cachedRemoteNames(cwd),
            driver.cachedDefaultBranchName(cwd, "origin"),
            driver.cachedRemoteNames(worktree),
            driver.cachedDefaultBranchName(worktree, "origin"),
          ]),
        );
        assert.deepStrictEqual(again.value, [["origin"], "main", ["origin"], "main"]);
        // The linked worktree's first question finds its repository; nothing asks for the facts.
        assert.deepStrictEqual(
          again.calls.filter((call) => /(^| )remote$|symbolic-ref refs\/remotes\//.test(call)),
          [],
        );
      }),
  );

  it.effect("reads again at once when asked for a fresh answer", () =>
    Effect.gen(function* () {
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const { cwd, remote } = yield* initRepoWithOrigin;
      assert.deepStrictEqual(yield* driver.cachedRemoteNames(cwd), ["origin"]);
      assert.strictEqual(yield* driver.cachedDefaultBranchName(cwd, "origin"), "main");

      // Changed outside the app, as a turn's own shell commands do.
      yield* git(cwd, ["remote", "add", "outside", `${remote}-outside`]);
      yield* git(cwd, ["branch", "trunk"]);
      yield* git(cwd, ["push", "origin", "trunk"]);
      yield* git(cwd, ["remote", "set-head", "origin", "trunk"]);
      assert.deepStrictEqual(yield* driver.cachedRemoteNames(cwd), ["origin"]);
      assert.strictEqual(yield* driver.cachedDefaultBranchName(cwd, "origin"), "main");

      assert.deepStrictEqual(yield* driver.cachedRemoteNames(cwd, { fresh: true }), [
        "origin",
        "outside",
      ]);
      assert.strictEqual(
        yield* driver.cachedDefaultBranchName(cwd, "origin", { fresh: true }),
        "trunk",
      );
      // The fresh answer is the one kept.
      assert.strictEqual(yield* driver.cachedDefaultBranchName(cwd, "origin"), "trunk");
    }),
  );

  it.effect("sees a remote the app adds at once, and one added outside within 30 seconds", () =>
    Effect.gen(function* () {
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const { cwd, remote } = yield* initRepoWithOrigin;
      assert.deepStrictEqual(yield* driver.cachedRemoteNames(cwd), ["origin"]);

      yield* driver.ensureRemote({ cwd, preferredName: "fork", url: `${remote}-fork` });
      // `git remote` lists names in alphabetical order.
      assert.deepStrictEqual(yield* driver.cachedRemoteNames(cwd), ["fork", "origin"]);

      yield* git(cwd, ["remote", "add", "outside", `${remote}-outside`]);
      assert.deepStrictEqual(yield* driver.cachedRemoteNames(cwd), ["fork", "origin"]);
      yield* TestClock.adjust("31 seconds");
      assert.deepStrictEqual(yield* driver.cachedRemoteNames(cwd), ["fork", "origin", "outside"]);
    }),
  );

  it.effect("reads a changed default branch after five minutes, and a missing one as null", () =>
    Effect.gen(function* () {
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const { cwd } = yield* initRepoWithOrigin;
      assert.strictEqual(yield* driver.cachedDefaultBranchName(cwd, "origin"), "main");
      assert.strictEqual(yield* driver.cachedDefaultBranchName(cwd, "nowhere"), null);

      yield* git(cwd, ["branch", "trunk"]);
      yield* git(cwd, ["push", "origin", "trunk"]);
      yield* git(cwd, ["remote", "set-head", "origin", "trunk"]);
      assert.strictEqual(yield* driver.cachedDefaultBranchName(cwd, "origin"), "main");
      assert.strictEqual(yield* driver.resolveDefaultBranchName(cwd, "origin"), "trunk");
      yield* TestClock.adjust("301 seconds");
      assert.strictEqual(yield* driver.cachedDefaultBranchName(cwd, "origin"), "trunk");
    }),
  );

  it.effect("answers for a folder that is not a repository the way the direct read does", () =>
    Effect.gen(function* () {
      const driver = yield* GitVcsDriver.GitVcsDriver;
      const cwd = yield* makeTmpDir();
      const cached = yield* Effect.exit(driver.cachedRemoteNames(cwd));
      assert.strictEqual(cached._tag, "Failure");
    }),
  );
});
