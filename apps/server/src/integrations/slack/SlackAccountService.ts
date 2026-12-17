/**
 * SlackAccountService (1769): one Slack workspace per machine, signed in with
 * the person's own Slack app (OAuth v2 user token, PKCE, no client secret),
 * per-project access, and the searches, reads and the one post the agent
 * tools make.
 *
 * The token lives in the macOS Keychain first, else the server's secret
 * store, and never in state, status, a log line or a span. Token use runs
 * under a lock that refreshes a rotating token and saves the new refresh
 * token before the access token is used. When Slack ends the sign-in, the
 * workspace shows "Sign in again" and project access is kept.
 *
 * @module SlackAccountService
 */
import {
  type PersonalDataSource,
  type ProjectId,
  SLACK_MESSAGE_MAX_CHARS,
  SLACK_READ_MAX_MESSAGES,
  SLACK_RPC_METHODS,
  SLACK_SEARCH_MAX_RESULTS,
  SLACK_USER_TOKEN_PATTERN,
  type SlackConfigureClientInput,
  SlackError,
  type SlackProjectService,
  type SlackSetProjectAccessInput,
  type SlackStatus,
  type SlackTokenStorage,
  WsSlackRpcGroup,
  scrubSlackTokens,
} from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { teamRulesToolRefusal } from "@specweave-studio/shared/teamRules";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import { RpcInstrumentation } from "../../observability/RpcInstrumentation.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import { currentTeamRules } from "../../teamRules/TeamRules.ts";
import { makeKeychainSecretStorage, unavailableKeychain } from "../keychainSecrets.ts";
import * as SlackApi from "./SlackApi.ts";
import * as SlackSendApproval from "./SlackSendApproval.ts";
import * as WritingStyleService from "../../writingStyle/WritingStyleService.ts";
import {
  base64Url,
  buildSlackAuthorizationUrl,
  clampSlackCount,
  describeSlackCallbackError,
  EMPTY_SLACK_ACCOUNT_STATE,
  encodeSlackAccountState,
  encodeSlackStoredToken,
  isSlackTs,
  missingSlackScopes,
  parseSlackCallback,
  parseSlackChannelReference,
  projectSlackServices,
  readSlackAccountState,
  readSlackStoredToken,
  shapeSlackMessage,
  SLACK_SETTINGS_PATH,
  SLACK_SIGN_IN_TTL_MS,
  type SlackAccountState,
  slackCallbackPage,
  slackManifestUrl,
  slackMessageUserIds,
  type SlackMessageView,
  slackPersonalProjectAccess,
  type SlackProjectStatus,
  type SlackRawMessage,
  slackRedirectUrl,
  slackScopeList,
  type SlackStoredWorkspace,
  slackWorkspaceUrl,
  withSlackProjectAccess,
} from "./slackAccountLogic.ts";
import { makeSlackKeychainStore, SlackKeychainStore } from "./slackTokenStore.ts";

/** Non-secret settings: Client ID, workspace, project access. Secret store file only. */
export const SLACK_STATE_SECRET = "slack-account-state";
/** The user token record: Keychain first, else the secret store. */
export const SLACK_TOKEN_SECRET = "slack-user-token";

/** Slack codes after which only a new sign-in helps. */
const SIGN_IN_AGAIN_CODES: ReadonlySet<string> = new Set([
  "invalid_auth",
  "not_authed",
  "token_revoked",
  "token_expired",
  "account_inactive",
  "invalid_refresh_token",
  "invalid_grant",
]);

/** Names looked up per call at most; the rest show their user id. */
const MAX_NAME_LOOKUPS = 40;
/** Channel list pages searched for a `#name` (200 channels each). */
const MAX_CHANNEL_PAGES = 10;
const QUERY_MAX_CHARS = 500;

export interface SlackChannelView {
  readonly id: string;
  readonly name: string | null;
}

export interface SlackSearchResult {
  readonly workspace: string;
  readonly query: string;
  /**
   * How many matches were returned. Slack's own count also covers direct
   * messages, which are left out, so it is never reported.
   */
  readonly total: number;
  readonly matches: ReadonlyArray<SlackMessageView & { readonly channel: SlackChannelView }>;
}

export interface SlackReadResult {
  readonly workspace: string;
  readonly channel: SlackChannelView;
  /** Set for a thread read: the thread's parent message. */
  readonly threadTs: string | null;
  /** Oldest first. */
  readonly messages: ReadonlyArray<SlackMessageView>;
  /** Slack holds more messages than were returned. */
  readonly hasMore: boolean;
  /**
   * Slack left out older messages because of the workspace's plan. An empty or
   * short channel read then says nothing about what the channel holds.
   */
  readonly historyLimited: boolean;
  /** Says so in words when `historyLimited` is set; null otherwise. */
  readonly notice: string | null;
}

/** What an agent is told when Slack's plan hides part of a channel's history. */
export const SLACK_HISTORY_LIMITED_NOTICE =
  "Slack is hiding older messages in this channel because of the workspace's plan (the free plan shows about the last 90 days). Older messages may exist in Slack that Persi cannot read or search, so do not say the channel is empty or that nothing older was said.";

export interface SlackPosted {
  readonly workspace: string;
  readonly channel: SlackChannelView;
  readonly ts: string;
  readonly permalink: string | null;
}

