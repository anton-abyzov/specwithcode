// @effect-diagnostics nodeBuiltinImport:off globalDateInEffect:off - a disposable real Git fixture, and wall time for how long the read took.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AuthOrchestrationReadScope, WsModSummariesRpcGroup } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";

import * as Authorization from "../auth/RpcAuthorization.ts";
import * as ServerConfig from "../config.ts";
import { rpcInstrumentationLayer } from "../observability/RpcInstrumentation.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import { layerRpcHandlers, MOD_GIT_STATUS_ARGS, parseModGitStatus } from "./ModGitSummary.ts";

/** The app's services around Git, holding the given projects and nothing else. */
const appLayer = (projects: ReadonlyArray<{ readonly title: string; readonly root: string }>) =>
  Layer.mergeAll(
    Layer.succeed(ProviderRegistry.ProviderRegistry, {
      getProviders: Effect.succeed([]),
    } as unknown as ProviderRegistry.ProviderRegistry["Service"]),
    Layer.succeed(ProjectStore.ProjectStoreV2, {
      list: () =>
        Effect.succeed(
          projects.map((project, index) => ({
            projectId: `p-${index}`,
            title: project.title,
            workspaceRoot: project.root,
          })),
        ),
    } as unknown as ProjectStore.ProjectStoreV2["Service"]),
    Layer.succeed(ThreadManagementService.ThreadManagementService, {
      getShellSnapshot: () => Effect.succeed({ threads: [] }),
    } as unknown as ThreadManagementService.ThreadManagementService["Service"]),
  );

/** A client of the real `mods.usage` and `mods.git` handlers over the given Git driver. */
const clientFor = <E, R>(
  git: Layer.Layer<GitVcsDriver.GitVcsDriver, E, R>,
  projects: ReadonlyArray<{ readonly title: string; readonly root: string }>,
) =>
  RpcTest.makeClient(WsModSummariesRpcGroup).pipe(
    Effect.provide(
      Layer.mergeAll(layerRpcHandlers, Authorization.layer([AuthOrchestrationReadScope])).pipe(
        Layer.provide(rpcInstrumentationLayer),
        Layer.provide(appLayer(projects)),
        Layer.provide(git),
      ),
    ),
  );

describe("parseModGitStatus", () => {
  it("reads the branch, the distance from its upstream and a count of changes", () => {
    const status = parseModGitStatus(
      [
        "# branch.oid 1111111111111111111111111111111111111111",
        "# branch.head 1626-mods",
        "# branch.upstream origin/1626-mods",
        "# branch.ab +3 -1",
        "1 .M N... 100644 100644 100644 aaaa bbbb src/secret/billing.ts",
        "2 R. N... 100644 100644 100644 aaaa bbbb R100 new.ts\told.ts",
        "? untracked.txt",
        "",
      ].join("\n"),
    );
    assert.deepEqual(status, {
      isRepo: true,
      refName: "1626-mods",
      aheadCount: 3,
      behindCount: 1,
      workingTree: { files: { length: 3 } },
    });
    assert.notInclude(JSON.stringify(status), "billing");
  });

  it("has no branch on a detached head and no distance without an upstream", () => {
    assert.deepEqual(parseModGitStatus("# branch.oid abc\n# branch.head (detached)\n"), {
      isRepo: true,
      refName: null,
      aheadCount: 0,
      behindCount: 0,
      workingTree: { files: { length: 0 } },
    });
  });
});

