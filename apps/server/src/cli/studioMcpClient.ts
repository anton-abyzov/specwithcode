// Tool results and the token cache are foreign JSON read as unknown, then checked by hand.
// @effect-diagnostics preferSchemaOverJson:off
/**
 * How CLI verbs reach the app's own tools.
 *
 * `thread`, `routine`, `worktree create`, `mcp` and `agent-context` call the
 * same `studio-code` tools an agent inside a thread calls, over the app's
 * `/mcp` endpoint. Nothing is re-implemented here: a verb maps its flags to
 * one tool's arguments, so the tool's own checks, limits and refusals apply.
 *
 * `/mcp` admits MCP client sign-ins, not the local CLI credential. For the app
 * on this machine the CLI asks the running service for an MCP client token
 * through the route `auth mcp-token create` uses, and keeps it owner-only in
 * the home's secrets folder until it expires or is refused. It shows in
 * `auth mcp-token list` as "SpecWithCode CLI" and is revoked there. For
 * another machine the caller passes `--url` and `--token` (or the
 * `SPECWITHCODE_MCP_URL` and `SPECWITHCODE_MCP_TOKEN` variables).
 *
 * @module studioMcpClient
 */
import { AuthMcpClientAccess } from "@specweave-studio/contracts";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Flag, GlobalFlag } from "effect/cli";
import { FetchHttpClient } from "effect/http";

import { writeFileStringAtomically } from "../atomicWrite.ts";
import { isConnectionRefused, responsePayloads } from "../mcp/AcpMcpStdioBridge.ts";
import { baseDirFlag, resolveCliAuthConfig } from "./config.ts";
import {
  bearerHeaders,
  liveServiceAccess,
  liveServiceClient,
  liveServiceRequestError,
} from "./liveService.ts";

const MCP_PROTOCOL_VERSION = "2025-06-18";
/** How long a token the CLI minted for itself lasts. */
export const CLI_MCP_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
/** A cached token this close to its end is replaced instead of used. */
const CLI_MCP_TOKEN_MARGIN_MS = 5 * 60 * 1000;
export const CLI_MCP_TOKEN_LABEL = "SpecWithCode CLI";
export const CLI_MCP_TOKEN_FILE = "cli-mcp-client.json";

export class StudioMcpError extends Schema.TaggedError<StudioMcpError>()("StudioMcpError", {
  kind: Schema.Literals(["not_running", "unauthorized", "transport", "protocol", "tool", "usage"]),
  reason: Schema.String,
  /** A tool refusal's own code, such as `capability_denied`. */
  code: Schema.optional(Schema.String),
}) {
  override get message(): string {
    return this.code === undefined ? this.reason : `${this.reason} (${this.code})`;
  }
}

export interface StudioMcpTarget {
  /** The `/mcp` URL. */
  readonly endpoint: string;
  readonly authorization: string;
}

export interface StudioMcpToolInfo {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: unknown;
  readonly readOnly: boolean;
}

export interface StudioMcpSession {
  readonly endpoint: string;
  readonly listTools: Effect.Effect<ReadonlyArray<StudioMcpToolInfo>, StudioMcpError>;
  /** The tool's result, or a `tool` error carrying its refusal. */
  readonly callTool: (
    name: string,
    args?: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<unknown, StudioMcpError>;
}

export type FetchImplementation = (url: string, init?: RequestInit) => Promise<Response>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `http://host:port` or `http://host:port/` becomes its `/mcp` URL; a URL with a path is kept. */
export const mcpEndpointUrl = (url: string): string => {
  const trimmed = url.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.pathname === "" || parsed.pathname === "/") parsed.pathname = "/mcp";
    return parsed.toString();
  } catch {
    return trimmed;
  }
};

export type ToolOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly code: string; readonly message: string };

/**
 * A `tools/call` result as a value or a refusal. The app's tools answer with
 * `structuredContent`; a declared failure comes back as `isError` with the
 * failure's `{ code, message }` as JSON text.
 */
