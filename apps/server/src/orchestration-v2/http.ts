import * as NodeZlib from "node:zlib";

import {
  AuthOrchestrationReadScope,
  EnvironmentHttpApi,
  OrchestrationV2ThreadBoundedSnapshot,
  OrchestrationV2ThreadHistoryPage,
  ThreadId,
  TurnItemId,
  type OrchestrationProjectShell,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { HttpServerResponse } from "effect/http";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as SqlClient from "effect/sql/SqlClient";

import {
  annotateEnvironmentRequest,
  failEnvironmentInternal,
  failEnvironmentInvalidRequest,
  failEnvironmentNotFound,
  requireEnvironmentScope,
} from "../auth/http.ts";
import { traceLocalHandlerWork } from "../cloud/traceRelayRequest.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import {
  buildBoundedThreadProjection,
  decodeThreadHistoryCursor,
  InvalidThreadHistoryCursorError,
  messagesForHistoryPage,
  selectHistoryPageFromCursor,
  THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
  THREAD_HISTORY_PAGE_POLICY,
  OLDER_THREAD_USER_TURN_LIMIT,
  threadHistoryCursorBoundsLongTurns,
  WHOLE_TURN_THREAD_HISTORY_PAGE_POLICY,
  type ThreadHistoryPagePolicy,
} from "./threadHistoryPaging.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ProjectStore from "./ProjectStore.ts";
import { buildActiveShellSnapshot } from "./ShellStream.ts";
import {
  projectProjectedTurnItemForWire,
  projectThreadProjectionForWire,
} from "./WireProjection.ts";

const GZIP_MIN_BYTES = 1_024;
const BOUNDED_SNAPSHOT_CACHE_MAX_ENTRIES = 64;
const BOUNDED_SNAPSHOT_CACHE_MAX_BYTES = 16 * 1024 * 1024;

const encodeBoundedSnapshotJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2ThreadBoundedSnapshot)),
);
const encodeHistoryPageJson = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2ThreadHistoryPage)),
);

interface BoundedSnapshotCacheEntry {
  readonly etag: string;
  readonly jsonBytes: Uint8Array;
  gzipBytes: Uint8Array | null;
  totalBytes: number;
}

class BoundedSnapshotLruCache {
  private readonly entries = new Map<string, BoundedSnapshotCacheEntry>();
  private totalBytes = 0;

  get(key: string, expectedEtag: string): BoundedSnapshotCacheEntry | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.etag !== expectedEtag) {
      this.delete(key);
      return undefined;
    }
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry;
  }

  set(key: string, etag: string, jsonBytes: Uint8Array): BoundedSnapshotCacheEntry {
    this.delete(key);
    const entry: BoundedSnapshotCacheEntry = {
      etag,
      jsonBytes,
      gzipBytes: null,
      totalBytes: jsonBytes.byteLength,
    };
    if (entry.totalBytes > BOUNDED_SNAPSHOT_CACHE_MAX_BYTES) {
      return entry;
    }
    this.entries.set(key, entry);
    this.totalBytes += entry.totalBytes;
    this.evictIfNeeded();
    return entry;
  }

  getOrCompressGzip(key: string, entry: BoundedSnapshotCacheEntry): Uint8Array {
    if (entry.gzipBytes !== null) return entry.gzipBytes;
    const compressed = new Uint8Array(NodeZlib.gzipSync(entry.jsonBytes, { level: 1 }));
    if (this.entries.get(key) === entry) {
      entry.gzipBytes = compressed;
      entry.totalBytes += compressed.byteLength;
      this.totalBytes += compressed.byteLength;
      this.evictIfNeeded();
    }
    return compressed;
  }

  private delete(key: string): void {
    const existing = this.entries.get(key);
    if (!existing) return;
    this.totalBytes -= existing.totalBytes;
    this.entries.delete(key);
  }

  private evictIfNeeded(): void {
    while (
      this.entries.size > BOUNDED_SNAPSHOT_CACHE_MAX_ENTRIES ||
      this.totalBytes > BOUNDED_SNAPSHOT_CACHE_MAX_BYTES
    ) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.delete(oldestKey);
    }
  }
}

function parseClampedPositiveInt(raw: string | undefined, max: number): number | undefined {
  if (raw === undefined || !/^\d+$/.test(raw)) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) return undefined;
  return Math.min(max, parsed);
}