export class SlackAccountService extends Context.Service<
  SlackAccountService,
  {
    readonly status: Effect.Effect<SlackStatus>;
    readonly configureClient: (
      input: SlackConfigureClientInput,
    ) => Effect.Effect<SlackStatus, SlackError>;
    readonly startSignIn: Effect.Effect<SlackStatus, SlackError>;
    /** Finishes a sign-in from the address Slack redirected to (pasted, or the callback route's). */
    readonly completeSignIn: (input: {
      readonly callbackUrl: string;
    }) => Effect.Effect<SlackStatus, SlackError>;
    /** The HTML the loopback callback route answers with. */
    readonly callbackPage: (query: string) => Effect.Effect<string>;
    readonly setProjectAccess: (
      input: SlackSetProjectAccessInput,
    ) => Effect.Effect<SlackStatus, SlackError>;
    /** Revokes the token (best effort) and forgets it; keeps the Client ID and project access. */
    readonly disconnect: Effect.Effect<SlackStatus, SlackError>;
    /** Disconnects and forgets the Client ID, the workspace and every project's access. */
    readonly remove: Effect.Effect<SlackStatus, SlackError>;
    /**
     * What the calling project's agents may do. `allowedSources` is set for work
     * another machine started here: without `slack` in it the project reads
     * nothing, and other machines never send.
     */
    readonly projectAccess: (
      projectId: ProjectId,
      allowedSources?: ReadonlyArray<PersonalDataSource> | undefined,
    ) => Effect.Effect<SlackProjectStatus>;
    /**
     * Resolves `#name`, an id or a link to a channel the project may use for
     * `service`, in the workspace `teamId` names.
     */
    readonly resolveChannel: (
      projectId: ProjectId,
      channel: string,
      service: SlackProjectService,
    ) => Effect.Effect<
      {
        readonly workspace: string;
        readonly teamId: string;
        readonly channel: SlackChannelView;
      },
      SlackError
    >;
    readonly search: (
      projectId: ProjectId,
      input: { readonly query: string; readonly count?: number | undefined },
    ) => Effect.Effect<SlackSearchResult, SlackError>;
    readonly readChannel: (
      projectId: ProjectId,
      input: {
        readonly channel: string;
        readonly limit?: number | undefined;
        readonly oldest?: string | undefined;
        readonly latest?: string | undefined;
      },
    ) => Effect.Effect<SlackReadResult, SlackError>;
    readonly readThread: (
      projectId: ProjectId,
      input: { readonly channel: string; readonly threadTs?: string | undefined },
    ) => Effect.Effect<SlackReadResult, SlackError>;
    /**
     * Posts as the person. Only the send-approval layer calls this, with the
     * frozen text of a card the person answered Send on. `teamId` is the
     * workspace the card was made for: the post fails, inside the token lock,
     * unless the token in use belongs to it.
     */
    readonly postMessage: (
      projectId: ProjectId,
      input: {
        readonly channel: string;
        readonly text: string;
        readonly threadTs?: string | undefined;
        readonly teamId: string;
      },
    ) => Effect.Effect<SlackPosted, SlackError>;
  }
>()("specweave-studio/integrations/slack/SlackAccountService") {}

interface PendingSignIn {
  readonly state: string;
  readonly codeVerifier: string;
  readonly redirectUri: string;
  readonly authorizationUrl: string;
  readonly clientId: string;
  readonly expiresAt: number;
}

interface HeldToken {
  readonly teamId: string;
  readonly accessToken: Redacted.Redacted<string>;
  readonly refreshToken: Redacted.Redacted<string> | null;
  readonly expiresAt: number | null;
  /** False while a rotated token's record is not saved: it is not used until it is. */
  readonly persisted: boolean;
}

const NOT_CONNECTED = `Slack is not connected on this machine. The user can connect a workspace under ${SLACK_SETTINGS_PATH}.`;
const SIGN_IN_AGAIN = `Slack ended Persi's access. The user needs to sign in again under ${SLACK_SETTINGS_PATH}.`;
const SIGN_IN_AGAIN_SHORT = "Slack ended Persi's access. Sign in again.";
const WORKSPACE_CHANGED =
  "The Slack workspace on this machine changed while this ran. Nothing more was sent to Slack.";
const DIRECT_REFUSED =
  "Persi does not read or post direct messages or group direct messages. Name a channel instead.";

/** Wording for a Slack API failure an agent or the person reads. Never request contents. */
function describeSlackApiError(error: SlackApi.SlackApiError): string {
  switch (error.code) {
    case "missing_scope":
      return `The Slack sign-in lacks a permission this needs. The user can sign in again under ${SLACK_SETTINGS_PATH} to grant it.`;
    case "channel_not_found":
      return "Slack found no such channel, or the signed-in person cannot see it.";
    case "not_in_channel":
      return "The signed-in person is not a member of that channel.";
    case "thread_not_found":
      return "Slack found no such thread in that channel.";
    case "is_archived":
      return "That channel is archived.";
    case "msg_too_long":
      return `Slack refused the message as too long (the limit here is ${SLACK_MESSAGE_MAX_CHARS} characters).`;
    case "restricted_action":
    case "cant_post_in_channel":
    case "ekm_access_denied":
      return "Slack does not allow the signed-in person to post there.";
    case "invalid_code":
    case "code_already_used":
    case "bad_redirect_uri":
    case "invalid_client_id":
      return `Slack refused the sign-in (${error.code}). Check that the app's Client ID and Redirect URL match ${SLACK_SETTINGS_PATH}, then start sign-in again.`;
    default:
      return scrubSlackTokens(error.message);
  }
}

