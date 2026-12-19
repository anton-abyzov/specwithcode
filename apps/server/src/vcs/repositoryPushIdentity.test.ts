// @effect-diagnostics nodeBuiltinImport:off - isolated Git fixture with no network.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { it, expect } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { ServerSettingsService } from "../serverSettings.ts";
import { GitHubCredentials } from "../sourceControl/GitHubCredentials.ts";
import { makeRepositoryPushIdentity } from "./repositoryPushIdentity.ts";

const layer = Layer.merge(
  ServerSettingsService.layerTest({
    github: {
      hosts: {
        "github.com": {
          enabled: true,
          repositoryAccounts: {
            "team/one": "first",
            "team/two": "second",
            "team/mismatch": "other",
          },
        },
      },
    },
  }),
  Layer.mock(GitHubCredentials)({
    invalidate: () => Effect.void,
    get: (host, options) => {
      const login = options?.repository === "team/one" ? "first" : "second";
      return Effect.succeed({
        host,
        login,
        repositoryBound: true,
        source: "gh" as const,
        token: Redacted.make("fixture-" + login),
        fingerprint: login,
      });
    },
  }),
).pipe(Layer.provide(NodeServices.layer));

it.effect(
  "uses push URLs across linked worktrees without changing Git author or SSH identity",
  () =>
    Effect.gen(function* () {
      const resolve = yield* makeRepositoryPushIdentity;
      const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "repo-logins-"));
      try {
        const git = (cwd: string, args: string[], extra: NodeJS.ProcessEnv = {}, input = "") =>
          NodeChildProcess.execFileSync("git", args, {
            cwd,
            input,
            encoding: "utf8",
            env: {
              HOME: home,
              PATH: process.env.PATH,
              GIT_CONFIG_NOSYSTEM: "1",
              GIT_CONFIG_GLOBAL: NodePath.join(home, "empty"),
              GIT_TERMINAL_PROMPT: "0",
              ...extra,
            },
          }).trim();
        const first = NodePath.join(home, "one");
        const linked = NodePath.join(home, "linked");
        const second = NodePath.join(home, "two");
        for (const cwd of [first, second]) {
          git(home, ["init", "-q", "-b", "main", cwd]);
          git(cwd, ["config", "user.name", "Example"]);
          git(cwd, ["config", "user.email", "test@example.invalid"]);
          git(cwd, ["commit", "-qm", "initial", "--allow-empty"]);
          git(cwd, ["remote", "add", "origin", "https://github.com/source/base.git"]);
          git(cwd, [
            "remote",
            "set-url",
            "--push",
            "origin",
            "https://github.com/team/" + NodePath.basename(cwd) + ".git",
          ]);
          git(cwd, ["remote", "add", "upstream", "git@github.com:team/one.git"]);
        }
        git(first, ["worktree", "add", "-q", "-b", "linked", linked]);
        const at = (cwd: string, remote = "origin") =>
          resolve(
            cwd,
            () =>
              Effect.sync(() =>
                git(cwd, ["remote", "get-url", "--push", "--all", "--", remote]).split("\n"),
              ),
            { GIT_CONFIG_COUNT: "0" },
          );
        const [one, two, same, ssh] = yield* Effect.all(
          [at(first), at(second), at(linked), at(linked, "upstream")],
          { concurrency: "unbounded" },
        );
        expect(one?.env.GH_TOKEN).toBe("fixture-first");
        expect(same?.env.GH_TOKEN).toBe(one?.env.GH_TOKEN);
        expect(two?.env.GH_TOKEN).toBe("fixture-second");
        expect(ssh).toBeUndefined();
        expect(
          git(linked, ["credential", "fill"], same?.env, "url=https://github.com/team/one.git\n\n"),
        ).toContain("password=fixture-first");
        expect(git(linked, ["config", "user.email"], same?.env)).toBe("test@example.invalid");
        expect(git(first, ["config", "--list"])).not.toContain("fixture-first");
        git(first, [
          "remote",
          "set-url",
          "--add",
          "--push",
          "origin",
          "https://github.com/team/two.git",
        ]);
        expect((yield* Effect.flip(at(linked))).detail).toContain("one HTTPS");
      } finally {
        NodeFS.rmSync(home, { recursive: true, force: true });
      }
    }).pipe(Effect.provide(layer)),
);

it.effect("refuses a changed account or embedded credentials before sending a push", () =>
  Effect.gen(function* () {
    const resolve = yield* makeRepositoryPushIdentity;
    const refused = (url: string) =>
      Effect.flip(resolve("/fixture", () => Effect.succeed([url]), undefined));
    expect((yield* refused("https://github.com/team/mismatch.git")).detail).toContain(
      "login changed",
    );
    expect((yield* refused("https://embedded@github.com/team/one.git")).detail).toContain(
      "embedded credentials",
    );
  }).pipe(Effect.provide(layer)),
);