export const decodeToolResult = (result: unknown): ToolOutcome => {
  if (!isRecord(result)) {
    return { ok: false, code: "invalid_response", message: "The tool returned no result." };
  }
  const content = Array.isArray(result.content) ? result.content : [];
  const text = content
    .filter(
      (part): part is { type: "text"; text: string } =>
        isRecord(part) && part.type === "text" && typeof part.text === "string",
    )
    .map((part) => part.text)
    .join("\n");
  if (result.isError === true) {
    const structured = result.structuredContent;
    if (isRecord(structured) && typeof structured.message === "string") {
      return {
        ok: false,
        code: typeof structured.code === "string" ? structured.code : "tool_error",
        message: structured.message,
      };
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (isRecord(parsed) && typeof parsed.message === "string") {
        return {
          ok: false,
          code: typeof parsed.code === "string" ? parsed.code : "tool_error",
          message: parsed.message,
        };
      }
    } catch {
      // Not JSON: the text is the message.
    }
    return {
      ok: false,
      code: "tool_error",
      message: text.length > 0 ? text : "The tool refused the request.",
    };
  }
  if (result.structuredContent !== undefined) return { ok: true, value: result.structuredContent };
  if (text.length === 0) return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: true, value: text };
  }
};

const transportError = (endpoint: string) => (cause: unknown) =>
  new StudioMcpError({
    kind: isConnectionRefused(cause) ? "not_running" : "transport",
    reason: isConnectionRefused(cause)
      ? `Nothing answers at ${endpoint}. Start SpecWithCode there, or check --url.`
      : `Could not reach SpecWithCode at ${endpoint}: ${cause instanceof Error ? cause.message : String(cause)}`,
  });

const statusError = (endpoint: string, status: number) =>
  status === 401
    ? new StudioMcpError({
        kind: "unauthorized",
        reason: `SpecWithCode at ${endpoint} refused the token (HTTP 401). It has expired or was revoked.`,
      })
    : new StudioMcpError({
        kind: "protocol",
        reason:
          status === 403
            ? `SpecWithCode at ${endpoint} refused this caller (HTTP 403). Team rules or a revoked machine can cause this.`
            : `SpecWithCode at ${endpoint} answered HTTP ${status}.`,
      });

/**
 * Opens one MCP session: `initialize`, then `tools/list` and `tools/call` on
 * it. A request the server sends mid-call is answered (ping) or declined, as
 * no agent sits behind a CLI call.
 */
