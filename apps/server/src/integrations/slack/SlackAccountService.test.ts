import { ProjectId, SLACK_SEARCH_MAX_RESULTS, SlackError } from "@specweave-studio/contracts";
import {
  parseTeamRulesText,
  TEAM_RULES_NONE,
  type TeamRulesState,
} from "@specweave-studio/shared/teamRules";
import { assert, it } from "@effect/vitest";
import * as Crypto from "effect/Crypto";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import { TeamRules } from "../../teamRules/TeamRules.ts";
import type { KeychainStoreShape } from "../keychainSecrets.ts";
import * as SlackAccountService from "./SlackAccountService.ts";
import * as SlackApi from "./SlackApi.ts";
import type * as SlackSendApproval from "./SlackSendApproval.ts";
import { slackEndpoints, type SlackRawMessage } from "./slackAccountLogic.ts";
import { SlackKeychainStore } from "./slackTokenStore.ts";

const CLIENT_ID = "1234567890.9876543210";
const PERSONAL = ProjectId.make("project-personal");
const CODE = ProjectId.make("project-code");
const PROJECT_ROWS = [
  { projectId: PERSONAL, deletedAt: null, workspaceSettings: { kind: "personal" } },
  { projectId: CODE, deletedAt: null, workspaceSettings: { kind: "code" } },
  {
    projectId: "project-archived",
    deletedAt: null,
    workspaceSettings: { kind: "personal", archived: true },
  },
];
const ALL_SCOPES =
  "search:read,channels:history,groups:history,channels:read,groups:read,users:read,chat:write";

const slackOff = (): TeamRulesState => {
  const parsed = parseTeamRulesText(
    '{"version":1,"owner":"Synthetic team","tools":{"slack":false}}',
  );
  if (!parsed.ok) throw new Error(parsed.issues.join("; "));
  return { status: "active", rules: parsed.rules, fingerprint: "synthetic", warnings: [] };
};

const apiError = (method: string, code: string) =>
  new SlackApi.SlackApiError({ method, status: 200, code });

/**
 * A fake Slack below the service, a secret store and a Keychain in memory.
 * Pass a previous harness's stores to model a restart.
 */
