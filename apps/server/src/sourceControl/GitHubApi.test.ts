import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as PlatformError from "effect/PlatformError";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";
import { ChildProcessSpawner } from "effect/process";
import { VcsProcessSpawnError, VcsProcessTimeoutError } from "@specweave-studio/contracts";
import { HttpClient, HttpClientResponse, type HttpClientRequest } from "effect/http";

import * as GitHubApi from "./GitHubApi.ts";
import * as GitHubCredentials from "./GitHubCredentials.ts";
import * as GitHubGraphQlBudget from "./githubGraphQlBudget.ts";
import * as SourceControlRateLimit from "./SourceControlRateLimit.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as ServerSettings from "../serverSettings.ts";

// gh reads these before any stored login, so a token in the host's environment
// (a release runner's GH_TOKEN, a developer's shell) would replace the fake gh.
const TOKEN_VARIABLES = [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_ENTERPRISE_TOKEN",
  "GITHUB_ENTERPRISE_TOKEN",
];
const savedTokens = new Map<string, string | undefined>();
beforeEach(() => {
  for (const name of TOKEN_VARIABLES) {
    savedTokens.set(name, process.env[name]);
    delete process.env[name];
  }
});
afterEach(() => {
  for (const [name, value] of savedTokens) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

const NOW = Date.parse("2026-10-05T12:00:00.000Z");

function harness(
  respond: (request: HttpClientRequest.HttpClientRequest) => Response,
  ownerLogin?: string,
  boundRepository?: string,
) {
  const requests: Array<HttpClientRequest.HttpClientRequest> = [];
  let tokens = ["first", "second"];
  let invalidations = 0;
  const owners: Array<string | undefined> = [];
  const credentials = Layer.succeed(
    GitHubCredentials.GitHubCredentials,
    GitHubCredentials.GitHubCredentials.of({
      get: (host, options) =>
        Effect.sync(() => {
          owners.push(options?.owner);
          const bound = boundRepository !== undefined && boundRepository === options?.repository;
          const token = bound
            ? "bound-token"
            : ownerLogin && options?.owner === ownerLogin
              ? "owner-token"
              : tokens[0]!;
          return {
            host,
            token: Redacted.make(token),
            source: "gh" as const,
            fingerprint: `${host}:${token}`,
            ...(bound ? { repositoryBound: true, login: "work" } : {}),
          };
        }),
      logins: () => Effect.succeed(boundRepository ? [{ login: "acme", active: true }] : []),
      invalidate: () =>
        Effect.sync(() => {
          invalidations++;
          tokens = tokens.slice(1);
        }),
    }),
  );
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      requests.push(request);
      return Effect.succeed(HttpClientResponse.fromWeb(request, respond(request)));
    }),
  );
  const layer = GitHubApi.layer.pipe(
    Layer.provide(Layer.mergeAll(credentials, http)),
    Layer.provideMerge(GitHubGraphQlBudget.layer),
    Layer.provideMerge(SourceControlRateLimit.layer),
  );
  return { layer, requests, owners, invalidations: () => invalidations };
}

const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { "content-type": "application/json", ...init?.headers },
  });

describe("gitHubApiUrls", () => {
  it("maps github.com, GHE.com and GitHub Enterprise Server", () => {
    expect(GitHubApi.gitHubApiUrls("GitHub.com")).toEqual({
      rest: "https://api.github.com",
      graphql: "https://api.github.com/graphql",
    });
    expect(GitHubApi.gitHubApiUrls("acme.ghe.com").graphql).toBe(
      "https://api.acme.ghe.com/graphql",
    );
    expect(GitHubApi.gitHubApiUrls("git.acme.internal")).toEqual({
      rest: "https://git.acme.internal/api/v3",
      graphql: "https://git.acme.internal/api/graphql",
    });
  });
});

describe("environmentToken", () => {
  it("follows gh's precedence per kind of host", () => {
    const env = { GH_TOKEN: "gh", GITHUB_TOKEN: "github", GH_ENTERPRISE_TOKEN: "ghe" };
    expect(GitHubCredentials.environmentToken("github.com", env)).toBe("gh");
    expect(GitHubCredentials.environmentToken("acme.ghe.com", { GITHUB_TOKEN: "github" })).toBe(
      "github",
    );
    // An enterprise token only goes to the host GH_HOST names, never to whatever a remote says.
    expect(GitHubCredentials.environmentToken("git.acme.internal", env)).toBeNull();
    expect(
      GitHubCredentials.environmentToken("git.acme.internal", {
        ...env,
        GH_HOST: "git.acme.internal",
      }),
    ).toBe("ghe");
    expect(GitHubCredentials.environmentToken("git.acme.internal", { GH_TOKEN: "gh" })).toBeNull();
  });
});