const toTokenRecord = (held: HeldToken) =>
  encodeSlackStoredToken({
    teamId: held.teamId,
    accessToken: Redacted.value(held.accessToken),
    refreshToken: held.refreshToken === null ? null : Redacted.value(held.refreshToken),
    expiresAt: held.expiresAt,
  });

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const crypto = yield* Crypto.Crypto;
  const api = yield* SlackApi.SlackApi;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const config = yield* ServerConfig.ServerConfig;
  const platform = yield* HostProcessPlatform;
  const keychain =
    (yield* SlackKeychainStore) ??
    (process.env.VITEST ? unavailableKeychain : makeSlackKeychainStore(config.baseDir, platform));
  const tokenStorage = makeKeychainSecretStorage({ keychain, secrets });
  /** Settings calls, one at a time. */
  const writes = yield* Semaphore.make(1);
  /** Every state write, including the "Sign in again" mark an agent read sets. */
  const stateLock = yield* Semaphore.make(1);
  /** Reading, refreshing and replacing the token. Never taken while holding `stateLock`. */
  const tokenLock = yield* Semaphore.make(1);
  const textDecoder = new TextDecoder();
  const textEncoder = new TextEncoder();
  const redirectUri = slackRedirectUrl(config.port);
  const manifestUrl = slackManifestUrl(redirectUri);

  const savedState = yield* secrets.get(SLACK_STATE_SECRET).pipe(
    Effect.map(Option.map((bytes) => textDecoder.decode(bytes))),
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  const initialState = readSlackAccountState(Option.getOrNull(savedState));
  const savedToken = readSlackStoredToken(
    Option.getOrNull(yield* tokenStorage.read(SLACK_TOKEN_SECRET)),
  );
  // A token for a workspace the state does not list is not used.
  const initialToken: HeldToken | null =
    savedToken !== null && initialState.workspaces[0]?.teamId === savedToken.teamId
      ? {
          teamId: savedToken.teamId,
          accessToken: Redacted.make(savedToken.accessToken),
          refreshToken:
            savedToken.refreshToken === null ? null : Redacted.make(savedToken.refreshToken),
          expiresAt: savedToken.expiresAt,
          persisted: true,
        }
      : null;
  if (savedToken !== null && initialToken === null) {
    yield* tokenStorage.remove(SLACK_TOKEN_SECRET).pipe(Effect.ignore);
  }

  const stateRef = yield* Ref.make<SlackAccountState>(initialState);
  const tokenRef = yield* Ref.make<HeldToken | null>(initialToken);
  // The read moves a file copy into the Keychain when it can; one still in the file stayed there.
  const tokenInFile =
    initialToken !== null &&
    Option.isSome(
      yield* secrets
        .get(SLACK_TOKEN_SECRET)
        .pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>())),
    );
  const storageRef = yield* Ref.make<SlackTokenStorage | null>(
    initialToken === null ? null : keychain.available && !tokenInFile ? "keychain" : "file",
  );
  const pendingRef = yield* Ref.make<PendingSignIn | null>(null);
  /** The sign-in being finished, shown as in progress until it is saved. */
  const completingRef = yield* Ref.make<PendingSignIn | null>(null);
  const lastErrorRef = yield* Ref.make<string | null>(null);
  /** Display names by user id, for this sign-in only. */
  const names = new Map<string, string | null>();
  /** Channels by lowercased name, for this sign-in only. */
  const channelsByName = new Map<string, SlackChannelView>();

  const fail = (detail: string) => Effect.fail(new SlackError({ detail }));
  const isoAt = (millis: number) => DateTime.formatIso(DateTime.makeUnsafe(millis));
  const setLastError = (message: string | null) =>
    Ref.set(lastErrorRef, message === null ? null : scrubSlackTokens(message).slice(0, 300));

  const updateState = (change: (state: SlackAccountState) => SlackAccountState) =>
    stateLock
      .withPermits(1)(
        Effect.gen(function* () {
          const next = change(yield* Ref.get(stateRef));
          yield* secrets.set(SLACK_STATE_SECRET, textEncoder.encode(encodeSlackAccountState(next)));
          yield* Ref.set(stateRef, next);
          return next;
        }),
      )
      .pipe(
        Effect.mapError(
          () => new SlackError({ detail: "Persi could not save the Slack settings." }),
        ),
      );

  const workspaceOf = (state: SlackAccountState): SlackStoredWorkspace | undefined =>
    state.workspaces[0];

  const status: Effect.Effect<SlackStatus> = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const issued = yield* Ref.get(pendingRef);
    const pending =
      issued !== null && issued.expiresAt > now ? issued : yield* Ref.get(completingRef);
    const state = yield* Ref.get(stateRef);
    const held = yield* Ref.get(tokenRef);
    const workspace = workspaceOf(state);
    const shown =
      workspace !== undefined && (workspace.needsSignIn || held?.teamId === workspace.teamId)
        ? workspace
        : null;
    return {
      connectionState:
        state.clientId === null
          ? "not-configured"
          : pending !== null
            ? "signing-in"
            : shown?.needsSignIn === true
              ? "needs-sign-in"
              : shown === null
                ? "signed-out"
                : "connected",
      clientId: state.clientId,
      workspace:
        shown === null
          ? null
          : { teamId: shown.teamId, name: shown.name, url: slackWorkspaceUrl(shown.url) },
      user: shown === null ? null : { id: shown.userId, name: shown.userName },
      grantedScopes: shown === null ? [] : [...shown.grantedScopes],
      missingScopes: shown === null ? [] : missingSlackScopes(shown.grantedScopes),
      signIn:
        pending === null
          ? null
          : { authorizationUrl: pending.authorizationUrl, expiresAt: isoAt(pending.expiresAt) },
      manifestUrl,
      redirectUrl: redirectUri,
      projects:
        workspace === undefined
          ? []
          : state.projects
              .filter((entry) => entry.teamId === workspace.teamId)
              .map((entry) => ({
                projectId: entry.projectId as ProjectId,
                services: [...entry.services],
              })),
      lastError: yield* Ref.get(lastErrorRef),
      storage: held === null ? null : yield* Ref.get(storageRef),
    } satisfies SlackStatus;
  });

  /** Team rules stop new sign-ins and token use. Disconnect stays, so access can always be removed. */
  const refuseByTeamRules = Effect.gen(function* () {
    const refused = teamRulesToolRefusal(yield* currentTeamRules, "slack");
    if (refused !== null) return yield* fail(refused.message);
  });

  /** Drops the token here; the caller holds `tokenLock` and decides whether to revoke first. */
  const forgetToken = Effect.gen(function* () {
    yield* tokenStorage.remove(SLACK_TOKEN_SECRET).pipe(Effect.ignore);
    yield* Ref.set(tokenRef, null);
    yield* Ref.set(storageRef, null);
    names.clear();
    channelsByName.clear();
  });

  /** Revokes the token at Slack (best effort), forgets it, and clears "Sign in again". */
  const revokeAndForget = Effect.gen(function* () {
    yield* tokenLock.withPermits(1)(
      Effect.gen(function* () {
        const held = yield* Ref.get(tokenRef);
        // Best effort: the local copy is forgotten whether or not Slack answers.
        if (held !== null) yield* api.authRevoke(held.accessToken).pipe(Effect.ignore);
        yield* forgetToken;
      }),
    );
    yield* updateState((state) => ({
      ...state,
      workspaces: state.workspaces.map((workspace) => ({ ...workspace, needsSignIn: false })),
    }));
  });

  /**
   * Slack ended this token: forget it and show "Sign in again", keeping project
   * access. Does nothing when another sign-in has replaced the token since.
   */
  const markNeedsSignIn = (failed: Redacted.Redacted<string>) =>
    Effect.gen(function* () {
      const held = yield* Ref.get(tokenRef);
      if (held === null || Redacted.value(held.accessToken) !== Redacted.value(failed)) return;
      yield* forgetToken;
      yield* updateState((state) => ({
        ...state,
        workspaces: state.workspaces.map((workspace) =>
          workspace.teamId === held.teamId ? { ...workspace, needsSignIn: true } : workspace,
        ),
      })).pipe(Effect.ignore);
      yield* setLastError(SIGN_IN_AGAIN_SHORT);
    });

  const configureClient = (input: SlackConfigureClientInput) =>
    writes.withPermits(1)(
      Effect.gen(function* () {
        const previous = (yield* Ref.get(stateRef)).clientId;
        // A token belongs to the app that obtained it.
        if (previous !== null && previous !== input.clientId) yield* revokeAndForget;
        yield* updateState((state) => ({ ...state, clientId: input.clientId }));
        yield* Ref.set(pendingRef, null);
        yield* setLastError(null);
        return yield* status;
      }),
    );

  const startSignIn = writes.withPermits(1)(
    Effect.gen(function* () {
      yield* refuseByTeamRules;
      const clientId = (yield* Ref.get(stateRef)).clientId;
      if (clientId === null) {
        return yield* fail(
          `Paste your Slack app's Client ID under ${SLACK_SETTINGS_PATH} before signing in.`,
        );
      }
      const startFailed = () => new SlackError({ detail: "Persi could not start sign-in." });
      const random = yield* crypto.randomBytes(64).pipe(Effect.mapError(startFailed));
      const codeVerifier = base64Url(random.slice(0, 32));
      const state = base64Url(random.slice(32));
      const challenge = yield* crypto
        .digest("SHA-256", textEncoder.encode(codeVerifier))
        .pipe(Effect.mapError(startFailed));
      const authorizationUrl = buildSlackAuthorizationUrl({
        authorizeUrl: api.endpoints.authorize,
        clientId,
        redirectUri,
        state,
        codeChallenge: base64Url(challenge),
      });
      const now = yield* Clock.currentTimeMillis;
      yield* Ref.set(pendingRef, {
        state,
        codeVerifier,
        redirectUri,
        authorizationUrl,
        clientId,
        expiresAt: now + SLACK_SIGN_IN_TTL_MS,
      });
      yield* setLastError(null);
      return yield* status;
    }),
  );

  const completeSignIn = (input: { readonly callbackUrl: string }) =>
    writes.withPermits(1)(
      Effect.gen(function* () {
        yield* refuseByTeamRules;
        const params = parseSlackCallback(input.callbackUrl);
        if (params.type === "invalid") {
          return yield* fail(
            "That address has no Slack sign-in code. Paste the whole address the browser landed on.",
          );
        }
        const pending = yield* Ref.get(pendingRef);
        const now = yield* Clock.currentTimeMillis;
        if (pending === null || pending.state !== params.state) {
          return yield* fail("This sign-in is not the one Persi started. Start sign-in again.");
        }
        if (pending.expiresAt <= now) {
          yield* Ref.set(pendingRef, null);
          return yield* fail("This sign-in expired. Start sign-in again.");
        }
        // Single use, whatever happens next; shown as completing until it is saved.
        yield* Ref.set(completingRef, pending);
        yield* Ref.set(pendingRef, null);
        if (params.type === "error") {
          const message = describeSlackCallbackError(params.error);
          yield* setLastError(message);
          return yield* fail(message);
        }
        const previous = yield* Ref.get(stateRef);
        if (previous.clientId !== pending.clientId) {
          return yield* fail("The Client ID changed during sign-in. Start sign-in again.");
        }
        const tokens = yield* api
          .oauthAccess({
            clientId: pending.clientId,
            code: params.code,
            codeVerifier: pending.codeVerifier,
            redirectUri: pending.redirectUri,
          })
          .pipe(
            Effect.mapError((error) => new SlackError({ detail: describeSlackApiError(error) })),
            Effect.tapError((error) => setLastError(error.detail)),
          );
        if (!SLACK_USER_TOKEN_PATTERN.test(Redacted.value(tokens.accessToken))) {
          const message =
            "Slack did not return a user token. Check that the app lists the user scopes and has PKCE turned on.";
          yield* setLastError(message);
          return yield* fail(message);
        }
        // Names for the tab; the sign-in stands without them.
        const identity = yield* api.authTest(tokens.accessToken).pipe(
          Effect.map((found) => (found.teamId === tokens.teamId ? found : null)),
          Effect.orElseSucceed(() => null),
        );
        const before = workspaceOf(previous);
        const sameWorkspace = before?.teamId === tokens.teamId;
        const workspace: SlackStoredWorkspace = {
          teamId: tokens.teamId,
          name:
            identity?.team ??
            tokens.teamName ??
            (sameWorkspace ? before.name : null) ??
            tokens.teamId,
          url: slackWorkspaceUrl(identity?.url ?? (sameWorkspace ? before.url : null)),
          userId: tokens.userId,
          userName: identity?.user ?? null,
          grantedScopes: slackScopeList(tokens.scope),
          needsSignIn: false,
        };
        // Signing in to the same workspace again keeps its switches. Another workspace
        // replaces it (one per machine) and starts with personal projects only.
        const projectAccess = sameWorkspace
          ? previous.projects.filter((entry) => entry.teamId === workspace.teamId)
          : slackPersonalProjectAccess(
              yield* projects.list().pipe(Effect.orElseSucceed(() => [])),
              workspace.teamId,
            );
        // State first, so a token is never held for a workspace the state does not list.
        yield* updateState(() => ({
          ...previous,
          workspaces: [workspace],
          projects: projectAccess,
        }));
        const held: HeldToken = {
          teamId: workspace.teamId,
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          expiresAt: tokens.expiresInSeconds === null ? null : now + tokens.expiresInSeconds * 1000,
          persisted: true,
        };
        // Under the token lock, so a refresh of the previous token cannot overwrite this one.
        yield* tokenLock.withPermits(1)(
          Effect.gen(function* () {
            const replaced = yield* Ref.get(tokenRef);
            const location = yield* tokenStorage
              .write(SLACK_TOKEN_SECRET, toTokenRecord(held))
              .pipe(
                // A sign-in whose token could not be saved is not kept half-done.
                Effect.tapError(() => updateState(() => previous).pipe(Effect.ignore)),
                Effect.mapError(
                  () => new SlackError({ detail: "Persi could not save the sign-in." }),
                ),
              );
            if (replaced !== null && replaced.teamId !== held.teamId) {
              yield* api.authRevoke(replaced.accessToken).pipe(Effect.ignore);
            }
            if (!sameWorkspace) {
              names.clear();
              channelsByName.clear();
            }
            yield* Ref.set(tokenRef, held);
            yield* Ref.set(storageRef, location);
          }),
        );
        yield* setLastError(null);
        yield* Ref.set(completingRef, null);
        return { status: yield* status, workspace };
      }).pipe(Effect.ensuring(Ref.set(completingRef, null))),
    );

  const renderCallback = (query: string) =>
    completeSignIn({ callbackUrl: query }).pipe(
      Effect.map(({ workspace }) =>
        slackCallbackPage({
          ok: true,
          message: `Persi is connected to ${workspace.name}${
            workspace.userName ? ` as ${workspace.userName}` : ""
          }. Personal projects can search and read it now; turn it on for other projects under ${SLACK_SETTINGS_PATH}. You can close this tab.`,
        }),
      ),
      Effect.catch((error) =>
        Effect.succeed(slackCallbackPage({ ok: false, message: error.detail })),
      ),
    );

  const setProjectAccess = (input: SlackSetProjectAccessInput) =>
    writes.withPermits(1)(
      Effect.gen(function* () {
        const project = yield* projects
          .get(input.projectId)
          .pipe(Effect.orElseSucceed(() => Option.none()));
        if (Option.isNone(project) || project.value.deletedAt !== null) {
          return yield* fail("That project no longer exists.");
        }
        const workspace = workspaceOf(yield* Ref.get(stateRef));
        if (workspace === undefined) return yield* fail("Connect a Slack workspace first.");
        yield* updateState((state) =>
          withSlackProjectAccess(state, input.projectId, workspace.teamId, input.services),
        );
        return yield* status;
      }),
    );

  /** The caller holds `writes`. */
  const disconnectUnlocked = Effect.gen(function* () {
    yield* revokeAndForget;
    yield* Ref.set(pendingRef, null);
    yield* setLastError(null);
  });

  const disconnect = writes.withPermits(1)(disconnectUnlocked.pipe(Effect.andThen(status)));

  // One hold of `writes` from revoke to forgetting the state, so no sign-in lands in between.
  const remove = writes.withPermits(1)(
    Effect.gen(function* () {
      yield* disconnectUnlocked;
      yield* stateLock.withPermits(1)(
        Effect.gen(function* () {
          yield* secrets.remove(SLACK_STATE_SECRET).pipe(Effect.ignore);
          yield* Ref.set(stateRef, EMPTY_SLACK_ACCOUNT_STATE);
        }),
      );
      yield* Ref.set(pendingRef, null);
      yield* setLastError(null);
      return yield* status;
    }),
  );

  // --- Token use -------------------------------------------------------------

  /**
   * Saves a rotated token's record; the caller holds `tokenLock`. Until it is
   * saved the token is not used: its single-use refresh token would be lost on
   * a restart.
   */
  const ensurePersisted = (held: HeldToken) =>
    Effect.gen(function* () {
      if (held.persisted) return held.accessToken;
      const location = yield* tokenStorage
        .write(SLACK_TOKEN_SECRET, toTokenRecord(held))
        .pipe(
          Effect.mapError(
            () => new SlackError({ detail: "Persi could not save the refreshed Slack sign-in." }),
          ),
        );
      yield* Ref.set(tokenRef, { ...held, persisted: true });
      yield* Ref.set(storageRef, location);
      return held.accessToken;
    });

  /** Rotates the token; the caller holds `tokenLock`. Saves the new refresh token before use. */
  const refreshHeld = (held: HeldToken) =>
    Effect.gen(function* () {
      const clientId = (yield* Ref.get(stateRef)).clientId;
      if (held.refreshToken === null || clientId === null) {
        yield* markNeedsSignIn(held.accessToken);
        return yield* fail(SIGN_IN_AGAIN);
      }
      const tokens = yield* api.refresh({ clientId, refreshToken: held.refreshToken }).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            if (error.code !== undefined && SIGN_IN_AGAIN_CODES.has(error.code)) {
              yield* markNeedsSignIn(held.accessToken);
              return yield* fail(SIGN_IN_AGAIN);
            }
            const message = describeSlackApiError(error);
            yield* setLastError(message);
            return yield* fail(message);
          }),
        ),
      );
      // A rotation that names another workspace is not this sign-in's.
      if (tokens.teamId !== null && tokens.teamId !== held.teamId) {
        yield* markNeedsSignIn(held.accessToken);
        return yield* fail(SIGN_IN_AGAIN);
      }
      const now = yield* Clock.currentTimeMillis;
      const next: HeldToken = {
        teamId: held.teamId,
        accessToken: tokens.accessToken,
        // Refresh tokens are single use: the old one is spent once Slack answered.
        refreshToken: tokens.refreshToken ?? held.refreshToken,
        expiresAt: tokens.expiresInSeconds === null ? null : now + tokens.expiresInSeconds * 1000,
        persisted: false,
      };
      // Held in memory first, as the old refresh token is spent; used only once saved.
      yield* Ref.set(tokenRef, next);
      return yield* ensurePersisted(next);
    });

  /**
   * The access token for `expectedTeamId`, refreshed when it expires within a
   * minute. Fails when the token held now belongs to another workspace.
   */
  const currentToken = (expectedTeamId: string) =>
    tokenLock.withPermits(1)(
      Effect.gen(function* () {
        yield* refuseByTeamRules;
        const held = yield* Ref.get(tokenRef);
        const workspace = workspaceOf(yield* Ref.get(stateRef));
        if (workspace?.needsSignIn === true) return yield* fail(SIGN_IN_AGAIN);
        if (held === null || workspace?.teamId !== held.teamId) return yield* fail(NOT_CONNECTED);
        if (held.teamId !== expectedTeamId) return yield* fail(WORKSPACE_CHANGED);
        const now = yield* Clock.currentTimeMillis;
        if (held.expiresAt !== null && held.expiresAt - 60_000 <= now)
          return yield* refreshHeld(held);
        return yield* ensurePersisted(held);
      }),
    );

  /**
   * A token Slack called expired is rotated once, unless another call rotated
   * it already. Never hands over another workspace's token.
   */
  const rotateAfterExpiry = (used: Redacted.Redacted<string>, expectedTeamId: string) =>
    tokenLock.withPermits(1)(
      Effect.gen(function* () {
        const held = yield* Ref.get(tokenRef);
        if (held === null) return yield* fail(SIGN_IN_AGAIN);
        if (held.teamId !== expectedTeamId) return yield* fail(WORKSPACE_CHANGED);
        if (Redacted.value(held.accessToken) !== Redacted.value(used)) {
          return yield* ensurePersisted(held);
        }
        return yield* refreshHeld(held);
      }),
    );

  const apiFailure = (token: Redacted.Redacted<string>) => (error: SlackApi.SlackApiError) =>
    Effect.gen(function* () {
      if (error.code !== undefined && SIGN_IN_AGAIN_CODES.has(error.code)) {
        yield* tokenLock.withPermits(1)(markNeedsSignIn(token));
        return yield* fail(SIGN_IN_AGAIN);
      }
      return yield* fail(describeSlackApiError(error));
    });

  /**
   * Runs Slack calls with the token of `expectedTeamId`, the workspace the
   * caller checked access for; maps Slack's failures to what an agent can act on.
   */
  const withToken = <A>(
    expectedTeamId: string,
    run: (
      token: Redacted.Redacted<string>,
    ) => Effect.Effect<A, SlackApi.SlackApiError | SlackError>,
  ): Effect.Effect<A, SlackError> =>
    Effect.gen(function* () {
      const token = yield* currentToken(expectedTeamId);
      return yield* run(token).pipe(
        Effect.catchTags({
          SlackApiError: (error) =>
            error.code === "token_expired"
              ? rotateAfterExpiry(token, expectedTeamId).pipe(
                  Effect.flatMap((fresh) =>
                    run(fresh).pipe(Effect.catchTags({ SlackApiError: apiFailure(fresh) })),
                  ),
                )
              : apiFailure(token)(error),
        }),
      );
    });

  // --- Project access ----------------------------------------------------------

  const notTurnedOn = (service: SlackProjectService) =>
    service === "send"
      ? `Sending Slack messages is not turned on for this project. The user can turn it on under ${SLACK_SETTINGS_PATH}.`
      : `Slack is not turned on for this project. The user can turn it on under ${SLACK_SETTINGS_PATH}.`;

  /** The workspace when the project may use `service` with it now. */
  const requireService = (projectId: ProjectId, service: SlackProjectService) =>
    Effect.gen(function* () {
      const state = yield* Ref.get(stateRef);
      const held = yield* Ref.get(tokenRef);
      const workspace = workspaceOf(state);
      if (workspace?.needsSignIn === true) return yield* fail(SIGN_IN_AGAIN);
      if (state.clientId === null || workspace === undefined || held?.teamId !== workspace.teamId) {
        return yield* fail(NOT_CONNECTED);
      }
      if (!projectSlackServices(state, projectId, workspace.teamId).includes(service)) {
        return yield* fail(notTurnedOn(service));
      }
      return workspace;
    });

  const projectAccess = (
    projectId: ProjectId,
    allowedSources?: ReadonlyArray<PersonalDataSource> | undefined,
  ) =>
    Effect.gen(function* () {
      const state = yield* Ref.get(stateRef);
      const held = yield* Ref.get(tokenRef);
      const workspace = workspaceOf(state);
      const fromOtherMachine = allowedSources !== undefined;
      const sourceAllowed = !fromOtherMachine || allowedSources.includes("slack");
      const base = {
        workspace: null,
        user: null,
        services: [],
        missingScopes: [],
      };
      if (state.clientId === null) {
        return {
          ...base,
          connectionState: "not_configured",
          guidance: `Slack is not set up on this machine. The user can connect a workspace under ${SLACK_SETTINGS_PATH}.`,
        } satisfies SlackProjectStatus;
      }
      if (workspace?.needsSignIn === true) {
        return {
          ...base,
          connectionState: "needs_sign_in",
          guidance: SIGN_IN_AGAIN,
        } satisfies SlackProjectStatus;
      }
      if (workspace === undefined || held?.teamId !== workspace.teamId) {
        return {
          ...base,
          connectionState: "signed_out",
          guidance: NOT_CONNECTED,
        } satisfies SlackProjectStatus;
      }
      if (!sourceAllowed) {
        return {
          ...base,
          connectionState: "project_access_required",
          guidance: `Slack on this machine is personal data. Work started from another machine cannot read it until this machine's owner allows it under ${SLACK_SETTINGS_PATH} > Other machines.`,
        } satisfies SlackProjectStatus;
      }
      const granted = projectSlackServices(state, projectId, workspace.teamId);
      // Other machines' work may read when allowed, and never sends.
      const services = fromOtherMachine ? granted.filter((service) => service === "read") : granted;
      const named = {
        workspace: workspace.name,
        user: workspace.userName,
        missingScopes: missingSlackScopes(workspace.grantedScopes),
      };
      if (services.length === 0) {
        return {
          ...named,
          services,
          connectionState: "project_access_required",
          guidance: notTurnedOn("read"),
        } satisfies SlackProjectStatus;
      }
      return {
        ...named,
        services,
        connectionState: "connected",
        guidance: [
          services.includes("read")
            ? "Search with studio_slack_search; read a channel with studio_slack_read_channel and a thread with studio_slack_read_thread."
            : "This project may propose messages but not read Slack.",
          services.includes("send")
            ? "To post, show the exact text with studio_slack_propose_send; it is sent only after the person presses Send on that card."
            : "Sending is off for this project.",
        ].join(" "),
      } satisfies SlackProjectStatus;
    });

  // --- Reads -----------------------------------------------------------------

  /** Display names for these ids, looked up once per sign-in; unknown ones stay ids. */
  const namesFor = (token: Redacted.Redacted<string>, ids: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const missing = [...new Set(ids)].filter((id) => !names.has(id)).slice(0, MAX_NAME_LOOKUPS);
      yield* Effect.forEach(
        missing,
        (user) =>
          api.usersInfo({ token, user }).pipe(
            Effect.tap((found) => Effect.sync(() => names.set(user, found.name))),
            Effect.catch((error) =>
              error.code === "user_not_found"
                ? Effect.sync(() => names.set(user, null))
                : Effect.void,
            ),
          ),
        { concurrency: 4, discard: true },
      );
      return names as ReadonlyMap<string, string | null>;
    });

  const channelByName = (token: Redacted.Redacted<string>, name: string) =>
    Effect.gen(function* () {
      const cached = channelsByName.get(name);
      if (cached !== undefined) return cached;
      let cursor: string | null = null;
      for (let page = 0; page < MAX_CHANNEL_PAGES; page += 1) {
        const listed: {
          readonly channels: ReadonlyArray<SlackApi.SlackChannel>;
          readonly nextCursor: string | null;
        } = yield* api.conversationsList({ token, cursor });
        for (const channel of listed.channels) {
          if (channel.name !== null && !channel.isDirect) {
            channelsByName.set(channel.name.toLowerCase(), { id: channel.id, name: channel.name });
          }
        }
        const found = channelsByName.get(name);
        if (found !== undefined) return found;
        cursor = listed.nextCursor;
        if (cursor === null) break;
      }
      return null;
    });

  const BAD_CHANNEL =
    "Name a channel as #name, by its id (such as C0123ABCD), or with a Slack message link.";

  /** The channel a reference names, with its name when Slack gives it. */
  const resolveWith = (token: Redacted.Redacted<string>, reference: string) =>
    Effect.gen(function* () {
      const parsed = parseSlackChannelReference(reference);
      if (parsed.type === "invalid") return { error: BAD_CHANNEL } as const;
      if (parsed.type === "name") {
        const found = yield* channelByName(token, parsed.name);
        return found === null
          ? ({
              error: `Slack has no channel #${parsed.name} that the signed-in person can see.`,
            } as const)
          : ({ channel: found, parsed } as const);
      }
      const info = yield* api.conversationsInfo({ token, channel: parsed.id });
      // A group direct message has a G id like an old private channel; the owner chose no DM access.
      if (info.isDirect) return { error: DIRECT_REFUSED } as const;
      return { channel: { id: info.id, name: info.name }, parsed } as const;
    });

  const resolved = <A>(
    token: Redacted.Redacted<string>,
    reference: string,
    use: (
      channel: SlackChannelView,
      parsed: ReturnType<typeof parseSlackChannelReference>,
    ) => Effect.Effect<A, SlackApi.SlackApiError | SlackError>,
  ) =>
    resolveWith(token, reference).pipe(
      Effect.flatMap((found) =>
        "error" in found ? fail(found.error) : use(found.channel, found.parsed),
      ),
    );

  const resolveChannel = (projectId: ProjectId, channel: string, service: SlackProjectService) =>
    Effect.gen(function* () {
      const workspace = yield* requireService(projectId, service);
      const found = yield* withToken(workspace.teamId, (token) =>
        resolved(token, channel, (resolvedChannel) => Effect.succeed(resolvedChannel)),
      );
      return { workspace: workspace.name, teamId: workspace.teamId, channel: found };
    });

  const search = (
    projectId: ProjectId,
    input: { readonly query: string; readonly count?: number | undefined },
  ) =>
    Effect.gen(function* () {
      const workspace = yield* requireService(projectId, "read");
      const query = input.query.trim().slice(0, QUERY_MAX_CHARS);
      if (query === "") return yield* fail("Give words to search Slack for.");
      const count = clampSlackCount(input.count, 10, SLACK_SEARCH_MAX_RESULTS);
      return yield* withToken(workspace.teamId, (token) =>
        Effect.gen(function* () {
          const found = yield* api.searchMessages({ token, query, count });
          // `search:read` reaches direct messages too; the owner chose no DM access.
          const matches = found.matches.filter((match) => !match.channel.isDirect).slice(0, count);
          const known = yield* namesFor(token, matches.flatMap(slackMessageUserIds));
          return {
            workspace: workspace.name,
            query,
            // Slack's total counts direct messages on every page; report only what is returned.
            total: matches.length,
            matches: matches.map((match) => ({
              ...shapeSlackMessage(match, known),
              channel: { id: match.channel.id, name: match.channel.name },
            })),
          } satisfies SlackSearchResult;
        }),
      );
    });

  const shaped = (token: Redacted.Redacted<string>, messages: ReadonlyArray<SlackRawMessage>) =>
    namesFor(token, messages.flatMap(slackMessageUserIds)).pipe(
      Effect.map((known) => messages.map((message) => shapeSlackMessage(message, known))),
    );

  const BAD_TS = "Give Slack times as message timestamps, such as 1712345678.123456.";

  const readChannel = (
    projectId: ProjectId,
    input: {
      readonly channel: string;
      readonly limit?: number | undefined;
      readonly oldest?: string | undefined;
      readonly latest?: string | undefined;
    },
  ) =>
    Effect.gen(function* () {
      const workspace = yield* requireService(projectId, "read");
      if (
        (input.oldest !== undefined && !isSlackTs(input.oldest)) ||
        (input.latest !== undefined && !isSlackTs(input.latest))
      ) {
        return yield* fail(BAD_TS);
      }
      const limit = clampSlackCount(input.limit, 50, SLACK_READ_MAX_MESSAGES);
      return yield* withToken(workspace.teamId, (token) =>
        resolved(token, input.channel, (channel) =>
          Effect.gen(function* () {
            const history = yield* api.conversationsHistory({
              token,
              channel: channel.id,
              limit,
              oldest: input.oldest,
              latest: input.latest,
            });
            // Slack answers newest first; an agent reads a conversation oldest first.
            const messages = yield* shaped(token, history.messages.slice(0, limit).toReversed());
            return {
              workspace: workspace.name,
              channel,
              threadTs: null,
              messages,
              hasMore: history.hasMore || history.messages.length > limit,
              historyLimited: history.historyLimited,
              notice: history.historyLimited ? SLACK_HISTORY_LIMITED_NOTICE : null,
            } satisfies SlackReadResult;
          }),
        ),
      );
    });

  const readThread = (
    projectId: ProjectId,
    input: { readonly channel: string; readonly threadTs?: string | undefined },
  ) =>
    Effect.gen(function* () {
      const workspace = yield* requireService(projectId, "read");
      if (input.threadTs !== undefined && !isSlackTs(input.threadTs)) return yield* fail(BAD_TS);
      return yield* withToken(workspace.teamId, (token) =>
        resolved(token, input.channel, (channel, parsed) =>
          Effect.gen(function* () {
            const threadTs =
              input.threadTs ??
              (parsed.type === "permalink" ? (parsed.threadTs ?? parsed.ts) : undefined);
            if (threadTs === undefined) {
              return yield* fail(
                "Name the thread by its parent message's timestamp (threadTs), or pass a link to a message in it.",
              );
            }
            const replies = yield* api.conversationsReplies({
              token,
              channel: channel.id,
              ts: threadTs,
              limit: SLACK_READ_MAX_MESSAGES,
            });
            const kept = replies.messages.slice(0, SLACK_READ_MAX_MESSAGES);
            return {
              workspace: workspace.name,
              channel,
              threadTs,
              messages: yield* shaped(token, kept),
              hasMore: replies.hasMore || replies.messages.length > kept.length,
              historyLimited: false,
              notice: null,
            } satisfies SlackReadResult;
          }),
        ),
      );
    });

  const postMessage = (
    projectId: ProjectId,
    input: {
      readonly channel: string;
      readonly text: string;
      readonly threadTs?: string | undefined;
      readonly teamId: string;
    },
  ) =>
    Effect.gen(function* () {
      const workspace = yield* requireService(projectId, "send");
      if (workspace.teamId !== input.teamId) return yield* fail(WORKSPACE_CHANGED);
      if (input.text.trim() === "") return yield* fail("The message is empty.");
      if (input.text.length > SLACK_MESSAGE_MAX_CHARS) {
        return yield* fail(
          `A Slack message here is at most ${SLACK_MESSAGE_MAX_CHARS} characters.`,
        );
      }
      if (input.threadTs !== undefined && !isSlackTs(input.threadTs)) return yield* fail(BAD_TS);
      return yield* withToken(input.teamId, (token) =>
        resolved(token, input.channel, (channel) =>
          Effect.gen(function* () {
            const posted = yield* api.chatPostMessage({
              token,
              channel: channel.id,
              text: input.text,
              threadTs: input.threadTs,
            });
            // The message is out; a missing link does not undo it.
            const permalink = yield* api
              .chatGetPermalink({ token, channel: posted.channel, ts: posted.ts })
              .pipe(Effect.orElseSucceed(() => null));
            return {
              workspace: workspace.name,
              channel,
              ts: posted.ts,
              permalink,
            } satisfies SlackPosted;
          }),
        ),
      );
    });

  return SlackAccountService.of({
    status,
    configureClient,
    startSignIn,
    completeSignIn: (input) => completeSignIn(input).pipe(Effect.map((result) => result.status)),
    callbackPage: renderCallback,
    setProjectAccess,
    disconnect,
    remove,
    projectAccess,
    resolveChannel,
    search,
    readChannel,
    readThread,
    postMessage,
  });
});

