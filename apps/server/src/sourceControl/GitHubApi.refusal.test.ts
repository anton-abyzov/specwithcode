import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { HttpClient, HttpClientResponse, type HttpClientRequest } from "effect/http";

import * as GitHubApi from "./GitHubApi.ts";
import * as GitHubCredentials from "./GitHubCredentials.ts";
import * as GitHubGraphQlBudget from "./githubGraphQlBudget.ts";
import * as SourceControlRateLimit from "./SourceControlRateLimit.ts";

const COLLABORATOR_REFUSAL = {
  message: "Validation Failed",
  errors: [{ resource: "PullRequest", code: "custom", message: "must be a collaborator" }],
};

/** Tokens are built at run time so no literal looks like a credential. */
const tokenFor = (login: string) => ["tok", login].join("-");

interface Machine {
  /** gh's logins before and after a fresh read (a failed `gh auth status` leaves the first empty). */
  readonly logins: {
    readonly stale: ReadonlyArray<GitHubCredentials.GitHubLogin>;
    readonly fresh: ReadonlyArray<GitHubCredentials.GitHubLogin>;
  };
  readonly source?: GitHubCredentials.GitHubCredentialSource;
  /** The logins GitHub lets write to the repository. */
  readonly writers: ReadonlyArray<string>;
}

function harness(machine: Machine) {
  let current = machine.logins.stale;
  const freshReads: Array<boolean> = [];
  const sentAs: Array<string> = [];
  const credentials = Layer.succeed(
    GitHubCredentials.GitHubCredentials,
    GitHubCredentials.GitHubCredentials.of({
      get: (host, options) =>
        Effect.sync(() => {
          const source = machine.source ?? "gh";
          if (source !== "gh")
            return {
              host,
              token: Redacted.make(tokenFor(source)),
              source,
              fingerprint: `${host}:${source}`,
              ...(source === "env" ? { environmentVariable: "GITHUB_TOKEN" } : {}),
            };
          const owned = current.find(
            (login) => login.login.toLowerCase() === options?.owner?.toLowerCase(),
          );
          if (owned !== undefined)
            return {
              host,
              token: Redacted.make(tokenFor(owned.login)),
              source: "gh" as const,
              fingerprint: `${host}:${owned.login}`,
              account: owned.login,
              login: owned.login,
            };
          // The active login: gh hands its token without naming it.
          const active = [...machine.logins.fresh, ...current].find((login) => login.active);
          return {
            host,
            token: Redacted.make(tokenFor(active?.login ?? "none")),
            source: "gh" as const,
            fingerprint: `${host}:active`,
          };
        }),
      logins: (_host, options) =>
        Effect.sync(() => {
          freshReads.push(options?.fresh === true);
          if (options?.fresh === true) current = machine.logins.fresh;
          return current.length > 0 ? current : machine.logins.fresh;
        }),
      invalidate: () => Effect.void,
    }),
  );
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request: HttpClientRequest.HttpClientRequest) => {
      const bearer = (request.headers.authorization ?? "").replace(/^Bearer /, "");
      const login = bearer.replace(/^tok-/, "");
      sentAs.push(login);
      const response = machine.writers.includes(login)
        ? new Response(JSON.stringify({ number: 7 }), { status: 201 })
        : new Response(JSON.stringify(COLLABORATOR_REFUSAL), { status: 422 });
      return Effect.succeed(HttpClientResponse.fromWeb(request, response));
    }),
  );
  const layer = GitHubApi.layer.pipe(
    Layer.provide(Layer.mergeAll(credentials, http)),
    Layer.provideMerge(GitHubGraphQlBudget.layer),
    Layer.provideMerge(SourceControlRateLimit.layer),
  );
  return { layer, sentAs, freshReads };
}

const openPullRequest = Effect.gen(function* () {
  const api = yield* GitHubApi.GitHubApi;
  return yield* api.rest({
    host: "github.com",
    operation: "createPullRequest",
    method: "POST",
    path: "repos/anton-abyzov/specweave-umb/pulls",
    body: { title: "t" },
  });
});

