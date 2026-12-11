/**
 * SlackApi - the few Slack Web API calls the Slack integration makes, over
 * plain `HttpClient` (no Slack SDK).
 *
 * Every call is a form-encoded POST, with the user token as a Bearer header.
 * Bodies carry codes, tokens and search terms, so the client's tracing is
 * turned off and a failure keeps only the method, the HTTP status, Slack's
 * short error code and a rate limit's wait, never the request or the
 * client's own error. `STUDIO_SLACK_API_URL` and `STUDIO_SLACK_AUTHORIZE_URL`
 * point tests at a fake Slack.
 *
 * @module SlackApi
 */
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";

import { SlackRawMessage, slackEndpoints, type SlackEndpoints } from "./slackAccountLogic.ts";

export class SlackApiError extends Schema.TaggedError<SlackApiError>()("SlackApiError", {
  method: Schema.String,
  /** HTTP status when Slack answered; absent for network failures and timeouts. */
  status: Schema.optional(Schema.Number),
  /** Slack's short error code, such as `invalid_auth` or `ratelimited`. */
  code: Schema.optional(Schema.String),
  /** Seconds Slack asked to wait, from `Retry-After`. */
  retryAfterSeconds: Schema.optional(Schema.Number),
}) {
  override get message(): string {
    if (this.status === undefined && this.code === undefined) {
      return `Slack could not be reached (${this.method}).`;
    }
    if (this.code === "ratelimited") {
      return `Slack is limiting ${this.method} calls${
        this.retryAfterSeconds === undefined ? "" : `; try again in ${this.retryAfterSeconds} s`
      }.`;
    }
    return `Slack ${this.method} failed${this.code ? ` (${this.code})` : ` with ${this.status}`}.`;
  }
}

/** A user token from `oauth.v2.access`, on sign-in or refresh. */
export interface SlackUserTokens {
  readonly teamId: string;
  readonly teamName: string | null;
  readonly userId: string;
  /** Granted user scopes, as Slack lists them. */
  readonly scope: string;
  readonly accessToken: Redacted.Redacted<string>;
  /** Only when the app rotates tokens. */
  readonly refreshToken: Redacted.Redacted<string> | null;
  readonly expiresInSeconds: number | null;
}

/** A rotated token. Slack has spent the old refresh token once this arrives. */
export interface SlackRefreshedTokens extends Omit<
  SlackUserTokens,
  "teamId" | "teamName" | "userId"
> {
  readonly teamId: string | null;
}

export interface SlackIdentity {
  readonly teamId: string;
  readonly team: string | null;
  readonly url: string | null;
  readonly userId: string;
  readonly user: string | null;
}

export interface SlackChannel {
  readonly id: string;
  readonly name: string | null;
  readonly isPrivate: boolean;
  /** A direct or group direct message, which Persi does not read (no DM scopes). */
  readonly isDirect: boolean;
}

export interface SlackSearchMatch extends SlackRawMessage {
  readonly channel: SlackChannel;
}

export interface SlackUser {
  readonly id: string;
  /** The display name, else the real name, else the handle. */
  readonly name: string | null;
}

type Token = Redacted.Redacted<string>;