export const layer = Layer.effect(SlackAccountService, make);

/**
 * Saves the Client ID. A new one ends the sign-in (a token belongs to the app
 * that obtained it), so the frozen send copies made under it go too, and so
 * does the writing style learned from Slack (1903).
 */
export const configureClientForgettingCopies = (
  service: SlackAccountService["Service"],
  approvals: SlackSendApproval.SlackSendApproval["Service"],
  writingStyle: WritingStyleService.WritingStyleService["Service"],
  input: SlackConfigureClientInput,
) =>
  Effect.gen(function* () {
    const before = yield* service.status;
    const next = yield* service.configureClient(input);
    if (before.clientId !== null && before.clientId !== input.clientId) {
      const teamId = before.workspace?.teamId ?? null;
      if (teamId !== null) yield* approvals.purgeWorkspace(teamId);
      // Every Slack register: none can be read again without a new sign-in.
      yield* writingStyle.purgeSource("slack");
    }
    return next;
  });

/**
 * Disconnect or Remove, then drop what the signed-in workspace left behind: its frozen
 * send copies and the writing style learned from it (1903). Remove, or a sign-out with
 * no workspace shown (the token was already gone), drops every Slack register: no
 * signed-in workspace is left for one to belong to. A failed sign-out keeps both.
 */
