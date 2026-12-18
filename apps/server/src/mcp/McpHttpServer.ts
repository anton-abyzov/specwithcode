import { CoordinatorMessageToolkit } from "./toolkits/coordinatorMessage/tools.ts";
import * as CoordinatorMessageHandlers from "./toolkits/coordinatorMessage/handlers.ts";
// @effect-diagnostics nodeBuiltinImport:off -- the bounded reader resumes and destroys the Node IncomingMessage so a refused body still gets 413.
import * as NodeHttp from "node:http";

import * as NodeStream from "@effect/platform-node/NodeStream";
import { ProjectConnectionsToolkit } from "./toolkits/projectConnections/tools.ts";
import { GoogleToolkit } from "./toolkits/google/tools.ts";
import { DpopFailureReason, TEAM_RULES_REFUSED_HEADER } from "@specweave-studio/contracts";
import * as GoogleHandlers from "./toolkits/google/handlers.ts";
import { SlackToolkit } from "./toolkits/slack/tools.ts";
import * as SlackHandlers from "./toolkits/slack/handlers.ts";
import { WritingStyleToolkit } from "./toolkits/writingStyle/tools.ts";
import * as WritingStyleHandlers from "./toolkits/writingStyle/handlers.ts";
import * as ProjectConnectionsHandlers from "./toolkits/projectConnections/handlers.ts";
import { ProjectPlanToolkit } from "./toolkits/projectPlan/tools.ts";
import * as ProjectPlanHandlers from "./toolkits/projectPlan/handlers.ts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as Tracer from "effect/Tracer";
import type * as Types from "effect/Types";
import { AiError, McpProtocol, McpSchema, McpServer, Tool, Toolkit } from "effect/ai";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { OrchestratorMcpFailure, PreviewAutomationError } from "@specweave-studio/contracts";

import packageJson from "../../package.json" with { type: "json" };
import * as ServerConfig from "../config.ts";
import * as DeviceService from "../device/DeviceService.ts";
import * as AccessRequests from "../access/AccessRequests.ts";
import * as HtmlRender from "../htmlRender/HtmlRender.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as DesignService from "../design/DesignService.ts";
import {
  DesignScreenshotTool,
  DesignScreenshotToolkit,
  DesignToolkit,
} from "./toolkits/design/tools.ts";
import * as DesignHandlers from "./toolkits/design/handlers.ts";
import * as DesignSystems from "../design/systems/adapters.ts";
import { DesignSystemsToolkit } from "./toolkits/designSystems/tools.ts";
import * as DesignSystemsHandlers from "./toolkits/designSystems/handlers.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProcessRunner from "../processRunner.ts";
import { advertisedJsonSchema, compactJsonSchema } from "./advertisedJsonSchema.ts";
import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import * as McpToolAccess from "./McpToolAccess.ts";
import { toolMeta } from "./McpToolMeta.ts";
import * as McpToolVisibility from "./McpToolVisibility.ts";
import { SpecweaveToolkit } from "./toolkits/specweave/tools.ts";
import * as SpecweaveHandlers from "./toolkits/specweave/handlers.ts";
import * as OrchestratorMcpService from "./OrchestratorMcpService.ts";
import { PreviewControlsToolkit } from "./toolkits/previewControls/tools.ts";
import * as PreviewControlsHandlers from "./toolkits/previewControls/handlers.ts";
import { EnvironmentToolkit } from "./toolkits/environment/tools.ts";
import * as EnvironmentHandlers from "./toolkits/environment/handlers.ts";
import { ProjectMemoryToolkit } from "./toolkits/projectMemory/tools.ts";
import * as ProjectMemoryHandlers from "./toolkits/projectMemory/handlers.ts";
import { ProjectKnowledgeToolkit } from "./toolkits/projectKnowledge/tools.ts";
import * as ProjectKnowledgeHandlers from "./toolkits/projectKnowledge/handlers.ts";
import { OfficeToolkit } from "./toolkits/office/tools.ts";
import * as OfficeHandlers from "./toolkits/office/handlers.ts";
import { FormToolkit } from "./toolkits/office/form.ts";
import * as FormHandlers from "./toolkits/office/formHandlers.ts";
import { WhiteboardToolkit } from "./toolkits/office/whiteboard.ts";
import * as WhiteboardHandlers from "./toolkits/office/whiteboardHandlers.ts";
import * as DocumentTools from "./toolkits/office/document.ts";
import { ReportToolkit } from "./toolkits/report/tools.ts";
import * as ReportHandlers from "./toolkits/report/handlers.ts";
import { ResetAnnouncementToolkit } from "./toolkits/resetAnnouncements/tools.ts";
import * as ResetAnnouncementHandlers from "./toolkits/resetAnnouncements/handlers.ts";
import { MachinesToolkit } from "./toolkits/machines/tools.ts";
import * as FileTransferHandlers from "./toolkits/fileTransfer/handlers.ts";
import { FileTransferToolkit } from "./toolkits/fileTransfer/tools.ts";
import * as DecisionHandlers from "./toolkits/decision/handlers.ts";
import { DecisionToolkit } from "./toolkits/decision/tools.ts";
import * as MachinesHandlers from "./toolkits/machines/handlers.ts";
import { ProjectToolkit } from "./toolkits/project/tools.ts";
import * as ProjectHandlers from "./toolkits/project/handlers.ts";
import { AttachmentToolkit } from "./toolkits/attachment/tools.ts";
import * as AttachmentHandlers from "./toolkits/attachment/handlers.ts";
import { ThreadToolkit } from "./toolkits/thread/tools.ts";
import * as ThreadHandlers from "./toolkits/thread/handlers.ts";
import * as ThreadMetadataMcpService from "./ThreadMetadataMcpService.ts";
import * as McpSessionRegistry from "./McpSessionRegistry.ts";
import * as PreviewAutomationBroker from "./PreviewAutomationBroker.ts";
import * as OrchestratorHandlers from "./toolkits/orchestrator/handlers.ts";
import { OrchestratorToolkit } from "./toolkits/orchestrator/tools.ts";
import * as PreviewHandlers from "./toolkits/preview/handlers.ts";
import {
  PreviewSnapshotTool,
  PreviewSnapshotToolkit,
  PreviewStandardToolkit,
} from "./toolkits/preview/tools.ts";
import * as WorktreeHandlers from "./toolkits/worktree/handlers.ts";
import { WorktreeToolkit } from "./toolkits/worktree/tools.ts";
import * as WorktreeMcpService from "./WorktreeMcpService.ts";
import * as PullRequestsHandlers from "./toolkits/pullRequests/handlers.ts";
import { PullRequestsToolkit } from "./toolkits/pullRequests/tools.ts";
import * as DeviceHandlers from "./toolkits/device/handlers.ts";
import {
  DeviceScreenshotTool,
  DeviceScreenshotToolkit,
  DeviceStandardToolkit,
} from "./toolkits/device/tools.ts";
import * as HtmlHandlers from "./toolkits/html/handlers.ts";
import * as ChromeHandlers from "./toolkits/chrome/handlers.ts";
import {
  ChromeScreenshotTool,
  ChromeScreenshotToolkit,
  ChromeStandardToolkit,
} from "./toolkits/chrome/tools.ts";
import * as BrowserExtension from "../browserExtension/BrowserExtension.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ComputerUseBroker from "../computerUse/ComputerUseBroker.ts";
import * as ComputerHandlers from "./toolkits/computer/handlers.ts";
import { gateRequest, recordRequestFailure } from "../auth/CredentialFailureLimiter.ts";
import {
  ComputerScreenshotTool,
  ComputerScreenshotToolkit,
  ComputerStandardToolkit,
} from "./toolkits/computer/tools.ts";
import { HtmlPreviewTool, HtmlPreviewToolkit, HtmlRenderToolkit } from "./toolkits/html/tools.ts";