describe("repositoryOwnerOfPath", () => {
  it("reads the owner of a repository path only", () => {
    expect(GitHubApi.repositoryOwnerOfPath("repos/acme/web/pulls")).toBe("acme");
    expect(GitHubApi.repositoryOwnerOfPath("/repos/Acme%2DInc/web")).toBe("Acme-Inc");
    expect(GitHubApi.repositoryOwnerOfPath("repos/acme/web?per_page=1")).toBe("acme");
    expect(GitHubApi.repositoryOwnerOfPath("user")).toBeUndefined();
    expect(GitHubApi.repositoryOwnerOfPath("orgs/acme/repos")).toBeUndefined();
    expect(GitHubApi.repositoryOwnerOfPath("repos/acme")).toBeUndefined();
    expect(GitHubApi.repositoryOwnerOfPath("search/issues?q=repos/acme/web")).toBeUndefined();
    expect(GitHubApi.repositoryOwnerOfPath("repos/%E0%A4%A/web")).toBeUndefined();
  });
});

describe("GitHubApi", () => {
  it.effect(
    "uses one repository credential for GraphQL and never retries a refused bound write as owner",
    () => {
      const { layer, requests } = harness(
        (request) =>
          request.url.endsWith("/graphql")
            ? json({ data: { ok: true } })
            : json({ message: "Not Found" }, { status: 404 }),
        "acme",
        "acme/web",
      );
      return Effect.gen(function* () {
        const api = yield* GitHubApi.GitHubApi;
        yield* api.graphql({
          host: "github.com",
          operation: "read",
          query: "query { viewer { login } }",
          variables: { owner: "acme", name: "web" },
        });
        const refused = yield* Effect.flip(
          api.rest({
            host: "github.com",
            operation: "write",
            method: "POST",
            path: "repos/acme/web/pulls",
          }),
        );
        expect(refused._tag).toBe("GitHubApiNotFoundError");
        expect(requests.map((r) => r.headers.authorization)).toEqual([
          "Bearer bound-token",
          "Bearer bound-token",
        ]);
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("asks for the repository owner's credential on repository REST paths only", () => {
    const { layer, owners } = harness(() => json({ ok: true }));
    return Effect.gen(function* () {
      const api = yield* GitHubApi.GitHubApi;
      yield* api.rest({
        host: "github.com",
        operation: "createPullRequest",
        method: "POST",
        path: "repos/acme/web/pulls",
        body: { title: "t" },
      });
      yield* api.rest({ host: "github.com", operation: "getViewer", path: "user" });
      yield* api.graphql({
        host: "github.com",
        operation: "q",
        query: "query { viewer { login } }",
      });
      // A viewer query has no repository owner.
      expect(owners.slice(0, 2)).toEqual(["acme", undefined]);
      expect(owners.slice(2).every((owner) => owner === undefined)).toBe(true);
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "uses the owner for both the PR lookup budget and the private repository request",
    () => {
      const { layer, owners } = harness(
        (request) =>
          json({
            data: {
              repository:
                request.headers.authorization === "Bearer owner-token" ? { name: "web" } : null,
            },
          }),
        "acme",
      );
      return Effect.gen(function* () {
        const api = yield* GitHubApi.GitHubApi;
        const body = yield* api.graphql({
          host: "github.com",
          operation: "PullRequestsByHead",
          query:
            "query PullRequestsByHead($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { name } }",
          variables: { owner: "acme", name: "web" },
        });
        expect(owners).toEqual(["acme"]);
        expect(JSON.parse(body).data.repository).toEqual({ name: "web" });
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("sends GraphQL with the token and records the reported budget", () => {
    const { layer, requests } = harness(() =>
      json({
        data: {
          viewer: { login: "alice" },
          rateLimit: { cost: 1, limit: 5000, remaining: 4999, resetAt: "2026-10-05T13:00:00Z" },
        },
      }),
    );
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const api = yield* GitHubApi.GitHubApi;
      const body = yield* api.graphql({
        host: "github.com",
        operation: "viewer",
        query: "query { viewer { login } }",
      });
      expect(body).toContain('"login":"alice"');
      expect(requests[0]!.url).toBe("https://api.github.com/graphql");
      expect(requests[0]!.headers.authorization).toBe("Bearer first");
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "traces the operation, path, query and cost, never the query string or variables",
    () => {
      const spans: Array<Tracer.NativeSpan> = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);
          return span;
        },
      });
      const { layer } = harness((request) =>
        request.url.endsWith("/graphql")
          ? json(
              {
                data: {
                  viewer: { login: "alice" },
                  rateLimit: {
                    cost: 3,
                    limit: 5000,
                    remaining: 4990,
                    resetAt: "2026-10-05T13:00:00Z",
                  },
                },
              },
              { headers: { "x-ratelimit-remaining": "4990", "x-ratelimit-resource": "graphql" } },
            )
          : json({ ok: true }, { headers: { "x-ratelimit-remaining": "4800" } }),
      );
      return Effect.gen(function* () {
        yield* TestClock.setTime(NOW);
        const api = yield* GitHubApi.GitHubApi;
        yield* api.graphql({
          host: "github.com",
          operation: "getPullRequestDetail",
          query: "query($body: String!) { viewer { login } }",
          variables: { body: "secret user text" },
        });
        yield* api.rest({
          host: "github.com",
          operation: "listWorkflowRuns",
          path: "repos/acme/web/actions/runs?head_sha=abc123&branch=feat%2Fx",
        });
        const byName = (name: string) => spans.filter((span) => span.name === name);
        const graphql = Object.fromEntries(byName("GitHubApi.graphql")[0]!.attributes);
        expect(graphql).toMatchObject({
          "github.operation": "getPullRequestDetail",
          "github.graphql.query": "query($body: String!) { viewer { login } }",
          "github.graphql.cost": 3,
          "github.graphql.remaining": 4990,
        });
        expect(String(graphql["github.graphql.query_hash"])).toMatch(/^[0-9a-f]{8}$/);
        const rest = Object.fromEntries(byName("GitHubApi.send")[1]!.attributes);
        expect(rest).toMatchObject({
          "github.operation": "listWorkflowRuns",
          "github.kind": "rest",
          "url.path": "/repos/acme/web/actions/runs",
          "http.response.status_code": 200,
          "github.ratelimit.remaining": 4800,
        });
        // Nothing recorded carries the query string, the variables, or the token.
        const everything = spans
          .flatMap((span) => [...span.attributes].map(([key, value]) => `${key}=${String(value)}`))
          .join("\n");
        expect(everything).not.toContain("head_sha");
        expect(everything).not.toContain("secret user text");
        expect(everything).not.toContain("first");
        expect(spans.some((span) => span.attributes.has("url.full"))).toBe(false);
      }).pipe(Effect.provide(layer), Effect.withTracer(tracer));
    },
  );

  it.effect("fails a GraphQL answer that carries errors, naming GitHub's reason", () => {
    const { layer } = harness(() =>
      json({ data: null, errors: [{ type: "FORBIDDEN", message: "Resource not accessible" }] }),
    );
    return Effect.gen(function* () {
      const api = yield* GitHubApi.GitHubApi;
      const error = yield* Effect.flip(
        api.graphql({ host: "github.com", operation: "detail", query: "query { viewer { id } }" }),
      );
      expect(error._tag).toBe("GitHubApiResponseError");
      expect(error.message).toContain("Resource not accessible");
    }).pipe(Effect.provide(layer));
  });

  it.effect(
    "reads a NOT_FOUND answer with another error as a failure, not a missing resource",
    () => {
      const { layer } = harness(() =>
        json({
          data: null,
          errors: [
            { type: "NOT_FOUND", message: "Could not resolve" },
            { message: "Something went wrong" },
          ],
        }),
      );
      return Effect.gen(function* () {
        const api = yield* GitHubApi.GitHubApi;
        const error = yield* Effect.flip(
          api.graphql({
            host: "github.com",
            operation: "detail",
            query: "query { viewer { id } }",
          }),
        );
        expect(error._tag).toBe("GitHubApiResponseError");
      }).pipe(Effect.provide(layer));
    },
  );

  it.effect("pauses the host after a GraphQL RATE_LIMITED answer until the reset", () => {
    const reset = Math.floor(NOW / 1000) + 600;
    const { layer, requests } = harness(() =>
      json(
        { errors: [{ type: "RATE_LIMITED", message: "API rate limit exceeded" }] },
        { headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) } },
      ),
    );
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const api = yield* GitHubApi.GitHubApi;
      const first = yield* Effect.flip(
        api.graphql({ host: "github.com", operation: "summary", query: "query { viewer { id } }" }),
      );
      expect(first).toMatchObject({ _tag: "GitHubApiRateLimitError", retryAt: reset * 1000 });
      const second = yield* Effect.flip(
        api.rest({ host: "github.com", operation: "stack", path: "repos/acme/web/stacks" }),
      );
      expect(second).toMatchObject({
        _tag: "SourceControlRateLimitPausedError",
        retryAt: reset * 1000,
      });
      expect(requests).toHaveLength(1);
    }).pipe(Effect.provide(layer));
  });

  it.effect("carries GitHub's own reason for a refused REST request", () => {
    const { layer } = harness(() =>
      json(
        {
          message: "Validation Failed",
          errors: [
            {
              resource: "PullRequest",
              code: "custom",
              message: "A pull request already exists for acme:feature.",
            },
          ],
        },
        { status: 422 },
      ),
    );
    return Effect.gen(function* () {
      const api = yield* GitHubApi.GitHubApi;
      const error = yield* Effect.flip(
        api.rest({
          host: "github.com",
          operation: "createPullRequest",
          method: "POST",
          path: "repos/acme/web/pulls",
        }),
      );
      expect(error.message).toBe(
        "GitHub returned an error: Validation Failed; A pull request already exists for acme:feature.",
      );
    }).pipe(Effect.provide(layer));
  });

  it.effect("lets an interactive request through a pause a background read recorded", () => {
    const reset = Math.floor(NOW / 1000) + 600;
    let call = 0;
    const { layer, requests } = harness(() =>
      ++call === 1
        ? json(
            { message: "API rate limit exceeded" },
            {
              status: 403,
              headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) },
            },
          )
        : json({ ok: true }),
    );
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const api = yield* GitHubApi.GitHubApi;
      const read = { host: "github.com", operation: "sweep", path: "repos/acme/web/pulls" };
      yield* Effect.flip(api.rest(read));
      expect((yield* Effect.flip(api.rest(read)))._tag).toBe("SourceControlRateLimitPausedError");
      const merged = yield* api
        .rest({
          host: "github.com",
          operation: "merge",
          method: "PUT",
          path: "repos/acme/web/pulls/7/merge",
        })
        .pipe(Effect.provideService(GitHubApi.AllowGitHubReserve, true));
      expect(merged.status).toBe(200);
      expect(requests).toHaveLength(2);
    }).pipe(Effect.provide(layer));
  });

  it.effect("reads an untyped GraphQL quota error as a rate limit", () => {
    const reset = Math.floor(NOW / 1000) + 900;
    const { layer } = harness(() =>
      json(
        { errors: [{ message: "API rate limit already exceeded for user ID 1." }] },
        { headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) } },
      ),
    );
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const api = yield* GitHubApi.GitHubApi;
      const error = yield* Effect.flip(
        api.graphql({ host: "github.com", operation: "lookup", query: "query { viewer { id } }" }),
      );
      expect(error).toMatchObject({ _tag: "GitHubApiRateLimitError", retryAt: reset * 1000 });
    }).pipe(Effect.provide(layer));
  });

  it.effect("maps REST 403 with an exhausted quota to a rate limit, and 304 to an answer", () => {
    let call = 0;
    const { layer } = harness(() =>
      ++call === 1
        ? new Response(null, { status: 304 })
        : json(
            { message: "API rate limit exceeded" },
            {
              status: 403,
              headers: { "retry-after": "60" },
            },
          ),
    );
    return Effect.gen(function* () {
      yield* TestClock.setTime(NOW);
      const api = yield* GitHubApi.GitHubApi;
      const notModified = yield* api.rest({
        host: "github.com",
        operation: "checks",
        path: "repos/acme/web/pulls/7",
        ifNoneMatch: '"abc"',
      });
      expect(notModified.status).toBe(304);
      const error = yield* Effect.flip(
        api.rest({ host: "github.com", operation: "checks", path: "repos/acme/web/pulls/7" }),
      );
      expect(error).toMatchObject({ _tag: "GitHubApiRateLimitError", retryAt: NOW + 60_000 });
    }).pipe(Effect.provide(layer));
  });

  it.effect("drops a refused token so the next request asks the source again", () => {
    const { layer, requests, invalidations } = harness((request) =>
      request.headers.authorization === "Bearer first"
        ? new Response(null, { status: 401 })
        : json({ ok: true }),
    );
    return Effect.gen(function* () {
      const api = yield* GitHubApi.GitHubApi;
      const refused = yield* Effect.flip(
        api.rest({ host: "github.com", operation: "user", path: "user" }),
      );
      expect(refused._tag).toBe("GitHubApiAuthenticationError");
      expect(invalidations()).toBe(1);
      const answered = yield* api.rest({ host: "github.com", operation: "user", path: "user" });
      expect(answered.status).toBe(200);
      expect(requests.map((request) => request.headers.authorization)).toEqual([
        "Bearer first",
        "Bearer second",
      ]);
    }).pipe(Effect.provide(layer));
  });

  it.effect("refuses to send a pinned credential to another host", () => {
    const { layer, requests } = harness(() => json({}));
    return Effect.gen(function* () {
      const api = yield* GitHubApi.GitHubApi;
      const error = yield* Effect.flip(
        api.rest({ host: "git.acme.internal", operation: "user", path: "user" }),
      ).pipe(
        Effect.provideService(GitHubApi.PinnedGitHubCredential, {
          host: "github.com",
          token: Redacted.make("pinned"),
          credentialFingerprint: "github.com:pinned",
        }),
      );
      expect(error._tag).toBe("GitHubApiAuthenticationError");
      expect(requests).toHaveLength(0);
    }).pipe(Effect.provide(layer));
  });

  it.effect("never sends a token to a host that is not a plain hostname", () => {
    // The harness credentials would hand a token to any host, so the API must refuse first.
    const { layer, requests } = harness(() => json({}));
    return Effect.gen(function* () {
      const api = yield* GitHubApi.GitHubApi;
      for (const host of ["evil.com#.ghe.com", "evil.com/.ghe.com", "user@x.ghe.com"]) {
        const error = yield* Effect.flip(api.rest({ host, operation: "repo", path: "repos/o/r" }));
        expect(error._tag).toBe("GitHubApiAuthenticationError");
      }
      expect(requests).toHaveLength(0);
    }).pipe(Effect.provide(layer));
  });
});

