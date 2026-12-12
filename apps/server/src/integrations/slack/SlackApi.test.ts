import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as SlackApi from "./SlackApi.ts";

interface Seen {
  readonly url: string;
  readonly authorization: string | undefined;
  readonly form: Record<string, string>;
}

/** Slack below the port: answers by method, records what was sent, opens no socket. */
const fakeSlack = (
  answer: (
    method: string,
    form: Record<string, string>,
  ) => {
    readonly status?: number;
    readonly headers?: Record<string, string>;
    readonly body: unknown;
  },
) => {
  const seen: Seen[] = [];
  const layer = SlackApi.layer.pipe(
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request) =>
          Effect.sync(() => {
            const raw =
              request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
            const form = Object.fromEntries(new URLSearchParams(raw));
            seen.push({ url: request.url, authorization: request.headers.authorization, form });
            const method = request.url.slice(request.url.lastIndexOf("/") + 1);
            const reply = answer(method, form);
            return HttpClientResponse.fromWeb(
              request,
              new Response(JSON.stringify(reply.body), {
                status: reply.status ?? 200,
                headers: { "content-type": "application/json", ...reply.headers },
              }),
            );
          }),
        ),
      ),
    ),
  );
  return { seen, layer };
};

const withApi = <A, E>(
  fake: ReturnType<typeof fakeSlack>,
  body: (api: SlackApi.SlackApi["Service"]) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    return yield* body(yield* SlackApi.SlackApi);
  }).pipe(Effect.provide(fake.layer));

const USER_TOKEN = "xoxp-1111-2222-3333-abcdef";

it.effect("exchanges the code with the PKCE verifier and no client secret", () => {
  const fake = fakeSlack(() => ({
    body: {
      ok: true,
      app_id: "A1",
      authed_user: {
        id: "U1",
        scope: "search:read,channels:history",
        access_token: USER_TOKEN,
        token_type: "user",
      },
      team: { id: "T1", name: "Acme" },
    },
  }));
  return withApi(fake, (api) =>
    Effect.gen(function* () {
      const tokens = yield* api.oauthAccess({
        clientId: "123.456",
        code: "code-1",
        codeVerifier: "verifier-1",
        redirectUri: "http://localhost:8319/api/slack/oauth/callback",
      });
      assert.strictEqual(fake.seen[0]?.url, "https://slack.com/api/oauth.v2.access");
      assert.isUndefined(fake.seen[0]?.authorization);
      assert.deepStrictEqual(fake.seen[0]?.form, {
        client_id: "123.456",
        code: "code-1",
        code_verifier: "verifier-1",
        redirect_uri: "http://localhost:8319/api/slack/oauth/callback",
      });
      assert.strictEqual(tokens.teamId, "T1");
      assert.strictEqual(tokens.teamName, "Acme");
      assert.strictEqual(tokens.userId, "U1");
      assert.strictEqual(Redacted.value(tokens.accessToken), USER_TOKEN);
      assert.isNull(tokens.refreshToken);
      // The token never prints.
      assert.notInclude(JSON.stringify(tokens), USER_TOKEN);
    }),
  );
});

it.effect("refreshes with the client id and the refresh token only, even without a team", () => {
  const fake = fakeSlack(() => ({
    body: {
      ok: true,
      access_token: "xoxe.xoxp-1-rotated",
      refresh_token: "xoxe-1-next",
      expires_in: 43200,
      token_type: "user",
      scope: "search:read",
      user_id: "U1",
    },
  }));
  return withApi(fake, (api) =>
    Effect.gen(function* () {
      const tokens = yield* api.refresh({
        clientId: "123.456",
        refreshToken: Redacted.make("xoxe-1-old"),
      });
      assert.deepStrictEqual(fake.seen[0]?.form, {
        client_id: "123.456",
        grant_type: "refresh_token",
        refresh_token: "xoxe-1-old",
      });
      assert.isUndefined(fake.seen[0]?.authorization);
      assert.isNull(tokens.teamId);
      assert.strictEqual(Redacted.value(tokens.accessToken), "xoxe.xoxp-1-rotated");
      assert.strictEqual(
        tokens.refreshToken === null ? null : Redacted.value(tokens.refreshToken),
        "xoxe-1-next",
      );
      assert.strictEqual(tokens.expiresInSeconds, 43200);
    }),
  );
});

it.effect("a sign-in that returns only a bot token is refused", () => {
  const fake = fakeSlack(() => ({
    body: { ok: true, access_token: "xoxb-bot", team: { id: "T1" }, authed_user: { id: "U1" } },
  }));
  return withApi(fake, (api) =>
    Effect.gen(function* () {
      const error = yield* api
        .oauthAccess({ clientId: "1.2", code: "c", codeVerifier: "v", redirectUri: "r" })
        .pipe(Effect.flip);
      assert.strictEqual(error.code, "no_user_token");
    }),
  );
});