const makeHarness = (
  input: {
    readonly secrets?: Map<string, Uint8Array>;
    /** Null leaves the Keychain unavailable, so the token goes to the secret store. */
    readonly keychain?: Map<string, string> | null;
    /** The Keychain is there but refuses every write. */
    readonly keychainRefusesWrites?: boolean;
  } = {},
) => {
  const secrets = input.secrets ?? new Map<string, Uint8Array>();
  const keychainItems = input.keychain === undefined ? new Map<string, string>() : input.keychain;
  let rules: TeamRulesState = TEAM_RULES_NONE;
  let tokenCounter = 0;
  /** What each call to Slack carried, by method. */
  const calls: Array<{ readonly method: string; readonly token: string | null }> = [];
  const exchanges: Array<Record<string, string>> = [];
  const refreshesWith: string[] = [];
  const revoked: string[] = [];
  /** The token record each token was first used against: proves save-before-use. */
  const storedWhenFirstUsed = new Map<string, string | null>();
  let rotate = false;
  let teamId = "T0001";
  let refreshFailure: string | null = null;
  /** Fails the next search with this Slack code. */
  let searchFailure: string | null = null;
  /** Tokens Slack calls expired. */
  const expired = new Set<string>();
  /** Runs once, inside the first call Slack answers with token_expired. */
  let whenExpired: Effect.Effect<unknown, SlackError> | null = null;
  /** The secret store refuses to save the token record. */
  let tokenWritesFail = false;
  /** Holds `auth.revoke` until released; `revoking` resolves once it was called. */
  let revokeGate: Effect.Effect<void> | null = null;
  const expiredAnswer = (method: string, token: Redacted.Redacted<string>) => {
    if (!expired.has(Redacted.value(token))) return null;
    const hook = whenExpired;
    whenExpired = null;
    return (hook === null ? Effect.void : Effect.ignore(hook)).pipe(
      Effect.andThen(Effect.fail(apiError(method, "token_expired"))),
    );
  };

  const tokenRecord = () => {
    const fromKeychain = keychainItems?.get("synthetic-base:slack-user-token") ?? null;
    const fromFile = secrets.get(SlackAccountService.SLACK_TOKEN_SECRET);
    return fromKeychain ?? (fromFile ? new TextDecoder().decode(fromFile) : null);
  };
  const use = (method: string, token: Redacted.Redacted<string> | null) => {
    const value = token === null ? null : Redacted.value(token);
    calls.push({ method, token: value });
    if (value !== null && !storedWhenFirstUsed.has(value)) {
      storedWhenFirstUsed.set(value, tokenRecord());
    }
  };
  const issue = (scope: string) => {
    tokenCounter += 1;
    return {
      teamId,
      teamName: "Acme",
      userId: "U0001",
      scope,
      accessToken: Redacted.make(`xoxp-access-${String(tokenCounter).padStart(4, "0")}`),
      refreshToken: rotate ? Redacted.make(`xoxe-refresh-${tokenCounter}`) : null,
      expiresInSeconds: rotate ? 3600 : null,
    };
  };
  /** Slack answers `is_limited`: the plan hides the channel's older messages. */
  let historyLimited = false;
  const messages: ReadonlyArray<SlackRawMessage> = [
    { ts: "1712345680.000300", user: "U0002", text: "third <@U0001>" },
    { ts: "1712345679.000200", user: "U0001", text: "second" },
    { ts: "1712345678.000100", user: "U0002", text: "first", thread_ts: "1712345678.000100" },
  ];

  const api = SlackApi.SlackApi.of({
    endpoints: slackEndpoints({}),
    oauthAccess: (request) =>
      Effect.suspend(() => {
        use("oauth.v2.access", null);
        exchanges.push({ ...request });
        return request.code === "good-code"
          ? Effect.succeed(issue(ALL_SCOPES))
          : Effect.fail(apiError("oauth.v2.access", "invalid_code"));
      }),
    refresh: ({ refreshToken }) =>
      Effect.suspend(() => {
        use("oauth.v2.access", null);
        refreshesWith.push(Redacted.value(refreshToken));
        if (refreshFailure !== null) {
          return Effect.fail(apiError("oauth.v2.access", refreshFailure));
        }
        // Rotation answers may leave the team out.
        return Effect.succeed({ ...issue(ALL_SCOPES), teamId: null });
      }),
    authTest: (token) =>
      Effect.sync(() => {
        use("auth.test", token);
        return {
          teamId,
          team: "Acme",
          url: "https://acme.slack.com/",
          userId: "U0001",
          user: "anton",
        };
      }),
    authRevoke: (token) =>
      Effect.suspend(() => revokeGate ?? Effect.void).pipe(
        Effect.andThen(Effect.sync(() => void revoked.push(Redacted.value(token)))),
      ),
    searchMessages: ({ token, count }) =>
      Effect.suspend(() => {
        use("search.messages", token);
        const expiredNow = expiredAnswer("search.messages", token);
        if (expiredNow !== null) return expiredNow;
        if (searchFailure !== null) {
          const code = searchFailure;
          searchFailure = null;
          return Effect.fail(apiError("search.messages", code));
        }
        return Effect.succeed({
          total: 99,
          matches: [
            {
              ts: "1712345677.000001",
              user: "U0002",
              text: "a direct message",
              channel: { id: "D0000DIRECT", name: null, isPrivate: true, isDirect: true },
            },
            ...Array.from({ length: count + 5 }, (_, index) => ({
              ts: `1712345678.${String(index).padStart(6, "0")}`,
              user: "U0002",
              text: `match ${index}`,
              channel: { id: "C0000LAUNCH", name: "launch", isPrivate: false, isDirect: false },
            })),
          ],
        });
      }),
    conversationsList: ({ token, cursor }) =>
      Effect.sync(() => {
        use("conversations.list", token);
        return cursor === null
          ? {
              channels: [
                { id: "C0000GENERAL", name: "general", isPrivate: false, isDirect: false },
              ],
              nextCursor: "page-2",
            }
          : {
              channels: [{ id: "C0000LAUNCH", name: "launch", isPrivate: false, isDirect: false }],
              nextCursor: null,
            };
      }),
    conversationsInfo: ({ token, channel }) =>
      Effect.sync(() => {
        use("conversations.info", token);
        // A group direct message has a G id, like an old private channel.
        return channel.startsWith("G0000MPIM")
          ? { id: channel, name: "mpdm-ann--anton-1", isPrivate: true, isDirect: true }
          : { id: channel, name: "launch", isPrivate: false, isDirect: false };
      }),
    conversationsHistory: ({ token, limit }) =>
      Effect.sync(() => {
        use("conversations.history", token);
        return {
          messages: historyLimited ? [] : messages.slice(0, limit),
          hasMore: !historyLimited && limit < messages.length,
          historyLimited,
        };
      }),
    conversationsReplies: ({ token }) =>
      Effect.sync(() => {
        use("conversations.replies", token);
        return { messages: messages.toReversed(), hasMore: false, historyLimited: false };
      }),
    usersInfo: ({ token, user }) =>
      Effect.sync(() => {
        use("users.info", token);
        return { id: user, name: user === "U0001" ? "Anton" : "Ann" };
      }),
    chatPostMessage: ({ token, channel }) =>
      Effect.suspend(() => {
        use("chat.postMessage", token);
        return (
          expiredAnswer("chat.postMessage", token) ??
          Effect.succeed({
            channel,
            ts: "1712345690.000100",
          })
        );
      }),
    chatGetPermalink: ({ token }) =>
      Effect.sync(() => {
        use("chat.getPermalink", token);
        return "https://acme.slack.com/archives/C0000LAUNCH/p1712345690000100";
      }),
  });

  const keychain: KeychainStoreShape | null =
    keychainItems === null
      ? null
      : {
          available: true,
          get: (key) => Effect.sync(() => keychainItems.get(`synthetic-base:${key}`) ?? null),
          set: (key, value) =>
            Effect.sync(() =>
              input.keychainRefusesWrites === true
                ? false
                : (keychainItems.set(`synthetic-base:${key}`, value), true),
            ),
          remove: (key) => Effect.sync(() => keychainItems.delete(`synthetic-base:${key}`) || true),
        };

  const layer = SlackAccountService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(SlackApi.SlackApi)(api),
        Layer.succeed(ServerSecretStore.ServerSecretStore)(
          ServerSecretStore.ServerSecretStore.of({
            get: (name) => Effect.succeed(Option.fromNullishOr(secrets.get(name))),
            set: (name, value) =>
              tokenWritesFail && name === SlackAccountService.SLACK_TOKEN_SECRET
                ? Effect.fail(
                    new ServerSecretStore.SecretStorePersistError({ resource: name, cause: "EIO" }),
                  )
                : Effect.sync(() => void secrets.set(name, value)),
            create: () => Effect.die("unused"),
            getOrCreateRandom: () => Effect.die("unused"),
            remove: (name) => Effect.sync(() => void secrets.delete(name)),
          }),
        ),
        Layer.succeed(ProjectStore.ProjectStoreV2)({
          get: (projectId: ProjectId) =>
            Effect.succeed(
              Option.fromNullishOr(PROJECT_ROWS.find((row) => row.projectId === projectId)),
            ),
          list: () => Effect.succeed(PROJECT_ROWS),
        } as unknown as ProjectStore.ProjectStoreV2["Service"]),
        Layer.succeed(ServerConfig.ServerConfig)({ port: 8319, baseDir: "/synthetic" } as never),
        Layer.succeed(SlackKeychainStore, keychain),
        Layer.succeed(Crypto.Crypto)({
          randomBytes: (size: number) =>
            Effect.succeed(Uint8Array.from({ length: size }, (_, index) => index)),
          digest: () => Effect.succeed(new Uint8Array(32).fill(7)),
        } as never),
      ),
    ),
  );

  return {
    layer,
    /** Read per call, from the caller's context, as the machine's rules are. */
    teamRules: {
      current: Effect.sync(() => rules),
      forFolder: () => Effect.sync(() => rules),
    },
    secrets,
    keychainItems,
    setHistoryLimited: (limited: boolean) => {
      historyLimited = limited;
    },
    calls,
    exchanges,
    refreshesWith,
    revoked,
    storedWhenFirstUsed,
    tokenRecord,
    expired,
    rotateTokens: () => {
      rotate = true;
    },
    signInTo: (team: string) => {
      teamId = team;
    },
    failRefresh: (code: string | null) => {
      refreshFailure = code;
    },
    failNextSearch: (code: string) => {
      searchFailure = code;
    },
    setRules: (next: TeamRulesState) => {
      rules = next;
    },
    whenExpired: (hook: Effect.Effect<unknown, SlackError>) => {
      whenExpired = hook;
    },
    failTokenWrites: (fails: boolean) => {
      tokenWritesFail = fails;
    },
    holdRevoke: (gate: Effect.Effect<void> | null) => {
      revokeGate = gate;
    },
  };
};

