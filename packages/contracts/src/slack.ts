/**
 * Slack (1769): one workspace per machine, signed in with the person's own
 * Slack app. Nothing is registered under Persi: the person creates an app from
 * a prefilled manifest link, pastes its Client ID, and signs in with OAuth v2
 * and PKCE. Only a user token (`xoxp-`) is asked for, never a bot, and no
 * client secret exists anywhere. The token stays in the host's secret store
 * (the macOS Keychain first) and never appears in a status, log line or span.
 *
 * Agents search and read the channels the person can see, in projects the
 * person switched on. A message is posted as the person only after they press
 * Send on a card holding the exact text (`SLACK_SEND_PREFIX` in
 * `cardAnswerProvenance.ts`).
 *
 * @module slack
 */
import { Rpc } from "effect/rpc";
import * as Schema from "effect/Schema";

import { EnvironmentAuthorizationError } from "./auth.ts";
import { ProjectId } from "./baseSchemas.ts";

/**
 * Every user scope a sign-in asks for, with the reason, in the order the
 * authorize URL and the manifest list them. No DM scopes (`im:*`, `mpim:*`)
 * and no bot scopes.
 */
export const SLACK_USER_SCOPES = [
  { scope: "search:read", reason: "Search messages for an agent (search.messages)." },
  {
    scope: "channels:history",
    reason:
      "Read public channels and their threads (conversations.history, conversations.replies).",
  },
  {
    scope: "groups:history",
    reason:
      "Read private channels the person is in, and their threads (conversations.history, conversations.replies).",
  },
  { scope: "channels:read", reason: "Find a public channel by #name (conversations.list)." },
  {
    scope: "groups:read",
    reason: "Find a private channel the person is in by #name (conversations.list).",
  },
  { scope: "users:read", reason: "Show who wrote each message by name (users.info)." },
  {
    scope: "chat:write",
    reason:
      "Post a message as the person, only after they press Send on its card (chat.postMessage).",
  },
] as const;
export type SlackUserScope = (typeof SLACK_USER_SCOPES)[number]["scope"];

/** The scope names alone, in `SLACK_USER_SCOPES` order. */
export const SLACK_USER_SCOPE_NAMES: ReadonlyArray<SlackUserScope> = SLACK_USER_SCOPES.map(
  (entry) => entry.scope,
);

/** A Slack app's Client ID, such as `1234567890.9876543210`. It is not a secret. */
export const SLACK_CLIENT_ID_PATTERN = /^\d+\.\d+$/u;

/** A user token: `xoxp-...`, or `xoxe.xoxp-...` when the app rotates tokens. */
export const SLACK_USER_TOKEN_PATTERN = /^(?:xoxe\.)?xoxp-[A-Za-z0-9-]{8,512}$/u;

/** A refresh token, issued only when the app rotates tokens. */
export const SLACK_REFRESH_TOKEN_PATTERN = /^xoxe-[A-Za-z0-9-]{8,512}$/u;

/** Anything shaped like a Slack token inside free text, for scrubbing error text. */
const SLACK_TOKEN_IN_TEXT = /\bxox[a-z](?:\.xox[a-z])?-[A-Za-z0-9-]+/gu;

/** Replaces anything shaped like a Slack token in `text`, so an error can be shown or logged. */
export const scrubSlackTokens = (text: string): string =>
  text.replace(SLACK_TOKEN_IN_TEXT, "[redacted]");

/** The loopback callback path; the redirect is `http://localhost:<port>` plus this path. */
export const SLACK_OAUTH_CALLBACK_PATH = "/api/slack/oauth/callback";

/** Most search hits one call returns. */
export const SLACK_SEARCH_MAX_RESULTS = 20;
/** Most messages one channel or thread read returns. */
export const SLACK_READ_MAX_MESSAGES = 100;
/** Longest message text, read or sent, in characters. */
export const SLACK_MESSAGE_MAX_CHARS = 4_000;

/**
 * - `not-configured`: no Client ID saved yet.
 * - `signed-out`: a Client ID is saved and no token is.
 * - `signing-in`: a sign-in started and has not finished.
 * - `connected`: a token is saved and was accepted the last time it was used.
 * - `needs-sign-in`: Slack refused the saved token ("Sign in again"); project access is kept.
 */
export const SlackConnectionState = Schema.Literals([
  "not-configured",
  "signed-out",
  "signing-in",
  "connected",
  "needs-sign-in",
]);
export type SlackConnectionState = typeof SlackConnectionState.Type;

/** Where the token is kept. */
export const SlackTokenStorage = Schema.Literals(["keychain", "file"]);
export type SlackTokenStorage = typeof SlackTokenStorage.Type;

/** What a project's agents may do with Slack: `read` searches and reads, `send` proposes messages. */
export const SlackProjectService = Schema.Literals(["read", "send"]);
export type SlackProjectService = typeof SlackProjectService.Type;

export const SLACK_PROJECT_SERVICES: ReadonlyArray<SlackProjectService> = ["read", "send"];

export const SlackProjectAccess = Schema.Struct({
  projectId: ProjectId,
  /** Empty turns Slack off for the project. */
  services: Schema.Array(SlackProjectService),
});
export type SlackProjectAccess = typeof SlackProjectAccess.Type;