/** Where an MCP client discovers how to sign in (RFC 9728), at this request's own origin. */
const mcpResourceMetadataUrl = (request: HttpServerRequest.HttpServerRequest) =>
  HttpServerRequest.toURL(request).pipe(
    Option.map((url) => `${url.origin}/.well-known/oauth-protected-resource/mcp`),
  );

/**
 * Agents Persi launched carry a registry token and must never be sent into
 * an OAuth flow when it dies: they cannot open a browser, and a sign-in
 * would mint a credential that outlives their session. Only a request that
 * does not look like a provider token is pointed at the OAuth metadata.
 */
const unauthorized = (input: {
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly reapprovalRequired?: boolean;
  readonly presentedToken: boolean;
  readonly offerOAuth: boolean;
}) => {
  const metadataUrl = input.offerOAuth
    ? Option.getOrUndefined(mcpResourceMetadataUrl(input.request))
    : undefined;
  const challenge = [
    "Bearer",
    [
      ...(metadataUrl === undefined ? [] : [`resource_metadata="${metadataUrl}"`]),
      ...(input.presentedToken ? ['error="invalid_token"'] : []),
    ].join(", "),
  ]
    .filter((part) => part.length > 0)
    .join(" ");
  return HttpServerResponse.jsonUnsafe(
    {
      error: "invalid_mcp_credential",
      message: input.reapprovalRequired
        ? "Approve this device again in Persi. Create a new pairing code on the receiving machine and sign in again."
        : !input.presentedToken || input.offerOAuth
          ? "A valid Persi MCP credential is required. For built-in tools, send a new message in the Persi thread to reconnect. Check existing workers before delegating again. Provider sign-in does not issue this credential."
          : "This Persi MCP credential is no longer valid (its thread was archived, deleted or idle too long). Send another message in the thread to reconnect.",
    },
    {
      status: 401,
      headers: {
        "cache-control": "no-store",
        "www-authenticate": challenge,
      },
    },
  );
};

const UNCOUNTED_DPOP_FAILURE_REASONS = new Set<DpopFailureReason>(["time_window", "replay"]);

/** Proof-bound grant verified, but its DPoP proof failed verification (RFC 9449). */
const invalidDpopProof = (reason: DpopFailureReason) =>
  HttpServerResponse.jsonUnsafe(
    {
      error: "invalid_dpop_proof",
      dpopFailureReason: reason,
      message: "The request's DPoP proof could not be verified.",
    },
    {
      status: 401,
      headers: {
        "cache-control": "no-store",
        "www-authenticate": 'DPoP error="invalid_dpop_proof"',
      },
    },
  );

/** Transient server-side error while verifying credentials; never a rejected grant. */
const authUnavailable = () =>
  HttpServerResponse.jsonUnsafe(
    {
      error: "auth_unavailable",
      message: "Authentication is temporarily unavailable. Try again shortly.",
    },
    {
      status: 503,
      headers: { "cache-control": "no-store" },
    },
  );

/** Too many failed credentials from this client: refused before any lookup. */
const tooManyRequests = (retryAfterSeconds: number) =>
  HttpServerResponse.jsonUnsafe(
    {
      error: "rate_limited",
      message: `Too many failed sign-in attempts from this client. Try again in ${String(retryAfterSeconds)} seconds.`,
    },
    {
      status: 429,
      headers: { "cache-control": "no-store", "retry-after": String(retryAfterSeconds) },
    },
  );

/**
 * The most one MCP request may carry. The largest legitimate request is one
 * 2 MiB file chunk as base64 (about 2.8 MB); the ACP bridge allows the same
 * 8 MiB per MCP message (AcpMcpOverAcpBridge.ts).
 */
export const MCP_MAX_REQUEST_BYTES = 8 * 1024 * 1024;

const requestTooLarge = () =>
  HttpServerResponse.jsonUnsafe(
    {
      error: "request_too_large",
      message: `An MCP request may carry at most ${String(MCP_MAX_REQUEST_BYTES)} bytes.`,
    },
    { status: 413, headers: { "cache-control": "no-store" } },
  );

const bodyUnreadable = () =>
  HttpServerResponse.jsonUnsafe(
    { error: "invalid_request", message: "The request body could not be read." },
    { status: 400, headers: { "cache-control": "no-store" } },
  );

/**
 * Throws away the rest of a refused body. A client that is still sending
 * when the socket closes fails with a reset and never sees the 413, so the
 * server reads on without keeping anything, up to one more limit's worth;
 * past that it drops the connection.
 */
const discardRestOfBody = (source: NodeHttp.IncomingMessage) => {
  let discarded = 0;
  const onData = (chunk: Uint8Array) => {
    discarded += chunk.byteLength;
    if (discarded <= MCP_MAX_REQUEST_BYTES) return;
    source.off("data", onData);
    source.destroy();
  };
  source.on("data", onData);
  source.once("end", () => source.off("data", onData));
  source.resume();
};

/** The same request with its body already in memory, so nothing reads the socket again. */
const withBufferedBody = (
  request: HttpServerRequest.HttpServerRequest,
  body: Uint8Array<ArrayBuffer>,
): HttpServerRequest.HttpServerRequest =>
  Object.create(request, {
    arrayBuffer: { value: Effect.succeed(body.buffer) },
    // Keeps a byte order mark, as the platform's own text reader does.
    text: { value: Effect.succeed(new TextDecoder("utf-8", { ignoreBOM: true }).decode(body)) },
    stream: { value: Stream.succeed(body) },
  });

/**
 * Reads a POST body once, refusing it past the limit. The platform's capped
 * reader destroys the socket on overflow, so the client would see a reset
 * instead of the 413; this one stops keeping bytes and answers instead.
 */
const readBoundedBody = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
  const source = request.source;
  const nodeSource = source instanceof NodeHttp.IncomingMessage ? source : undefined;
  const refuse = () => {
    if (nodeSource !== undefined) discardRestOfBody(nodeSource);
    return requestTooLarge();
  };
  const declared = request.headers["content-length"];
  if (declared !== undefined) {
    const length = Number(declared);
    if (!Number.isFinite(length) || length > MCP_MAX_REQUEST_BYTES) return refuse();
  }
  const body: Stream.Stream<Uint8Array, unknown> =
    nodeSource === undefined
      ? request.stream
      : NodeStream.fromReadable({ evaluate: () => nodeSource, closeOnDone: false });
  const chunks: Array<Uint8Array> = [];
  let bytes = 0;
  const read = yield* body.pipe(
    Stream.runForEachWhile((chunk) =>
      Effect.sync(() => {
        bytes += chunk.byteLength;
        if (bytes > MCP_MAX_REQUEST_BYTES) return false;
        chunks.push(chunk);
        return true;
      }),
    ),
    Effect.as(true),
    Effect.catch(() => Effect.succeed(false)),
  );
  if (bytes > MCP_MAX_REQUEST_BYTES) return refuse();
  if (!read) return bodyUnreadable();
  const joined = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return withBufferedBody(request, joined);
});

/**
 * Resolves a bearer token that is not a provider-session token: an OAuth
 * client signed in from outside Studio. Undefined when the token is not one.
 */