function acceptsGzip(header: string | undefined): boolean {
  if (!header) return false;
  for (const part of header.split(",")) {
    const [rawEncoding, ...params] = part.trim().toLowerCase().split(";");
    const encoding = rawEncoding?.trim();
    if (encoding !== "gzip" && encoding !== "x-gzip") continue;
    let q = 1;
    for (const param of params) {
      const [key, value] = param.trim().split("=");
      if (key?.trim() === "q" && value !== undefined) {
        const parsed = Number.parseFloat(value.trim());
        if (Number.isFinite(parsed)) q = parsed;
      }
    }
    if (q > 0) return true;
  }
  return false;
}

function normalizeWeakEtag(tag: string): string {
  const trimmed = tag.trim();
  return trimmed.startsWith("W/") || trimmed.startsWith("w/") ? trimmed.slice(2) : trimmed;
}

function matchesIfNoneMatch(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const normalizedTarget = normalizeWeakEtag(etag);
  for (const candidate of header.split(",")) {
    const trimmed = candidate.trim();
    if (trimmed === "*") return true;
    if (normalizeWeakEtag(trimmed) === normalizedTarget) return true;
  }
  return false;
}

function buildJsonHttpResponse(input: {
  readonly jsonBytes: Uint8Array;
  readonly gzipBytes?: Uint8Array | undefined;
  readonly etag?: string | null | undefined;
}): HttpServerResponse.HttpServerResponse {
  const headers: Record<string, string> = {
    vary: "Accept-Encoding",
  };
  if (input.etag) {
    headers.etag = input.etag;
    headers["cache-control"] = "no-cache";
  }
  if (input.gzipBytes !== undefined) {
    headers["content-encoding"] = "gzip";
    return HttpServerResponse.uint8Array(input.gzipBytes, {
      status: 200,
      contentType: "application/json",
      headers,
    });
  }
  return HttpServerResponse.uint8Array(input.jsonBytes, {
    status: 200,
    contentType: "application/json",
    headers,
  });
}

function isThreadNotFound(error: unknown): boolean {
  return (
    Predicate.hasProperty(error, "cause") &&
    Predicate.hasProperty(error.cause, "_tag") &&
    error.cause._tag === "ProjectionStoreThreadNotFoundError"
  );
}

function selectHistoryPageFromCursorOrError(
  input: Parameters<typeof selectHistoryPageFromCursor>[0],
):
  | { readonly _tag: "ok"; readonly page: ReturnType<typeof selectHistoryPageFromCursor> }
  | { readonly _tag: "invalid_cursor" }
  | { readonly _tag: "error"; readonly cause: unknown } {
  try {
    return { _tag: "ok", page: selectHistoryPageFromCursor(input) };
  } catch (cause) {
    if (cause instanceof InvalidThreadHistoryCursorError) {
      return { _tag: "invalid_cursor" };
    }
    return { _tag: "error", cause };
  }
}

/**
 * Serves orchestration V2 snapshots over HTTP so clients can load the
 * (potentially large) shell and thread projections off the socket; gzip
 * compressible and cacheable — and then resume the WebSocket subscription via
 * `afterSequence`.
 */