const ACTIVE_OTHER = { login: "abycrash", active: true } as const;
const OWNER = { login: "anton-abyzov", active: false } as const;

describe("GitHubApi refusals", () => {
  it.effect("names the login and repository GitHub refused a write for", () => {
    const { layer, sentAs } = harness({
      logins: { stale: [ACTIVE_OTHER], fresh: [ACTIVE_OTHER] },
      writers: ["anton-abyzov"],
    });
    return Effect.gen(function* () {
      const error = yield* Effect.flip(openPullRequest);
      expect(error._tag).toBe("GitHubApiResponseError");
      if (error._tag !== "GitHubApiResponseError") return;
      expect(error.status).toBe(422);
      expect(error.account).toBe("abycrash");
      expect(error.credentialSource).toBe("gh");
      expect(error.repository).toBe("anton-abyzov/specweave-umb");
      expect(GitHubApi.isWriteRefusal(error)).toBe(true);
      // gh holds no owner-named login, so nothing is retried.
      expect(sentAs).toEqual(["abycrash"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("retries a refused write once as the owner login a stale login list hid", () => {
    const { layer, sentAs, freshReads } = harness({
      logins: { stale: [], fresh: [ACTIVE_OTHER, OWNER] },
      writers: ["anton-abyzov"],
    });
    return Effect.gen(function* () {
      const response = yield* openPullRequest;
      expect(response.status).toBe(201);
      expect(sentAs).toEqual(["abycrash", "anton-abyzov"]);
      expect(freshReads).toContain(true);
    }).pipe(Effect.provide(layer));
  });

  it.effect("never retries a refused read", () => {
    const { layer, sentAs, freshReads } = harness({
      logins: { stale: [], fresh: [ACTIVE_OTHER, OWNER] },
      writers: ["anton-abyzov"],
    });
    return Effect.gen(function* () {
      const api = yield* GitHubApi.GitHubApi;
      yield* Effect.flip(
        api.rest({
          host: "github.com",
          operation: "readPullRequests",
          path: "repos/anton-abyzov/specweave-umb/pulls",
        }),
      );
      expect(sentAs).toEqual(["abycrash"]);
      expect(freshReads).not.toContain(true);
    }).pipe(Effect.provide(layer));
  });

  it.effect("never retries when the owner login itself was refused", () => {
    const { layer, sentAs } = harness({
      logins: { stale: [ACTIVE_OTHER, OWNER], fresh: [ACTIVE_OTHER, OWNER] },
      writers: [],
    });
    return Effect.gen(function* () {
      const error = yield* Effect.flip(openPullRequest);
      expect(error._tag === "GitHubApiResponseError" && error.account).toBe("anton-abyzov");
      expect(sentAs).toEqual(["anton-abyzov"]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("never overrides a token saved in Settings or set in the environment", () =>
    Effect.gen(function* () {
      for (const source of ["settings", "env"] as const) {
        const { layer, sentAs } = harness({
          logins: { stale: [ACTIVE_OTHER, OWNER], fresh: [ACTIVE_OTHER, OWNER] },
          source,
          writers: ["anton-abyzov"],
        });
        const error = yield* Effect.flip(openPullRequest.pipe(Effect.provide(layer)));
        expect(error._tag === "GitHubApiResponseError" && error.credentialSource).toBe(source);
        expect(error._tag === "GitHubApiResponseError" && error.account).toBe(
          source === "settings" ? "Settings" : "GITHUB_TOKEN",
        );
        expect(sentAs).toEqual([source]);
      }
    }),
  );
});

describe("repositoryOfPath", () => {
  it("reads owner/name from repository paths only", () => {
    expect(GitHubApi.repositoryOfPath("repos/acme/web/pulls")).toBe("acme/web");
    expect(GitHubApi.repositoryOfPath("/repos/acme/web")).toBe("acme/web");
    expect(GitHubApi.repositoryOfPath("repos/a%2Db/web?x=1")).toBe("a-b/web");
    expect(GitHubApi.repositoryOfPath("user")).toBeUndefined();
    expect(GitHubApi.repositoryOfPath("repos/acme")).toBeUndefined();
  });
});