export class McpDeviceReapprovalRequired extends Schema.TaggedError<McpDeviceReapprovalRequired>()(
  "McpDeviceReapprovalRequired",
  {},
) {}

/**
 * A presented grant this server signed that has expired or been revoked: a
 * stale client, not a guess, so it never counts toward the failure limit.
 */
export class McpCredentialStale extends Schema.TaggedError<McpCredentialStale>()(
  "McpCredentialStale",
  {},
) {}

/** This machine's Team rules refuse that machine, whatever credential it holds. */
export class McpTeamRulesRefused extends Schema.TaggedError<McpTeamRulesRefused>()(
  "McpTeamRulesRefused",
  { refusal: Schema.String },
) {}

/** The presented proof-bound token verified, but the DPoP proof failed. */
export class McpDpopProofFailed extends Schema.TaggedError<McpDpopProofFailed>()(
  "McpDpopProofFailed",
  { reason: DpopFailureReason },
) {}

/** Transient internal error during credential verification (never invalidates a grant). */
export class McpAuthUnavailable extends Schema.TaggedError<McpAuthUnavailable>()(
  "McpAuthUnavailable",
  {},
) {}

export class McpClientAuthenticator extends Context.Service<
  McpClientAuthenticator,
  {
    readonly authenticate: (
      request: HttpServerRequest.HttpServerRequest,
    ) => Effect.Effect<
      McpInvocationContext.McpInvocationScope | undefined,
      | McpDeviceReapprovalRequired
      | McpCredentialStale
      | McpTeamRulesRefused
      | McpDpopProofFailed
      | McpAuthUnavailable
    >;
  }
>()("specweave-studio/mcp/McpHttpServer/McpClientAuthenticator") {}

type AuthenticatedHttpEffect = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  Types.unhandled,
  McpInvocationContext.McpInvocationContext
>;

type McpAuthMiddleware = (
  httpEffect: AuthenticatedHttpEffect,
) => Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  Types.unhandled,
  HttpServerRequest.HttpServerRequest
>;

export const normalizeMcpHttpResponse = (
  response: HttpServerResponse.HttpServerResponse,
): HttpServerResponse.HttpServerResponse => {
  const bodyIsEmpty =
    response.body._tag === "Empty" ||
    (response.body._tag === "Uint8Array" && response.body.contentLength === 0) ||
    (response.body._tag === "Raw" && response.body.contentLength === 0);
  return response.status === 200 && bodyIsEmpty
    ? HttpServerResponse.setStatus(response, 202)
    : response;
};

// Session tokens are `<payload>.<signature>`; registry tokens are a bare base64url secret.
const looksLikeProviderToken = (token: string) => token.length > 0 && !token.includes(".");

const makeMcpAuthMiddleware = Effect.gen(function* () {
  const registry = yield* McpSessionRegistry.McpSessionRegistry;
  const clients = yield* Effect.serviceOption(McpClientAuthenticator);
  const filterToolList = yield* McpToolVisibility.makeToolListFilter;
  const authenticateRequest = Effect.fn("McpHttpServer.authenticateRequest")(function* (
    request: HttpServerRequest.HttpServerRequest,
  ) {
    const authorization = request.headers.authorization;
    const token =
      authorization?.startsWith("Bearer ") === true
        ? authorization.slice("Bearer ".length).trim()
        : "";
    // A proof-bound grant (another machine reaching this one over
    // Persi). Never a provider token, so only OAuth clients
    // can answer it; the authenticator checks the proof.
    const dpopToken =
      authorization?.startsWith("DPoP ") === true ? authorization.slice("DPoP ".length).trim() : "";
    const presented = token.length > 0 || dpopToken.length > 0;
    const resolved =
      (dpopToken.length === 0 ? yield* registry.resolve(token) : undefined) ??
      (Option.isSome(clients) && presented
        ? yield* clients.value.authenticate(request).pipe(
            Effect.catchTags({
              McpDeviceReapprovalRequired: () => Effect.succeed("reapproval" as const),
              McpCredentialStale: () => Effect.succeed("stale" as const),
              McpTeamRulesRefused: (error) => Effect.succeed(error),
              McpDpopProofFailed: (error) => Effect.succeed(error),
              McpAuthUnavailable: (error) => Effect.succeed(error),
            }),
          )
        : undefined);
    if (typeof resolved === "object" && "_tag" in resolved) {
      if (resolved._tag === "McpTeamRulesRefused") {
        return HttpServerResponse.jsonUnsafe(
          { error: "team_rules", message: resolved.refusal },
          { status: 403, headers: { [TEAM_RULES_REFUSED_HEADER]: "1" } },
        );
      }
      if (resolved._tag === "McpAuthUnavailable") {
        return authUnavailable();
      }
      if (!UNCOUNTED_DPOP_FAILURE_REASONS.has(resolved.reason)) {
        const blocked = yield* gateRequest(request).pipe(
          Effect.as(undefined),
          Effect.catch((error) => Effect.succeed(error)),
        );
        if (blocked !== undefined) return tooManyRequests(blocked.retryAfterSeconds);
        yield* recordRequestFailure(request);
      }
      yield* Effect.logWarning("rejected MCP request with invalid DPoP proof", {
        reason: resolved.reason,
      });
      return invalidDpopProof(resolved.reason);
    }
    const invocation = resolved === "stale" ? undefined : resolved;
    if (invocation === "reapproval")
      return unauthorized({
        request,
        presentedToken: true,
        offerOAuth: true,
        reapprovalRequired: true,
      });
    // A genuine credential is never held back, so clients sharing an egress
    // address cannot lock another machine's MCP calls out; only a presented
    // credential that fails as a guess is gated and counted.
    if (!invocation && presented && resolved !== "stale") {
      const blocked = yield* gateRequest(request).pipe(
        Effect.as(undefined),
        Effect.catch((error) => Effect.succeed(error)),
      );
      if (blocked !== undefined) return tooManyRequests(blocked.retryAfterSeconds);
      yield* recordRequestFailure(request);
    }
    if (!invocation) {
      // Without this the only symptom of a dead credential is the agent
      // quietly losing the whole `studio-code` toolkit for the rest of its
      // session, with nothing on the server to explain why.
      yield* Effect.logWarning("rejected MCP request with an unusable credential", {
        reason: presented ? "unknown_or_expired_token" : "missing_bearer_token",
      });
      return unauthorized({
        request,
        presentedToken: presented,
        offerOAuth:
          Option.isSome(clients) && (dpopToken.length > 0 || !looksLikeProviderToken(token)),
      });
    }
    return invocation;
  });
  // Untraced: a span here would wrap the tool call, and the toolkit annotates
  // the current span with the raw arguments. The HTTP server span covers it.
  return Effect.fnUntraced(function* (httpEffect) {
    const request = yield* HttpServerRequest.HttpServerRequest;
    // No browser page is an MCP client here: a request with an Origin is a
    // page trying its luck (or a rebound DNS name), refused before credentials
    // are looked at. Agents and CLIs send no Origin.
    if (request.headers.origin !== undefined) {
      return HttpServerResponse.jsonUnsafe(
        { error: "forbidden_origin", message: "Browser pages may not call this MCP server." },
        { status: 403, headers: { "cache-control": "no-store" } },
      );
    }
    const admitted = yield* authenticateRequest(request);
    if (HttpServerResponse.isHttpServerResponse(admitted)) return admitted;
    // Only after sign-in, so an unknown caller never makes this server buffer
    // a byte. GET (the event stream) and DELETE carry no body.
    const bounded = request.method === "POST" ? yield* readBoundedBody(request) : request;
    if (HttpServerResponse.isHttpServerResponse(bounded)) return bounded;
    return yield* httpEffect.pipe(
      Effect.provideService(HttpServerRequest.HttpServerRequest, bounded),
      Effect.provideService(McpInvocationContext.McpInvocationContext, admitted),
      // The device a client acts for; tools also read it off the invocation (1327).
      Effect.provideService(ConnectDeviceTrust.RequestDevice, admitted.client?.deviceKey ?? null),
      Effect.map(normalizeMcpHttpResponse),
      // Per-caller tool lists (1483): the SpecWeave tools only where `.specweave/` is.
      Effect.flatMap((response) => filterToolList(bounded, admitted, response)),
    );
  }) satisfies McpAuthMiddleware;
}).pipe(Effect.withSpan("McpHttpServer.makeAuthMiddleware"));