export const openStudioMcpSession = (
  target: StudioMcpTarget,
  options?: { readonly fetchImplementation?: FetchImplementation; readonly clientVersion?: string },
): Effect.Effect<StudioMcpSession, StudioMcpError> =>
  Effect.gen(function* () {
    const fetchImplementation = options?.fetchImplementation ?? fetch;
    let sessionId: string | null = null;
    let protocolVersion: string | null = null;
    let nextId = 0;

    const send = (message: unknown): Effect.Effect<ReadonlyArray<unknown>, StudioMcpError> =>
      Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
          try: () =>
            fetchImplementation(target.endpoint, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                accept: "application/json, text/event-stream",
                authorization: target.authorization,
                ...(sessionId === null ? {} : { "mcp-session-id": sessionId }),
                ...(protocolVersion === null ? {} : { "mcp-protocol-version": protocolVersion }),
              },
              body: JSON.stringify(message),
            }),
          catch: transportError(target.endpoint),
        });
        sessionId = response.headers.get("mcp-session-id") ?? sessionId;
        if (!response.ok) {
          yield* Effect.promise(
            () => response.body?.cancel().catch(() => undefined) ?? Promise.resolve(),
          );
          return yield* statusError(target.endpoint, response.status);
        }
        const payloads: Array<unknown> = [];
        yield* Stream.runForEach(
          responsePayloads(response).pipe(Stream.mapError(transportError(target.endpoint))),
          (payload) => {
            if (
              isRecord(payload) &&
              payload.id !== undefined &&
              typeof payload.method === "string"
            ) {
              const reply =
                payload.method === "ping"
                  ? { jsonrpc: "2.0", id: payload.id, result: {} }
                  : {
                      jsonrpc: "2.0",
                      id: payload.id,
                      error: { code: -32601, message: "Method not found" },
                    };
              return send(reply).pipe(Effect.ignore);
            }
            payloads.push(payload);
            return Effect.void;
          },
        );
        return payloads;
      });

    const request = (method: string, params: unknown) =>
      Effect.gen(function* () {
        const id = `specwithcode-cli-${++nextId}`;
        const payloads = yield* send({ jsonrpc: "2.0", id, method, params });
        const answer = payloads.find((entry) => isRecord(entry) && entry.id === id);
        if (!isRecord(answer)) {
          return yield* new StudioMcpError({
            kind: "protocol",
            reason: `SpecWithCode at ${target.endpoint} did not answer ${method}.`,
          });
        }
        if (answer.error !== undefined) {
          const error = isRecord(answer.error) ? answer.error : {};
          return yield* new StudioMcpError({
            kind: "protocol",
            reason:
              typeof error.message === "string" ? error.message : `SpecWithCode refused ${method}.`,
            ...(typeof error.code === "number" ? { code: String(error.code) } : {}),
          });
        }
        return answer.result;
      });

    const initialized = yield* request("initialize", {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "specwithcode-cli", version: options?.clientVersion ?? "0.0.0" },
    });
    if (isRecord(initialized) && typeof initialized.protocolVersion === "string") {
      protocolVersion = initialized.protocolVersion;
    }
    yield* send({ jsonrpc: "2.0", method: "notifications/initialized" });

    const listTools = Effect.gen(function* () {
      const tools: Array<StudioMcpToolInfo> = [];
      let cursor: string | undefined;
      // A server that never ends its pages is cut off rather than followed forever.
      for (let page = 0; page < 50; page += 1) {
        const result = yield* request("tools/list", cursor === undefined ? {} : { cursor });
        const listed = isRecord(result) && Array.isArray(result.tools) ? result.tools : [];
        for (const tool of listed) {
          if (!isRecord(tool) || typeof tool.name !== "string") continue;
          const annotations = isRecord(tool.annotations) ? tool.annotations : {};
          tools.push({
            name: tool.name,
            description: typeof tool.description === "string" ? tool.description : "",
            inputSchema: tool.inputSchema ?? { type: "object" },
            readOnly: annotations.readOnlyHint === true,
          });
        }
        cursor =
          isRecord(result) && typeof result.nextCursor === "string" ? result.nextCursor : undefined;
        if (cursor === undefined) break;
      }
      return tools.toSorted((left, right) => left.name.localeCompare(right.name));
    });

    const callTool: StudioMcpSession["callTool"] = (name, args) =>
      request("tools/call", { name, arguments: args ?? {} }).pipe(
        Effect.flatMap((result) => {
          const outcome = decodeToolResult(result);
          return outcome.ok
            ? Effect.succeed(outcome.value)
            : Effect.fail(
                new StudioMcpError({ kind: "tool", reason: outcome.message, code: outcome.code }),
              );
        }),
      );

    return { endpoint: target.endpoint, listTools, callTool };
  });

// The token cache: one entry per access level, so a read-only call never
// borrows a full-access token and neither replaces the other.

const CachedToken = Schema.Struct({
  token: Schema.String,
  sessionId: Schema.String,
  expiresAtMs: Schema.Number,
});
type CachedToken = typeof CachedToken.Type;
const TokenCache = Schema.Struct({
  /** The service these were minted by; another home's tokens are never offered. */
  environmentId: Schema.String,
  entries: Schema.Record(Schema.String, CachedToken),
});
type TokenCache = typeof TokenCache.Type;
const decodeTokenCache = Schema.decodeUnknownOption(TokenCache);