type Slack = SlackAccountService.SlackAccountService["Service"];
const withSlack = <A, E>(
  harness: ReturnType<typeof makeHarness>,
  body: (slack: Slack) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    return yield* body(yield* SlackAccountService.SlackAccountService);
  }).pipe(Effect.provide(harness.layer), Effect.provideService(TeamRules, harness.teamRules));

/** The state Persi issued, from the authorize address on the status. */
const issuedState = (status: { readonly signIn: { readonly authorizationUrl: string } | null }) =>
  new URL(status.signIn?.authorizationUrl ?? "https://invalid/").searchParams.get("state") ?? "";

const callbackFor = (state: string, code = "good-code") =>
  `http://localhost:8319/api/slack/oauth/callback?code=${code}&state=${encodeURIComponent(state)}`;

const connect = (slack: Slack) =>
  Effect.gen(function* () {
    yield* slack.configureClient({ clientId: CLIENT_ID });
    const started = yield* slack.startSignIn;
    return yield* slack.completeSignIn({ callbackUrl: callbackFor(issuedState(started)) });
  });

const detailOf = <A>(effect: Effect.Effect<A, { readonly detail: string }>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error.detail),
  );

it.effect("signs in with PKCE and no secret, and keeps the token off status and state", () => {
  const harness = makeHarness();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      assert.strictEqual((yield* slack.status).connectionState, "not-configured");
      yield* slack.configureClient({ clientId: CLIENT_ID });
      const started = yield* slack.startSignIn;
      assert.strictEqual(started.connectionState, "signing-in");
      const authorize = new URL(started.signIn?.authorizationUrl ?? "");
      assert.strictEqual(authorize.searchParams.get("client_id"), CLIENT_ID);
      assert.strictEqual(authorize.searchParams.get("scope"), "");
      assert.strictEqual(authorize.searchParams.get("code_challenge_method"), "S256");
      assert.strictEqual(
        authorize.searchParams.get("redirect_uri"),
        "http://localhost:8319/api/slack/oauth/callback",
      );
      assert.strictEqual(started.redirectUrl, "http://localhost:8319/api/slack/oauth/callback");

      const status = yield* slack.completeSignIn({
        callbackUrl: callbackFor(issuedState(started)),
      });
      // The exchange carries the verifier and the Client ID, nothing secret of the app's.
      assert.deepStrictEqual(Object.keys(harness.exchanges[0] ?? {}).sort(), [
        "clientId",
        "code",
        "codeVerifier",
        "redirectUri",
      ]);
      assert.match(harness.exchanges[0]?.codeVerifier ?? "", /^[A-Za-z0-9_-]{43}$/u);
      assert.strictEqual(status.connectionState, "connected");
      assert.deepStrictEqual(status.workspace, {
        teamId: "T0001",
        name: "Acme",
        url: "https://acme.slack.com/",
      });
      assert.deepStrictEqual(status.user, { id: "U0001", name: "anton" });
      assert.deepStrictEqual(status.missingScopes, []);
      assert.strictEqual(status.storage, "keychain");
      assert.isNull(status.signIn);
      // Personal projects can read on connect; nothing else is switched on.
      assert.deepStrictEqual(status.projects, [{ projectId: PERSONAL, services: ["read"] }]);

      const state = new TextDecoder().decode(
        harness.secrets.get(SlackAccountService.SLACK_STATE_SECRET),
      );
      for (const shown of [JSON.stringify(status), state]) {
        assert.notInclude(shown, "xoxp-");
        assert.notInclude(shown, harness.exchanges[0]?.codeVerifier ?? "verifier");
      }
      assert.include(harness.tokenRecord() ?? "", "xoxp-access-0001");
      // The Keychain holds it; no plaintext copy stays in the secret store.
      assert.isFalse(harness.secrets.has(SlackAccountService.SLACK_TOKEN_SECRET));
    }),
  );
});

