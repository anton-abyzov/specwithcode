import { afterEach, beforeEach, describe, expect, it, vi } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { ChildProcessSpawner } from "effect/process";

import * as ServerSettings from "../serverSettings.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as GitHubCredentials from "./GitHubCredentials.ts";

const TOKEN_VARIABLES = [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_ENTERPRISE_TOKEN",
  "GITHUB_ENTERPRISE_TOKEN",
] as const;

function harness(
  hosts: Record<
    string,
    {
      readonly account?: string;
      readonly enabled?: boolean;
      readonly repositoryAccounts?: Record<string, string>;
    }
  > = {},
  signedOut: ReadonlyArray<string> = [],
  tokens: Record<string, string> = {},
  reply?: (input: VcsProcess.VcsProcessInput) => string | undefined,
  /** What `gh auth status --json hosts` lists for github.com; the first login is the active one. */
  ghLogins: ReadonlyArray<string> = [],
) {
  const calls: Array<ReadonlyArray<string>> = [];
  const process = Layer.mock(VcsProcess.VcsProcess)({
    run: (input) =>
      Effect.sync(() => {
        calls.push(input.args);
        const replied =
          reply?.(input) ??
          (input.args[0] === "api" ? input.env?.GH_TOKEN?.replace(/^token-for-/, "") : undefined);
        if (replied !== undefined) {
          return {
            exitCode: ChildProcessSpawner.ExitCode(0),
            stdout: `${replied}\n`,
            stderr: "",
            stdoutTruncated: false,
            stderrTruncated: false,
          };
        }
        if (input.args[1] === "status") {
          return {
            exitCode: ChildProcessSpawner.ExitCode(0),
            stdout: JSON.stringify({
              hosts: {
                "github.com": ghLogins.map((login, index) => ({
                  state: "success",
                  active: index === 0,
                  host: "github.com",
                  login,
                  tokenSource: "keyring",
                })),
              },
            }),
            stderr: "",
            stdoutTruncated: false,
            stderrTruncated: false,
          };
        }
        const user = input.args[input.args.indexOf("--user") + 1];
        if (input.args.includes("--user") && user !== undefined && signedOut.includes(user)) {
          return {
            exitCode: ChildProcessSpawner.ExitCode(0),
            stdout: "",
            stderr: "",
            stdoutTruncated: false,
            stderrTruncated: false,
          };
        }
        return {
          exitCode: ChildProcessSpawner.ExitCode(0),
          stdout: input.args.includes("--user") ? `token-for-${user}\n` : "active-token\n",
          stderr: "",
          stdoutTruncated: false,
          stderrTruncated: false,
        };
      }),
  });
  const layer = GitHubCredentials.layer.pipe(
    Layer.provideMerge(
      ServerSettings.ServerSettingsService.layerTest({ github: { hosts, tokens } }),
    ),
    Layer.provide(process),
    Layer.provide(NodeServices.layer),
  );
  return { layer, calls };
}

/**
 * Answers like gh does for a host other than github.com: an enterprise token from the
 * environment it was started with (the parent's, overlaid by the call's own env) wins over
 * any stored login.
 */
const ghWithInheritedEnvironment = (input: VcsProcess.VcsProcessInput) => {
  const env = { ...process.env, ...input.env };
  return env.GH_ENTERPRISE_TOKEN || env.GITHUB_ENTERPRISE_TOKEN || undefined;
};