const layerMcpAuthMiddleware = HttpRouter.middleware<{
  provides: McpInvocationContext.McpInvocationContext;
}>()(makeMcpAuthMiddleware).layer;

/**
 * Claude Code moves an MCP result above its output limit to a file and hands
 * the agent a notice instead, so a snapshot that carries the full
 * accessibility tree and page text loses its locators too. Claude Code also
 * shows the model `structuredContent` in place of the text blocks when a
 * result has both, so both carry the same bounded snapshot. Keep it near
 * 20 KB and tell the agent what was cut. The short `omitted` notes may go a
 * little over; the provider limit is far above this.
 */
export const MAX_SNAPSHOT_TEXT_BYTES = 20_000;
const MAX_SNAPSHOT_VISIBLE_TEXT_CHARS = 8_000;
const MAX_SNAPSHOT_ELEMENT_NAME_CHARS = 200;
const MAX_SNAPSHOT_LOG_ENTRIES = 40;
const MAX_SNAPSHOT_LOG_TEXT_CHARS = 500;
const MAX_SNAPSHOT_IDENTIFIER_CHARS = 2_048;

const encodeJsonText = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const utf8Length = (text: string) => Buffer.byteLength(text, "utf8");
const cutText = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)}…` : text;

/** Shortens every string field of a log entry; other fields pass through. */
const cutEntryStrings = <A>(entry: A): A =>
  typeof entry === "object" && entry !== null
    ? (Object.fromEntries(
        Object.entries(entry).map(([key, value]) => [
          key,
          typeof value === "string" ? cutText(value, MAX_SNAPSHOT_LOG_TEXT_CHARS) : value,
        ]),
      ) as A)
    : entry;

const hasLongString = (entry: unknown, max: number) =>
  typeof entry === "object" &&
  entry !== null &&
  Object.values(entry).some((value) => typeof value === "string" && value.length > max);

type SnapshotMetadata = {
  readonly url: string;
  readonly title: string;
  readonly visibleText: string;
  readonly interactiveElements: ReadonlyArray<{
    readonly name: string;
    readonly [key: string]: unknown;
  }>;
  readonly consoleEntries: ReadonlyArray<unknown>;
  readonly networkEntries: ReadonlyArray<unknown>;
  readonly actionTimeline: ReadonlyArray<unknown>;
  readonly [key: string]: unknown;
};

/**
 * Keeps server ARIA refs, drops legacy object trees, shortens page text, names, identifiers,
 * and log strings, keeps only the newest log entries, and finally sheds
 * interactive elements until the JSON fits. Returns the bounded value, its
 * text, and notes on what is missing so the agent can reach for
 * preview_evaluate.
 */
const boundSnapshotMetadata = (metadata: SnapshotMetadata) => {
  const omitted: Array<string> = [];
  const { accessibilityTree, ...withoutTree } = metadata;
  const ariaTree = typeof accessibilityTree === "string" ? accessibilityTree : undefined;
  if (accessibilityTree !== undefined && ariaTree === undefined) {
    omitted.push("accessibilityTree (use interactiveElements locators or preview_evaluate)");
  }
  const tail = <A>(entries: ReadonlyArray<A>, label: string) => {
    if (entries.length > MAX_SNAPSHOT_LOG_ENTRIES) {
      omitted.push(`${entries.length - MAX_SNAPSHOT_LOG_ENTRIES} older ${label}`);
    }
    const kept = entries.slice(-MAX_SNAPSHOT_LOG_ENTRIES);
    if (kept.some((entry) => hasLongString(entry, MAX_SNAPSHOT_LOG_TEXT_CHARS))) {
      omitted.push(`${label} text after ${MAX_SNAPSHOT_LOG_TEXT_CHARS} characters`);
    }
    return kept.map(cutEntryStrings);
  };
  if (
    metadata.url.length > MAX_SNAPSHOT_IDENTIFIER_CHARS ||
    metadata.title.length > MAX_SNAPSHOT_IDENTIFIER_CHARS
  ) {
    omitted.push(`url or title after ${MAX_SNAPSHOT_IDENTIFIER_CHARS} characters`);
  }
  if (
    metadata.interactiveElements.some(
      (element) => element.name.length > MAX_SNAPSHOT_ELEMENT_NAME_CHARS,
    )
  ) {
    omitted.push(`element names longer than ${MAX_SNAPSHOT_ELEMENT_NAME_CHARS} characters`);
  }
  const bounded = {
    ...withoutTree,
    url: cutText(metadata.url, MAX_SNAPSHOT_IDENTIFIER_CHARS),
    title: cutText(metadata.title, MAX_SNAPSHOT_IDENTIFIER_CHARS),
    interactiveElements: metadata.interactiveElements.map((element) => ({
      ...element,
      name: cutText(element.name, MAX_SNAPSHOT_ELEMENT_NAME_CHARS),
    })),
    consoleEntries: tail(metadata.consoleEntries, "console entries"),
    networkEntries: tail(metadata.networkEntries, "network entries"),
    actionTimeline: tail(metadata.actionTimeline, "action timeline entries"),
  };

  // Per-field caps do not sum below the ceiling: three log arrays of 40 capped
  // entries alone can pass 60 KB, and the caps count characters, not bytes.
  // Halve one thing per round until the JSON fits: logs first, then page
  // text, then the locators. The identifier caps bound the rest, so this
  // terminates.
  const shedOrder = [
    "actionTimeline",
    "networkEntries",
    "consoleEntries",
    "interactiveElements",
  ] as const;
  const lists: Record<(typeof shedOrder)[number], ReadonlyArray<unknown>> = {
    interactiveElements: bounded.interactiveElements,
    consoleEntries: bounded.consoleEntries,
    networkEntries: bounded.networkEntries,
    actionTimeline: bounded.actionTimeline,
  };
  const dropped: Record<(typeof shedOrder)[number], number> = {
    interactiveElements: 0,
    consoleEntries: 0,
    networkEntries: 0,
    actionTimeline: 0,
  };
  let visibleTextChars = Math.min(metadata.visibleText.length, MAX_SNAPSHOT_VISIBLE_TEXT_CHARS);
  let ariaTreeChars = Math.min(ariaTree?.length ?? 0, 20_000);
  const value = () => ({
    ...bounded,
    ...(ariaTree === undefined ? {} : { accessibilityTree: cutText(ariaTree, ariaTreeChars) }),
    visibleText: cutText(metadata.visibleText, visibleTextChars),
    ...lists,
  });
  let text = encodeJsonText(value());
  while (utf8Length(text) > MAX_SNAPSHOT_TEXT_BYTES) {
    // Elements carry the locators, so they go last; logs shed newest-last.
    const key =
      shedOrder.find(
        (candidate) => candidate !== "interactiveElements" && lists[candidate].length > 0,
      ) ??
      (visibleTextChars > 0
        ? "visibleText"
        : lists.interactiveElements.length > 0
          ? "interactiveElements"
          : ariaTreeChars > 0
            ? "accessibilityTree"
            : undefined);
    if (key === undefined) break;
    if (key === "visibleText") {
      visibleTextChars = Math.floor(visibleTextChars / 2);
    } else if (key === "accessibilityTree") {
      ariaTreeChars = Math.floor(ariaTreeChars / 2);
    } else {
      const keep = Math.floor(lists[key].length / 2);
      dropped[key] += lists[key].length - keep;
      // slice(-0) keeps everything, so spell out the empty case.
      lists[key] =
        keep === 0
          ? []
          : key === "interactiveElements"
            ? lists[key].slice(0, keep)
            : lists[key].slice(-keep);
    }
    text = encodeJsonText(value());
  }
  if (visibleTextChars < metadata.visibleText.length) {
    omitted.push(
      `visibleText after ${visibleTextChars} characters (use preview_evaluate for more)`,
    );
  }
  if (ariaTree !== undefined && ariaTreeChars < ariaTree.length) {
    omitted.push(`accessibilityTree after ${ariaTreeChars} characters`);
  }
  for (const key of shedOrder) {
    if (dropped[key] > 0) {
      omitted.push(`${dropped[key]} of ${bounded[key].length} ${key}`);
    }
  }
  return { value: value(), text, omitted };
};

export class PreviewScreenshotSaveError extends Schema.TaggedError<PreviewScreenshotSaveError>()(
  "PreviewScreenshotSaveError",
  { screenshotPath: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not save preview screenshot to ${this.screenshotPath}.`;
  }
}