export class SlackApi extends Context.Service<
  SlackApi,
  {
    readonly endpoints: SlackEndpoints;
    /** Exchanges a sign-in code with the PKCE verifier; no client secret exists. */
    readonly oauthAccess: (input: {
      readonly clientId: string;
      readonly code: string;
      readonly codeVerifier: string;
      readonly redirectUri: string;
    }) => Effect.Effect<SlackUserTokens, SlackApiError>;
    /**
     * Rotates a user token; Slack issues a new refresh token each time. The
     * answer may leave out the team, so `teamId` is null when Slack did not say.
     */
    readonly refresh: (input: {
      readonly clientId: string;
      readonly refreshToken: Token;
    }) => Effect.Effect<SlackRefreshedTokens, SlackApiError>;
    readonly authTest: (token: Token) => Effect.Effect<SlackIdentity, SlackApiError>;
    readonly authRevoke: (token: Token) => Effect.Effect<void, SlackApiError>;
    readonly searchMessages: (input: {
      readonly token: Token;
      readonly query: string;
      readonly count: number;
    }) => Effect.Effect<
      { readonly total: number; readonly matches: ReadonlyArray<SlackSearchMatch> },
      SlackApiError
    >;
    /** One page of the public and private channels the person can see. */
    readonly conversationsList: (input: {
      readonly token: Token;
      readonly cursor: string | null;
    }) => Effect.Effect<
      { readonly channels: ReadonlyArray<SlackChannel>; readonly nextCursor: string | null },
      SlackApiError
    >;
    readonly conversationsInfo: (input: {
      readonly token: Token;
      readonly channel: string;
    }) => Effect.Effect<SlackChannel, SlackApiError>;
    /** Newest first, as Slack returns them. */
    readonly conversationsHistory: (input: {
      readonly token: Token;
      readonly channel: string;
      readonly limit: number;
      readonly oldest?: string | undefined;
      readonly latest?: string | undefined;
    }) => Effect.Effect<
      {
        readonly messages: ReadonlyArray<SlackRawMessage>;
        readonly hasMore: boolean;
        /** Slack left out older messages because of the workspace's plan (`is_limited`). */
        readonly historyLimited: boolean;
      },
      SlackApiError
    >;
    /** The parent first, then replies oldest first. */
    readonly conversationsReplies: (input: {
      readonly token: Token;
      readonly channel: string;
      readonly ts: string;
      readonly limit: number;
    }) => Effect.Effect<
      { readonly messages: ReadonlyArray<SlackRawMessage>; readonly hasMore: boolean },
      SlackApiError
    >;
    readonly usersInfo: (input: {
      readonly token: Token;
      readonly user: string;
    }) => Effect.Effect<SlackUser, SlackApiError>;
    /** Posts as the person. Called only for text a person approved on a card. */
    readonly chatPostMessage: (input: {
      readonly token: Token;
      readonly channel: string;
      readonly text: string;
      readonly threadTs?: string | undefined;
    }) => Effect.Effect<{ readonly channel: string; readonly ts: string }, SlackApiError>;
    readonly chatGetPermalink: (input: {
      readonly token: Token;
      readonly channel: string;
      readonly ts: string;
    }) => Effect.Effect<string, SlackApiError>;
  }
>()("specweave-studio/integrations/slack/SlackApi") {}

const Envelope = Schema.Struct({
  ok: Schema.Boolean,
  error: Schema.optional(Schema.String),
});
const decodeEnvelope = Schema.decodeUnknownEffect(Envelope);

const TokenFields = {
  access_token: Schema.optional(Schema.String),
  refresh_token: Schema.optional(Schema.String),
  expires_in: Schema.optional(Schema.Number),
  scope: Schema.optional(Schema.String),
};
const OAuthAccess = Schema.Struct({
  ...TokenFields,
  token_type: Schema.optional(Schema.String),
  team: Schema.optional(
    Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.optional(Schema.String) })),
  ),
  authed_user: Schema.optional(
    Schema.Struct({
      id: Schema.String,
      token_type: Schema.optional(Schema.String),
      ...TokenFields,
    }),
  ),
  user_id: Schema.optional(Schema.String),
});
const decodeOAuthAccess = Schema.decodeUnknownEffect(OAuthAccess);

const AuthTest = Schema.Struct({
  team_id: Schema.String,
  team: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  user_id: Schema.String,
  user: Schema.optional(Schema.String),
});
const decodeAuthTest = Schema.decodeUnknownEffect(AuthTest);

const RawChannel = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.String),
  is_private: Schema.optional(Schema.Boolean),
  is_im: Schema.optional(Schema.Boolean),
  is_mpim: Schema.optional(Schema.Boolean),
});
const toChannel = (raw: typeof RawChannel.Type): SlackChannel => ({
  id: raw.id,
  name: raw.name ?? null,
  isPrivate: raw.is_private === true,
  isDirect:
    raw.is_im === true ||
    raw.is_mpim === true ||
    raw.id.startsWith("D") ||
    (raw.name?.startsWith("mpdm-") ?? false),
});
const decodeList = Schema.decodeUnknownEffect(
  Schema.Struct({
    channels: Schema.Array(RawChannel),
    response_metadata: Schema.optional(
      Schema.Struct({ next_cursor: Schema.optional(Schema.String) }),
    ),
  }),
);
const decodeInfo = Schema.decodeUnknownEffect(Schema.Struct({ channel: RawChannel }));
const decodeMessages = Schema.decodeUnknownEffect(
  Schema.Struct({
    messages: Schema.Array(SlackRawMessage),
    has_more: Schema.optional(Schema.Boolean),
    // Sent by `conversations.history` when the plan hides older messages. Only `true` counts.
    is_limited: Schema.optional(Schema.Unknown),
  }),
);
const decodeSearch = Schema.decodeUnknownEffect(
  Schema.Struct({
    messages: Schema.Struct({
      total: Schema.optional(Schema.Number),
      matches: Schema.optional(
        Schema.Array(Schema.Struct({ ...SlackRawMessage.fields, channel: RawChannel })),
      ),
    }),
  }),
);
const decodeUser = Schema.decodeUnknownEffect(
  Schema.Struct({
    user: Schema.Struct({
      id: Schema.String,
      name: Schema.optional(Schema.String),
      real_name: Schema.optional(Schema.String),
      profile: Schema.optional(
        Schema.Struct({
          display_name: Schema.optional(Schema.String),
          real_name: Schema.optional(Schema.String),
        }),
      ),
    }),
  }),
);
const decodePosted = Schema.decodeUnknownEffect(
  Schema.Struct({ channel: Schema.String, ts: Schema.String }),
);
const decodePermalink = Schema.decodeUnknownEffect(Schema.Struct({ permalink: Schema.String }));