it.effect("keeps the token in the secret store when the Keychain is unavailable", () => {
  const harness = makeHarness({ keychain: null });
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      const status = yield* connect(slack);
      assert.strictEqual(status.storage, "file");
      assert.include(harness.tokenRecord() ?? "", "xoxp-access-0001");
    }),
  );
});

it.effect("refuses a callback it did not start, without spending the real one", () => {
  const harness = makeHarness();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* slack.configureClient({ clientId: CLIENT_ID });
      const started = yield* slack.startSignIn;
      assert.include(
        yield* detailOf(slack.completeSignIn({ callbackUrl: callbackFor("forged-state") })),
        "not the one Persi started",
      );
      assert.include(
        yield* detailOf(slack.completeSignIn({ callbackUrl: "https://example.com/?nothing=1" })),
        "no Slack sign-in code",
      );
      assert.lengthOf(harness.exchanges, 0);
      const status = yield* slack.completeSignIn({
        callbackUrl: callbackFor(issuedState(started)),
      });
      assert.strictEqual(status.connectionState, "connected");
      // Single use: the same address again is refused.
      assert.include(
        yield* detailOf(slack.completeSignIn({ callbackUrl: callbackFor(issuedState(started)) })),
        "not the one Persi started",
      );
    }),
  );
});

it.effect("a sign-in expires after 15 minutes", () => {
  const harness = makeHarness();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* slack.configureClient({ clientId: CLIENT_ID });
      const started = yield* slack.startSignIn;
      yield* TestClock.adjust("15 minutes");
      assert.strictEqual((yield* slack.status).connectionState, "signed-out");
      assert.include(
        yield* detailOf(slack.completeSignIn({ callbackUrl: callbackFor(issuedState(started)) })),
        "expired",
      );
      assert.lengthOf(harness.exchanges, 0);
    }),
  );
});

it.effect("the callback page reports a cancelled sign-in and a bad code without detail", () => {
  const harness = makeHarness();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* slack.configureClient({ clientId: CLIENT_ID });
      const first = yield* slack.startSignIn;
      const cancelled = yield* slack.callbackPage(
        `?error=access_denied&state=${encodeURIComponent(issuedState(first))}`,
      );
      assert.include(cancelled, "Slack sign-in was cancelled.");
      const second = yield* slack.startSignIn;
      const refused = yield* slack.callbackPage(
        `?code=bad-code&state=${encodeURIComponent(issuedState(second))}`,
      );
      assert.include(refused, "invalid_code");
      assert.notInclude(refused, "bad-code");
      const status = yield* slack.status;
      assert.strictEqual(status.connectionState, "signed-out");
      assert.isNotNull(status.lastError);
    }),
  );
});