export const parseTokenCache = (text: string): TokenCache | undefined => {
  try {
    return Option.getOrUndefined(decodeTokenCache(JSON.parse(text)));
  } catch {
    return undefined;
  }
};

/** The cached token for this service and access, when it still has time left. */
export const pickCachedToken = (input: {
  readonly cache: TokenCache | undefined;
  readonly environmentId: string;
  readonly access: AuthMcpClientAccess;
  readonly nowMs: number;
}): CachedToken | undefined => {
  if (input.cache === undefined || input.cache.environmentId !== input.environmentId) {
    return undefined;
  }
  const entry = input.cache.entries[input.access];
  return entry !== undefined && entry.expiresAtMs - CLI_MCP_TOKEN_MARGIN_MS > input.nowMs
    ? entry
    : undefined;
};

export const withCachedToken = (input: {
  readonly cache: TokenCache | undefined;
  readonly environmentId: string;
  readonly access: AuthMcpClientAccess;
  readonly entry: CachedToken;
}): TokenCache => ({
  environmentId: input.environmentId,
  entries: {
    ...(input.cache?.environmentId === input.environmentId ? input.cache.entries : {}),
    [input.access]: input.entry,
  },
});

export const studioMcpFlags = {
  baseDir: baseDirFlag,
  url: Flag.String("url").pipe(
    Flag.withDescription(
      "Another machine's SpecWithCode address, such as https://host:3773. Needs --token. Default: the app running on this machine.",
    ),
    Flag.optional,
  ),
  token: Flag.String("token").pipe(
    Flag.withDescription(
      "MCP client token for --url, from `auth mcp-token create` on that machine. Prefer the SPECWITHCODE_MCP_TOKEN variable: a flag shows in the process list.",
    ),
    Flag.optional,
  ),
  access: Flag.Literals("access", AuthMcpClientAccess.literals).pipe(
    Flag.withDescription(
      "The most this call may do on this machine: read-only, or run threads up to this permission mode. Default: full-access.",
    ),
    Flag.optional,
  ),
} as const;

export interface StudioMcpFlags {
  readonly baseDir: Option.Option<string>;
  readonly url: Option.Option<string>;
  readonly token: Option.Option<string>;
  readonly access: Option.Option<AuthMcpClientAccess>;
}

const environmentTarget = Config.all({
  url: Config.String("SPECWITHCODE_MCP_URL").pipe(Config.option),
  token: Config.String("SPECWITHCODE_MCP_TOKEN").pipe(Config.option),
});

const nonEmpty = (value: Option.Option<string>) =>
  Option.filter(
    Option.map(value, (text) => text.trim()),
    (text) => text.length > 0,
  );

interface ResolvedTarget {
  readonly target: StudioMcpTarget;
  /** A fresh local token after the cached one was refused; absent for `--url`. */
  readonly remint?: Effect.Effect<
    StudioMcpTarget,
    StudioMcpError,
    FileSystem.FileSystem | Path.Path
  >;
}

