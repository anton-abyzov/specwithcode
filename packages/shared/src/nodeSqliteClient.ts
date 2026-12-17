/**
 * Port of `@effect/sql-sqlite-node` that uses the native `node:sqlite`
 * bindings instead of `better-sqlite3`.
 *
 * @module SqliteClient
 */
import * as NodeSqlite from "node:sqlite";
import { Buffer } from "node:buffer";
import { types as nodeTypes } from "node:util";

import * as Cache from "effect/Cache";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { identity } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Context from "effect/Context";
import * as Stream from "effect/Stream";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Client from "effect/sql/SqlClient";
import type { Borrower, Connection } from "effect/sql/SqlConnection";
import { SqlError, classifySqliteError } from "effect/sql/SqlError";
import * as Statement from "effect/sql/Statement";

const ATTR_DB_SYSTEM_NAME = "db.system.name";

export interface SqliteClientConfig {
  readonly filename: string;
  readonly readonly?: boolean | undefined;
  readonly allowExtension?: boolean | undefined;
  readonly prepareCacheSize?: number | undefined;
  readonly prepareCacheTTL?: Duration.Input | undefined;
  readonly spanAttributes?: Record<string, unknown> | undefined;
  readonly transformResultNames?: ((str: string) => string) | undefined;
  readonly transformQueryNames?: ((str: string) => string) | undefined;
  /** Statements running at least this long are logged; defaults to SLOW_STATEMENT_THRESHOLD_MS. */
  readonly slowStatementThresholdMs?: number | undefined;
  /**
   * Read-only WAL connections for withReadConnection/withReadSnapshot;
   * defaults to READ_CONNECTION_POOL_SIZE. 1 restores a single shared reader.
   */
  readonly readConnectionPoolSize?: number | undefined;
}

export class UnsupportedNodeSqliteVersionError extends Schema.TaggedError<UnsupportedNodeSqliteVersionError>()(
  "UnsupportedNodeSqliteVersionError",
  {
    nodeVersion: Schema.String,
    requirement: Schema.String,
  },
) {
  override get message(): string {
    return `Node.js ${this.nodeVersion} is missing required node:sqlite APIs. Upgrade to ${this.requirement}.`;
  }
}

export class UnsupportedNodeSqliteOperationError extends Schema.TaggedError<UnsupportedNodeSqliteOperationError>()(
  "UnsupportedNodeSqliteOperationError",
  {},
) {
  override get message(): string {
    return "Node SQLite does not support executeStream.";
  }
}

/**
 * Verify that the current Node.js version includes the `node:sqlite` APIs
 * used by `NodeSqliteClient` — specifically `StatementSync.columns()` (added
 * in Node 22.16.0 / 23.11.0).
 *
 * @see https://github.com/nodejs/node/pull/57490
 */
const checkNodeSqliteCompat = () => {
  const parts = process.versions.node.split(".").map(Number);
  const major = parts[0] ?? 0;
  const minor = parts[1] ?? 0;
  const supported = (major === 22 && minor >= 16) || (major === 23 && minor >= 11) || major >= 24;

  if (!supported) {
    return Effect.die(
      new UnsupportedNodeSqliteVersionError({
        nodeVersion: process.versions.node,
        requirement: "Node.js >=22.16, >=23.11, or >=24",
      }),
    );
  }
  return Effect.void;
};

/**
 * `node:sqlite` reports the SQLite result code as `errcode`, while
 * `classifySqliteError` reads `errno`. Copy it across so busy, locked and
 * constraint failures get their own reasons instead of `UnknownError`.
 */
const classifyError = (cause: unknown, message: string, operation: string) => {
  if (
    Predicate.hasProperty(cause, "errcode") &&
    typeof cause.errcode === "number" &&
    !Predicate.hasProperty(cause, "errno")
  ) {
    Object.assign(cause, { errno: cause.errcode });
  }
  return classifySqliteError(cause, { message, operation });
};

