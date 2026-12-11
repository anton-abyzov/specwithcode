import { SLACK_MESSAGE_MAX_CHARS, SLACK_USER_SCOPE_NAMES } from "@specweave-studio/contracts";
import { assert, it } from "@effect/vitest";

import {
  buildSlackAuthorizationUrl,
  encodeSlackAccountState,
  EMPTY_SLACK_ACCOUNT_STATE,
  missingSlackScopes,
  parseSlackCallback,
  parseSlackChannelReference,
  readSlackAccountState,
  shapeSlackMessage,
  slackAppManifest,
  slackEndpoints,
  slackManifestUrl,
  slackPersonalProjectAccess,
  slackRedirectUrl,
  slackScopeList,
  slackWorkspaceUrl,
  withSlackProjectAccess,
} from "./slackAccountLogic.ts";

it("asks for a user token only, with PKCE, at Slack or the test override", () => {
  const url = new URL(
    buildSlackAuthorizationUrl({
      authorizeUrl: slackEndpoints({}).authorize,
      clientId: "123.456",
      redirectUri: slackRedirectUrl(8319),
      state: "state-1",
      codeChallenge: "challenge-1",
    }),
  );
  assert.strictEqual(url.origin + url.pathname, "https://slack.com/oauth/v2/authorize");
  assert.strictEqual(url.searchParams.get("scope"), "");
  assert.strictEqual(url.searchParams.get("user_scope"), SLACK_USER_SCOPE_NAMES.join(","));
  assert.strictEqual(url.searchParams.get("code_challenge_method"), "S256");
  assert.strictEqual(url.searchParams.get("code_challenge"), "challenge-1");
  assert.strictEqual(
    url.searchParams.get("redirect_uri"),
    "http://localhost:8319/api/slack/oauth/callback",
  );
  assert.isNull(url.searchParams.get("client_secret"));
  assert.deepStrictEqual(
    slackEndpoints({ apiUrl: "http://127.0.0.1:9/api/", authorizeUrl: "http://127.0.0.1:9/a" }),
    { api: "http://127.0.0.1:9/api", authorize: "http://127.0.0.1:9/a" },
  );
});

it("prefills the person's app manifest with the redirect, the 7 user scopes and PKCE", () => {
  const redirect = slackRedirectUrl(4000);
  const link = new URL(slackManifestUrl(redirect));
  assert.strictEqual(link.searchParams.get("new_app"), "1");
  const manifest = JSON.parse(link.searchParams.get("manifest_json") ?? "{}");
  assert.deepStrictEqual(manifest, slackAppManifest(redirect));
  assert.strictEqual(manifest.display_information.name, "Persi");
  assert.deepStrictEqual(manifest.oauth_config.redirect_urls, [redirect]);
  assert.deepStrictEqual(manifest.oauth_config.scopes.user, [...SLACK_USER_SCOPE_NAMES]);
  assert.isUndefined(manifest.oauth_config.scopes.bot);
  assert.isTrue(manifest.oauth_config.pkce_enabled);
  assert.isFalse(manifest.settings.token_rotation_enabled);
});

it("reads the callback from a whole address or its query, and reports refusals", () => {
  assert.deepStrictEqual(
    parseSlackCallback("http://localhost:8319/api/slack/oauth/callback?code=c1&state=s1"),
    { type: "code", code: "c1", state: "s1" },
  );
  assert.deepStrictEqual(parseSlackCallback("?code=c1&state=s1"), {
    type: "code",
    code: "c1",
    state: "s1",
  });
  assert.deepStrictEqual(parseSlackCallback("?error=access_denied&state=s1"), {
    type: "error",
    error: "access_denied",
    state: "s1",
  });
  assert.deepStrictEqual(parseSlackCallback("?code=c1"), { type: "invalid" });
  assert.deepStrictEqual(parseSlackCallback("http://[bad"), { type: "invalid" });
});

it("lists granted scopes and the ones Slack left out", () => {
  const granted = slackScopeList("search:read,users:read channels:history");
  assert.deepStrictEqual(granted, ["channels:history", "search:read", "users:read"]);
  assert.deepStrictEqual(missingSlackScopes(granted), [
    "groups:history",
    "channels:read",
    "groups:read",
    "chat:write",
  ]);
  assert.deepStrictEqual(missingSlackScopes(SLACK_USER_SCOPE_NAMES), []);
});