const MAX_SCREENSHOT_SITE_SLUG_LENGTH = 40;

/** Hostname reduced to a filename-safe slug, matching the desktop's own screenshot names. */
const screenshotSiteSlug = (rawUrl: string): string => {
  try {
    const slug = new URL(rawUrl).hostname
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, MAX_SCREENSHOT_SITE_SLUG_LENGTH)
      .replace(/-+$/g, "");
    return slug || "site";
  } catch {
    return "site";
  }
};

/** Writes the snapshot PNG under the browser artifacts directory and returns its path. */
const saveScreenshot = Effect.fn("McpHttpServer.saveScreenshot")(function* (
  pageUrl: string,
  data: Uint8Array,
) {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const millis = yield* Clock.currentTimeMillis;
  const crypto = yield* Crypto.Crypto;
  // Two saves in the same millisecond must not overwrite each other.
  const unique = (yield* crypto.randomUUIDv4.pipe(Effect.orDie)).slice(0, 8);
  const fileName = `browser-screenshot-${screenshotSiteSlug(pageUrl)}-${millis.toString(36)}-${unique}.png`;
  const screenshotPath = path.join(config.browserArtifactsDir, fileName);
  yield* fileSystem.makeDirectory(config.browserArtifactsDir, { recursive: true }).pipe(
    Effect.andThen(fileSystem.writeFile(screenshotPath, data)),
    Effect.mapError((cause) => new PreviewScreenshotSaveError({ screenshotPath, cause })),
  );
  return screenshotPath;
});

/**
 * Hosted clients send null for optional fields from the full JSON codec schema
 * previously advertised by MCP. Keep those inputs compatible even when the
 * advertised schema is compacted. Standard preview tools keep their original
 * strict target validation; image tools retain their nullable display options.
 */
const decodeAsAdvertised = <Tools extends Record<string, Tool.Any>>(
  toolkit: Toolkit.Toolkit<Tools>,
): Toolkit.Toolkit<Tools> =>
  // The clones keep each tool's id, name and decoded parameter type, so handlers still match.
  Toolkit.make(
    ...Object.values(toolkit.tools).map((tool) =>
      tool.setParameters(Schema.toCodecJson(tool.parametersSchema)),
    ),
  ) as unknown as Toolkit.Toolkit<Tools>;

const isPreviewAutomationError = Schema.is(PreviewAutomationError);

const previewSnapshotFailure = <E>(cause: Cause.Cause<E>) => {
  if (Cause.hasInterrupts(cause) || cause.reasons.some(Cause.isDieReason)) {
    return Effect.failCause(cause).pipe(Effect.orDie);
  }
  const failures = cause.reasons.filter(Cause.isFailReason);
  const firstFailure = failures[0]?.error;
  const errorTag =
    typeof firstFailure === "object" &&
    firstFailure !== null &&
    "_tag" in firstFailure &&
    typeof firstFailure._tag === "string"
      ? firstFailure._tag
      : "PreviewSnapshotError";
  // Preview errors build their message on the server, never from page output,
  // and it tells the agent what to do next, such as falling back to a shell browser.
  const message = isPreviewAutomationError(firstFailure) ? firstFailure.message : undefined;
  const result = new McpSchema.CallToolResult({
    isError: true,
    structuredContent: {
      error: {
        _tag: errorTag,
        operation: "snapshot",
        failureCount: failures.length,
        ...(message === undefined ? {} : { message }),
      },
    },
    // Some clients show only the text content and others only structuredContent, so both carry it.
    content: [{ type: "text", text: `Preview snapshot failed: ${message ?? `${errorTag}.`}` }],
  });
  return Effect.logWarning("preview snapshot failed", {
    operation: "snapshot",
    errorTag,
    failureCount: failures.length,
  }).pipe(Effect.as(result));
};

const registerPreviewSnapshot = Effect.fn("McpHttpServer.registerPreviewSnapshot")(function* () {
  const server = yield* McpServer.McpServer;
  const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  // The MCP tool runner only supplies the client, so hand the save path its services here.
  const saveServices = yield* Effect.context<
    ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path | Crypto.Crypto
  >();
  const built = yield* decodeAsAdvertised(PreviewSnapshotToolkit);
  const tool = PreviewSnapshotTool;
  yield* server.addTool({
    tool: new McpSchema.Tool({
      name: tool.name,
      description: Tool.getDescription(tool),
      inputSchema: advertisedJsonSchema(tool),
      annotations: {
        ...Context.getOption(tool.annotations, Tool.Title).pipe(
          Option.map((title) => ({ title })),
          Option.getOrUndefined,
        ),
        readOnlyHint: Context.get(tool.annotations, Tool.Readonly),
        destructiveHint: Context.get(tool.annotations, Tool.Destructive),
        idempotentHint: Context.get(tool.annotations, Tool.Idempotent),
        openWorldHint: Context.get(tool.annotations, Tool.OpenWorld),
      },
    }),
    annotations: tool.annotations,
    handle: (payload) =>
      Effect.withFiber((fiber) => {
        const invocation = Context.getUnsafe(
          fiber.context,
          McpInvocationContext.McpInvocationContext,
        );
        return built.handle("preview_snapshot", payload).pipe(
          Stream.unwrap,
          Stream.run(Sink.last()),
          Effect.flatMap(Effect.fromOption),
          Effect.provideService(PreviewAutomationBroker.PreviewAutomationBroker, broker),
          Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
          Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
          Effect.flatMap(({ encodedResult }) =>
            Effect.gen(function* () {
              const snapshot = encodedResult as SnapshotMetadata & {
                readonly url: string;
                readonly screenshot: {
                  readonly mimeType: "image/png";
                  readonly data: string;
                  readonly width: number;
                  readonly height: number;
                };
              };
              const { screenshot, ...page } = snapshot;
              const png = new Uint8Array(Buffer.from(screenshot.data, "base64"));
              const screenshotPath =
                payload?.save === true ? yield* saveScreenshot(snapshot.url, png) : undefined;
              if (screenshotPath !== undefined && payload?.includeImage === false) {
                // The agent only wants a file to show the user. The url keeps the site icon on the tool row.
                const saved = {
                  url: cutText(snapshot.url, MAX_SNAPSHOT_IDENTIFIER_CHARS),
                  screenshotPath,
                };
                return new McpSchema.CallToolResult({
                  isError: false,
                  structuredContent: saved,
                  content: [{ type: "text", text: encodeJsonText(saved) }],
                });
              }
              const metadata = {
                ...page,
                screenshot: {
                  mimeType: screenshot.mimeType,
                  width: screenshot.width,
                  height: screenshot.height,
                },
                ...(screenshotPath === undefined ? {} : { screenshotPath }),
              };
              const bounded = boundSnapshotMetadata(metadata);
              return new McpSchema.CallToolResult({
                isError: false,
                structuredContent:
                  bounded.omitted.length === 0
                    ? bounded.value
                    : { ...bounded.value, omitted: bounded.omitted },
                content: [
                  // Keep the page identity readable even if a provider truncates the snapshot.
                  {
                    type: "text",
                    text: encodeJsonText({
                      url: cutText(snapshot.url, MAX_SNAPSHOT_IDENTIFIER_CHARS),
                    }),
                  },
                  { type: "text", text: bounded.text },
                  ...(bounded.omitted.length === 0
                    ? []
                    : [
                        {
                          type: "text" as const,
                          text: `Snapshot text was bounded. Omitted: ${bounded.omitted.join("; ")}.`,
                        },
                      ]),
                  ...(payload?.includeImage === false
                    ? []
                    : [{ type: "image" as const, data: png, mimeType: screenshot.mimeType }]),
                ],
              });
            }),
          ),
          Effect.provide(saveServices),
          Effect.matchCauseEffect({
            onFailure: previewSnapshotFailure,
            onSuccess: Effect.succeed,
          }),
        );
      }),
  });
});