// Effect's SQLite compiler preserves boolean parameters. Native node:sqlite
// accepts SQLite scalar inputs, so bind booleans as 0/1 on every execution path.
// Other values stay unchanged; unsupported inputs still produce typed SqlError.
const sqliteBindings = (params: ReadonlyArray<unknown>): ReadonlyArray<unknown> =>
  params.map((value) => (typeof value === "boolean" ? Number(value) : value));

/** A statement that holds the event loop this long is logged as slow. */
export const SLOW_STATEMENT_THRESHOLD_MS = 250;
const SLOW_STATEMENT_SQL_MAX_CHARS = 200;

const truncateStatementSql = (sql: string): string => {
  const singleLine = sql.replace(/\s+/g, " ").trim();
  return singleLine.length > SLOW_STATEMENT_SQL_MAX_CHARS
    ? `${singleLine.slice(0, SLOW_STATEMENT_SQL_MAX_CHARS)}...`
    : singleLine;
};

/**
 * node:sqlite runs statements synchronously on the event loop, so a slow one
 * stalls every request in the process. Name it: a warning with the statement
 * text (parameters are bound separately and never included) and its duration,
 * and the same as an event on the current span.
 */
const reportStatementDuration = (
  sql: string,
  durationMs: number,
  thresholdMs: number,
  failed = false,
): Effect.Effect<void> => {
  if (durationMs < thresholdMs) return Effect.void;
  const statement = truncateStatementSql(sql);
  const roundedMs = Math.round(durationMs);
  // A statement that waited out busy_timeout and then failed held the event
  // loop just as long, so it is reported too, marked as failed.
  const failedFlag = failed ? { failed: true } : {};
  return Effect.gen(function* () {
    const span = yield* Effect.option(Effect.currentSpan);
    if (span._tag === "Some") {
      const nowNanos = yield* Clock.currentTimeNanos;
      span.value.event("sqlite.slow_statement", nowNanos, {
        "db.query.text": statement,
        "db.statement.duration_ms": roundedMs,
        ...(failed ? { "db.statement.failed": true } : {}),
      });
    }
    yield* Effect.logWarning("slow SQLite statement", {
      sql: statement,
      durationMs: roundedMs,
      ...failedFlag,
    });
  });
};

/**
 * A wait this long for a connection permit is logged as slow. The wait is
 * reported apart from the statement: a fast statement can sit for seconds
 * behind a scope that holds the connection across async work.
 */
const reportPermitWait = (
  connection: "writer" | "reader",
  lease: "statement" | "transaction",
  waitedMs: number,
): Effect.Effect<void> => {
  const roundedMs = Math.round(waitedMs);
  return Effect.gen(function* () {
    const span = yield* Effect.option(Effect.currentSpan);
    if (span._tag === "Some") {
      const nowNanos = yield* Clock.currentTimeNanos;
      span.value.event("sqlite.permit_wait", nowNanos, {
        "db.sqlite.connection": connection,
        "db.sqlite.lease": lease,
        "db.permit_wait_ms": roundedMs,
      });
    }
    yield* Effect.logWarning("slow SQLite permit wait", {
      connection,
      lease,
      waitMs: roundedMs,
    });
  });
};

/** Number of SQL texts the statement trace keeps; older ones are overwritten. */
export const SQL_TRACE_SLOT_COUNT = 1024;
/** Bytes per trace slot: an Int32 id, an Int32 byte length, then UTF-8 SQL text. */
export const SQL_TRACE_SLOT_BYTES = 512;
const SQL_TRACE_SLOT_INTS = SQL_TRACE_SLOT_BYTES / Int32Array.BYTES_PER_ELEMENT;
/** `state` cells: the statement running now (0 when none), the last one that ended. */
export const SQL_TRACE_IN_FLIGHT = 0;
export const SQL_TRACE_LAST = 1;