/** Slack's error codes are short snake_case words; anything else is dropped whole. */
const safeCode = (code: string | undefined) =>
  code !== undefined && /^[a-z][a-z0-9_.]{0,59}$/u.test(code) ? code : undefined;

const nonEmpty = (value: string | undefined) =>
  value === undefined || value.trim() === "" ? null : value.trim();

const make = Effect.gen(function* () {
  const client = yield* HttpClient.HttpClient;
  const endpoints = slackEndpoints({
    apiUrl: process.env.STUDIO_SLACK_API_URL,
    authorizeUrl: process.env.STUDIO_SLACK_AUTHORIZE_URL,
  });

  /** Calls one method and returns its body once Slack answered `ok: true`. */
  const call = (method: string, token: Token | null, form: Record<string, string | undefined>) =>
    Effect.gen(function* () {
      const params: Record<string, string> = {};
      for (const [key, value] of Object.entries(form)) if (value !== undefined) params[key] = value;
      let request = HttpClientRequest.post(`${endpoints.api}/${method}`).pipe(
        HttpClientRequest.bodyUrlParams(params),
      );
      if (token !== null) request = request.pipe(HttpClientRequest.bearerToken(token));
      const response = yield* client.execute(request).pipe(
        // Bodies and headers carry codes and tokens; keep them out of spans.
        Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
        Effect.timeout("30 seconds"),
        Effect.mapError(() => new SlackApiError({ method })),
      );
      if (response.status === 429) {
        // Slack sends whole seconds; an empty or odd header is no wait at all, not zero.
        const header = response.headers["retry-after"]?.trim() ?? "";
        const retry = /^\d+(?:\.\d+)?$/u.test(header) ? Number(header) : Number.NaN;
        return yield* new SlackApiError({
          method,
          status: 429,
          code: "ratelimited",
          ...(Number.isFinite(retry) && retry >= 0
            ? { retryAfterSeconds: Math.min(3600, Math.ceil(retry)) }
            : {}),
        });
      }
      const body = yield* response.json.pipe(
        Effect.mapError(() => new SlackApiError({ method, status: response.status })),
      );
      const envelope = yield* decodeEnvelope(body).pipe(
        Effect.mapError(() => new SlackApiError({ method, status: response.status })),
      );
      if (!envelope.ok || response.status >= 400) {
        const code = safeCode(envelope.error);
        return yield* new SlackApiError({
          method,
          status: response.status,
          ...(code === undefined ? {} : { code }),
        });
      }
      return body as unknown;
    });

  /** Decodes a successful body; a shape Slack never documents is a failure of that method. */
  const decoded = <A, E>(
    method: string,
    body: Effect.Effect<unknown, SlackApiError>,
    decode: (input: unknown) => Effect.Effect<A, E>,
  ) =>
    body.pipe(
      Effect.flatMap((value) =>
        decode(value).pipe(
          Effect.mapError(
            () => new SlackApiError({ method, status: 200, code: "unexpected_answer" }),
          ),
        ),
      ),
    );

  /** The user token from `authed_user`, or at the top level as a rotation answers. */
  const userTokens = (method: string, form: Record<string, string>, allowTopLevel: boolean) =>
    decoded(method, call(method, null, form), decodeOAuthAccess).pipe(
      Effect.flatMap((body) => {
        const user = body.authed_user;
        const fromUser = user?.access_token !== undefined ? user : null;
        const source = fromUser ?? (allowTopLevel && body.access_token !== undefined ? body : null);
        if (source === null || source.access_token === undefined) {
          return Effect.fail(new SlackApiError({ method, status: 200, code: "no_user_token" }));
        }
        return Effect.succeed({
          teamId: nonEmpty(body.team?.id),
          teamName: nonEmpty(body.team?.name),
          userId: nonEmpty(user?.id ?? body.user_id),
          scope: source.scope ?? "",
          accessToken: Redacted.make(source.access_token),
          refreshToken:
            source.refresh_token === undefined ? null : Redacted.make(source.refresh_token),
          expiresInSeconds: source.expires_in ?? null,
        });
      }),
    );

  return SlackApi.of({
    endpoints,
    oauthAccess: (input) =>
      userTokens(
        "oauth.v2.access",
        {
          client_id: input.clientId,
          code: input.code,
          code_verifier: input.codeVerifier,
          redirect_uri: input.redirectUri,
        },
        false,
      ).pipe(
        // A sign-in names its workspace and person; without them the token is not kept.
        Effect.flatMap(({ teamId, userId, ...rest }) =>
          teamId === null || userId === null
            ? Effect.fail(
                new SlackApiError({
                  method: "oauth.v2.access",
                  status: 200,
                  code: "no_user_token",
                }),
              )
            : Effect.succeed({ ...rest, teamId, userId } satisfies SlackUserTokens),
        ),
      ),
    refresh: (input) =>
      userTokens(
        "oauth.v2.access",
        {
          client_id: input.clientId,
          grant_type: "refresh_token",
          refresh_token: Redacted.value(input.refreshToken),
        },
        true,
      ).pipe(
        Effect.map(
          ({ teamId, accessToken, refreshToken, expiresInSeconds, scope }) =>
            ({
              teamId,
              accessToken,
              refreshToken,
              expiresInSeconds,
              scope,
            }) satisfies SlackRefreshedTokens,
        ),
      ),
    authTest: (token) =>
      decoded("auth.test", call("auth.test", token, {}), decodeAuthTest).pipe(
        Effect.map((body) => ({
          teamId: body.team_id,
          team: nonEmpty(body.team),
          url: nonEmpty(body.url),
          userId: body.user_id,
          user: nonEmpty(body.user),
        })),
      ),
    authRevoke: (token) => call("auth.revoke", token, {}).pipe(Effect.asVoid),
    searchMessages: ({ token, query, count }) =>
      decoded(
        "search.messages",
        call("search.messages", token, {
          query,
          count: String(count),
          sort: "timestamp",
          sort_dir: "desc",
          highlight: "false",
        }),
        decodeSearch,
      ).pipe(
        Effect.map((body) => ({
          total: body.messages.total ?? body.messages.matches?.length ?? 0,
          matches: (body.messages.matches ?? []).map((match) => ({
            ...match,
            channel: toChannel(match.channel),
          })),
        })),
      ),
    conversationsList: ({ token, cursor }) =>
      decoded(
        "conversations.list",
        call("conversations.list", token, {
          types: "public_channel,private_channel",
          exclude_archived: "true",
          limit: "200",
          cursor: cursor ?? undefined,
        }),
        decodeList,
      ).pipe(
        Effect.map((body) => ({
          channels: body.channels.map(toChannel),
          nextCursor: nonEmpty(body.response_metadata?.next_cursor),
        })),
      ),
    conversationsInfo: ({ token, channel }) =>
      decoded(
        "conversations.info",
        call("conversations.info", token, { channel }),
        decodeInfo,
      ).pipe(Effect.map((body) => toChannel(body.channel))),
    conversationsHistory: ({ token, channel, limit, oldest, latest }) =>
      decoded(
        "conversations.history",
        call("conversations.history", token, {
          channel,
          limit: String(limit),
          oldest,
          latest,
          inclusive: oldest === undefined && latest === undefined ? undefined : "true",
        }),
        decodeMessages,
      ).pipe(
        Effect.map((body) => ({
          messages: body.messages,
          hasMore: body.has_more === true,
          historyLimited: body.is_limited === true,
        })),
      ),
    conversationsReplies: ({ token, channel, ts, limit }) =>
      decoded(
        "conversations.replies",
        call("conversations.replies", token, { channel, ts, limit: String(limit) }),
        decodeMessages,
      ).pipe(Effect.map((body) => ({ messages: body.messages, hasMore: body.has_more === true }))),
    usersInfo: ({ token, user }) =>
      decoded("users.info", call("users.info", token, { user }), decodeUser).pipe(
        Effect.map((body) => ({
          id: body.user.id,
          name:
            nonEmpty(body.user.profile?.display_name) ??
            nonEmpty(body.user.profile?.real_name) ??
            nonEmpty(body.user.real_name) ??
            nonEmpty(body.user.name),
        })),
      ),
    chatPostMessage: ({ token, channel, text, threadTs }) =>
      decoded(
        "chat.postMessage",
        call("chat.postMessage", token, { channel, text, thread_ts: threadTs }),
        decodePosted,
      ),
    chatGetPermalink: ({ token, channel, ts }) =>
      decoded(
        "chat.getPermalink",
        call("chat.getPermalink", token, { channel, message_ts: ts }),
        decodePermalink,
      ).pipe(Effect.map((body) => body.permalink)),
  });
});

export const layer = Layer.effect(SlackApi, make);