interface ImageToolResult {
  readonly screenshot: {
    readonly mimeType: "image/png" | "image/jpeg";
    readonly data: string;
    readonly width: number;
    readonly height: number;
  };
  readonly [key: string]: unknown;
}

/**
 * Failures surface only their tag unless the tool describes them: the remote
 * message may carry renderer or device output the agent should not see, and
 * the tag is what it can act on. A describer returns a server-built message.
 */
const imageToolFailure =
  <E>(toolName: string, operation: string, failureText: string | ((error: E) => string)) =>
  (cause: Cause.Cause<E>) => {
    if (Cause.hasInterrupts(cause) || cause.reasons.some(Cause.isDieReason)) {
      return Effect.failCause(cause).pipe(Effect.orDie);
    }
    const failures = cause.reasons.filter(Cause.isFailReason);
    const firstFailure = failures[0]?.error;
    const errorTag =
      typeof firstFailure === "object" &&
      firstFailure !== null &&
      "_tag" in firstFailure &&
      typeof firstFailure._tag === "string"
        ? firstFailure._tag
        : `${toolName}Error`;
    const message =
      typeof failureText === "string" || failures[0] === undefined
        ? undefined
        : failureText(failures[0].error);
    const result = new McpSchema.CallToolResult({
      isError: true,
      structuredContent: {
        error: {
          _tag: errorTag,
          operation,
          failureCount: failures.length,
          ...(message === undefined ? {} : { message }),
        },
      },
      // Some clients show only the text content and others only structuredContent, so both carry it.
      content: [
        {
          type: "text",
          text: typeof failureText === "string" ? failureText : (message ?? `${toolName} failed.`),
        },
      ],
    });
    return Effect.logWarning(`${toolName} failed`, {
      operation,
      errorTag,
      failureCount: failures.length,
    }).pipe(Effect.as(result));
  };

/**
 * `McpServer.toolkit` serializes every result as JSON text, which is the
 * wrong shape for a screenshot: the model needs image content. Tools whose
 * result carries a `screenshot` field are registered by hand so the PNG goes
 * out as an image block and the rest of the payload as JSON metadata.
 */
const registerImageTool = <T extends Tool.Any, E, R>(
  tool: T,
  handle: (payload: Tool.Parameters<T>) => Effect.Effect<{ readonly encodedResult: unknown }, E, R>,
  provide: (
    effect: Effect.Effect<{ readonly encodedResult: unknown }, E, R>,
  ) => Effect.Effect<
    { readonly encodedResult: unknown },
    E,
    McpInvocationContext.McpInvocationContext
  >,
  operation: string,
  failureText: string | ((error: E) => string),
) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    yield* server.addTool({
      tool: new McpSchema.Tool({
        name: tool.name,
        description: Tool.getDescription(tool),
        inputSchema: advertisedJsonSchema(tool),
        annotations: {
          ...Context.getOption(tool.annotations, Tool.Title).pipe(
            Option.map((title) => ({ title })),
            Option.getOrUndefined,
          ),
          readOnlyHint: Context.get(tool.annotations, Tool.Readonly),
          destructiveHint: Context.get(tool.annotations, Tool.Destructive),
          idempotentHint: Context.get(tool.annotations, Tool.Idempotent),
          openWorldHint: Context.get(tool.annotations, Tool.OpenWorld),
        },
      }),
      annotations: tool.annotations,
      handle: (payload) =>
        Effect.withFiber((fiber) => {
          const invocation = Context.getUnsafe(
            fiber.context,
            McpInvocationContext.McpInvocationContext,
          );
          return provide(handle(payload as Tool.Parameters<T>)).pipe(
            Effect.provideService(McpInvocationContext.McpInvocationContext, invocation),
            Effect.matchCauseEffect({
              onFailure: imageToolFailure(tool.name, operation, failureText),
              onSuccess: ({ encodedResult }) => {
                const { screenshot, ...rest } = encodedResult as ImageToolResult;
                const includeImage =
                  (payload as { readonly includeImage?: boolean } | undefined)?.includeImage !==
                  false;
                const metadata = {
                  ...rest,
                  screenshot: {
                    mimeType: screenshot.mimeType,
                    width: screenshot.width,
                    height: screenshot.height,
                  },
                };
                return Effect.succeed(
                  new McpSchema.CallToolResult({
                    isError: false,
                    structuredContent: metadata,
                    content: [
                      { type: "text", text: JSON.stringify(metadata) },
                      ...(includeImage
                        ? [
                            {
                              type: "image" as const,
                              data: new Uint8Array(Buffer.from(screenshot.data, "base64")),
                              mimeType: screenshot.mimeType,
                            },
                          ]
                        : []),
                    ],
                  }),
                );
              },
            }),
          );
        }),
    });
  });

const registerDeviceScreenshot = Effect.fn("McpHttpServer.registerDeviceScreenshot")(function* () {
  const devices = yield* DeviceService.DeviceService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const accessRequests = yield* AccessRequests.AccessRequests;
  const built = yield* decodeAsAdvertised(DeviceScreenshotToolkit);
  yield* registerImageTool(
    DeviceScreenshotTool,
    (payload) =>
      built
        .handle("device_screenshot", payload)
        .pipe(Stream.unwrap, Stream.run(Sink.last()), Effect.flatMap(Effect.fromOption)),
    (effect) =>
      effect.pipe(
        Effect.provideService(DeviceService.DeviceService, devices),
        Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
        Effect.provideService(AccessRequests.AccessRequests, accessRequests),
      ),
    "screenshot",
    // Access and "no device open" refusals are written for the agent; other device errors are not.
    (error) =>
      (error as { _tag?: unknown })?._tag === "DeviceToolUnavailableError"
        ? (error as { reason: string }).reason
        : "Device screenshot failed.",
  );
});

