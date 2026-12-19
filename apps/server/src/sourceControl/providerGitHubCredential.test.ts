// @effect-diagnostics nodeBuiltinImport:off - disposable local git repositories.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ProcessRunner from "../processRunner.ts";
import { GitHubCredentials } from "./GitHubCredentials.ts";
import { makeProviderGitHubCredential } from "./providerGitHubCredential.ts";
import { withSpecweaveAgentEnvironment } from "../provider/RuntimeInstructions.ts";
import { codexThreadRuntimeParams } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import { ProviderAdapterV2RuntimePolicy } from "../orchestration-v2/ProviderAdapter.ts";

const dependencies = Layer.merge(
  Layer.effect(
    RepositoryIdentityResolver.RepositoryIdentityResolver,
    RepositoryIdentityResolver.make({}),
  ).pipe(Layer.provide(ProcessRunner.layer)),
  Layer.mock(GitHubCredentials)({
    get: (host, options) => {
      const login = options?.repository === "org/web" ? "first" : "second";
      return Effect.succeed({
        host,
        source: "gh" as const,
        login,
        repositoryBound: true,
        token: Redacted.make("fixture-" + login),
        fingerprint: login,
      });
    },
  }),
).pipe(Layer.provide(NodeServices.layer));

it.effect("isolates linked and concurrent provider sessions and rejects stale bindings", () =>
  Effect.gen(function* () {
    const resolve = yield* makeProviderGitHubCredential;
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "provider-login-"));
    try {
      const git = (cwd: string, ...args: string[]) =>
        NodeChildProcess.execFileSync("git", args, {
          cwd,
          env: {
            HOME: home,
            PATH: process.env.PATH,
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_GLOBAL: NodePath.join(home, "empty"),
            GIT_TERMINAL_PROMPT: "0",
          },
        });
      const web = NodePath.join(home, "web"),
        api = NodePath.join(home, "api"),
        linked = NodePath.join(home, "linked");
      for (const folder of [web, api]) {
        git(home, "init", "-q", "-b", "main", folder);
        git(
          folder,
          "-c",
          "user.name=Example",
          "-c",
          "user.email=test@example.invalid",
          "commit",
          "-qm",
          "root",
          "--allow-empty",
        );
        git(
          folder,
          "remote",
          "add",
          "origin",
          "git@github.com:org/" + NodePath.basename(folder) + ".git",
        );
      }
      git(web, "worktree", "add", "-q", "-b", "branch", linked);
      const hosts = {
        "github.com": {
          enabled: true,
          repositoryAccounts: { "org/*": "second", "org/web": "first" },
        },
      };
      const base = { PATH: "/bin" };
      const bindings = yield* Effect.forEach([web, api, linked], (cwd) => resolve(cwd, hosts), {
        concurrency: 3,
      });
      expect(bindings.map((binding) => binding?.fingerprint)).toEqual(["first", "second", "first"]);
      for (const [index, repositoryGitHub] of bindings.entries()) {
        const expected = index === 1 ? "fixture-second" : "fixture-first";
        const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd: web,
          repositoryGitHub,
        });
        const shell = codexThreadRuntimeParams({
          threadId: null,
          runtimePolicy,
          environment: base,
        });
        expect(shell.config["shell_environment_policy.set.GH_TOKEN"]).toBe(expected);
        expect(
          withSpecweaveAgentEnvironment(
            base,
            { threadId: "t", tool: "claude" },
            repositoryGitHub?.token,
          ).GH_TOKEN,
        ).toBe(expected);
        expect(JSON.stringify(runtimePolicy)).not.toContain(expected);
      }
      expect(base).toEqual({ PATH: "/bin" });
      expect(yield* resolve(web, {})).toBeUndefined();
      expect(
        yield* resolve(web, {
          "github.com": { enabled: true, repositoryAccounts: { "org/web": "other" } },
        }).pipe(Effect.flip),
      ).toContain("Cannot verify");
      git(web, "remote", "set-url", "origin", "git@github.com:other/web.git");
      expect(yield* resolve(linked, hosts)).toBeUndefined();
    } finally {
      NodeFS.rmSync(home, { recursive: true, force: true });
    }
  }).pipe(Effect.provide(dependencies)),
);