it.effect("rotates an expiring token, saving the new refresh token before using it", () => {
  const harness = makeHarness();
  harness.rotateTokens();
  return Effect.gen(function* () {
    yield* withSlack(harness, (slack) =>
      Effect.gen(function* () {
        yield* connect(slack);
        yield* TestClock.adjust("59 minutes");
        yield* slack.search(PERSONAL, { query: "launch" });
        assert.deepStrictEqual(harness.refreshesWith, ["xoxe-refresh-1"]);
        // The first call with the new token found the new refresh token already saved.
        assert.include(harness.storedWhenFirstUsed.get("xoxp-access-0002") ?? "", "xoxe-refresh-2");
        assert.strictEqual((yield* slack.status).connectionState, "connected");
        yield* TestClock.adjust("1 hour");
        yield* slack.search(PERSONAL, { query: "launch" });
        assert.deepStrictEqual(harness.refreshesWith, ["xoxe-refresh-1", "xoxe-refresh-2"]);
      }),
    );
    // A restart builds a new service over the same stores: the latest refresh token is used.
    yield* TestClock.adjust("1 hour");
    yield* withSlack(harness, (slack) => slack.search(PERSONAL, { query: "launch" }));
    assert.deepStrictEqual(harness.refreshesWith.at(-1), "xoxe-refresh-3");
  });
});

it.effect("a token Slack calls expired is rotated once and the call retried", () => {
  const harness = makeHarness();
  harness.rotateTokens();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* connect(slack);
      harness.expired.add("xoxp-access-0001");
      const found = yield* slack.search(PERSONAL, { query: "launch" });
      assert.strictEqual(found.workspace, "Acme");
      assert.deepStrictEqual(harness.refreshesWith, ["xoxe-refresh-1"]);
      assert.deepStrictEqual(
        harness.calls.filter((call) => call.method === "search.messages").map((call) => call.token),
        ["xoxp-access-0001", "xoxp-access-0002"],
      );
      assert.strictEqual((yield* slack.status).connectionState, "connected");
    }),
  );
});

it.effect.each(["invalid_auth", "token_revoked", "account_inactive"])(
  "asks to sign in again after %s, keeping project access",
  (code) => {
    const harness = makeHarness();
    return withSlack(harness, (slack) =>
      Effect.gen(function* () {
        const before = yield* connect(slack);
        harness.failNextSearch(code);
        assert.include(
          yield* detailOf(slack.search(PERSONAL, { query: "launch" })),
          "sign in again",
        );
        const status = yield* slack.status;
        assert.strictEqual(status.connectionState, "needs-sign-in");
        assert.deepStrictEqual(status.projects, before.projects);
        assert.isNull(status.storage);
        assert.isNull(harness.tokenRecord());
        assert.strictEqual((yield* slack.projectAccess(PERSONAL)).connectionState, "needs_sign_in");
        // Signing in again clears the mark and keeps the switches.
        const again = yield* slack.startSignIn;
        const restored = yield* slack.completeSignIn({
          callbackUrl: callbackFor(issuedState(again)),
        });
        assert.strictEqual(restored.connectionState, "connected");
        assert.deepStrictEqual(restored.projects, before.projects);
      }),
    );
  },
);

it.effect("an expired token without a working refresh asks to sign in again", () =>
  Effect.gen(function* () {
    // No rotation: nothing to refresh with.
    const plain = makeHarness();
    yield* withSlack(plain, (slack) =>
      Effect.gen(function* () {
        yield* connect(slack);
        plain.expired.add("xoxp-access-0001");
        yield* detailOf(slack.search(PERSONAL, { query: "launch" }));
        assert.strictEqual((yield* slack.status).connectionState, "needs-sign-in");
      }),
    );
    // Rotation, but Slack refuses the refresh token.
    const rotating = makeHarness();
    rotating.rotateTokens();
    yield* withSlack(rotating, (slack) =>
      Effect.gen(function* () {
        yield* connect(slack);
        rotating.failRefresh("invalid_refresh_token");
        rotating.expired.add("xoxp-access-0001");
        yield* detailOf(slack.search(PERSONAL, { query: "launch" }));
        const status = yield* slack.status;
        assert.strictEqual(status.connectionState, "needs-sign-in");
        assert.deepStrictEqual(status.projects, [{ projectId: PERSONAL, services: ["read"] }]);
        assert.isNull(rotating.tokenRecord());
      }),
    );
  }),
);