/** Where to call and with what: `--url` and `--token`, else this machine's running app. */
export const resolveStudioMcpTarget = Effect.fn("cli.studioMcp.resolveTarget")(function* (
  flags: StudioMcpFlags,
) {
  const fromEnvironment = yield* environmentTarget.pipe(
    Effect.orElseSucceed(() => ({ url: Option.none<string>(), token: Option.none<string>() })),
  );
  const url = Option.orElse(nonEmpty(flags.url), () => nonEmpty(fromEnvironment.url));
  const token = Option.orElse(nonEmpty(flags.token), () => nonEmpty(fromEnvironment.token));
  if (Option.isSome(url)) {
    if (Option.isNone(token)) {
      return yield* new StudioMcpError({
        kind: "usage",
        reason:
          "--url needs a token: pass --token or set SPECWITHCODE_MCP_TOKEN. Mint one on that machine with `specweave-studio auth mcp-token create --label <name>`.",
      });
    }
    return {
      target: { endpoint: mcpEndpointUrl(url.value), authorization: `Bearer ${token.value}` },
    } satisfies ResolvedTarget;
  }

  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const logLevel = yield* GlobalFlag.LogLevel;
  const config = yield* resolveCliAuthConfig({ baseDir: flags.baseDir }, logLevel);
  const live = yield* liveServiceAccess(config).pipe(
    Effect.mapError((cause) => new StudioMcpError({ kind: "transport", reason: cause.message })),
  );
  if (Option.isNone(live)) {
    return yield* new StudioMcpError({
      kind: "not_running",
      reason:
        "SpecWithCode is not running on this machine. Open the app or run `specweave-studio start`, then try again. For another machine pass --url and --token.",
    });
  }
  const origin = live.value.state.origin;
  const endpoint = `${origin}/mcp`;
  if (Option.isSome(token)) {
    return {
      target: { endpoint, authorization: `Bearer ${token.value}` },
    } satisfies ResolvedTarget;
  }
  const access = Option.getOrElse(flags.access, () => "full-access" as const);
  const environmentId = yield* fs.readFileString(config.environmentIdPath).pipe(
    Effect.map((text) => text.trim()),
    Effect.orElseSucceed(() => ""),
  );
  const cachePath = path.join(config.secretsDir, CLI_MCP_TOKEN_FILE);
  const readCache = fs.readFileString(cachePath).pipe(
    Effect.map(parseTokenCache),
    Effect.orElseSucceed(() => undefined),
  );

  const mint = Effect.gen(function* () {
    const client = yield* liveServiceClient(origin);
    const issued = yield* client.auth.mcpClientToken({
      headers: bearerHeaders(live.value.token),
      payload: { label: CLI_MCP_TOKEN_LABEL, access, ttlSeconds: CLI_MCP_TOKEN_TTL_SECONDS },
    });
    const cache = withCachedToken({
      cache: yield* readCache,
      environmentId,
      access,
      entry: {
        token: issued.token,
        sessionId: issued.sessionId,
        expiresAtMs: issued.expiresAt.epochMilliseconds,
      },
    });
    // Owner-only, beside the signing key and the local CLI credential. A
    // failed save costs one more mint next time, never the call.
    yield* writeFileStringAtomically({
      filePath: cachePath,
      contents: `${JSON.stringify(cache)}\n`,
    }).pipe(Effect.andThen(fs.chmod(cachePath, 0o600)), Effect.ignore);
    return { endpoint, authorization: `Bearer ${issued.token}` } satisfies StudioMcpTarget;
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.mapError((cause) => {
      const failure = liveServiceRequestError(origin, "issue a token for this CLI")(cause);
      return new StudioMcpError({ kind: "transport", reason: failure.message });
    }),
  );

  const now = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
  const cached = pickCachedToken({ cache: yield* readCache, environmentId, access, nowMs: now });
  const target =
    cached === undefined
      ? yield* mint
      : ({ endpoint, authorization: `Bearer ${cached.token}` } satisfies StudioMcpTarget);
  return (cached === undefined ? { target } : { target, remint: mint }) satisfies ResolvedTarget;
});

/**
 * Runs `use` with a session on the resolved app. A cached local token the app
 * refuses is replaced once before anything is called, so a revoked or
 * forgotten token never fails a command.
 */
export const withStudioMcp = <A, E, R>(
  flags: StudioMcpFlags,
  use: (session: StudioMcpSession) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const resolved = yield* resolveStudioMcpTarget(flags);
    const remint = resolved.remint;
    const session = yield* openStudioMcpSession(resolved.target).pipe(
      Effect.catchIf(
        (error) => error.kind === "unauthorized" && remint !== undefined,
        () => remint!.pipe(Effect.flatMap((target) => openStudioMcpSession(target))),
      ),
    );
    return yield* use(session);
  });