const registerChromeScreenshot = Effect.fn("McpHttpServer.registerChromeScreenshot")(function* () {
  const extension = yield* BrowserExtension.BrowserExtension;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  // A thread here may take the screenshot in Chrome paired on another machine.
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const built = yield* decodeAsAdvertised(ChromeScreenshotToolkit);
  yield* registerImageTool(
    ChromeScreenshotTool,
    (payload) =>
      built
        .handle("chrome_screenshot", payload)
        .pipe(Stream.unwrap, Stream.run(Sink.last()), Effect.flatMap(Effect.fromOption)),
    (effect) =>
      effect.pipe(
        Effect.provideService(BrowserExtension.BrowserExtension, extension),
        Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
        Effect.provideService(ServerEnvironment.ServerEnvironment, environment),
      ),
    "screenshot",
    // Chrome tool errors, and failures from the machine whose Chrome this was, are written by
    // a server for the agent.
    (error) => {
      const { reason, message } = (error ?? {}) as { reason?: unknown; message?: unknown };
      return typeof reason === "string"
        ? reason
        : typeof message === "string" && message !== ""
          ? message
          : "Chrome screenshot failed.";
    },
  );
});

const registerComputerScreenshot = Effect.fn("McpHttpServer.registerComputerScreenshot")(
  function* () {
    const broker = yield* ComputerUseBroker.ComputerUseBroker;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const accessRequests = yield* AccessRequests.AccessRequests;
    const orchestrator = yield* OrchestratorMcpService.OrchestratorMcpService;
    const built = yield* decodeAsAdvertised(ComputerScreenshotToolkit);
    yield* registerImageTool(
      ComputerScreenshotTool,
      (payload) =>
        built
          .handle("computer_screenshot", payload)
          .pipe(Stream.unwrap, Stream.run(Sink.last()), Effect.flatMap(Effect.fromOption)),
      (effect) =>
        effect.pipe(
          Effect.provideService(ComputerUseBroker.ComputerUseBroker, broker),
          Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
          Effect.provideService(AccessRequests.AccessRequests, accessRequests),
          Effect.provideService(OrchestratorMcpService.OrchestratorMcpService, orchestrator),
        ),
      "screenshot",
      // Computer tool errors are written by the server and the desktop app for the agent.
      (error) =>
        typeof (error as { reason?: unknown })?.reason === "string"
          ? (error as { reason: string }).reason
          : "Computer screenshot failed.",
    );
  },
);

const isOrchestratorMcpFailure = Schema.is(OrchestratorMcpFailure);

const registerHtmlPreview = Effect.fn("McpHttpServer.registerHtmlPreview")(function* () {
  const htmlRender = yield* HtmlRender.HtmlRender;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const built = yield* decodeAsAdvertised(HtmlPreviewToolkit);
  yield* registerImageTool(
    HtmlPreviewTool,
    (payload) =>
      built
        .handle("html_preview", payload)
        .pipe(Stream.unwrap, Stream.run(Sink.last()), Effect.flatMap(Effect.fromOption)),
    (effect) =>
      effect.pipe(
        Effect.provideService(HtmlRender.HtmlRender, htmlRender),
        Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
      ),
    "preview",
    // Parameter errors and HTML render errors are both written by the server for the agent.
    (error) =>
      isOrchestratorMcpFailure(error) || AiError.isAiError(error)
        ? error.message
        : "HTML preview failed.",
  );
});

const registerDesignScreenshot = Effect.fn("McpHttpServer.registerDesignScreenshot")(function* () {
  const designs = yield* DesignService.DesignService;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const environment = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const built = yield* decodeAsAdvertised(DesignScreenshotToolkit);
  yield* registerImageTool(
    DesignScreenshotTool,
    (payload) =>
      built
        .handle("design_screenshot", payload)
        .pipe(Stream.unwrap, Stream.run(Sink.last()), Effect.flatMap(Effect.fromOption)),
    (effect) =>
      effect.pipe(
        Effect.provideService(DesignService.DesignService, designs),
        Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
        Effect.provideService(ManagedProjectFolders.ManagedProjectFolders, folders),
        Effect.provideService(ServerEnvironment.ServerEnvironmentIdentity, environment),
      ),
    "screenshot",
    // Design failures are written by the server for the agent. Image tools cannot return a
    // structured failure, so the text starts with the same code the other design tools return.
    (error) =>
      isOrchestratorMcpFailure(error)
        ? `${error.code}: ${error.message}`
        : AiError.isAiError(error)
          ? `invalid_request: ${error.message}`
          : "orchestration_error: Design screenshot failed.",
  );
});

/**
 * `McpServer.registerToolkit` advertises the full codec schema; agents get the compact one.
 * Only the advertised schema changes: the toolkit still decodes with its own schema.
 */
const withAdvertisedSchemas = <A, E, R>(registration: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const advertisingServer = McpServer.McpServer.of({
      ...server,
      addTool: (options) =>
        server.addTool({
          ...options,
          tool: new McpSchema.Tool({
            ...options.tool,
            inputSchema: compactJsonSchema(options.tool.inputSchema),
          }),
        }),
    });
    return yield* registration.pipe(Effect.provideService(McpServer.McpServer, advertisingServer));
  });

/** Each tool call gets a span named for its tool; arguments stay out, as they carry prompts and IDs. */
const withToolSpans = <A, E, R>(registration: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const tracingServer = McpServer.McpServer.of({
      ...server,
      addTool: (options) => {
        const name = options.tool.name;
        return server.addTool({
          ...options,
          // The toolkit annotates the current span with the raw arguments, so
          // the handler runs under an external reference to the tool span:
          // its spans still nest there, and that annotation lands nowhere.
          handle: (payload) =>
            Effect.useSpan(
              `mcp.tool.${name}`,
              {
                attributes: {
                  "rpc.system": "mcp",
                  "rpc.method": "tools/call",
                  "mcp.tool.name": name,
                },
              },
              (span) =>
                options.handle(payload).pipe(
                  Effect.withParentSpan(
                    Tracer.externalSpan({
                      spanId: span.spanId,
                      traceId: span.traceId,
                      sampled: span.sampled,
                    }),
                  ),
                ),
            ),
        });
      },
    });
    return yield* registration.pipe(Effect.provideService(McpServer.McpServer, tracingServer));
  });

/** Each tool's `_meta` (`McpToolMeta`, 1483); a tool with none is added as it is. */
const withToolMeta = <A, E, R>(registration: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const server = yield* McpServer.McpServer;
    const metaServer = McpServer.McpServer.of({
      ...server,
      addTool: (options) => {
        const meta = toolMeta(options.tool.name);
        if (Object.keys(meta).length === 0) return server.addTool(options);
        return server.addTool({
          ...options,
          tool: new McpSchema.Tool({ ...options.tool, _meta: { ...options.tool._meta, ...meta } }),
        });
      },
    });
    return yield* registration.pipe(Effect.provideService(McpServer.McpServer, metaServer));
  });

/**
 * `McpServer.toolkit` for handlers that declared their access (see
 * `McpToolAccess`). Every toolkit on `/mcp` registers through this.
 */