it.effect("runs only in projects the person switched on, and other machines never send", () => {
  const harness = makeHarness();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      assert.strictEqual((yield* slack.projectAccess(CODE)).connectionState, "not_configured");
      yield* connect(slack);
      assert.include(
        yield* detailOf(slack.search(CODE, { query: "launch" })),
        "not turned on for this project",
      );
      assert.include(
        yield* detailOf(
          slack.postMessage(PERSONAL, { channel: "#launch", text: "hi", teamId: "T0001" }),
        ),
        "Sending Slack messages is not turned on",
      );
      assert.strictEqual(
        (yield* slack.projectAccess(CODE)).connectionState,
        "project_access_required",
      );
      yield* slack.setProjectAccess({ projectId: CODE, services: ["send", "read"] });
      assert.deepStrictEqual((yield* slack.projectAccess(CODE)).services, ["read", "send"]);
      // Work from another machine: nothing without a grant, then read only.
      const ungranted = yield* slack.projectAccess(CODE, []);
      assert.strictEqual(ungranted.connectionState, "project_access_required");
      assert.deepStrictEqual(ungranted.services, []);
      assert.deepStrictEqual((yield* slack.projectAccess(CODE, ["slack"])).services, ["read"]);
      assert.include(
        yield* detailOf(
          slack.setProjectAccess({ projectId: ProjectId.make("gone"), services: [] }),
        ),
        "no longer exists",
      );
    }),
  );
});

it.effect("searches and reads with names resolved, oldest first, within the caps", () => {
  const harness = makeHarness();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* connect(slack);
      const found = yield* slack.search(PERSONAL, { query: "  launch  ", count: 500 });
      assert.strictEqual(found.query, "launch");
      // Slack's own count (99) includes direct messages, so only the returned matches count.
      assert.strictEqual(found.total, SLACK_SEARCH_MAX_RESULTS);
      assert.lengthOf(found.matches, SLACK_SEARCH_MAX_RESULTS);
      // Direct messages are left out: Persi has no DM access.
      assert.isFalse(found.matches.some((match) => match.text === "a direct message"));
      assert.strictEqual(found.matches[0]?.author, "Ann");
      assert.deepStrictEqual(found.matches[0]?.channel, { id: "C0000LAUNCH", name: "launch" });

      const read = yield* slack.readChannel(PERSONAL, { channel: "#Launch", limit: 2 });
      assert.deepStrictEqual(read.channel, { id: "C0000LAUNCH", name: "launch" });
      assert.deepStrictEqual(
        read.messages.map((message) => message.text),
        ["second", "third @Anton"],
      );
      assert.isTrue(read.hasMore);
      assert.isFalse(read.historyLimited);
      assert.isNull(read.notice);

      // A free plan hides old messages: the read says so and does not call the channel empty.
      harness.setHistoryLimited(true);
      const limited = yield* slack.readChannel(PERSONAL, { channel: "#Launch" });
      assert.lengthOf(limited.messages, 0);
      assert.isFalse(limited.hasMore);
      assert.isTrue(limited.historyLimited);
      assert.include(limited.notice ?? "", "hiding older messages");
      harness.setHistoryLimited(false);

      const thread = yield* slack.readThread(PERSONAL, {
        channel: "https://acme.slack.com/archives/C0000LAUNCH/p1712345678000100",
      });
      assert.strictEqual(thread.threadTs, "1712345678.000100");
      assert.deepStrictEqual(
        thread.messages.map((message) => message.author),
        ["Ann", "Anton", "Ann"],
      );
      // Names and channels are looked up once per sign-in.
      assert.lengthOf(
        harness.calls.filter((call) => call.method === "users.info"),
        2,
      );
      yield* slack.readChannel(PERSONAL, { channel: "#launch" });
      assert.lengthOf(
        harness.calls.filter((call) => call.method === "conversations.list"),
        2,
      );
      assert.include(
        yield* detailOf(slack.readChannel(PERSONAL, { channel: "#nowhere" })),
        "no channel #nowhere",
      );
      assert.include(
        yield* detailOf(slack.readChannel(PERSONAL, { channel: "not a channel!" })),
        "Name a channel",
      );
    }),
  );
});

it.effect("posts only for a project with send, and only text within the limit", () => {
  const harness = makeHarness();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* connect(slack);
      yield* slack.setProjectAccess({ projectId: PERSONAL, services: ["read", "send"] });
      assert.include(
        yield* detailOf(
          slack.postMessage(PERSONAL, {
            channel: "#launch",
            text: "x".repeat(4001),
            teamId: "T0001",
          }),
        ),
        "at most 4000 characters",
      );
      const posted = yield* slack.postMessage(PERSONAL, {
        channel: "C0000LAUNCH",
        text: "Shipping today",
        teamId: "T0001",
      });
      // A card frozen for another workspace never posts with this one's token.
      assert.include(
        yield* detailOf(
          slack.postMessage(PERSONAL, { channel: "C0000LAUNCH", text: "Hi", teamId: "T0002" }),
        ),
        "workspace on this machine changed",
      );
      assert.strictEqual(posted.ts, "1712345690.000100");
      assert.isNotNull(posted.permalink);
      assert.lengthOf(
        harness.calls.filter((call) => call.method === "chat.postMessage"),
        1,
      );
    }),
  );
});