export const SlackWorkspace = Schema.Struct({
  teamId: Schema.String,
  name: Schema.String,
  /** The workspace address, such as `https://acme.slack.com/`. */
  url: Schema.NullOr(Schema.String),
});
export type SlackWorkspace = typeof SlackWorkspace.Type;

export const SlackSignedInUser = Schema.Struct({
  id: Schema.String,
  name: Schema.NullOr(Schema.String),
});
export type SlackSignedInUser = typeof SlackSignedInUser.Type;

/** What the Slack tab shows. It never carries a token, a code or a verifier. */
export const SlackStatus = Schema.Struct({
  connectionState: SlackConnectionState,
  /** The saved Client ID; it is not a secret and helps the person recognise their app. */
  clientId: Schema.NullOr(Schema.String),
  workspace: Schema.NullOr(SlackWorkspace),
  user: Schema.NullOr(SlackSignedInUser),
  /** Scopes Slack granted at sign-in. */
  grantedScopes: Schema.Array(Schema.String),
  /** Scopes from `SLACK_USER_SCOPES` that Slack did not grant. */
  missingScopes: Schema.Array(Schema.String),
  /** A sign-in in progress: open `authorizationUrl` in a browser. */
  signIn: Schema.NullOr(
    Schema.Struct({
      authorizationUrl: Schema.String,
      expiresAt: Schema.String,
    }),
  ),
  /** Creates the person's Slack app with the redirect and scopes filled in. */
  manifestUrl: Schema.String,
  /** The redirect URL the app must list: `http://localhost:<port>` plus `SLACK_OAUTH_CALLBACK_PATH`. */
  redirectUrl: Schema.String,
  /** What each project's agents may do. */
  projects: Schema.Array(SlackProjectAccess),
  /** The last failure talking to Slack, without request contents. */
  lastError: Schema.NullOr(Schema.String),
  /** Where the token is kept; null with no token. */
  storage: Schema.NullOr(SlackTokenStorage),
});
export type SlackStatus = typeof SlackStatus.Type;

export const SlackStatusInput = Schema.Struct({});
export type SlackStatusInput = typeof SlackStatusInput.Type;

export const SlackConfigureClientInput = Schema.Struct({
  clientId: Schema.String.check(Schema.isMaxLength(64), Schema.isPattern(SLACK_CLIENT_ID_PATTERN)),
});
export type SlackConfigureClientInput = typeof SlackConfigureClientInput.Type;

export const SlackStartSignInInput = Schema.Struct({});
export type SlackStartSignInInput = typeof SlackStartSignInInput.Type;

export const SlackCompleteSignInInput = Schema.Struct({
  /** The address Slack redirected to, pasted when the browser could not reach this host. */
  callbackUrl: Schema.String.check(Schema.isMaxLength(4096)),
});
export type SlackCompleteSignInInput = typeof SlackCompleteSignInInput.Type;

export const SlackSetProjectAccessInput = SlackProjectAccess;
export type SlackSetProjectAccessInput = typeof SlackSetProjectAccessInput.Type;

/** Forgets the token and keeps the Client ID and project access for the next sign-in. */
export const SlackDisconnectInput = Schema.Struct({});
export type SlackDisconnectInput = typeof SlackDisconnectInput.Type;

/** Forgets the token, the Client ID and every project's access. */
export const SlackRemoveInput = Schema.Struct({});
export type SlackRemoveInput = typeof SlackRemoveInput.Type;

export class SlackError extends Schema.TaggedError<SlackError>()("SlackError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export const SLACK_RPC_METHODS = {
  slackStatus: "slack.status",
  slackConfigureClient: "slack.configureClient",
  slackStartSignIn: "slack.startSignIn",
  slackCompleteSignIn: "slack.completeSignIn",
  slackSetProjectAccess: "slack.setProjectAccess",
  slackDisconnect: "slack.disconnect",
  slackRemove: "slack.remove",
} as const;

const SlackRpcError = Schema.Union([SlackError, EnvironmentAuthorizationError]);

export const slackRpcs = [
  Rpc.make(SLACK_RPC_METHODS.slackStatus, {
    payload: SlackStatusInput,
    success: SlackStatus,
    error: SlackRpcError,
  }),
  Rpc.make(SLACK_RPC_METHODS.slackConfigureClient, {
    payload: SlackConfigureClientInput,
    success: SlackStatus,
    error: SlackRpcError,
  }),
  Rpc.make(SLACK_RPC_METHODS.slackStartSignIn, {
    payload: SlackStartSignInInput,
    success: SlackStatus,
    error: SlackRpcError,
  }),
  Rpc.make(SLACK_RPC_METHODS.slackCompleteSignIn, {
    payload: SlackCompleteSignInInput,
    success: SlackStatus,
    error: SlackRpcError,
  }),
  Rpc.make(SLACK_RPC_METHODS.slackSetProjectAccess, {
    payload: SlackSetProjectAccessInput,
    success: SlackStatus,
    error: SlackRpcError,
  }),
  Rpc.make(SLACK_RPC_METHODS.slackDisconnect, {
    payload: SlackDisconnectInput,
    success: SlackStatus,
    error: SlackRpcError,
  }),
  Rpc.make(SLACK_RPC_METHODS.slackRemove, {
    payload: SlackRemoveInput,
    success: SlackStatus,
    error: SlackRpcError,
  }),
] as const;