export const toolkitRegistration = <Tools extends Record<string, Tool.Any>, EX, RX>(
  toolkit: Toolkit.Toolkit<Tools>,
  handlers: McpToolAccess.HandlersLayer<Tools, EX, RX>,
  inputDecoding: "json" | "schema" = "json",
) =>
  Layer.effectDiscard(
    withToolSpans(
      withToolMeta(
        withAdvertisedSchemas(
          McpServer.registerToolkit(
            inputDecoding === "json" ? decodeAsAdvertised(toolkit) : toolkit,
          ),
        ),
      ),
    ),
  ).pipe(
    Layer.provide(McpServer.McpServer.layer),
    Layer.provide(McpToolAccess.HandlersLayer.layer(handlers)),
  );

/** A hand-registered tool, also only with handlers that declared their access. */
const imageToolRegistration = <Tools extends Record<string, Tool.Any>, A, E, R, EX, RX>(
  register: Effect.Effect<A, E, R>,
  handlers: McpToolAccess.HandlersLayer<Tools, EX, RX>,
) =>
  Layer.effectDiscard(withToolSpans(withToolMeta(register))).pipe(
    Layer.provide(McpToolAccess.HandlersLayer.layer(handlers)),
  );

export const layerDesignToolkit = Layer.mergeAll(
  toolkitRegistration(DesignToolkit, DesignHandlers.layer),
  imageToolRegistration(registerDesignScreenshot(), DesignHandlers.layerScreenshot),
  // Proposals are the server's (server.ts), so the user reviews what agents propose here.
  toolkitRegistration(DesignSystemsToolkit, DesignSystemsHandlers.layer).pipe(
    Layer.provide(DesignSystems.layer),
  ),
).pipe(Layer.provide(DesignService.layerWithRender));

export const layerHtmlToolkit = Layer.mergeAll(
  toolkitRegistration(HtmlRenderToolkit, HtmlHandlers.layerRender),
  imageToolRegistration(registerHtmlPreview(), HtmlHandlers.layerPreview),
).pipe(Layer.provide(HtmlRender.layer));

const layerPreviewStandardToolkitRegistration = toolkitRegistration(
  PreviewStandardToolkit,
  PreviewHandlers.layerStandard,
  // Preview targets retain strict validation: null must not select the current tab.
  "schema",
);

const layerPreviewSnapshotRegistration = imageToolRegistration(
  registerPreviewSnapshot(),
  PreviewHandlers.layerSnapshot,
);

export const layerPreviewToolkit = Layer.mergeAll(
  layerPreviewStandardToolkitRegistration,
  layerPreviewSnapshotRegistration,
);

export const layerOrchestratorToolkit = toolkitRegistration(
  OrchestratorToolkit,
  OrchestratorHandlers.layer,
).pipe(Layer.provide(OrchestratorMcpService.layer), Layer.provide(ThreadMetadataMcpService.layer));

export const layerThreadToolkit = toolkitRegistration(ThreadToolkit, ThreadHandlers.layer);

const layerWorktreeToolkitRegistration = toolkitRegistration(
  WorktreeToolkit,
  WorktreeHandlers.layer,
).pipe(Layer.provide(WorktreeMcpService.layer));

const layerPreviewControlsRegistration = toolkitRegistration(
  PreviewControlsToolkit,
  PreviewControlsHandlers.layer,
);

const layerEnvironmentRegistration = toolkitRegistration(
  EnvironmentToolkit,
  EnvironmentHandlers.layer,
);

// Memory and the knowledge index built from it, registered together.
const layerProjectMemoryRegistration = Layer.mergeAll(
  toolkitRegistration(ProjectMemoryToolkit, ProjectMemoryHandlers.layer),
  toolkitRegistration(ProjectKnowledgeToolkit, ProjectKnowledgeHandlers.layer),
);

const layerProjectRegistration = toolkitRegistration(ProjectToolkit, ProjectHandlers.layer);

const layerAttachmentRegistration = toolkitRegistration(
  AttachmentToolkit,
  AttachmentHandlers.layer,
);

export const layerPullRequestsToolkit = toolkitRegistration(
  PullRequestsToolkit,
  PullRequestsHandlers.layer,
);

const layerDeviceStandardToolkitRegistration = toolkitRegistration(
  DeviceStandardToolkit,
  DeviceHandlers.layerStandard,
);

const layerDeviceScreenshotRegistration = imageToolRegistration(
  registerDeviceScreenshot(),
  DeviceHandlers.layerScreenshot,
);

export const layerDeviceToolkit = Layer.mergeAll(
  layerDeviceStandardToolkitRegistration,
  layerDeviceScreenshotRegistration,
);

export const layerChromeToolkit = Layer.mergeAll(
  toolkitRegistration(ChromeStandardToolkit, ChromeHandlers.layerStandard),
  imageToolRegistration(registerChromeScreenshot(), ChromeHandlers.layerScreenshot),
);

export const layerComputerToolkit = Layer.mergeAll(
  toolkitRegistration(ComputerStandardToolkit, ComputerHandlers.layerStandard),
  imageToolRegistration(registerComputerScreenshot(), ComputerHandlers.layerScreenshot),
);

export const layerMcpTransport = McpServer.layerHttp({
  // MCP serverInfo identity agents already registered; see docs/studio/naming.md.
  name: "SpecWeave Studio",
  version: packageJson.version,
  path: "/mcp",
  protocols: [McpProtocol.v2025_06_18],
}).pipe(Layer.provide(layerMcpAuthMiddleware));

export const layer = Layer.mergeAll(
  layerPreviewToolkit,
  layerOrchestratorToolkit,
  layerThreadToolkit,
  layerAttachmentRegistration,
  layerProjectRegistration,
  toolkitRegistration(MachinesToolkit, MachinesHandlers.layer),
  toolkitRegistration(FileTransferToolkit, FileTransferHandlers.layer),
  toolkitRegistration(DecisionToolkit, DecisionHandlers.layer),
  layerProjectMemoryRegistration,
  toolkitRegistration(ReportToolkit, ReportHandlers.layer),
  toolkitRegistration(ResetAnnouncementToolkit, ResetAnnouncementHandlers.layer),
  toolkitRegistration(OfficeToolkit, OfficeHandlers.layer),
  toolkitRegistration(WhiteboardToolkit, WhiteboardHandlers.layer),
  toolkitRegistration(FormToolkit, FormHandlers.layer),
  toolkitRegistration(DocumentTools.DocumentToolkit, DocumentTools.layer),
  toolkitRegistration(CoordinatorMessageToolkit, CoordinatorMessageHandlers.layer),
  toolkitRegistration(ProjectPlanToolkit, ProjectPlanHandlers.layer),
  toolkitRegistration(ProjectConnectionsToolkit, ProjectConnectionsHandlers.layer),
  toolkitRegistration(GoogleToolkit, GoogleHandlers.layer),
  toolkitRegistration(SlackToolkit, SlackHandlers.layer),
  toolkitRegistration(WritingStyleToolkit, WritingStyleHandlers.layer),
  // The runner is not a server-wide service, and registerToolkit's type does not ask for it.
  toolkitRegistration(SpecweaveToolkit, SpecweaveHandlers.layer).pipe(
    Layer.provide(ProcessRunner.layer),
  ),
  layerEnvironmentRegistration,
  layerPreviewControlsRegistration,
  layerWorktreeToolkitRegistration,
  layerPullRequestsToolkit,
  layerDeviceToolkit,
  layerHtmlToolkit,
  layerDesignToolkit,
  layerChromeToolkit,
  layerComputerToolkit.pipe(Layer.provide(OrchestratorMcpService.layer)),
).pipe(Layer.provideMerge(layerMcpTransport));