it.effect(
  "sends the token as a Bearer header and keeps it, the query and the body out of errors",
  () => {
    const fake = fakeSlack((method) =>
      method === "search.messages"
        ? { body: { ok: false, error: "invalid_auth" } }
        : { body: { ok: true } },
    );
    return withApi(fake, (api) =>
      Effect.gen(function* () {
        const error = yield* api
          .searchMessages({ token: Redacted.make(USER_TOKEN), query: "secret plans", count: 5 })
          .pipe(Effect.flip);
        assert.strictEqual(fake.seen[0]?.authorization, `Bearer ${USER_TOKEN}`);
        assert.strictEqual(fake.seen[0]?.form.query, "secret plans");
        assert.strictEqual(error.method, "search.messages");
        assert.strictEqual(error.code, "invalid_auth");
        const printed = `${error.message} ${JSON.stringify(error)}`;
        assert.notInclude(printed, USER_TOKEN);
        assert.notInclude(printed, "secret plans");
      }),
    );
  },
);

it.effect("maps a 429 to a rate limit with Slack's wait", () => {
  const fake = fakeSlack(() => ({
    status: 429,
    headers: { "retry-after": "30" },
    body: { ok: false, error: "ratelimited" },
  }));
  return withApi(fake, (api) =>
    Effect.gen(function* () {
      const error = yield* api
        .conversationsHistory({ token: Redacted.make(USER_TOKEN), channel: "C0123ABCD", limit: 10 })
        .pipe(Effect.flip);
      assert.strictEqual(error.code, "ratelimited");
      assert.strictEqual(error.retryAfterSeconds, 30);
      assert.include(error.message, "try again in 30 s");
    }),
  );
});

it.effect("reports a history the workspace's plan cut short, and only for a true flag", () => {
  let body: Record<string, unknown> = { ok: true, messages: [], has_more: false, is_limited: true };
  const fake = fakeSlack(() => ({ body }));
  return withApi(fake, (api) =>
    Effect.gen(function* () {
      const read = api.conversationsHistory({
        token: Redacted.make(USER_TOKEN),
        channel: "C0123ABCD",
        limit: 10,
      });
      assert.deepStrictEqual(yield* read, { messages: [], hasMore: false, historyLimited: true });
      body = { ok: true, messages: [], is_limited: "yes" };
      assert.isFalse((yield* read).historyLimited);
      body = { ok: true, messages: [] };
      assert.isFalse((yield* read).historyLimited);
    }),
  );
});

it.effect("an empty Retry-After is no wait at all, not zero seconds", () => {
  const fake = fakeSlack(() => ({
    status: 429,
    headers: { "retry-after": "" },
    body: { ok: false, error: "ratelimited" },
  }));
  return withApi(fake, (api) =>
    Effect.gen(function* () {
      const error = yield* api
        .conversationsHistory({ token: Redacted.make(USER_TOKEN), channel: "C0123ABCD", limit: 10 })
        .pipe(Effect.flip);
      assert.strictEqual(error.code, "ratelimited");
      assert.isUndefined(error.retryAfterSeconds);
    }),
  );
});

it.effect("drops anything but a short code from Slack's error", () => {
  const fake = fakeSlack(() => ({ body: { ok: false, error: `bad <script> ${USER_TOKEN}` } }));
  return withApi(fake, (api) =>
    Effect.gen(function* () {
      const error = yield* api.authTest(Redacted.make(USER_TOKEN)).pipe(Effect.flip);
      assert.isUndefined(error.code);
      assert.notInclude(`${error.message} ${JSON.stringify(error)}`, "xoxp");
    }),
  );
});

it.effect("reads search matches with their channel, and a user's display name", () => {
  const fake = fakeSlack((method) => {
    if (method === "search.messages") {
      return {
        body: {
          ok: true,
          messages: {
            total: 42,
            matches: [
              {
                ts: "1712345678.000100",
                user: "U2",
                text: "launch on Friday",
                permalink: "https://acme.slack.com/archives/C0123ABCD/p1712345678000100",
                channel: { id: "C0123ABCD", name: "launch", is_private: false },
              },
            ],
          },
        },
      };
    }
    return {
      body: {
        ok: true,
        user: { id: "U2", name: "ann", real_name: "Ann Lee", profile: { display_name: "" } },
      },
    };
  });
  return withApi(fake, (api) =>
    Effect.gen(function* () {
      const token = Redacted.make(USER_TOKEN);
      const found = yield* api.searchMessages({ token, query: "launch", count: 20 });
      assert.strictEqual(found.total, 42);
      assert.deepStrictEqual(found.matches[0]?.channel, {
        id: "C0123ABCD",
        name: "launch",
        isPrivate: false,
        isDirect: false,
      });
      assert.deepStrictEqual(fake.seen[0]?.form, {
        query: "launch",
        count: "20",
        sort: "timestamp",
        sort_dir: "desc",
        highlight: "false",
      });
      const user = yield* api.usersInfo({ token, user: "U2" });
      assert.deepStrictEqual(user, { id: "U2", name: "Ann Lee" });
    }),
  );
});

it.effect("posts the text as given, in the thread when one is named", () => {
  const fake = fakeSlack(() => ({ body: { ok: true, channel: "C0123ABCD", ts: "1.2" } }));
  return withApi(fake, (api) =>
    Effect.gen(function* () {
      const posted = yield* api.chatPostMessage({
        token: Redacted.make(USER_TOKEN),
        channel: "C0123ABCD",
        text: "Shipping today",
        threadTs: "1712345678.000100",
      });
      assert.deepStrictEqual(posted, { channel: "C0123ABCD", ts: "1.2" });
      assert.deepStrictEqual(fake.seen[0]?.form, {
        channel: "C0123ABCD",
        text: "Shipping today",
        thread_ts: "1712345678.000100",
      });
    }),
  );
});