/** Shared memory another thread reads to name the statement this thread is running. */
export interface SqlStatementTrace {
  readonly state: SharedArrayBuffer;
  readonly slots: SharedArrayBuffer;
  readonly slotCount: number;
  readonly slotBytes: number;
}

let traceBuffers: SqlStatementTrace | null = null;
let traceState: Int32Array | null = null;
let traceHeaders: Int32Array | null = null;
let traceText: Uint8Array | null = null;
let traceNextId = 0;
const traceIds = new WeakMap<NodeSqlite.StatementSync, number>();
// Transaction controls and large-binding statements are prepared fresh on
// every run; their text finds the slot it already has.
const traceIdsBySql = new Map<string, number>();
const traceEncoder = new TextEncoder();

/**
 * Turns on the statement trace for this thread and returns its shared memory,
 * for the stall watchdog (apps/server observability/StallWatchdog.ts), which
 * reads it from its own thread while this event loop is stuck. A statement's
 * text is written once, the first time it runs; each run then costs two Int32
 * stores. Until installed, a statement costs one null check.
 */
export const installSqlStatementTrace = (): SqlStatementTrace => {
  if (traceBuffers !== null) return traceBuffers;
  const state = new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT);
  const slots = new SharedArrayBuffer(SQL_TRACE_SLOT_COUNT * SQL_TRACE_SLOT_BYTES);
  traceState = new Int32Array(state);
  traceHeaders = new Int32Array(slots);
  traceText = new Uint8Array(slots);
  traceBuffers = {
    state,
    slots,
    slotCount: SQL_TRACE_SLOT_COUNT,
    slotBytes: SQL_TRACE_SLOT_BYTES,
  };
  return traceBuffers;
};

const registerTracedStatement = (
  statement: NodeSqlite.StatementSync,
  headers: Int32Array,
  text: Uint8Array,
): number => {
  const sql = statement.sourceSQL;
  const known = traceIdsBySql.get(sql);
  if (
    known !== undefined &&
    headers[(known % SQL_TRACE_SLOT_COUNT) * SQL_TRACE_SLOT_INTS] === known
  ) {
    traceIds.set(statement, known);
    return known;
  }
  if (traceIdsBySql.size >= 4 * SQL_TRACE_SLOT_COUNT) traceIdsBySql.clear();
  traceNextId = (traceNextId % 0x7ffffffe) + 1;
  const id = traceNextId;
  const header = (id % SQL_TRACE_SLOT_COUNT) * SQL_TRACE_SLOT_INTS;
  // The reader checks the id before and after copying the text, so a slot
  // being rewritten reads as unknown, never as another statement's text.
  Atomics.store(headers, header, 0);
  const start = header * Int32Array.BYTES_PER_ELEMENT + 8;
  const { written } = traceEncoder.encodeInto(
    truncateStatementSql(sql),
    text.subarray(start, start + SQL_TRACE_SLOT_BYTES - 8),
  );
  Atomics.store(headers, header + 1, written);
  Atomics.store(headers, header, id);
  traceIds.set(statement, id);
  traceIdsBySql.set(sql, id);
  return id;
};

/** Marks `statement` as running; returns the id to pass to traceStatementEnd. */
const traceStatementStart = (statement: NodeSqlite.StatementSync): number => {
  const state = traceState;
  if (state === null) return 0;
  const headers = traceHeaders!;
  let id = traceIds.get(statement);
  if (id === undefined || headers[(id % SQL_TRACE_SLOT_COUNT) * SQL_TRACE_SLOT_INTS] !== id) {
    id = registerTracedStatement(statement, headers, traceText!);
  }
  state[SQL_TRACE_IN_FLIGHT] = id;
  return id;
};

const traceStatementEnd = (id: number): void => {
  if (id === 0) return;
  const state = traceState!;
  state[SQL_TRACE_IN_FLIGHT] = 0;
  state[SQL_TRACE_LAST] = id;
};