export const signOutForgettingCopies = (
  service: SlackAccountService["Service"],
  approvals: SlackSendApproval.SlackSendApproval["Service"],
  writingStyle: WritingStyleService.WritingStyleService["Service"],
  signOut: Effect.Effect<SlackStatus, SlackError>,
  forget: "workspace" | "all",
) =>
  Effect.gen(function* () {
    const teamId = (yield* service.status).workspace?.teamId ?? null;
    const next = yield* signOut;
    if (teamId !== null) yield* approvals.purgeWorkspace(teamId);
    yield* writingStyle.purgeSource(
      "slack",
      forget === "all" || teamId === null ? undefined : teamId,
    );
    return next;
  });

/**
 * The `slack.*` handlers, registered apart from the rest of the WebSocket API
 * (see `WsSlackRpcGroup`); the group's middleware authorizes every call.
 * Disconnect and Remove also drop the frozen send copies of the workspace that
 * was signed in, so no card outlives the sign-in it was made under.
 */
export const layerRpcHandlers = WsSlackRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const service = yield* SlackAccountService;
    const approvals = yield* SlackSendApproval.SlackSendApproval;
    const writingStyle = yield* WritingStyleService.WritingStyleService;
    const forgettingCopies = (
      signOut: Effect.Effect<SlackStatus, SlackError>,
      forget: "workspace" | "all",
    ) => signOutForgettingCopies(service, approvals, writingStyle, signOut, forget);
    return {
      [SLACK_RPC_METHODS.slackStatus]: () => service.status,
      [SLACK_RPC_METHODS.slackConfigureClient]: (input) =>
        configureClientForgettingCopies(service, approvals, writingStyle, input),
      [SLACK_RPC_METHODS.slackStartSignIn]: () => service.startSignIn,
      [SLACK_RPC_METHODS.slackCompleteSignIn]: (input) => service.completeSignIn(input),
      [SLACK_RPC_METHODS.slackSetProjectAccess]: (input) => service.setProjectAccess(input),
      [SLACK_RPC_METHODS.slackDisconnect]: () => forgettingCopies(service.disconnect, "workspace"),
      [SLACK_RPC_METHODS.slackRemove]: () => forgettingCopies(service.remove, "all"),
    };
  }),
);