describe("GitHubCredentials", () => {
  beforeEach(() => {
    for (const name of TOKEN_VARIABLES) vi.stubEnv(name, "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.effect("keeps concurrent repository, owner and unbound credentials separate", () => {
    const { layer, calls } = harness(
      {
        "github.com": {
          repositoryAccounts: {
            "Team/*": "WORK",
            "Team/Personal": "home",
          },
        },
      },
      [],
      {},
      undefined,
      ["active", "Work", "Home"],
    );
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const [personal, work, other, linked] = yield* Effect.all(
        [
          credentials.get("github.com", { repository: "team/personal" }),
          credentials.get("github.com", { repository: "TEAM/service" }),
          credentials.get("github.com", { repository: "another/service" }),
          credentials.get("GitHub.COM", { repository: "Team/Personal" }),
        ],
        { concurrency: "unbounded" },
      );
      expect(personal.login).toBe("Home");
      expect(work.login).toBe("Work");
      expect(work.fingerprint).not.toBe(personal.fingerprint);
      expect(linked.fingerprint).toBe(personal.fingerprint);
      expect(Redacted.value(other.token)).toBe("active-token");
      expect(calls.some((args) => args.includes("switch"))).toBe(false);
    }).pipe(Effect.provide(layer));
  });

  it.effect("checks the token identity before using a named login", () => {
    const { layer, calls } = harness(
      { "github.com": { repositoryAccounts: { "team/*": "work" } } },
      [],
      {},
      (input) => (input.args[0] === "api" ? "personal" : undefined),
      ["personal", "work"],
    );
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const error = yield* Effect.flip(credentials.get("github.com", { repository: "team/web" }));
      expect(error._tag).toBe("GitHubNotSignedInError");
      expect(calls.at(-1)).toEqual(["api", "--hostname", "github.com", "user", "--jq", ".login"]);
      expect(JSON.stringify(error)).not.toContain("token-for-");
    }).pipe(Effect.provide(layer));
  });

  it.effect("never falls back from a missing or expired repository login", () => {
    const { layer, calls } = harness(
      {
        "github.com": {
          account: "active",
          repositoryAccounts: {
            "org/missing": "missing",
            "org/expired": "expired",
          },
        },
      },
      ["expired"],
      {},
      undefined,
      ["active", "org", "expired"],
    );
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const missing = yield* Effect.flip(
        credentials.get("github.com", { repository: "org/missing", owner: "org" }),
      );
      const expired = yield* Effect.flip(
        credentials.get("github.com", { repository: "org/expired", owner: "org" }),
      );
      expect(missing._tag).toBe("GitHubNotSignedInError");
      expect(expired._tag).toBe("GitHubNotSignedInError");
      expect(calls.filter((args) => args.includes("token"))).toEqual([
        ["auth", "token", "--hostname", "github.com", "--user", "expired"],
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("asks gh for the active login when Settings pin nothing", () => {
    const { layer, calls } = harness();
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const credential = yield* credentials.get("GitHub.com");
      expect(Redacted.value(credential.token)).toBe("active-token");
      expect(calls).toEqual([["auth", "token", "--hostname", "github.com"]]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("passes --user for an account pinned in Settings", () => {
    const { layer, calls } = harness({ "github.com": { account: "work" } });
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const credential = yield* credentials.get("github.com");
      expect(Redacted.value(credential.token)).toBe("token-for-work");
      // The login is known, so a refusal can name it.
      expect(credential.login).toBe("work");
      expect(calls).toEqual([["auth", "token", "--hostname", "github.com", "--user", "work"]]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("fails a host turned off in Settings without asking gh", () => {
    const { layer, calls } = harness({ "github.com": { enabled: false } });
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const error = yield* Effect.flip(credentials.get("github.com"));
      expect(error._tag).toBe("GitHubHostDisabledError");
      expect(error.message).toBe(
        "GitHub host github.com is turned off in Settings → Projects → Source Control.",
      );
      expect(calls).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("lets an environment token win over a pinned account, as gh does", () => {
    vi.stubEnv("GH_TOKEN", "from-env");
    const { layer, calls } = harness({ "github.com": { account: "work" } });
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const credential = yield* credentials.get("github.com");
      expect(Redacted.value(credential.token)).toBe("from-env");
      expect(credential.source).toBe("env");
      expect(credential.environmentVariable).toBe("GH_TOKEN");
      expect(credential.login).toBeUndefined();
      expect(calls).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("picks up a changed account on the next request without a restart", () => {
    const { layer, calls } = harness();
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const settings = yield* ServerSettings.ServerSettingsService;
      expect(Redacted.value((yield* credentials.get("github.com")).token)).toBe("active-token");

      yield* settings.updateSettings({
        github: { hosts: { "github.com": { account: "work", enabled: true } } },
      });
      expect(Redacted.value((yield* credentials.get("github.com")).token)).toBe("token-for-work");

      yield* settings.updateSettings({ github: { hosts: { "github.com": { enabled: false } } } });
      expect((yield* Effect.flip(credentials.get("github.com")))._tag).toBe(
        "GitHubHostDisabledError",
      );

      yield* settings.updateSettings({ github: { hosts: {} } });
      expect(Redacted.value((yield* credentials.get("github.com")).token)).toBe("active-token");
      // The unpinned token stayed cached; only the newly pinned account cost a gh call.
      expect(calls).toHaveLength(2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("falls back to the active login when the pinned one is no longer signed in", () => {
    const { layer, calls } = harness({ "github.com": { account: "gone" } }, ["gone"]);
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const credential = yield* credentials.get("github.com");
      expect(Redacted.value(credential.token)).toBe("active-token");
      // The active login's name is not known here; the pinned one must not be claimed.
      expect(credential.login).toBeUndefined();
      expect(calls).toEqual([
        ["auth", "token", "--hostname", "github.com", "--user", "gone"],
        ["auth", "token", "--hostname", "github.com"],
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("uses a token saved in Settings before GH_TOKEN and gh", () => {
    vi.stubEnv("GH_TOKEN", "env-token");
    const { layer, calls } = harness({}, [], { "github.com": "saved-token" });
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const credential = yield* credentials.get("github.com");
      expect(Redacted.value(credential.token)).toBe("saved-token");
      expect(credential.source).toBe("settings");
      expect(calls).toEqual([]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("keeps a host turned off even with a token saved in Settings", () => {
    const { layer } = harness({ "github.com": { enabled: false } }, [], {
      "github.com": "saved-token",
    });
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      expect((yield* Effect.flip(credentials.get("github.com")))._tag).toBe(
        "GitHubHostDisabledError",
      );
    }).pipe(Effect.provide(layer));
  });

  it.effect("never hands a token to a host that is not a plain hostname", () => {
    vi.stubEnv("GH_TOKEN", "env-token");
    const { layer, calls } = harness({}, [], { "evil.com#.ghe.com": "saved-token" });
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      for (const host of ["evil.com#.ghe.com", "evil.com/.ghe.com", "user@x.ghe.com"]) {
        expect(GitHubCredentials.environmentToken(host, { GH_TOKEN: "env-token" })).toBeNull();
        expect((yield* Effect.flip(credentials.get(host)))._tag).toBe("GitHubNotSignedInError");
      }
      expect(GitHubCredentials.environmentToken("x.ghe.com", { GH_TOKEN: "env-token" })).toBe(
        "env-token",
      );
      expect(calls).toEqual([]);
    }).pipe(Effect.provide(layer));
  });
  describe("enterprise token", () => {
    it.effect("is never handed by gh to a host GH_HOST does not name", () => {
      vi.stubEnv("GH_HOST", "ghe.corp.example");
      vi.stubEnv("GH_ENTERPRISE_TOKEN", "enterprise-secret");
      vi.stubEnv("GITHUB_ENTERPRISE_TOKEN", "enterprise-secret-2");
      const { layer, calls } = harness({}, [], {}, ghWithInheritedEnvironment);
      return Effect.gen(function* () {
        const credentials = yield* GitHubCredentials.GitHubCredentials;
        const credential = yield* credentials.get("git.attacker.example");
        expect(Redacted.value(credential.token)).toBe("active-token");
        expect(credential.source).toBe("gh");
        expect(calls).toEqual([["auth", "token", "--hostname", "git.attacker.example"]]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("still reaches the host GH_HOST names, from the environment", () => {
      vi.stubEnv("GH_HOST", "ghe.corp.example");
      vi.stubEnv("GH_ENTERPRISE_TOKEN", "enterprise-secret");
      const { layer, calls } = harness({}, [], {}, ghWithInheritedEnvironment);
      return Effect.gen(function* () {
        const credentials = yield* GitHubCredentials.GitHubCredentials;
        const credential = yield* credentials.get("ghe.corp.example");
        expect(Redacted.value(credential.token)).toBe("enterprise-secret");
        expect(credential.source).toBe("env");
        expect(calls).toEqual([]);
      }).pipe(Effect.provide(layer));
    });
  });

  describe("a repository owner's login", () => {
    const STATUS = ["auth", "status", "--json", "hosts"];
    const tokenOf = (login?: string) => [
      "auth",
      "token",
      "--hostname",
      "github.com",
      ...(login === undefined ? [] : ["--user", login]),
    ];

    it.effect("is used ahead of the pinned account and the active login", () => {
      const { layer, calls } = harness({ "github.com": { account: "work" } }, [], {}, undefined, [
        "other",
        "Acme-Owner",
        "work",
      ]);
      return Effect.gen(function* () {
        const credentials = yield* GitHubCredentials.GitHubCredentials;
        const credential = yield* credentials.get("github.com", { owner: "acme-owner" });
        // gh's own spelling goes to --user, not the text from the repository path.
        expect(Redacted.value(credential.token)).toBe("token-for-Acme-Owner");
        expect(credential.account).toBe("Acme-Owner");
        expect(credential.source).toBe("gh");
        // A second read asks gh nothing.
        yield* credentials.get("github.com", { owner: "ACME-OWNER" });
        expect(calls).toEqual([STATUS, tokenOf("Acme-Owner")]);
        // Without an owner the pinned account still applies.
        expect(Redacted.value((yield* credentials.get("github.com")).token)).toBe("token-for-work");
      }).pipe(Effect.provide(layer));
    });

    it.effect("keeps the existing order when gh holds no login with that name", () => {
      const { layer, calls } = harness({}, [], {}, undefined, ["other"]);
      return Effect.gen(function* () {
        const credentials = yield* GitHubCredentials.GitHubCredentials;
        const credential = yield* credentials.get("github.com", { owner: "some-org" });
        expect(Redacted.value(credential.token)).toBe("active-token");
        expect(credential.account).toBeUndefined();
        yield* credentials.get("github.com", { owner: "another-org" });
        // One listing answers for every owner; no `--user` call is made for a login gh lacks.
        expect(calls).toEqual([STATUS, tokenOf()]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("never replaces a token saved in Settings", () => {
      const { layer, calls } = harness({}, [], { "github.com": "saved-token" }, undefined, [
        "other",
        "acme",
      ]);
      return Effect.gen(function* () {
        const credentials = yield* GitHubCredentials.GitHubCredentials;
        const credential = yield* credentials.get("github.com", { owner: "acme" });
        expect(Redacted.value(credential.token)).toBe("saved-token");
        expect(credential.source).toBe("settings");
        expect(calls).toEqual([]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("never replaces a token set in the environment", () => {
      vi.stubEnv("GH_TOKEN", "from-env");
      const { layer, calls } = harness({}, [], {}, undefined, ["other", "acme"]);
      return Effect.gen(function* () {
        const credentials = yield* GitHubCredentials.GitHubCredentials;
        const credential = yield* credentials.get("github.com", { owner: "acme" });
        expect(Redacted.value(credential.token)).toBe("from-env");
        expect(credential.source).toBe("env");
        expect(calls).toEqual([]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("falls back when gh cannot hand over the owner's token", () => {
      const { layer } = harness({}, ["acme"], {}, undefined, ["other", "acme"]);
      return Effect.gen(function* () {
        const credentials = yield* GitHubCredentials.GitHubCredentials;
        const credential = yield* credentials.get("github.com", { owner: "acme" });
        expect(Redacted.value(credential.token)).toBe("active-token");
        expect(credential.account).toBeUndefined();
      }).pipe(Effect.provide(layer));
    });

    it.effect("is asked again after GitHub refused the token", () => {
      const { layer, calls } = harness({}, [], {}, undefined, ["other", "acme"]);
      return Effect.gen(function* () {
        const credentials = yield* GitHubCredentials.GitHubCredentials;
        yield* credentials.get("github.com", { owner: "acme" });
        yield* credentials.invalidate("github.com");
        yield* credentials.get("github.com", { owner: "acme" });
        expect(calls).toEqual([STATUS, tokenOf("acme"), STATUS, tokenOf("acme")]);
      }).pipe(Effect.provide(layer));
    });

    it.effect("asks for the owner's token again after a fresh login read", () => {
      const signedOut = ["acme"];
      const { layer } = harness({}, signedOut, {}, undefined, ["other", "acme"]);
      return Effect.gen(function* () {
        const credentials = yield* GitHubCredentials.GitHubCredentials;
        const first = yield* credentials.get("github.com", { owner: "acme" });
        expect(Redacted.value(first.token)).toBe("active-token");
        // gh can hand the owner's token now; a fresh read must not keep the failed answer.
        signedOut.length = 0;
        yield* credentials.logins("github.com", { fresh: true });
        const second = yield* credentials.get("github.com", { owner: "acme" });
        expect(Redacted.value(second.token)).toBe("token-for-acme");
      }).pipe(Effect.provide(layer));
    });

    it.effect("lists gh's logins without reading a token", () => {
      const { layer, calls } = harness({}, [], {}, undefined, ["other", "acme"]);
      return Effect.gen(function* () {
        const credentials = yield* GitHubCredentials.GitHubCredentials;
        expect(yield* credentials.logins("GitHub.com")).toEqual([
          { login: "other", active: true },
          { login: "acme", active: false },
        ]);
        yield* credentials.logins("github.com");
        expect(calls).toEqual([STATUS]);
        yield* credentials.logins("github.com", { fresh: true });
        expect(calls).toEqual([STATUS, STATUS]);
      }).pipe(Effect.provide(layer));
    });
  });
});