describe("mods.git handler", () => {
  it.effect("asks Git one local question per folder and nothing of the rest of the app", () =>
    Effect.gen(function* () {
      const asked: Array<{ cwd: string; args: ReadonlyArray<string>; env: unknown }> = [];
      const refused: string[] = [];
      // Every other part of the driver refuses: a fetch, a remote refresh, the
      // app's own status reads and anything that tells other windows.
      const driver = new Proxy(
        {
          execute: (input: GitVcsDriver.ExecuteGitInput) => {
            asked.push({ cwd: input.cwd, args: input.args, env: input.env });
            return Effect.succeed({
              exitCode: input.cwd === "/notes" ? 128 : 0,
              stdout:
                input.cwd === "/notes" ? "" : "# branch.head main\n# branch.ab +2 -5\n1 .M x\n",
              stderr: input.cwd === "/notes" ? "fatal: not a git repository" : "",
            });
          },
        },
        {
          get: (target, name) => {
            if (name === "execute") return target.execute;
            refused.push(String(name));
            throw new Error(`a mod's Git read asked the driver for ${String(name)}`);
          },
        },
      ) as unknown as GitVcsDriver.GitVcsDriver["Service"];
      const client = yield* clientFor(Layer.succeed(GitVcsDriver.GitVcsDriver, driver), [
        { title: "Code", root: "/code" },
        { title: "Notes", root: "/notes" },
      ]);
      const summary = yield* client["mods.git"]({});
      assert.deepEqual(summary, {
        projects: [
          {
            project: "Code",
            branch: "main",
            ahead: 2,
            behind: 5,
            changedFiles: 1,
            pullRequests: [],
            unreadPullRequests: 0,
          },
        ],
        truncated: false,
      });
      assert.deepEqual(refused, []);
      assert.deepEqual(asked.map((call) => call.cwd).toSorted(), ["/code", "/notes"]);
      for (const call of asked) {
        assert.deepEqual(call.args, [...MOD_GIT_STATUS_ARGS]);
        assert.deepInclude(call.env, { GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" });
      }
      // A second poll inside the shared window asks Git nothing more.
      yield* client["mods.git"]({});
      assert.equal(asked.length, 2);
    }).pipe(Effect.scoped),
  );

  const git = (cwd: string, ...args: string[]) =>
    NodeChildProcess.execFileSync(
      "git",
      [
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.test",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } },
    ).trim();

  it.effect("reads ahead and behind from local refs when the remote cannot be reached", () =>
    Effect.gen(function* () {
      const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "mods-git-"));
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
      );
      const repo = NodePath.join(root, "widgets");
      NodeFS.mkdirSync(repo);
      git(repo, "init", "--quiet", "--initial-branch=main");
      const commit = (name: string) => {
        NodeFS.writeFileSync(NodePath.join(repo, name), name);
        git(repo, "add", name);
        git(repo, "commit", "--quiet", "-m", name);
        return git(repo, "rev-parse", "HEAD");
      };
      const base = commit("a.txt");
      // The remote's branch, as a fetch long ago left it: one commit main does not have.
      git(repo, "checkout", "--quiet", "-b", "theirs");
      const theirs = commit("theirs.txt");
      git(repo, "checkout", "--quiet", "main");
      git(repo, "branch", "--quiet", "-D", "theirs");
      commit("b.txt");
      commit("c.txt");
      // A black hole: a fetch would hang here until its timeout.
      git(repo, "remote", "add", "origin", "https://10.255.255.1/unreachable.git");
      git(repo, "update-ref", "refs/remotes/origin/main", theirs);
      git(repo, "config", "branch.main.remote", "origin");
      git(repo, "config", "branch.main.merge", "refs/heads/main");
      NodeFS.writeFileSync(NodePath.join(repo, "a.txt"), "changed");
      NodeFS.writeFileSync(NodePath.join(repo, "new.txt"), "new");
      assert.notEqual(base, theirs);

      const trace = NodePath.join(root, "git-trace.log");
      const before = process.env.GIT_TRACE;
      process.env.GIT_TRACE = trace;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (before === undefined) delete process.env.GIT_TRACE;
          else process.env.GIT_TRACE = before;
        }),
      );

      const realGit = GitVcsDriver.layer.pipe(
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "mods-git-" })),
        Layer.provideMerge(VcsProcess.layer),
        Layer.provideMerge(NodeServices.layer),
      );
      const client = yield* clientFor(realGit, [
        { title: "Widgets", root: repo },
        { title: "Not a repository", root },
      ]);
      const started = Date.now();
      const summary = yield* client["mods.git"]({});
      const elapsedMs = Date.now() - started;

      assert.deepEqual(summary, {
        projects: [
          {
            project: "Widgets",
            branch: "main",
            ahead: 2,
            behind: 1,
            changedFiles: 2,
            pullRequests: [],
            unreadPullRequests: 0,
          },
        ],
        truncated: false,
      });
      assert.isBelow(elapsedMs, 5_000);
      assert.notInclude(JSON.stringify(summary), root);

      // Every Git command the read ran, from Git's own trace.
      const commands = NodeFS.readFileSync(trace, "utf8")
        .split("\n")
        .flatMap((line) => /trace: (?:built-in|exec|run_command): (.*)$/u.exec(line)?.[1] ?? []);
      assert.isAbove(commands.length, 0);
      for (const command of commands) {
        assert.match(command, /^'?git'? status --porcelain=2 --branch$/u, command);
      }
      assert.notMatch(commands.join("\n"), /fetch|remote|ls-remote|pull|http|ssh|credential/u);
    }).pipe(Effect.scoped),
  );
});
