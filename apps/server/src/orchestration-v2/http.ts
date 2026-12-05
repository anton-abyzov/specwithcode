import * as NodeZlib from "node:zlib";

import {
  AuthOrchestrationReadScope,
  EnvironmentHttpApi,
  ThreadId,
  TurnItemId,
  type OrchestrationProjectShell,
  type OrchestrationV2ThreadBoundedSnapshot,
  type OrchestrationV2ThreadHistoryPage,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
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

interface BoundedSnapshotCacheEntry {
  readonly etag: string;
  readonly jsonBytes: Uint8Array;
  gzipBytes: Uint8Array | null;
  totalBytes: number;
}

const encodeUnknownJson = (value: unknown): string => JSON.stringify(value);

class BoundedSnapshotLruCache {
  private readonly entries = new Map<string, BoundedSnapshotCacheEntry>();
  private totalBytes = 0;

  has(key: string): boolean {
    return this.entries.has(key);
  }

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

type NegotiatedEncoding =
  | { readonly _tag: "gzip"; readonly requireGzip: boolean }
  | { readonly _tag: "identity" }
  | { readonly _tag: "not_acceptable" };

function parseQualityValue(params: ReadonlyArray<string>): number {
  for (const param of params) {
    const [rawKey, rawValue] = param.trim().split("=");
    if (rawKey?.trim() !== "q" || rawValue === undefined) continue;
    const trimmed = rawValue.trim();
    if (!/^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(trimmed)) {
      return 0;
    }
    const parsed = Number.parseFloat(trimmed);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 1;
}

function negotiateEncoding(header: string | undefined): NegotiatedEncoding {
  if (!header || header.trim().length === 0) {
    return { _tag: "identity" };
  }
  let gzipExplicit: number | undefined;
  let identityExplicit: number | undefined;
  let wildcardQ: number | undefined;
  for (const part of header.split(",")) {
    const trimmed = part.trim();
    if (trimmed.length === 0) continue;
    const [rawEncoding, ...params] = trimmed.toLowerCase().split(";");
    const encoding = rawEncoding?.trim();
    if (!encoding) continue;
    const q = parseQualityValue(params);
    if (encoding === "gzip" || encoding === "x-gzip") {
      gzipExplicit = gzipExplicit === undefined ? q : Math.max(gzipExplicit, q);
    } else if (encoding === "identity") {
      identityExplicit = identityExplicit === undefined ? q : Math.max(identityExplicit, q);
    } else if (encoding === "*") {
      wildcardQ = wildcardQ === undefined ? q : Math.max(wildcardQ, q);
    }
  }
  const gzipQ = gzipExplicit ?? wildcardQ ?? 0;
  // Per RFC 9110 §12.5.3, identity is acceptable unless explicitly q=0 or rejected by *;q=0.
  const identityQ = identityExplicit ?? (wildcardQ !== undefined ? wildcardQ : 1);
  if (gzipQ <= 0 && identityQ <= 0) {
    return { _tag: "not_acceptable" };
  }
  if (gzipQ > 0 && gzipQ >= identityQ) {
    return { _tag: "gzip", requireGzip: identityQ <= 0 };
  }
  return { _tag: "identity" };
}

function formatBoundedSnapshotEtag(input: {
  readonly threadId: ThreadId;
  readonly snapshotSequence: number;
  readonly updatedAt: string;
  readonly projectionRevision: number;
  readonly queryKey: string;
}): string {
  return `W/"v2:${input.threadId}:${input.snapshotSequence}:${input.updatedAt}:${input.projectionRevision}:${input.queryKey}"`;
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
        readonly projection_revision: number;
        readonly snapshot_sequence: number;
      }>`
        SELECT
          t.deleted_at,
          t.updated_at,
          CASE WHEN json_extract(t.payload_json, '$.forkedFrom') IS NOT NULL THEN 1 ELSE 0 END AS is_forked,
          COALESCE(r.revision, 0) AS projection_revision,
          COALESCE(
            (
              SELECT MAX(sequence)
              FROM orchestration_events
              WHERE application_event_version = 2
                AND aggregate_kind = 'thread'
                AND stream_id = ${threadId}
            ),
            0
          ) AS snapshot_sequence
        FROM orchestration_v2_projection_threads AS t
        LEFT JOIN orchestration_v2_thread_projection_revisions AS r
          ON r.thread_id = t.thread_id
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
            project.workspaceRoot === null
              ? Effect.succeed(project)
              : projectEnrichment.getAvailable(project.workspaceRoot).pipe(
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
          const encoding = negotiateEncoding(args.request.headers["accept-encoding"]);
          if (encoding._tag === "not_acceptable") {
            return HttpServerResponse.empty({
              status: 406,
              headers: { vary: "Accept-Encoding" },
            });
          }
          const ifNoneMatch = args.request.headers["if-none-match"];
          const shouldProbe = ifNoneMatch !== undefined || boundedSnapshotCache.has(cacheKey);
          if (shouldProbe) {
            const freshness = yield* probeThreadFreshness(args.params.threadId);
            const probedEtag =
              freshness !== null && freshness.deleted_at === null && freshness.is_forked === 0
                ? formatBoundedSnapshotEtag({
                    threadId: args.params.threadId,
                    snapshotSequence: freshness.snapshot_sequence,
                    updatedAt: freshness.updated_at,
                    projectionRevision: freshness.projection_revision,
                    queryKey,
                  })
                : null;

            if (probedEtag !== null && matchesIfNoneMatch(ifNoneMatch, probedEtag)) {
              return HttpServerResponse.empty({
                status: 304,
                headers: {
                  etag: probedEtag,
                  "cache-control": "no-cache",
                  vary: "Accept-Encoding",
                },
              });
            }

            if (probedEtag !== null) {
              const cached = boundedSnapshotCache.get(cacheKey, probedEtag);
              if (cached !== undefined) {
                const gzipBytes =
                  encoding._tag === "gzip" &&
                  (encoding.requireGzip || cached.jsonBytes.byteLength >= GZIP_MIN_BYTES)
                    ? boundedSnapshotCache.getOrCompressGzip(cacheKey, cached)
                    : undefined;
                return buildJsonHttpResponse({
                  jsonBytes: cached.jsonBytes,
                  gzipBytes,
                  etag: probedEtag,
                });
              }
            }
          }

          const { snapshot, revRow } = yield* sql
            .withTransaction(
              Effect.gen(function* () {
                const snap = yield* loadThreadSnapshotWindow(
                  args.params.threadId,
                  undefined,
                  undefined,
                  boundLongTurns,
                  {
                    ...(maxItems === undefined ? {} : { rowLimit: maxItems + 2 }),
                    ...(maxUserTurns === undefined ? {} : { userTurnLimit: maxUserTurns }),
                    ...(maxTurnItems === undefined ? {} : { turnRowLimit: maxTurnItems }),
                  },
                );
                const revRows =
                  snap.projection.thread.forkedFrom === null
                    ? yield* sql<{
                        readonly updated_at: string;
                        readonly projection_revision: number;
                      }>`
                        SELECT
                          t.updated_at,
                          COALESCE(r.revision, 0) AS projection_revision
                        FROM orchestration_v2_projection_threads AS t
                        LEFT JOIN orchestration_v2_thread_projection_revisions AS r
                          ON r.thread_id = t.thread_id
                        WHERE t.thread_id = ${args.params.threadId}
                        LIMIT 1
                      `.pipe(Effect.orElseSucceed(() => []))
                    : [];
                return { snapshot: snap, revRow: revRows[0] ?? null };
              }),
            )
            .pipe(
              Effect.catchTags({
                SqlError: (cause) =>
                  failEnvironmentInternal("orchestration_thread_snapshot_failed", cause),
              }),
              traceLocalHandlerWork,
            );

          const bounded = buildBoundedThreadProjection({
            projection: snapshot.projection,
            snapshotSequence: snapshot.snapshotSequence,
            latestUserTurnStart: snapshot.latestUserTurnStart,
            olderRowsUnloaded: snapshot.olderRowsUnloaded,
            policy: effectivePolicy,
            compact,
          });
          const payload: OrchestrationV2ThreadBoundedSnapshot = {
            snapshotSequence: snapshot.snapshotSequence,
            projection: bounded.projection,
            historyCursor: bounded.historyCursor,
            hasMoreHistory: bounded.hasMoreHistory,
            latestLocalTurnOrdinal: bounded.latestLocalTurnOrdinal,
            ...(bounded.windowTurnStart === null
              ? {}
              : { windowTurnStart: bounded.windowTurnStart }),
          };
          const jsonBytes = new Uint8Array(Buffer.from(encodeUnknownJson(payload), "utf8"));
          const etag =
            revRow !== null && snapshot.projection.thread.forkedFrom === null
              ? formatBoundedSnapshotEtag({
                  threadId: args.params.threadId,
                  snapshotSequence: snapshot.snapshotSequence,
                  updatedAt: revRow.updated_at,
                  projectionRevision: revRow.projection_revision,
                  queryKey,
                })
              : null;
          if (etag !== null) {
            const entry = boundedSnapshotCache.set(cacheKey, etag, jsonBytes);
            const gzipBytes =
              encoding._tag === "gzip" &&
              (encoding.requireGzip || jsonBytes.byteLength >= GZIP_MIN_BYTES)
                ? boundedSnapshotCache.getOrCompressGzip(cacheKey, entry)
                : undefined;
            return buildJsonHttpResponse({ jsonBytes, gzipBytes, etag });
          }
          const gzipBytes =
            encoding._tag === "gzip" &&
            (encoding.requireGzip || jsonBytes.byteLength >= GZIP_MIN_BYTES)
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
          const encoding = negotiateEncoding(args.request.headers["accept-encoding"]);
          if (encoding._tag === "not_acceptable") {
            return HttpServerResponse.empty({
              status: 406,
              headers: { vary: "Accept-Encoding" },
            });
          }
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
          const payload: OrchestrationV2ThreadHistoryPage = {
            snapshotSequence: snapshot.snapshotSequence,
            items: pageOrError.page.items,
            nextCursor: pageOrError.page.nextCursor,
            hasMoreHistory: pageOrError.page.hasMoreHistory,
            messages: messagesForHistoryPage(snapshot.projection, pageOrError.page.items),
          };
          const jsonBytes = new Uint8Array(Buffer.from(encodeUnknownJson(payload), "utf8"));
          const gzipBytes =
            encoding._tag === "gzip" &&
            (encoding.requireGzip || jsonBytes.byteLength >= GZIP_MIN_BYTES)
              ? new Uint8Array(NodeZlib.gzipSync(jsonBytes, { level: 1 }))
              : undefined;
          return buildJsonHttpResponse({ jsonBytes, gzipBytes, etag: null });
        }),
      );
  }),
);