// Native statements retain their bound values. Do not cache payloads above 64 KiB.
const largeBindings = (params: ReadonlyArray<unknown>): boolean => {
  try {
    let bytes = 0;
    const size = (value: unknown): number =>
      typeof value === "string"
        ? Buffer.byteLength(value, "utf8")
        : ArrayBuffer.isView(value) || nodeTypes.isAnyArrayBuffer(value)
          ? value.byteLength
          : 0;
    for (const value of params) {
      if (
        value !== null &&
        (typeof value === "object" || typeof value === "function") &&
        !ArrayBuffer.isView(value) &&
        !nodeTypes.isAnyArrayBuffer(value)
      ) {
        for (const property of Object.values(Object.getOwnPropertyDescriptors(value))) {
          if (!property.enumerable) continue;
          if (!("value" in property)) return true;
          bytes += size(property.value);
        }
      } else bytes += size(value);
      if (bytes > 64 * 1024) return true;
    }
    return false;
  } catch {
    return true;
  }
};

const beginWrite = "BEGIN IMMEDIATE";
const DeferBegin = Context.Reference<boolean>(
  "@specweave-studio/shared/nodeSqliteClient/DeferBegin",
  { defaultValue: () => false },
);
const UseReadConnection = Context.Reference<boolean>(
  "@specweave-studio/shared/nodeSqliteClient/UseReadConnection",
  { defaultValue: () => false },
);

/**
 * Read-only connections opened on demand. A read scope (withReadSnapshot)
 * holds its connection across async yields until it ends, so scopes may take
 * at most `size - 1` of them: a single read (withReadConnection) always finds
 * one that no scope holds and never queues behind a long scope.
 */
export const READ_CONNECTION_POOL_SIZE = 3;
/** Page cache shared out across the pool, in KiB: the old single reader's 64 MiB. */
const READ_CONNECTION_CACHE_KIB = 65536;

const readConnectionPragmas = (poolSize: number) =>
  [
    "PRAGMA query_only = ON;",
    "PRAGMA busy_timeout = 5000;",
    "PRAGMA temp_store = MEMORY;",
    `PRAGMA cache_size = -${Math.ceil(READ_CONNECTION_CACHE_KIB / poolSize)};`,
    "PRAGMA mmap_size = 268435456;",
  ].join(" ");

/**
 * Route a standalone read-only SQL effect onto the dedicated WAL read-only
 * connection (when the database is file-backed and not already inside an outer
 * write transaction). Reads never queue behind writer BEGIN IMMEDIATE locks
 * while still seeing every committed WAL write immediately.
 */
export const withReadConnection = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  Effect.provideService(read, UseReadConnection, true);

/**
 * For read-only transactions that never upgrade to writes. Routes onto the
 * dedicated WAL read-only connection when available and defers the outer BEGIN
 * so writers and readers proceed concurrently. Restores ordinary locking inside
 * the body for any transactions started on other connections.
 */
export const withReadSnapshot = <A, E, R>(sql: Client.SqlClient, read: Effect.Effect<A, E, R>) =>
  sql
    .withTransaction(
      read.pipe(
        Effect.provideService(DeferBegin, false),
        Effect.provideService(UseReadConnection, false),
      ),
    )
    .pipe(Effect.provideService(DeferBegin, true), Effect.provideService(UseReadConnection, true));

