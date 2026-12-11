/**
 * The pure parts of the Slack integration: the authorize URL with PKCE, the
 * person's app manifest link, the callback, the saved state, project access,
 * channel references and the shape of a message an agent reads.
 *
 * @module slackAccountLogic
 */
import {
  SLACK_MESSAGE_MAX_CHARS,
  SLACK_OAUTH_CALLBACK_PATH,
  SLACK_USER_SCOPE_NAMES,
  SlackProjectService,
  type SlackProjectService as SlackProjectServiceType,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

export const SLACK_SIGN_IN_TTL_MS = 15 * 60_000;

/**
 * The host of the redirect URL. Slack documents `http://localhost` with a port
 * as a desktop redirect when PKCE is on, and says nothing about `127.0.0.1`.
 * The server binds 127.0.0.1 by default, which browsers reach for `localhost`.
 */
export const SLACK_REDIRECT_HOST = "localhost";

export const slackRedirectUrl = (port: number) =>
  `http://${SLACK_REDIRECT_HOST}:${port}${SLACK_OAUTH_CALLBACK_PATH}`;

export interface SlackEndpoints {
  /** The browser page that asks the person to allow the app. */
  readonly authorize: string;
  /** The Web API base; a method is `${api}/${method}`. */
  readonly api: string;
}

/**
 * Slack's hosts, or test servers: `STUDIO_SLACK_API_URL` for the Web API and
 * `STUDIO_SLACK_AUTHORIZE_URL` for the authorize page.
 */
export function slackEndpoints(overrides: {
  readonly apiUrl?: string | undefined;
  readonly authorizeUrl?: string | undefined;
}): SlackEndpoints {
  const trimmed = (value: string | undefined) => {
    const next = value?.trim().replace(/\/+$/u, "");
    return next === undefined || next === "" ? null : next;
  };
  return {
    authorize: trimmed(overrides.authorizeUrl) ?? "https://slack.com/oauth/v2/authorize",
    api: trimmed(overrides.apiUrl) ?? "https://slack.com/api",
  };
}

export const base64Url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

/** A user-token sign-in: no bot scopes (`scope` empty), the user scopes, PKCE S256. */
export function buildSlackAuthorizationUrl(input: {
  readonly authorizeUrl: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly codeChallenge: string;
}): string {
  const url = new URL(input.authorizeUrl);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("scope", "");
  url.searchParams.set("user_scope", SLACK_USER_SCOPE_NAMES.join(","));
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

/** The manifest of the person's own Slack app: user scopes only, PKCE on, no rotation. */
export const slackAppManifest = (redirectUrl: string) => ({
  display_information: { name: "Persi" },
  oauth_config: {
    redirect_urls: [redirectUrl],
    scopes: { user: [...SLACK_USER_SCOPE_NAMES] },
    pkce_enabled: true,
  },
  settings: { token_rotation_enabled: false },
});

/** Opens Slack's "create an app" page with the manifest filled in. */
export const slackManifestUrl = (redirectUrl: string) =>
  `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(
    JSON.stringify(slackAppManifest(redirectUrl)),
  )}`;

export type SlackCallbackParams =
  | { readonly type: "code"; readonly code: string; readonly state: string }
  | { readonly type: "error"; readonly error: string; readonly state: string | null }
  | { readonly type: "invalid" };

/** Reads `?code=&state=` (or `?error=`) from the redirect address or just its query. */
export function parseSlackCallback(value: string): SlackCallbackParams {
  let params: URLSearchParams;
  try {
    const trimmed = value.trim();
    params = /^https?:\/\//iu.test(trimmed)
      ? new URL(trimmed).searchParams
      : new URLSearchParams(trimmed.replace(/^[^?]*\?/u, ""));
  } catch {
    return { type: "invalid" };
  }
  const state = params.get("state");
  const error = params.get("error");
  if (error)
    return { type: "error", error: error.replace(/[^a-z0-9_]/giu, "").slice(0, 100), state };
  const code = params.get("code");
  if (!code || !state) return { type: "invalid" };
  return { type: "code", code, state };
}

/** Human wording for an OAuth error code from the redirect. */
export function describeSlackCallbackError(error: string): string {
  if (error === "access_denied") return "Slack sign-in was cancelled.";
  if (error === "invalid_team_for_non_distributed_app") {
    return "This Slack app belongs to another workspace. Create the app in the workspace you sign in to.";
  }
  return `Slack sign-in failed: ${error || "unknown error"}.`;
}

/** Slack's scope list (`a,b` or `a b`) as names. */
export const slackScopeList = (scope: string | undefined | null): string[] =>
  [...new Set((scope ?? "").split(/[\s,]+/u).filter((entry) => entry !== ""))].sort();

/** Scopes Persi asks for that the sign-in did not grant, in `SLACK_USER_SCOPES` order. */
/** The workspace address when it is an https link, else null: the tab renders it as a link. */
export function slackWorkspaceUrl(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

export const missingSlackScopes = (granted: ReadonlyArray<string>): string[] =>
  SLACK_USER_SCOPE_NAMES.filter((scope) => !granted.includes(scope));

// --- Saved state ----------------------------------------------------------

const ServiceList = Schema.Array(SlackProjectService);

export const SlackStoredWorkspace = Schema.Struct({
  teamId: Schema.String,
  name: Schema.String,
  url: Schema.NullOr(Schema.String),
  userId: Schema.String,
  userName: Schema.NullOr(Schema.String),
  grantedScopes: Schema.Array(Schema.String),
  /** Slack refused the token; the person signs in again and keeps project access. */
  needsSignIn: Schema.Boolean,
});
export type SlackStoredWorkspace = typeof SlackStoredWorkspace.Type;

/**
 * Non-secret Slack settings, in the server's secret store. One workspace per
 * machine for now; the list leaves room for more. Project access names its
 * workspace, so signing in to another one starts from personal projects again.
 */
export const SlackAccountState = Schema.Struct({
  version: Schema.Literal(1),
  clientId: Schema.NullOr(Schema.String),
  workspaces: Schema.Array(SlackStoredWorkspace),
  projects: Schema.Array(
    Schema.Struct({ projectId: Schema.String, teamId: Schema.String, services: ServiceList }),
  ),
});
export type SlackAccountState = typeof SlackAccountState.Type;

export const EMPTY_SLACK_ACCOUNT_STATE: SlackAccountState = {
  version: 1,
  clientId: null,
  workspaces: [],
  projects: [],
};

const decodeState = Schema.decodeUnknownExit(Schema.fromJsonString(SlackAccountState));
export const encodeSlackAccountState = Schema.encodeSync(Schema.fromJsonString(SlackAccountState));

/** The saved state, or the empty one when nothing (or nothing readable) is saved. */
export function readSlackAccountState(json: string | null): SlackAccountState {
  if (json === null) return EMPTY_SLACK_ACCOUNT_STATE;
  const decoded = decodeState(json);
  return Exit.isSuccess(decoded) ? decoded.value : EMPTY_SLACK_ACCOUNT_STATE;
}

/** The token record kept in the Keychain (or the secret store): never in state or status. */
export const SlackStoredToken = Schema.Struct({
  teamId: Schema.String,
  accessToken: Schema.String,
  /** Present only when the app rotates tokens. */
  refreshToken: Schema.NullOr(Schema.String),
  /** Epoch milliseconds the access token stops working; null when it does not expire. */
  expiresAt: Schema.NullOr(Schema.Number),
});
export type SlackStoredToken = typeof SlackStoredToken.Type;
const decodeToken = Schema.decodeUnknownExit(Schema.fromJsonString(SlackStoredToken));
export const encodeSlackStoredToken = Schema.encodeSync(Schema.fromJsonString(SlackStoredToken));

export function readSlackStoredToken(json: string | null): SlackStoredToken | null {
  if (json === null) return null;
  const decoded = decodeToken(json);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export const orderedSlackServices = (
  services: ReadonlyArray<SlackProjectServiceType>,
): SlackProjectServiceType[] => (["read", "send"] as const).filter((s) => services.includes(s));

/** The services a project has with this workspace. */
export function projectSlackServices(
  state: SlackAccountState,
  projectId: string,
  teamId: string,
): SlackProjectServiceType[] {
  return orderedSlackServices(
    state.projects.find((entry) => entry.projectId === projectId && entry.teamId === teamId)
      ?.services ?? [],
  );
}

/** The state with one project's switches replaced; an empty list removes the entry. */
export function withSlackProjectAccess(
  state: SlackAccountState,
  projectId: string,
  teamId: string,
  services: ReadonlyArray<SlackProjectServiceType>,
): SlackAccountState {
  const ordered = orderedSlackServices(services);
  const rest = state.projects.filter(
    (entry) => !(entry.projectId === projectId && entry.teamId === teamId),
  );
  return {
    ...state,
    projects: ordered.length === 0 ? rest : [...rest, { projectId, teamId, services: ordered }],
  };
}

/** A newly connected workspace is readable from each live personal project, nothing else. */
export function slackPersonalProjectAccess(
  projects: ReadonlyArray<{
    readonly projectId: string;
    readonly deletedAt: string | null;
    readonly workspaceSettings?:
      | { readonly kind?: string | undefined; readonly archived?: boolean | undefined }
      | null
      | undefined;
  }>,
  teamId: string,
): SlackAccountState["projects"] {
  return projects
    .filter(
      (project) =>
        project.deletedAt === null &&
        project.workspaceSettings?.kind === "personal" &&
        project.workspaceSettings.archived !== true,
    )
    .map((project) => ({ projectId: project.projectId, teamId, services: ["read"] as const }));
}

// --- Channels and messages ------------------------------------------------

const CHANNEL_ID = /^[CG][A-Z0-9]{6,20}$/u;
const CHANNEL_NAME = /^[a-z0-9][a-z0-9._-]{0,79}$/u;
const SLACK_TS = /^\d{1,12}\.\d{1,8}$/u;

export const isSlackTs = (value: string) => SLACK_TS.test(value);

export type SlackChannelReference =
  | { readonly type: "id"; readonly id: string }
  | { readonly type: "name"; readonly name: string }
  | {
      readonly type: "permalink";
      readonly id: string;
      /** The linked message. */
      readonly ts: string;
      /** The thread it sits in, when the link is to a reply. */
      readonly threadTs: string | null;
    }
  | { readonly type: "invalid" };

/** `#name`, a bare name, a channel id such as `C0123ABCD`, or a message link. */
export function parseSlackChannelReference(value: string): SlackChannelReference {
  const trimmed = value.trim();
  if (/^https:\/\//iu.test(trimmed)) {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return { type: "invalid" };
    }
    if (url.hostname !== "slack.com" && !url.hostname.endsWith(".slack.com")) {
      return { type: "invalid" };
    }
    const match = /^\/archives\/([CG][A-Z0-9]{6,20})(?:\/p(\d{16}))?\/?$/u.exec(url.pathname);
    if (!match?.[1]) return { type: "invalid" };
    if (!match[2]) return { type: "id", id: match[1] };
    const threadTs = url.searchParams.get("thread_ts");
    return {
      type: "permalink",
      id: match[1],
      ts: `${match[2].slice(0, 10)}.${match[2].slice(10)}`,
      threadTs: threadTs !== null && isSlackTs(threadTs) ? threadTs : null,
    };
  }
  if (CHANNEL_ID.test(trimmed)) return { type: "id", id: trimmed };
  const name = trimmed.replace(/^#/u, "").toLowerCase();
  return CHANNEL_NAME.test(name) ? { type: "name", name } : { type: "invalid" };
}

/** A whole number within `1..max`, or the fallback. */
export const clampSlackCount = (value: number | undefined, fallback: number, max: number) =>
  value === undefined || !Number.isFinite(value)
    ? fallback
    : Math.max(1, Math.min(max, Math.trunc(value)));

/** Cuts text at `max` characters (the send and read limit), saying so. */
export function truncateSlackText(
  text: string,
  max = SLACK_MESSAGE_MAX_CHARS,
): { readonly text: string; readonly truncated: boolean } {
  return text.length <= max
    ? { text, truncated: false }
    : { text: `${text.slice(0, max)}…`, truncated: true };
}

/** A Slack timestamp (`1712345678.123456`) as an ISO time. */
export function slackTsToIso(ts: string | undefined): string | null {
  if (ts === undefined || !isSlackTs(ts)) return null;
  const millis = Math.round(Number(ts) * 1000);
  return Number.isFinite(millis) ? DateTime.formatIso(DateTime.makeUnsafe(millis)) : null;
}

/** A message as `conversations.history`, `conversations.replies` and `search.messages` return it. */
export const SlackRawMessage = Schema.Struct({
  ts: Schema.String,
  user: Schema.optional(Schema.String),
  bot_id: Schema.optional(Schema.String),
  username: Schema.optional(Schema.String),
  text: Schema.optional(Schema.String),
  thread_ts: Schema.optional(Schema.String),
  reply_count: Schema.optional(Schema.Number),
  subtype: Schema.optional(Schema.String),
  permalink: Schema.optional(Schema.String),
});
export type SlackRawMessage = typeof SlackRawMessage.Type;

const MENTION = /<@([UW][A-Z0-9]{1,20})(?:\|([^>]*))?>/gu;

/** The user ids a message names: its author and every `<@U…>` mention. */
export function slackMessageUserIds(message: SlackRawMessage): string[] {
  const ids = new Set<string>();
  if (message.user) ids.add(message.user);
  for (const match of (message.text ?? "").matchAll(MENTION)) if (match[1]) ids.add(match[1]);
  return [...ids];
}

export interface SlackMessageView {
  readonly ts: string;
  /** The thread the message starts or sits in; read it with the thread tool. */
  readonly threadTs: string | null;
  readonly time: string | null;
  readonly author: string;
  readonly authorId: string | null;
  readonly text: string;
  readonly truncated: boolean;
  readonly replyCount: number;
  readonly permalink: string | null;
}

/**
 * A message as an agent reads it: author name, time, text with mentions as
 * `@name` and channel links as `#name`, cut at the read limit.
 */
export function shapeSlackMessage(
  message: SlackRawMessage,
  names: ReadonlyMap<string, string | null>,
): SlackMessageView {
  const nameOf = (id: string) => names.get(id) ?? null;
  const text = (message.text ?? "")
    .replace(
      MENTION,
      (_whole, id: string, label: string | undefined) => `@${nameOf(id) ?? (label || id)}`,
    )
    .replace(/<#([CG][A-Z0-9]{1,20})\|([^>]*)>/gu, (_whole, id: string, name: string) =>
      name ? `#${name}` : `#${id}`,
    )
    .replace(/<!(here|channel|everyone)>/gu, "@$1");
  const cut = truncateSlackText(text);
  return {
    ts: message.ts,
    threadTs: message.thread_ts ?? null,
    time: slackTsToIso(message.ts),
    author:
      (message.user ? nameOf(message.user) : null) ??
      message.username ??
      message.user ??
      (message.bot_id ? "an app" : "unknown"),
    authorId: message.user ?? null,
    text: cut.text,
    truncated: cut.truncated,
    replyCount: message.reply_count ?? 0,
    permalink: message.permalink ?? null,
  };
}

// --- Agent status ---------------------------------------------------------

/** What `studio_slack_status` reports for the calling project. No token, no message content. */
export const SlackProjectStatus = Schema.Struct({
  connectionState: Schema.Literals([
    "not_configured",
    "signed_out",
    "needs_sign_in",
    "project_access_required",
    "connected",
  ]),
  workspace: Schema.NullOr(Schema.String),
  user: Schema.NullOr(Schema.String),
  /** What this project may do now: `read` searches and reads, `send` proposes messages. */
  services: Schema.Array(SlackProjectService),
  /** Scopes the sign-in did not grant; tools needing them fail until the person signs in again. */
  missingScopes: Schema.Array(Schema.String),
  guidance: Schema.String,
});
export type SlackProjectStatus = typeof SlackProjectStatus.Type;

export const SLACK_SETTINGS_PATH = "Settings > Integrations > Slack";

// --- Callback page --------------------------------------------------------

const escapeHtml = (value: string) =>
  value.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");

/** The page the browser lands on after Slack redirects back to this host. */
export function slackCallbackPage(input: { readonly ok: boolean; readonly message: string }) {
  const title = input.ok ? "Slack connected" : "Slack sign-in did not finish";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#1f2328;background:#fff}@media(prefers-color-scheme:dark){body{color:#e6edf3;background:#0d1117}}h1{font-size:1.25rem}</style></head><body><h1>${title}</h1><p>${escapeHtml(input.message)}</p></body></html>`;
}