it.effect("a team rule that turns Slack off refuses sign-in and every read, not disconnect", () => {
  const harness = makeHarness();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* connect(slack);
      harness.setRules(slackOff());
      assert.include(yield* detailOf(slack.startSignIn), "Slack");
      assert.include(
        yield* detailOf(slack.search(PERSONAL, { query: "launch" })),
        "turn off Slack",
      );
      assert.lengthOf(
        harness.calls.filter((call) => call.method === "search.messages"),
        0,
      );
      const after = yield* slack.disconnect;
      assert.strictEqual(after.connectionState, "signed-out");
    }),
  );
});

it.effect("disconnect revokes and keeps the app and switches; remove forgets everything", () => {
  const harness = makeHarness();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* connect(slack);
      const disconnected = yield* slack.disconnect;
      assert.deepStrictEqual(harness.revoked, ["xoxp-access-0001"]);
      assert.strictEqual(disconnected.connectionState, "signed-out");
      assert.strictEqual(disconnected.clientId, CLIENT_ID);
      assert.deepStrictEqual(disconnected.projects, [{ projectId: PERSONAL, services: ["read"] }]);
      assert.isNull(harness.tokenRecord());
      const removed = yield* slack.remove;
      assert.strictEqual(removed.connectionState, "not-configured");
      assert.deepStrictEqual(removed.projects, []);
      assert.isFalse(harness.secrets.has(SlackAccountService.SLACK_STATE_SECRET));
    }),
  );
});

it.effect("signing in to another workspace starts again from personal projects", () => {
  const harness = makeHarness();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* connect(slack);
      yield* slack.setProjectAccess({ projectId: CODE, services: ["read"] });
      harness.signInTo("T0002");
      const started = yield* slack.startSignIn;
      const status = yield* slack.completeSignIn({
        callbackUrl: callbackFor(issuedState(started)),
      });
      assert.strictEqual(status.workspace?.teamId, "T0002");
      assert.deepStrictEqual(status.projects, [{ projectId: PERSONAL, services: ["read"] }]);
      // The first workspace's token is revoked when the new one replaces it.
      assert.deepStrictEqual(harness.revoked, ["xoxp-access-0001"]);
    }),
  );
});

it.effect("a retry after token_expired never uses another workspace's token", () => {
  const harness = makeHarness();
  harness.rotateTokens();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* connect(slack);
      yield* slack.setProjectAccess({ projectId: CODE, services: ["read", "send"] });
      // While the post is with Slack, the person signs in to another workspace.
      const started = yield* slack.startSignIn;
      harness.signInTo("T0002");
      harness.whenExpired(slack.completeSignIn({ callbackUrl: callbackFor(issuedState(started)) }));
      harness.expired.add("xoxp-access-0001");
      const refused = yield* detailOf(
        slack.postMessage(CODE, { channel: "C0000LAUNCH", text: "For Acme", teamId: "T0001" }),
      );
      assert.include(refused, "workspace on this machine changed");
      assert.strictEqual((yield* slack.status).workspace?.teamId, "T0002");
      assert.deepStrictEqual(
        harness.calls
          .filter((call) => call.method === "chat.postMessage")
          .map((call) => call.token),
        ["xoxp-access-0001"],
      );
    }),
  );
});

it.effect("refuses direct and group-direct conversations for reads and posts", () => {
  const harness = makeHarness();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* connect(slack);
      yield* slack.setProjectAccess({ projectId: PERSONAL, services: ["read", "send"] });
      const group = "G0000MPIM1";
      const attempts: ReadonlyArray<Effect.Effect<object, { readonly detail: string }>> = [
        slack.readChannel(PERSONAL, { channel: group }),
        slack.readThread(PERSONAL, {
          channel: `https://acme.slack.com/archives/${group}/p1712345678000100`,
        }),
        slack.resolveChannel(PERSONAL, group, "send"),
        slack.postMessage(PERSONAL, { channel: group, text: "Hi", teamId: "T0001" }),
      ];
      for (const refused of attempts) {
        assert.include(yield* detailOf(refused), "direct messages");
      }
      for (const method of ["conversations.history", "conversations.replies", "chat.postMessage"]) {
        assert.lengthOf(
          harness.calls.filter((call) => call.method === method),
          0,
        );
      }
    }),
  );
});

it.effect("a rotated token whose save failed is not used until it is saved", () => {
  const harness = makeHarness({ keychain: null });
  harness.rotateTokens();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* connect(slack);
      harness.failTokenWrites(true);
      yield* TestClock.adjust("59 minutes");
      assert.include(
        yield* detailOf(slack.search(PERSONAL, { query: "launch" })),
        "could not save",
      );
      // Still unsaved: the next call tries the save again and does not use the token.
      assert.include(
        yield* detailOf(slack.search(PERSONAL, { query: "launch" })),
        "could not save",
      );
      assert.lengthOf(
        harness.calls.filter((call) => call.method === "search.messages"),
        0,
      );
      harness.failTokenWrites(false);
      yield* slack.search(PERSONAL, { query: "launch" });
      assert.deepStrictEqual(harness.refreshesWith, ["xoxe-refresh-1"]);
      assert.include(harness.storedWhenFirstUsed.get("xoxp-access-0002") ?? "", "xoxe-refresh-2");
    }),
  );
});