export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "orchestration",
  Effect.fnUntraced(function* (handlers) {
    const sql = yield* SqlClient.SqlClient;
    const threadManagement = yield* ThreadManagementService.ThreadManagementService;
    const applicationEvents = yield* OrchestrationEventStore.OrchestrationEventStore;
    const projectStore = yield* ProjectStore.ProjectStoreV2;
    const projectEnrichment = yield* ProjectEnrichmentService.ProjectEnrichmentService;
    const boundedSnapshotCache = new BoundedSnapshotLruCache();

    const probeThreadFreshness = (threadId: ThreadId) =>
      sql<{
        readonly deleted_at: string | null;
        readonly updated_at: string;
        readonly is_forked: number;
        readonly snapshot_sequence: number | null;
        readonly max_turn_item_ordinal: number | null;
        readonly latest_run_status: string | null;
        readonly pending_request_count: number;
      }>`
        SELECT
          t.deleted_at,
          t.updated_at,
          CASE WHEN json_extract(t.payload_json, '$.forkedFrom') IS NOT NULL THEN 1 ELSE 0 END AS is_forked,
          (
            SELECT MAX(sequence)
            FROM orchestration_events
            WHERE application_event_version = 2
              AND aggregate_kind = 'thread'
              AND stream_id = ${threadId}
          ) AS snapshot_sequence,
          (
            SELECT MAX(ordinal)
            FROM orchestration_v2_projection_turn_items
            WHERE thread_id = ${threadId}
          ) AS max_turn_item_ordinal,
          (
            SELECT status
            FROM orchestration_v2_projection_runs
            WHERE thread_id = ${threadId}
            ORDER BY ordinal DESC
            LIMIT 1
          ) AS latest_run_status,
          (
            SELECT COUNT(*)
            FROM orchestration_v2_projection_runtime_requests
            WHERE thread_id = ${threadId}
              AND status = 'pending'
          ) AS pending_request_count
        FROM orchestration_v2_projection_threads AS t
        WHERE t.thread_id = ${threadId}
        LIMIT 1
      `.pipe(
        Effect.map((rows) => rows[0] ?? null),
        Effect.orElseSucceed(() => null),
      );

    const enrichProjectShells = Effect.fn("http.orchestration.enrichProjectShells")(
      (projects: ReadonlyArray<OrchestrationProjectShell>) =>
        Effect.forEach(
          projects,
          (project) =>
            // Use immediately available enrichment only. Awaiting git-backed
            // identity resolution can exceed the client shell-snapshot budget
            // (ProcessRunner allows probes up to one minute). Background workers
            // plus the WS enrichment subscription fill in repositoryIdentity.
            projectEnrichment.getAvailable(project.workspaceRoot).pipe(
              Effect.map((enrichment) => ({
                ...project,
                repositoryIdentity: enrichment.repositoryIdentity,
              })),
            ),
          { concurrency: 16 },
        ),
    );

    const loadShellSnapshot = Effect.fn("http.orchestration.loadShellSnapshot")(function* () {
      const base = yield* sql.withTransaction(
        Effect.gen(function* () {
          const threads = yield* threadManagement.getShellSnapshot({ location: "active" });
          return buildActiveShellSnapshot({
            projects: yield* projectStore.listShells(),
            threads,
            snapshotSequence: yield* applicationEvents.latestApplicationSequence,
          });
        }),
      );
      const projects = yield* enrichProjectShells(base.projects);
      return { ...base, projects };
    });

    const loadThreadSnapshot = Effect.fn("http.orchestration.loadThreadSnapshot")(function* (
      threadId: Parameters<typeof threadManagement.getThreadSnapshot>[0],
      failureReason:
        | "orchestration_thread_snapshot_failed"
        | "orchestration_thread_bounded_snapshot_failed"
        | "orchestration_thread_history_failed",
    ) {
      return yield* threadManagement.getThreadSnapshot(threadId).pipe(
        Effect.map((snapshot) => ({
          ...snapshot,
          projection: projectThreadProjectionForWire(snapshot.projection),
        })),
        Effect.catch(
          Effect.fnUntraced(function* (error) {
            if (isThreadNotFound(error)) {
              return yield* failEnvironmentNotFound("thread_not_found");
            }
            return yield* failEnvironmentInternal(failureReason, error);
          }),
        ),
      );
    });

    const loadThreadSnapshotWindow = Effect.fn("http.orchestration.loadThreadSnapshotWindow")(
      function* (
        threadId: Parameters<typeof threadManagement.getThreadSnapshot>[0],
        anchorItemId?: Parameters<
          typeof threadManagement.getThreadSnapshotWindow
        >[1]["anchorItemId"],
        anchorThreadId?: Parameters<
          typeof threadManagement.getThreadSnapshotWindow
        >[1]["anchorThreadId"],
        boundLongTurns = false,
        limits?: {
          readonly rowLimit?: number | undefined;
          readonly userTurnLimit?: number | undefined;
          readonly turnRowLimit?: number | undefined;
        },
      ) {
        return yield* threadManagement
          .getThreadSnapshotWindow(threadId, {
            rowLimit: limits?.rowLimit ?? THREAD_HISTORY_SNAPSHOT_ROW_LIMIT,
            ...(limits?.turnRowLimit === undefined ? {} : { turnRowLimit: limits.turnRowLimit }),
            userTurnLimit:
              limits?.userTurnLimit ??
              (anchorItemId === undefined
                ? THREAD_HISTORY_PAGE_POLICY.maxUserTurns
                : OLDER_THREAD_USER_TURN_LIMIT),
            ...(anchorItemId === undefined ? {} : { anchorItemId }),
            ...(anchorThreadId === undefined ? {} : { anchorThreadId }),
            boundLongTurns,
          })
          .pipe(
            Effect.map((snapshot) => ({
              ...snapshot,
              projection: projectThreadProjectionForWire(snapshot.projection),
              latestUserTurnStart: projectProjectedTurnItemForWire(snapshot.latestUserTurnStart),
            })),
            Effect.catch(
              Effect.fnUntraced(function* (error) {
                if (isThreadNotFound(error)) {
                  return yield* failEnvironmentNotFound("thread_not_found");
                }
                return yield* failEnvironmentInternal("orchestration_thread_history_failed", error);
              }),
            ),
          );
      },
    );

    return handlers
      .handle(
        "shellSnapshot",
        Effect.fn("environment.orchestration.shellSnapshot")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          return yield* loadShellSnapshot().pipe(
            traceLocalHandlerWork,
            Effect.catch((cause) =>
              failEnvironmentInternal("orchestration_snapshot_failed", cause),
            ),
          );
        }),
      )
      .handle(
        "threadSnapshot",
        Effect.fn("environment.orchestration.threadSnapshot")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          const snapshot = yield* loadThreadSnapshot(
            args.params.threadId,
            "orchestration_thread_snapshot_failed",
          ).pipe(traceLocalHandlerWork);
          return {
            snapshotSequence: snapshot.snapshotSequence,
            projection: snapshot.projection,
          };
        }),
      )
      .handleRaw(
        "threadBoundedSnapshot",
        Effect.fn("environment.orchestration.threadBoundedSnapshot")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          const boundLongTurns = args.query.boundLongTurns === "1";
          const compact = args.query.compact === "1";
          const basePolicy = boundLongTurns
            ? THREAD_HISTORY_PAGE_POLICY
            : WHOLE_TURN_THREAD_HISTORY_PAGE_POLICY;
          const maxUserTurns = parseClampedPositiveInt(
            args.query.maxUserTurns,
            basePolicy.maxUserTurns,
          );
          const maxTurnItems = parseClampedPositiveInt(
            args.query.maxTurnItems,
            basePolicy.maxTurnItems,
          );
          const maxItems = parseClampedPositiveInt(args.query.maxItems, basePolicy.maxItems);
          const effectivePolicy: ThreadHistoryPagePolicy =
            maxUserTurns === undefined && maxTurnItems === undefined && maxItems === undefined
              ? basePolicy
              : {
                  ...basePolicy,
                  ...(maxUserTurns === undefined ? {} : { maxUserTurns }),
                  ...(maxTurnItems === undefined ? {} : { maxTurnItems }),
                  ...(maxItems === undefined ? {} : { maxItems }),
                };
          const queryKey = `b=${boundLongTurns ? 1 : 0}&c=${compact ? 1 : 0}&u=${effectivePolicy.maxUserTurns}&t=${effectivePolicy.maxTurnItems}&i=${effectivePolicy.maxItems}`;
          const cacheKey = `${args.params.threadId}|${queryKey}`;
          const wantsGzip = acceptsGzip(args.request.headers["accept-encoding"]);
          const freshness = yield* probeThreadFreshness(args.params.threadId);
          const etag =
            freshness !== null && freshness.deleted_at === null && freshness.is_forked === 0
              ? `W/"v1:${args.params.threadId}:${freshness.snapshot_sequence ?? "p"}:${freshness.updated_at}:${freshness.max_turn_item_ordinal ?? -1}:${freshness.latest_run_status ?? "none"}:${freshness.pending_request_count}:${queryKey}"`
              : null;

          if (etag !== null && matchesIfNoneMatch(args.request.headers["if-none-match"], etag)) {
            return HttpServerResponse.empty({
              status: 304,
              headers: {
                etag,
                "cache-control": "no-cache",
                vary: "Accept-Encoding",
              },
            });
          }

          if (etag !== null) {
            const cached = boundedSnapshotCache.get(cacheKey, etag);
            if (cached !== undefined) {
              const gzipBytes =
                wantsGzip && cached.jsonBytes.byteLength >= GZIP_MIN_BYTES
                  ? boundedSnapshotCache.getOrCompressGzip(cacheKey, cached)
                  : undefined;
              return buildJsonHttpResponse({
                jsonBytes: cached.jsonBytes,
                gzipBytes,
                etag,
              });
            }
          }

          const snapshot = yield* loadThreadSnapshotWindow(
            args.params.threadId,
            undefined,
            undefined,
            boundLongTurns,
            {
              ...(maxItems === undefined ? {} : { rowLimit: maxItems + 2 }),
              ...(maxUserTurns === undefined ? {} : { userTurnLimit: maxUserTurns }),
              ...(maxTurnItems === undefined ? {} : { turnRowLimit: maxTurnItems }),
            },
          ).pipe(traceLocalHandlerWork);
          const bounded = buildBoundedThreadProjection({
            projection: snapshot.projection,
            snapshotSequence: snapshot.snapshotSequence,
            latestUserTurnStart: snapshot.latestUserTurnStart,
            olderRowsUnloaded: snapshot.olderRowsUnloaded,
            policy: effectivePolicy,
            compact,
          });
          const payload = {
            snapshotSequence: snapshot.snapshotSequence,
            projection: bounded.projection,
            historyCursor: bounded.historyCursor,
            hasMoreHistory: bounded.hasMoreHistory,
            latestLocalTurnOrdinal: bounded.latestLocalTurnOrdinal,
            ...(bounded.windowTurnStart === null
              ? {}
              : { windowTurnStart: bounded.windowTurnStart }),
          };
          const jsonText = yield* encodeBoundedSnapshotJson(payload).pipe(
            Effect.catch((cause) =>
              failEnvironmentInternal("orchestration_thread_bounded_snapshot_failed", cause),
            ),
          );
          const jsonBytes = new Uint8Array(Buffer.from(jsonText, "utf8"));
          if (etag !== null) {
            const entry = boundedSnapshotCache.set(cacheKey, etag, jsonBytes);
            const gzipBytes =
              wantsGzip && jsonBytes.byteLength >= GZIP_MIN_BYTES
                ? boundedSnapshotCache.getOrCompressGzip(cacheKey, entry)
                : undefined;
            return buildJsonHttpResponse({ jsonBytes, gzipBytes, etag });
          }
          const gzipBytes =
            wantsGzip && jsonBytes.byteLength >= GZIP_MIN_BYTES
              ? new Uint8Array(NodeZlib.gzipSync(jsonBytes, { level: 1 }))
              : undefined;
          return buildJsonHttpResponse({ jsonBytes, gzipBytes, etag: null });
        }),
      )
      .handleRaw(
        "threadHistoryPage",
        Effect.fn("environment.orchestration.threadHistoryPage")(function* (args) {
          yield* annotateEnvironmentRequest(args.endpoint.name);
          yield* requireEnvironmentScope(AuthOrchestrationReadScope);
          let anchorItemId;
          try {
            anchorItemId = TurnItemId.make(decodeThreadHistoryCursor(args.query.cursor).si);
          } catch (cause) {
            if (cause instanceof InvalidThreadHistoryCursorError) {
              return yield* failEnvironmentInvalidRequest("invalid_history_cursor");
            }
            return yield* failEnvironmentInternal("orchestration_thread_history_failed", cause);
          }
          const decodedCursor = decodeThreadHistoryCursor(args.query.cursor);
          const snapshot = yield* loadThreadSnapshotWindow(
            args.params.threadId,
            anchorItemId,
            ThreadId.make(decodedCursor.st),
            threadHistoryCursorBoundsLongTurns(decodedCursor),
          ).pipe(traceLocalHandlerWork);
          const pageOrError = selectHistoryPageFromCursorOrError({
            items: snapshot.projection.visibleTurnItems,
            cursor: args.query.cursor,
            snapshotSequence: snapshot.snapshotSequence,
            olderRowsUnloaded: snapshot.olderRowsUnloaded,
          });
          if (pageOrError._tag === "invalid_cursor") {
            return yield* failEnvironmentInvalidRequest("invalid_history_cursor");
          }
          if (pageOrError._tag === "error") {
            return yield* failEnvironmentInternal(
              "orchestration_thread_history_failed",
              pageOrError.cause,
            );
          }
          const payload = {
            snapshotSequence: snapshot.snapshotSequence,
            items: pageOrError.page.items,
            nextCursor: pageOrError.page.nextCursor,
            hasMoreHistory: pageOrError.page.hasMoreHistory,
            messages: messagesForHistoryPage(snapshot.projection, pageOrError.page.items),
          };
          const jsonText = yield* encodeHistoryPageJson(payload).pipe(
            Effect.catch((cause) =>
              failEnvironmentInternal("orchestration_thread_history_failed", cause),
            ),
          );
          const jsonBytes = new Uint8Array(Buffer.from(jsonText, "utf8"));
          const wantsGzip = acceptsGzip(args.request.headers["accept-encoding"]);
          const gzipBytes =
            wantsGzip && jsonBytes.byteLength >= GZIP_MIN_BYTES
              ? new Uint8Array(NodeZlib.gzipSync(jsonBytes, { level: 1 }))
              : undefined;
          return buildJsonHttpResponse({ jsonBytes, gzipBytes, etag: null });
        }),
      );
  }),
);