const make = Effect.fn("makeWithDatabase")(function* (
  options: SqliteClientConfig,
): Effect.fn.Return<Client.SqlClient, SqlError, Scope.Scope | Reactivity.Reactivity> {
  yield* checkNodeSqliteCompat();

  const compiler = Statement.makeCompilerSqlite(options.transformQueryNames);
  const slowThresholdMs = options.slowStatementThresholdMs ?? SLOW_STATEMENT_THRESHOLD_MS;
  const transformRows = options.transformResultNames
    ? Statement.defaultTransforms(options.transformResultNames).array
    : undefined;

  const clientScope = yield* Effect.scope;
  const readPoolSize = Math.max(
    1,
    Math.floor(options.readConnectionPoolSize ?? READ_CONNECTION_POOL_SIZE),
  );
  const readerPragmas = readConnectionPragmas(readPoolSize);

  const makeConnection = (readOnly: boolean, configureReader: boolean) =>
    Effect.gen(function* () {
      const db = yield* Effect.try({
        try: () => {
          const instance = new NodeSqlite.DatabaseSync(options.filename, {
            readOnly,
            allowExtension: options.allowExtension ?? false,
          });
          if (configureReader) {
            try {
              instance.exec(readerPragmas);
            } catch (pragmaError) {
              try {
                instance.close();
              } catch {
                // Best-effort cleanup of failed handle.
              }
              throw pragmaError;
            }
          }
          return instance;
        },
        catch: (cause) =>
          new SqlError({
            reason: classifyError(cause, "Failed to open database", "open"),
          }),
      });
      yield* Scope.addFinalizer(
        clientScope,
        Effect.try({
          try: () => db.close(),
          catch: (cause) =>
            new SqlError({
              reason: classifyError(cause, "Failed to close database", "close"),
            }),
        }).pipe(Effect.orDie),
      );

      const statementReaderCache = new WeakMap<NodeSqlite.StatementSync, boolean>();
      const hasRows = (statement: NodeSqlite.StatementSync): boolean => {
        const cached = statementReaderCache.get(statement);
        if (cached !== undefined) {
          return cached;
        }
        const value = statement.columns().length > 0;
        statementReaderCache.set(statement, value);
        return value;
      };

      /**
       * A PRAGMA can emit rows without declaring a column: `incremental_vacuum(N)`
       * frees one page per step, so `run()`, which steps once, frees one page.
       * Such statements are stepped to completion with `all()`.
       */
      const pragmaCache = new WeakMap<NodeSqlite.StatementSync, boolean>();
      const isPragma = (statement: NodeSqlite.StatementSync): boolean => {
        const cached = pragmaCache.get(statement);
        if (cached !== undefined) {
          return cached;
        }
        const value = /^\s*PRAGMA\b/i.test(statement.sourceSQL);
        pragmaCache.set(statement, value);
        return value;
      };

      const prepare = (sql: string) =>
        Effect.try({
          try: () => db.prepare(sql),
          catch: (cause) =>
            new SqlError({
              reason: classifyError(cause, "Failed to prepare statement", "prepare"),
            }),
        });

      const prepareCache = yield* Cache.makeWith(prepare, {
        capacity: options.prepareCacheSize ?? 200,
        // A transient prepare failure must not outlive the lock or missing schema.
        timeToLive: (exit) =>
          Exit.isSuccess(exit) ? (options.prepareCacheTTL ?? Duration.minutes(10)) : Duration.zero,
      });

      const statementFor = (sql: string, params: ReadonlyArray<unknown>) =>
        largeBindings(params) ? prepare(sql) : Cache.get(prepareCache, sql);

      const runStatement = (
        statement: NodeSqlite.StatementSync,
        params: ReadonlyArray<unknown>,
        raw: boolean,
      ) =>
        Effect.withFiber<ReadonlyArray<any>, SqlError>((fiber) => {
          const startedAt = performance.now();
          const traceId = traceStatementStart(statement);
          try {
            statement.setReadBigInts(Boolean(Context.get(fiber.context, Client.SafeIntegers)));
            const rows = hasRows(statement)
              ? statement.all(...(sqliteBindings(params) as any))
              : isPragma(statement)
                ? (statement.all(...(sqliteBindings(params) as any)), [])
                : raw
                  ? (statement.run(
                      ...(sqliteBindings(params) as any),
                    ) as unknown as ReadonlyArray<any>)
                  : (statement.run(...(sqliteBindings(params) as any)), []);
            traceStatementEnd(traceId);
            const durationMs = performance.now() - startedAt;
            // Fast statements keep the original single-step result so fiber
            // scheduling is unchanged; only slow ones pay for the report.
            return durationMs < slowThresholdMs
              ? Effect.succeed(rows)
              : Effect.as(
                  reportStatementDuration(statement.sourceSQL, durationMs, slowThresholdMs),
                  rows,
                );
          } catch (cause) {
            traceStatementEnd(traceId);
            const failure = Effect.fail(
              new SqlError({
                reason: classifyError(cause, "Failed to execute statement", "execute"),
              }),
            );
            const durationMs = performance.now() - startedAt;
            return durationMs < slowThresholdMs
              ? failure
              : Effect.andThen(
                  reportStatementDuration(statement.sourceSQL, durationMs, slowThresholdMs, true),
                  failure,
                );
          }
        });

      const run = (sql: string, params: ReadonlyArray<unknown>, raw = false) =>
        Effect.flatMap(statementFor(sql, params), (s) => runStatement(s, params, raw));

      const runStatementValues = (
        statement: NodeSqlite.StatementSync,
        params: ReadonlyArray<unknown>,
      ) =>
        Effect.acquireUseRelease(
          Effect.succeed(statement),
          (statement) =>
            Effect.suspend(() => {
              const startedAt = performance.now();
              statement.setReadBigInts(
                Boolean(Context.get(Fiber.getCurrent()!.context, Client.SafeIntegers)),
              );
              let rows: ReadonlyArray<ReadonlyArray<unknown>>;
              const traceId = traceStatementStart(statement);
              try {
                if (hasRows(statement)) {
                  statement.setReturnArrays(true);
                  // Safe to cast to array after we've setReturnArrays(true)
                  rows = statement.all(
                    ...(sqliteBindings(params) as any),
                  ) as unknown as ReadonlyArray<ReadonlyArray<unknown>>;
                } else {
                  if (isPragma(statement)) statement.all(...(sqliteBindings(params) as any));
                  else statement.run(...(sqliteBindings(params) as any));
                  rows = [];
                }
                traceStatementEnd(traceId);
              } catch (cause) {
                traceStatementEnd(traceId);
                const failure = Effect.fail(
                  new SqlError({
                    reason: classifyError(cause, "Failed to execute statement", "execute"),
                  }),
                );
                const durationMs = performance.now() - startedAt;
                return durationMs < slowThresholdMs
                  ? failure
                  : Effect.andThen(
                      reportStatementDuration(
                        statement.sourceSQL,
                        durationMs,
                        slowThresholdMs,
                        true,
                      ),
                      failure,
                    );
              }
              const durationMs = performance.now() - startedAt;
              return durationMs < slowThresholdMs
                ? Effect.succeed(rows)
                : Effect.as(
                    reportStatementDuration(statement.sourceSQL, durationMs, slowThresholdMs),
                    rows,
                  );
            }),
          (statement) =>
            Effect.try({
              try: () => {
                if (hasRows(statement)) {
                  statement.setReturnArrays(false);
                }
              },
              catch: (cause) =>
                new SqlError({
                  reason: classifyError(
                    cause,
                    "Failed to reset statement result mode",
                    "resetResultMode",
                  ),
                }),
            }).pipe(Effect.orDie),
        );

      const runValues = (sql: string, params: ReadonlyArray<unknown>) =>
        Effect.flatMap(statementFor(sql, params), (statement) =>
          runStatementValues(statement, params),
        );

      return identity<Connection>({
        execute(sql, params, rowTransform) {
          return rowTransform ? Effect.map(run(sql, params), rowTransform) : run(sql, params);
        },
        executeRaw(sql, params) {
          return run(sql, params, true);
        },
        executeValues(sql, params) {
          return runValues(sql, params);
        },
        executeValuesUnprepared(sql, params) {
          return Effect.flatMap(prepare(sql), (statement) =>
            runStatementValues(statement, params ?? []),
          );
        },
        executeUnprepared(sql, params, rowTransform) {
          // Effect sends transaction controls unprepared. Keep its normal
          // savepoints, cancellation, rollback and single-connection permit.
          const prepared =
            sql === beginWrite
              ? readOnly
                ? prepare("BEGIN")
                : Effect.flatMap(DeferBegin, (defer) => prepare(defer ? "BEGIN" : sql))
              : prepare(sql);
          const effect = prepared.pipe(
            Effect.flatMap((statement) => runStatement(statement, params ?? [], false)),
          );
          return rowTransform ? Effect.map(effect, rowTransform) : effect;
        },
        executeStream(_sql, _params) {
          return Stream.die(new UnsupportedNodeSqliteOperationError());
        },
      });
    });

  const semaphore = yield* Semaphore.make(1);
  const connection = yield* makeConnection(options.readonly ?? false, false);

  // Dedicated WAL reader connections for file-backed read-write databases,
  // opened on demand, so the writer's initial PRAGMA journal_mode = WAL setup
  // never contends with a second handle. Each reader runs one read or one read
  // scope at a time: a single read never lands inside another fiber's open
  // snapshot, and a scope keeps its snapshot to itself.
  const canUseDedicatedReader =
    options.readonly !== true && options.filename !== ":memory:" && options.filename.trim() !== "";
  interface ReaderSlot {
    readonly connection: Connection;
    busy: boolean;
  }
  const readers: Array<ReaderSlot> = [];
  // Every use of a reader holds a read permit. A scope also holds a scope
  // permit, and there is one fewer of those, so single reads always find a
  // reader no scope holds.
  const readPermits = yield* Semaphore.make(readPoolSize);
  const scopePermits = yield* Semaphore.make(Math.max(1, readPoolSize - 1));
  const readInitSemaphore = yield* Semaphore.make(1);

  // Runs with a read permit held, so some reader is idle or not opened yet.
  // `null` when a reader cannot be opened: the caller falls back to the writer.
  const takeReader: Effect.Effect<ReaderSlot | null> = Effect.suspend(() => {
    const idle = readers.find((slot) => !slot.busy);
    if (idle !== undefined) {
      idle.busy = true;
      return Effect.succeed(idle);
    }
    return readInitSemaphore.withPermits(1)(
      Effect.suspend(() => {
        const idleNow = readers.find((slot) => !slot.busy);
        if (idleNow !== undefined) {
          idleNow.busy = true;
          return Effect.succeed(idleNow);
        }
        if (readers.length >= readPoolSize) return Effect.succeed(null);
        return makeConnection(true, true).pipe(
          Effect.map((conn): ReaderSlot | null => {
            const slot = { connection: conn, busy: true };
            readers.push(slot);
            return slot;
          }),
          Effect.orElseSucceed(() => null),
        );
      }),
    );
  });
  const giveBackReader = (slot: ReaderSlot) =>
    Effect.suspend(() => {
      slot.busy = false;
      return readPermits.release(1);
    });

  // The time spent waiting for a permit, reported apart from statement time.
  const timePermitWait = <A, E, R>(
    connectionKind: "writer" | "reader",
    lease: "statement" | "transaction",
    wait: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R> =>
    Effect.suspend(() => {
      const startedAt = performance.now();
      return Effect.flatMap(wait, (value) => {
        const waitedMs = performance.now() - startedAt;
        return waitedMs < slowThresholdMs
          ? Effect.succeed(value)
          : Effect.as(reportPermitWait(connectionKind, lease, waitedMs), value);
      });
    });

  const writerConnection = timePermitWait(
    "writer",
    "statement",
    semaphore.withPermits(1)(Effect.succeed(connection)),
  );

  // Single statements outside a transaction.
  const borrower: Borrower = (f) =>
    Effect.flatMap(UseReadConnection, (useReader) => {
      if (!useReader || !canUseDedicatedReader) return Effect.flatMap(writerConnection, f);
      return Effect.uninterruptibleMask((restore) =>
        Effect.flatMap(timePermitWait("reader", "statement", restore(readPermits.take(1))), () =>
          Effect.flatMap(takeReader, (slot) =>
            slot === null
              ? Effect.andThen(readPermits.release(1), restore(Effect.flatMap(writerConnection, f)))
              : Effect.ensuring(restore(f(slot.connection)), giveBackReader(slot)),
          ),
        ),
      );
    });

  // Leases that outlive one effect; they end when the caller's scope closes.
  const leaseReader = (forScope: boolean): Effect.Effect<Connection | null, never, Scope.Scope> =>
    Effect.uninterruptibleMask((restore) => {
      const scope = Context.getUnsafe(Fiber.getCurrent()!.context, Scope.Scope);
      const takeScopePermit = forScope ? restore(scopePermits.take(1)) : Effect.void;
      const giveScopePermit = forScope ? scopePermits.release(1) : Effect.void;
      const takeReadPermit = restore(readPermits.take(1)).pipe(
        Effect.onError(() => giveScopePermit),
      );
      return timePermitWait(
        "reader",
        forScope ? "transaction" : "statement",
        Effect.andThen(takeScopePermit, takeReadPermit),
      ).pipe(
        Effect.andThen(takeReader),
        Effect.flatMap((slot) =>
          slot === null
            ? Effect.as(Effect.andThen(readPermits.release(1), giveScopePermit), null)
            : Effect.as(
                Scope.addFinalizer(scope, Effect.andThen(giveBackReader(slot), giveScopePermit)),
                slot.connection,
              ),
        ),
      );
    });

  const acquirer = Effect.flatMap(UseReadConnection, (useReader) => {
    if (!useReader || !canUseDedicatedReader) return writerConnection;
    return Effect.flatMap(leaseReader(false), (reader) =>
      reader !== null ? Effect.succeed(reader) : writerConnection,
    );
  });

  const acquireForTransaction = (sem: Semaphore.Semaphore, conn: Connection) =>
    Effect.uninterruptibleMask((restore) => {
      const fiber = Fiber.getCurrent()!;
      const scope = Context.getUnsafe(fiber.context, Scope.Scope);
      return Effect.as(
        Effect.tap(timePermitWait("writer", "transaction", restore(sem.take(1))), () =>
          Scope.addFinalizer(scope, sem.release(1)),
        ),
        conn,
      );
    });

  const transactionAcquirer = Effect.flatMap(UseReadConnection, (useReader) => {
    if (!useReader || !canUseDedicatedReader) {
      return acquireForTransaction(semaphore, connection);
    }
    return Effect.flatMap(leaseReader(true), (reader) =>
      reader !== null ? Effect.succeed(reader) : acquireForTransaction(semaphore, connection),
    );
  });

  return yield* Client.make({
    acquirer,
    borrower,
    compiler,
    transactionAcquirer,
    // A deferred BEGIN only takes the write lock at the first write. If another
    // process commits after this transaction's first read, that write fails at
    // once with SQLITE_BUSY_SNAPSHOT, which busy_timeout cannot wait out. Taking
    // the lock up front makes it wait instead, at the cost of serializing
    // read-only transactions behind other processes' writers. Read-only
    // connections cannot write, so they keep the deferred BEGIN.
    beginTransaction: options.readonly === true ? "BEGIN" : beginWrite,
    spanAttributes: [
      ...(options.spanAttributes ? Object.entries(options.spanAttributes) : []),
      [ATTR_DB_SYSTEM_NAME, "sqlite"],
    ],
    transformRows,
  });
});

export const layer = (config: SqliteClientConfig): Layer.Layer<Client.SqlClient, SqlError> =>
  Layer.effect(Client.SqlClient, make(config)).pipe(Layer.provide(Reactivity.layer));