it.effect("keeps only an https workspace address", () => {
  const harness = makeHarness();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* connect(slack);
      // A saved state from before the check holds a script address.
      const raw = new TextDecoder().decode(
        harness.secrets.get(SlackAccountService.SLACK_STATE_SECRET),
      );
      harness.secrets.set(
        SlackAccountService.SLACK_STATE_SECRET,
        new TextEncoder().encode(raw.replace("https://acme.slack.com/", "javascript:alert(1)")),
      );
    }),
  ).pipe(
    Effect.andThen(
      withSlack(harness, (slack) =>
        Effect.gen(function* () {
          assert.deepStrictEqual((yield* slack.status).workspace?.url, null);
        }),
      ),
    ),
  );
});

it.effect(
  "reports the secret store when a Keychain is there but the token stayed in the file",
  () => {
    const secrets = new Map<string, Uint8Array>();
    return withSlack(makeHarness({ secrets, keychain: null }), (slack) => connect(slack)).pipe(
      Effect.andThen(
        withSlack(makeHarness({ secrets, keychainRefusesWrites: true }), (slack) =>
          Effect.gen(function* () {
            assert.strictEqual((yield* slack.status).storage, "file");
          }),
        ),
      ),
    );
  },
);

it.effect("a sign-in cannot start while remove is still running", () => {
  const harness = makeHarness();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* connect(slack);
      const revoking = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      harness.holdRevoke(
        Deferred.succeed(revoking, undefined).pipe(Effect.andThen(Deferred.await(release))),
      );
      const removing = yield* Effect.forkChild(slack.remove);
      yield* Deferred.await(revoking);
      const starting = yield* Effect.forkChild(Effect.exit(slack.startSignIn));
      for (let turn = 0; turn < 20; turn += 1) yield* Effect.yieldNow;
      assert.notStrictEqual((yield* slack.status).connectionState, "signing-in");
      harness.holdRevoke(null);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(removing);
      // It ran after Remove forgot the Client ID, so it had nothing to sign in with.
      assert.include(JSON.stringify(yield* Fiber.join(starting)), "Client ID");
      assert.strictEqual((yield* slack.status).connectionState, "not-configured");
    }),
  );
});

/** Records each purge as `send:<team>` or `style:<source>:<team or every>`. */
const purgeRecorder = () => {
  const purged: string[] = [];
  const approvals = {
    purgeWorkspace: (teamId: string) => Effect.sync(() => void purged.push(`send:${teamId}`)),
  } as unknown as SlackSendApproval.SlackSendApproval["Service"];
  const writingStyle = {
    purgeSource: (source: string, teamId?: string) =>
      Effect.sync(() => void purged.push(`style:${source}:${teamId ?? "every"}`)),
  } as unknown as Parameters<typeof SlackAccountService.signOutForgettingCopies>[2];
  return { purged, approvals, writingStyle };
};

it.effect("Disconnect and Remove drop the workspace's send copies and writing style", () => {
  const harness = makeHarness();
  const { purged, approvals, writingStyle } = purgeRecorder();
  const signOut = (
    slack: SlackAccountService.SlackAccountService["Service"],
    action: "disconnect" | "remove",
  ) =>
    SlackAccountService.signOutForgettingCopies(
      slack,
      approvals,
      writingStyle,
      slack[action],
      action === "remove" ? "all" : "workspace",
    );
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* connect(slack);
      yield* signOut(slack, "disconnect");
      assert.deepStrictEqual(purged, ["send:T0001", "style:slack:T0001"]);
      // Nothing is signed in any more: Remove has no send copies to drop, but a chat
      // register learned before still goes, since no workspace is left for it.
      yield* signOut(slack, "remove");
      assert.deepStrictEqual(purged.slice(2), ["style:slack:every"]);
      yield* connect(slack);
      yield* signOut(slack, "remove");
      assert.deepStrictEqual(purged.slice(3), ["send:T0001", "style:slack:every"]);
    }),
  );
});

it.effect("a new Client ID drops the send copies and the Slack writing style it signed out", () => {
  const harness = makeHarness();
  const { purged, approvals, writingStyle } = purgeRecorder();
  return withSlack(harness, (slack) =>
    Effect.gen(function* () {
      yield* connect(slack);
      yield* SlackAccountService.configureClientForgettingCopies(slack, approvals, writingStyle, {
        clientId: CLIENT_ID,
      });
      assert.deepStrictEqual(purged, []);
      const next = yield* SlackAccountService.configureClientForgettingCopies(
        slack,
        approvals,
        writingStyle,
        { clientId: "1111111111.2222222222" },
      );
      assert.strictEqual(next.connectionState, "signed-out");
      assert.deepStrictEqual(purged, ["send:T0001", "style:slack:every"]);
    }),
  );
});