it("names a channel by #name, id or message link, and refuses anything else", () => {
  assert.deepStrictEqual(parseSlackChannelReference("#General"), { type: "name", name: "general" });
  assert.deepStrictEqual(parseSlackChannelReference("C0123ABCD"), { type: "id", id: "C0123ABCD" });
  assert.deepStrictEqual(
    parseSlackChannelReference(
      "https://acme.slack.com/archives/C0123ABCD/p1712345678123456?thread_ts=1712345600.000100&cid=C0123ABCD",
    ),
    {
      type: "permalink",
      id: "C0123ABCD",
      ts: "1712345678.123456",
      threadTs: "1712345600.000100",
    },
  );
  assert.deepStrictEqual(parseSlackChannelReference("https://acme.slack.com/archives/G0123ABCD"), {
    type: "id",
    id: "G0123ABCD",
  });
  assert.deepStrictEqual(
    parseSlackChannelReference("https://evil.example/archives/C0123ABCD/p1712345678123456"),
    { type: "invalid" },
  );
  assert.deepStrictEqual(parseSlackChannelReference("# spaces here"), { type: "invalid" });
});

it("shapes a message with author names, readable mentions and the length cap", () => {
  const names = new Map<string, string | null>([["U1", "Ann"]]);
  const view = shapeSlackMessage(
    {
      ts: "1712345678.123456",
      user: "U1",
      text: "Hi <@U1> and <@U2|bob>, see <#C0123ABCD|launch> <!here>",
      thread_ts: "1712345678.123456",
      reply_count: 2,
    },
    names,
  );
  assert.strictEqual(view.author, "Ann");
  assert.strictEqual(view.text, "Hi @Ann and @bob, see #launch @here");
  assert.strictEqual(view.time, "2024-04-05T19:34:38.123Z");
  assert.strictEqual(view.replyCount, 2);
  assert.strictEqual(view.threadTs, "1712345678.123456");

  const long = shapeSlackMessage(
    { ts: "1.1", text: "x".repeat(SLACK_MESSAGE_MAX_CHARS + 10), bot_id: "B1" },
    names,
  );
  assert.isTrue(long.truncated);
  assert.strictEqual(long.text.length, SLACK_MESSAGE_MAX_CHARS + 1);
  assert.strictEqual(long.author, "an app");
});

it("keeps project access per workspace and starts a new one with personal projects", () => {
  const personal = slackPersonalProjectAccess(
    [
      { projectId: "p-personal", deletedAt: null, workspaceSettings: { kind: "personal" } },
      {
        projectId: "p-archived",
        deletedAt: null,
        workspaceSettings: { kind: "personal", archived: true },
      },
      { projectId: "p-code", deletedAt: null, workspaceSettings: { kind: "code" } },
      { projectId: "p-gone", deletedAt: "2026-12-01", workspaceSettings: { kind: "personal" } },
    ],
    "T1",
  );
  assert.deepStrictEqual(personal, [{ projectId: "p-personal", teamId: "T1", services: ["read"] }]);

  const state = withSlackProjectAccess(
    { ...EMPTY_SLACK_ACCOUNT_STATE, projects: personal },
    "p-code",
    "T1",
    ["send", "read", "read"],
  );
  assert.deepStrictEqual(state.projects.at(-1), {
    projectId: "p-code",
    teamId: "T1",
    services: ["read", "send"],
  });
  assert.lengthOf(withSlackProjectAccess(state, "p-code", "T1", []).projects, 1);
});

it("reads saved state back and treats anything unreadable as nothing saved", () => {
  const state = {
    ...EMPTY_SLACK_ACCOUNT_STATE,
    clientId: "123.456",
    workspaces: [
      {
        teamId: "T1",
        name: "Acme",
        url: null,
        userId: "U1",
        userName: "ann",
        grantedScopes: ["search:read"],
        needsSignIn: false,
      },
    ],
  };
  assert.deepStrictEqual(readSlackAccountState(encodeSlackAccountState(state)), state);
  assert.deepStrictEqual(readSlackAccountState("{nope"), EMPTY_SLACK_ACCOUNT_STATE);
  assert.deepStrictEqual(readSlackAccountState(null), EMPTY_SLACK_ACCOUNT_STATE);
});

it("keeps a workspace address only when it is https", () => {
  assert.strictEqual(slackWorkspaceUrl("https://acme.slack.com/"), "https://acme.slack.com/");
  for (const unsafe of [
    "javascript:alert(1)",
    "http://acme.slack.com/",
    "data:text/html,x",
    "acme",
  ]) {
    assert.isNull(slackWorkspaceUrl(unsafe));
  }
  assert.isNull(slackWorkspaceUrl(null));
});