describe("GitHubCredentials", () => {
  const credentialsWith = (run: VcsProcess.VcsProcess["Service"]["run"]) =>
    GitHubCredentials.layer.pipe(
      Layer.provide(Layer.mock(VcsProcess.VcsProcess)({ run })),
      Layer.provide(NodeServices.layer),
      Layer.provide(ServerSettings.layerTest()),
    );

  it.effect("fails with GitHubCliMissingError when gh is not on PATH", () =>
    Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const error = yield* Effect.flip(credentials.get("git.acme.internal"));
      expect(error._tag).toBe("GitHubCliMissingError");
    }).pipe(
      Effect.provide(
        credentialsWith(() =>
          Effect.fail(
            new VcsProcessSpawnError({
              operation: "GitHubCredentials.get",
              command: "gh",
              cwd: "/",
              cause: PlatformError.systemError({
                _tag: "NotFound",
                module: "ChildProcess",
                method: "spawn",
              }),
            }),
          ),
        ),
      ),
    ),
  );

  it.effect("does not cache a gh failure that is not about signing in", () => {
    let calls = 0;
    return Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const first = yield* Effect.flip(credentials.get("github.com"));
      expect(first._tag).toBe("GitHubCliFailedError");
      expect((yield* credentials.get("github.com")).source).toBe("gh");
      expect(calls).toBe(2);
    }).pipe(
      Effect.provide(
        credentialsWith(() =>
          ++calls === 1
            ? Effect.fail(
                new VcsProcessTimeoutError({
                  operation: "GitHubCredentials.get",
                  command: "gh",
                  cwd: "/",
                  timeoutMs: 10_000,
                }),
              )
            : Effect.succeed({
                exitCode: ChildProcessSpawner.ExitCode(0),
                stdout: "token\n",
                stderr: "",
                stdoutTruncated: false,
                stderrTruncated: false,
              }),
        ),
      ),
    );
  });

  it.effect("fails with GitHubNotSignedInError when gh prints no token", () =>
    Effect.gen(function* () {
      const credentials = yield* GitHubCredentials.GitHubCredentials;
      const error = yield* Effect.flip(credentials.get("git.acme.internal"));
      expect(error._tag).toBe("GitHubNotSignedInError");
    }).pipe(
      Effect.provide(
        credentialsWith(() =>
          Effect.succeed({
            exitCode: ChildProcessSpawner.ExitCode(0),
            stdout: "\n",
            stderr: "",
            stdoutTruncated: false,
            stderrTruncated: false,
          }),
        ),
      ),
    ),
  );
});
