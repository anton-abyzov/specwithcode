import {
  ConnectionCatalogDocument,
  type ConnectionCatalogDocument as ConnectionCatalogDocumentType,
  EMPTY_CONNECTION_CATALOG_DOCUMENT,
  ORCHESTRATION_CACHE_SCHEMA_VERSION,
  StoredOrchestrationShellSnapshot,
  StoredOrchestrationThreadSnapshot,
  decodeOrDiscardOrchestrationCache,
  putRemoteDpopTokenInCatalog,
  registerConnectionInCatalog,
  removeCatalogValue,
  removeConnectionFromCatalog,
  setConnectionEnabledInCatalog,
  setRoutesInCatalog,
  replaceCatalogValue,
  Persistence,
} from "@specweave-studio/client-runtime/platform";
import { TokenStore } from "@specweave-studio/client-runtime/authorization";
import {
  ConnectionTransientError,
  ConnectionBlockedError,
  CredentialStore,
  ProfileStore,
  GitHubRoutingPermissions,
  StoredGitHubRoutingPermission,
  gitHubRoutingConnectionKey,
  gitHubRoutingPermissionFor,
} from "@specweave-studio/client-runtime/connection";
import {
  EnvironmentId,
  OrchestrationV2ThreadShellJson,
  ServerConfig,
  ThreadId,
  VcsListRefsResult,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { projectFaviconCache } from "../assets/projectFaviconCache";
import { makeBrowserLastConnectedStore } from "./lastConnectedStore";
import {
  fingerprintChunks,
  fingerprintText,
  isHeapUnderPressure,
  readHeap,
} from "./cacheWriteGuard";

const DATABASE_NAME = "studio:connection-runtime";
const DATABASE_VERSION = 4;
const CATALOG_STORE_NAME = "catalog";
const SHELL_STORE_NAME = "shell";
const THREAD_STORE_NAME = "thread";
const SERVER_CONFIG_STORE_NAME = "server-config";
const VCS_REFS_STORE_NAME = "vcs-refs";
const CATALOG_KEY = "document";
const THREAD_LRU_KEY = "thread-lru";
/** Maximum thread snapshots retained in IndexedDB across environments. */
export const MAX_CACHED_THREADS = 200;
const StoredShellSnapshot = StoredOrchestrationShellSnapshot;
const StoredShellSnapshotJson = Schema.fromJsonString(StoredShellSnapshot);
const StoredThreadSnapshot = StoredOrchestrationThreadSnapshot;
const StoredThreadSnapshotJson = Schema.fromJsonString(StoredThreadSnapshot);
const StoredServerConfig = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  environmentId: EnvironmentId,
  config: ServerConfig,
});
const StoredServerConfigJson = Schema.fromJsonString(StoredServerConfig);
const StoredVcsRefs = Schema.Struct({
  schemaVersion: Schema.Literal(1),
  environmentId: EnvironmentId,
  cwd: Schema.String,
  refs: VcsListRefsResult,
});
const StoredVcsRefsJson = Schema.fromJsonString(StoredVcsRefs);
const ConnectionCatalogDocumentJson = Schema.fromJsonString(ConnectionCatalogDocument);
const decodeConnectionCatalogDocument = Schema.decodeUnknownEffect(ConnectionCatalogDocumentJson);
const encodeConnectionCatalogDocument = Schema.encodeEffect(ConnectionCatalogDocumentJson);
const decodeStoredShellSnapshot = Schema.decodeUnknownEffect(StoredShellSnapshotJson);
const encodeSmallShell = Schema.encodeEffect(StoredShellSnapshotJson);
const encodeShellEnvelope = Schema.encodeEffect(StoredShellSnapshot);
const encodeThreads = Schema.encodeEffect(Schema.Array(OrchestrationV2ThreadShellJson));
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const SHELL_BATCH_SIZE = 128;

// Move the next slice to a new browser task. A resolved promise or a fiber
// yield alone can drain in the same turn, keeping input and paint waiting.
const nextCacheTask = Effect.callback<void>((resume) => {
  const channel = new MessageChannel();
  const close = () => {
    channel.port1.close();
    channel.port2.close();
  };
  channel.port1.onmessage = () => {
    close();
    resume(Effect.void);
  };
  channel.port2.postMessage(null);
  return Effect.sync(close);
});

const encodeThreadBatches = (threads: typeof StoredShellSnapshot.Type.snapshot.threads) =>
  Effect.gen(function* () {
    const rows: Array<typeof OrchestrationV2ThreadShellJson.Encoded> = [];
    for (let offset = 0; offset < threads.length; offset += SHELL_BATCH_SIZE) {
      const batch = threads.slice(offset, offset + SHELL_BATCH_SIZE);
      rows.push(...(yield* encodeThreads(batch)));
      yield* nextCacheTask;
    }
    return rows;
  });

// The same schema, field order and JSON as the small path. Keep no second
// copy across saves and do not start an IndexedDB transaction across a yield.
const encodeStoredShellSnapshot = (stored: typeof StoredShellSnapshot.Type) =>
  Effect.gen(function* () {
    const { threads, archivedThreads } = stored.snapshot;
    if (threads.length + archivedThreads.length <= SHELL_BATCH_SIZE) {
      return yield* encodeSmallShell(stored);
    }
    const encoded = yield* encodeShellEnvelope({
      ...stored,
      snapshot: { ...stored.snapshot, threads: [], archivedThreads: [] },
    });
    return yield* encodeJson({
      ...encoded,
      snapshot: {
        ...encoded.snapshot,
        threads: yield* encodeThreadBatches(threads),
        archivedThreads: yield* encodeThreadBatches(archivedThreads),
      },
    });
  });

const shellFingerprint = (text: string) =>
  Effect.gen(function* () {
    const chunks = fingerprintChunks(text);
    let result = chunks.next();
    while (!result.done) {
      yield* nextCacheTask;
      result = chunks.next();
    }
    return result.value;
  });
const decodeStoredThreadSnapshot = Schema.decodeUnknownEffect(StoredThreadSnapshotJson);
const encodeStoredThreadSnapshot = Schema.encodeEffect(StoredThreadSnapshotJson);
const decodeStoredServerConfig = Schema.decodeUnknownEffect(StoredServerConfigJson);
const encodeStoredServerConfig = Schema.encodeEffect(StoredServerConfigJson);
const decodeStoredVcsRefs = Schema.decodeUnknownEffect(StoredVcsRefsJson);
const encodeStoredVcsRefs = Schema.encodeEffect(StoredVcsRefsJson);

function catalogError(operation: string, cause: unknown) {
  return new ConnectionTransientError({
    reason: "remote-unavailable",
    detail: `Could not ${operation} the local connection catalog: ${String(cause)}`,
  });
}

function persistenceError(
  operation:
    | "list-targets"
    | "list-disabled-targets"
    | "register-connection"
    | "set-connection-routes"
    | "remove-connection"
    | "set-connection-enabled"
    | "load-shell"
    | "save-shell"
    | "load-thread"
    | "save-thread"
    | "remove-thread"
    | "load-server-config"
    | "save-server-config"
    | "load-vcs-refs"
    | "save-vcs-refs"
    | "remove-vcs-refs"
    | "clear-vcs-refs"
    | "clear-environment",
  cause: unknown,
) {
  return new Persistence.ConnectionPersistenceError({
    operation,
    message: `Could not ${operation.replaceAll("-", " ")}: ${String(cause)}`,
  });
}

const openDatabase = Effect.fn("web.connectionStorage.openDatabase")(function* () {
  return yield* Effect.callback<IDBDatabase, ConnectionTransientError>((resume) => {
    if (typeof indexedDB === "undefined") {
      resume(
        Effect.fail(catalogError("open", "IndexedDB is unavailable in this browser context.")),
      );
      return;
    }
    try {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.addEventListener("upgradeneeded", () => {
        if (!request.result.objectStoreNames.contains(CATALOG_STORE_NAME)) {
          request.result.createObjectStore(CATALOG_STORE_NAME);
        }
        if (!request.result.objectStoreNames.contains(SHELL_STORE_NAME)) {
          request.result.createObjectStore(SHELL_STORE_NAME);
        }
        if (!request.result.objectStoreNames.contains(THREAD_STORE_NAME)) {
          request.result.createObjectStore(THREAD_STORE_NAME);
        }
        if (!request.result.objectStoreNames.contains(SERVER_CONFIG_STORE_NAME)) {
          request.result.createObjectStore(SERVER_CONFIG_STORE_NAME);
        }
        if (!request.result.objectStoreNames.contains(VCS_REFS_STORE_NAME)) {
          request.result.createObjectStore(VCS_REFS_STORE_NAME);
        }
      });
      request.addEventListener("error", () => {
        resume(Effect.fail(catalogError("open", request.error ?? "Unknown IndexedDB error")));
      });
      request.addEventListener("success", () => {
        resume(Effect.succeed(request.result));
      });
    } catch (cause) {
      resume(Effect.fail(catalogError("open", cause)));
    }
  });
});

interface DatabaseHandle {
  readonly get: Effect.Effect<IDBDatabase, ConnectionTransientError>;
  /** Forget `database` if it is still the shared connection, so the next access reopens. */
  readonly invalidate: (database: IDBDatabase) => Effect.Effect<void>;
}

/** Share a connection until the browser closes it; the next access reopens it. */
const makeDatabaseHandle = Effect.fn("web.connectionStorage.makeDatabaseHandle")(function* () {
  const lock = yield* Semaphore.make(1);
  let current: IDBDatabase | null = null;
  const forget = (database: IDBDatabase) => {
    if (current === database) current = null;
  };
  const get = Effect.suspend(() =>
    current !== null
      ? Effect.succeed(current)
      : lock.withPermits(1)(
          Effect.gen(function* () {
            if (current !== null) return current;
            const opened = yield* openDatabase();
            current = opened;
            opened.addEventListener("close", () => forget(opened));
            // Another tab upgrading the schema waits on this connection.
            opened.addEventListener("versionchange", () => {
              forget(opened);
              opened.close();
            });
            return opened;
          }),
        ),
  );
  const close = lock.withPermits(1)(
    Effect.sync(() => {
      current?.close();
      current = null;
    }),
  );
  const handle: DatabaseHandle = {
    get,
    invalidate: (database) => Effect.sync(() => forget(database)),
  };
  return { handle, close };
});

/**
 * Runs `use` on the shared connection. A connection the browser already closed
 * throws InvalidStateError even when no close event reached this tab, so drop
 * it and retry once on a fresh one instead of failing every later operation.
 */
function withDatabase<A>(
  database: DatabaseHandle,
  use: (opened: IDBDatabase) => Effect.Effect<A, ConnectionTransientError>,
) {
  // Only a connection that opened and then failed is stale; a failing open is
  // storage being unavailable, which a retry would not fix.
  const closedConnection = Symbol("closedConnection");
  const attempt = Effect.flatMap(database.get, (opened) =>
    use(opened).pipe(
      Effect.catchIf(
        (error) => error.detail.includes("InvalidStateError"),
        (error) =>
          database
            .invalidate(opened)
            .pipe(Effect.andThen(Effect.fail({ [closedConnection]: error } as const))),
      ),
    ),
  );
  return attempt.pipe(
    Effect.catchIf(
      (error): error is { readonly [closedConnection]: ConnectionTransientError } =>
        closedConnection in error,
      () => Effect.flatMap(database.get, use),
    ),
  );
}

function readDatabaseValueOnConnection(database: IDBDatabase, storeName: string, key: IDBValidKey) {
  return Effect.callback<unknown, ConnectionTransientError>((resume) => {
    try {
      const request = database.transaction(storeName, "readonly").objectStore(storeName).get(key);
      request.addEventListener("error", () => {
        resume(Effect.fail(catalogError("read", request.error ?? "Unknown IndexedDB read error")));
      });
      request.addEventListener("success", () => {
        resume(Effect.succeed(request.result));
      });
    } catch (cause) {
      resume(Effect.fail(catalogError("read", cause)));
    }
  }).pipe(Effect.withSpan("web.connectionStorage.readDatabaseValue"));
}

function writeDatabaseValueOnConnection(
  database: IDBDatabase,
  storeName: string,
  key: IDBValidKey,
  value: unknown,
) {
  return Effect.callback<void, ConnectionTransientError>((resume) => {
    try {
      const transaction = database.transaction(storeName, "readwrite");
      // Every failed write fires "abort". A failed commit, such as
      // QuotaExceededError, fires only "abort" and no "error".
      transaction.addEventListener("abort", () => {
        resume(
          Effect.fail(catalogError("write", transaction.error ?? "Unknown IndexedDB write error")),
        );
      });
      transaction.addEventListener("complete", () => {
        resume(Effect.void);
      });
      transaction.objectStore(storeName).put(value, key);
    } catch (cause) {
      resume(Effect.fail(catalogError("write", cause)));
    }
  }).pipe(Effect.withSpan("web.connectionStorage.writeDatabaseValue"));
}

function removeDatabaseValueOnConnection(
  database: IDBDatabase,
  storeName: string,
  key: IDBValidKey,
) {
  return Effect.callback<void, ConnectionTransientError>((resume) => {
    try {
      const transaction = database.transaction(storeName, "readwrite");
      transaction.addEventListener("abort", () => {
        resume(
          Effect.fail(
            catalogError("remove", transaction.error ?? "Unknown IndexedDB remove error"),
          ),
        );
      });
      transaction.addEventListener("complete", () => {
        resume(Effect.void);
      });
      transaction.objectStore(storeName).delete(key);
    } catch (cause) {
      resume(Effect.fail(catalogError("remove", cause)));
    }
  }).pipe(Effect.withSpan("web.connectionStorage.removeDatabaseValue"));
}

function removeDatabaseValuesInRangeOnConnection(
  database: IDBDatabase,
  storeName: string,
  range: IDBKeyRange,
) {
  return Effect.callback<void, ConnectionTransientError>((resume) => {
    try {
      const transaction = database.transaction(storeName, "readwrite");
      transaction.addEventListener("abort", () => {
        resume(
          Effect.fail(
            catalogError("remove", transaction.error ?? "Unknown IndexedDB cursor error"),
          ),
        );
      });
      transaction.addEventListener("complete", () => {
        resume(Effect.void);
      });
      const request = transaction.objectStore(storeName).openCursor(range);
      request.addEventListener("error", () => {
        resume(
          Effect.fail(catalogError("remove", request.error ?? "Unknown IndexedDB cursor error")),
        );
      });
      request.addEventListener("success", () => {
        const cursor = request.result;
        if (cursor === null) {
          return;
        }
        try {
          cursor.delete();
          cursor.continue();
        } catch (cause) {
          resume(Effect.fail(catalogError("remove", cause)));
        }
      });
    } catch (cause) {
      resume(Effect.fail(catalogError("remove", cause)));
    }
  }).pipe(Effect.withSpan("web.connectionStorage.removeDatabaseValuesInRange"));
}

function readDatabaseValue(database: DatabaseHandle, storeName: string, key: IDBValidKey) {
  return withDatabase(database, (opened) => readDatabaseValueOnConnection(opened, storeName, key));
}

/** Where the fingerprint of a cached value is kept, in the catalog store. */
const cacheFingerprintKey = (storeName: string, key: string) =>
  `cache-fingerprint:${storeName}:${key}`;

/**
 * Writes a cache value unless the store already holds the same text. The
 * stored copy is never read back to compare (1748): at the sizes a busy
 * machine reaches, that read was one of the two places the window ran out of
 * memory. One transaction checks that the key exists and reads its short
 * fingerprint, so another window that cleared or replaced the value is seen.
 */
function writeDatabaseValueIfChangedOnConnection(
  database: IDBDatabase,
  storeName: string,
  key: string,
  value: string,
  fingerprint: string,
) {
  return Effect.callback<void, ConnectionTransientError>((resume) => {
    try {
      const fingerprintKey = cacheFingerprintKey(storeName, key);
      const transaction = database.transaction([storeName, CATALOG_STORE_NAME], "readwrite");
      const store = transaction.objectStore(storeName);
      const catalogStore = transaction.objectStore(CATALOG_STORE_NAME);
      let settled = false;
      const fail = (cause: unknown) => {
        if (settled) return;
        settled = true;
        // Value and fingerprint are written together or not at all: a value
        // stored without its fingerprint would make a later save of the old
        // value look unchanged.
        try {
          transaction.abort();
        } catch {
          // Already finished or aborted.
        }
        resume(Effect.fail(catalogError("write", cause)));
      };
      transaction.addEventListener("abort", () => {
        fail(transaction.error ?? "Unknown IndexedDB write error");
      });
      transaction.addEventListener("complete", () => {
        if (settled) return;
        settled = true;
        resume(Effect.void);
      });

      // Without getKey the value counts as missing and is written again.
      let exists: boolean | null = typeof store.getKey === "function" ? null : false;
      let storedFingerprint: unknown;
      let fingerprintRead = false;
      const applyWrite = () => {
        if (exists === null || !fingerprintRead) return;
        if (exists && storedFingerprint === fingerprint) return;
        try {
          store.put(value, key);
          catalogStore.put(fingerprint, fingerprintKey);
        } catch (cause) {
          fail(cause);
        }
      };

      if (exists === null) {
        const keyRequest = store.getKey(key);
        keyRequest.addEventListener("error", () => {
          fail(keyRequest.error ?? "Unknown IndexedDB read error");
        });
        keyRequest.addEventListener("success", () => {
          exists = keyRequest.result !== undefined;
          applyWrite();
        });
      }
      const fingerprintRequest = catalogStore.get(fingerprintKey);
      fingerprintRequest.addEventListener("error", () => {
        fail(fingerprintRequest.error ?? "Unknown IndexedDB read error");
      });
      fingerprintRequest.addEventListener("success", () => {
        storedFingerprint = fingerprintRequest.result;
        fingerprintRead = true;
        applyWrite();
      });
    } catch (cause) {
      resume(Effect.fail(catalogError("write", cause)));
    }
  }).pipe(Effect.withSpan("web.connectionStorage.writeDatabaseValueIfChanged"));
}

/** Drops a cached value's fingerprint when the value itself is removed. */
function removeCacheFingerprint(database: DatabaseHandle, storeName: string, key: string) {
  return removeDatabaseValue(database, CATALOG_STORE_NAME, cacheFingerprintKey(storeName, key));
}

function writeDatabaseValueIfChanged(
  database: DatabaseHandle,
  storeName: string,
  key: string,
  value: string,
  fingerprint = fingerprintText(value),
) {
  return withDatabase(database, (opened) =>
    writeDatabaseValueIfChangedOnConnection(opened, storeName, key, value, fingerprint),
  );
}

function readLruKeys(raw: unknown): Array<string> {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: Array<string> = [];
  for (const entry of raw) {
    if (typeof entry === "string" && !seen.has(entry)) {
      seen.add(entry);
      result.push(entry);
    }
  }
  return result;
}

function writeThreadValueWithEvictionOnConnection(
  database: IDBDatabase,
  key: string,
  value: unknown,
  maxCachedThreads: number,
) {
  const limit = Math.max(1, maxCachedThreads);
  return Effect.callback<void, ConnectionTransientError>((resume) => {
    try {
      const transaction = database.transaction(
        [THREAD_STORE_NAME, CATALOG_STORE_NAME],
        "readwrite",
      );
      const threadStore = transaction.objectStore(THREAD_STORE_NAME);
      const catalogStore = transaction.objectStore(CATALOG_STORE_NAME);
      let settled = false;
      const fail = (cause: unknown) => {
        if (settled) return;
        settled = true;
        resume(Effect.fail(catalogError("write", cause)));
      };

      transaction.addEventListener("abort", () => {
        fail(transaction.error ?? "Unknown IndexedDB write error");
      });
      transaction.addEventListener("complete", () => {
        if (settled) return;
        settled = true;
        resume(Effect.void);
      });

      let existingKeys: ReadonlyArray<string> | null =
        typeof threadStore.getAllKeys === "function" ? null : [];
      let storedLru: ReadonlyArray<string> | null = null;

      const applyWrite = () => {
        if (existingKeys === null || storedLru === null) return;
        try {
          const existingSet = new Set(existingKeys);
          const storedLruSet = new Set(storedLru);
          const ordered: Array<string> = [];
          const seen = new Set<string>();
          for (const existing of existingKeys) {
            if (!storedLruSet.has(existing) && !seen.has(existing)) {
              seen.add(existing);
              ordered.push(existing);
            }
          }
          for (const tracked of storedLru) {
            if (existingSet.has(tracked) && !seen.has(tracked)) {
              seen.add(tracked);
              ordered.push(tracked);
            }
          }
          const keyIndex = ordered.indexOf(key);
          if (keyIndex !== -1) ordered.splice(keyIndex, 1);
          ordered.push(key);

          while (ordered.length > limit) {
            const oldest = ordered.shift();
            if (oldest === undefined || oldest === key) break;
            threadStore.delete(oldest);
          }
          threadStore.put(value, key);
          catalogStore.put(ordered, THREAD_LRU_KEY);
        } catch (cause) {
          fail(cause);
        }
      };

      if (existingKeys === null) {
        const keysRequest = threadStore.getAllKeys();
        keysRequest.addEventListener("error", () => {
          fail(keysRequest.error ?? "Unknown IndexedDB thread keys error");
        });
        keysRequest.addEventListener("success", () => {
          existingKeys = keysRequest.result.filter(
            (entry): entry is string => typeof entry === "string",
          );
          applyWrite();
        });
      }

      const lruRequest = catalogStore.get(THREAD_LRU_KEY);
      lruRequest.addEventListener("error", () => {
        fail(lruRequest.error ?? "Unknown IndexedDB thread LRU error");
      });
      lruRequest.addEventListener("success", () => {
        storedLru = readLruKeys(lruRequest.result);
        applyWrite();
      });
    } catch (cause) {
      resume(Effect.fail(catalogError("write", cause)));
    }
  }).pipe(Effect.withSpan("web.connectionStorage.writeThreadValueWithEviction"));
}

function touchThreadLruOnConnection(database: IDBDatabase, key: string) {
  return Effect.callback<void, ConnectionTransientError>((resume) => {
    try {
      const transaction = database.transaction(
        [THREAD_STORE_NAME, CATALOG_STORE_NAME],
        "readwrite",
      );
      const threadStore = transaction.objectStore(THREAD_STORE_NAME);
      const catalogStore = transaction.objectStore(CATALOG_STORE_NAME);
      let settled = false;
      const fail = (cause: unknown) => {
        if (settled) return;
        settled = true;
        resume(Effect.fail(catalogError("write", cause)));
      };
      transaction.addEventListener("abort", () => {
        fail(transaction.error ?? "Unknown IndexedDB thread LRU error");
      });
      transaction.addEventListener("complete", () => {
        if (settled) return;
        settled = true;
        resume(Effect.void);
      });

      let threadExists: boolean | null = null;
      let storedLru: Array<string> | null = null;

      const applyTouch = () => {
        if (threadExists === null || storedLru === null) return;
        try {
          const ordered = storedLru;
          if (!threadExists) {
            const idx = ordered.indexOf(key);
            if (idx !== -1) {
              ordered.splice(idx, 1);
              catalogStore.put(ordered, THREAD_LRU_KEY);
            }
            return;
          }
          if (ordered[ordered.length - 1] === key) {
            return;
          }
          const idx = ordered.indexOf(key);
          if (idx !== -1) ordered.splice(idx, 1);
          ordered.push(key);
          catalogStore.put(ordered, THREAD_LRU_KEY);
        } catch (cause) {
          fail(cause);
        }
      };

      const existsRequest =
        typeof threadStore.getKey === "function" ? threadStore.getKey(key) : threadStore.get(key);
      existsRequest.addEventListener("error", () => {
        fail(existsRequest.error ?? "Unknown IndexedDB thread existence check error");
      });
      existsRequest.addEventListener("success", () => {
        threadExists = existsRequest.result !== undefined;
        applyTouch();
      });

      const lruRequest = catalogStore.get(THREAD_LRU_KEY);
      lruRequest.addEventListener("error", () => {
        fail(lruRequest.error ?? "Unknown IndexedDB thread LRU error");
      });
      lruRequest.addEventListener("success", () => {
        storedLru = readLruKeys(lruRequest.result);
        applyTouch();
      });
    } catch (cause) {
      resume(Effect.fail(catalogError("write", cause)));
    }
  }).pipe(Effect.withSpan("web.connectionStorage.touchThreadLru"));
}

function removeThreadValueOnConnection(database: IDBDatabase, key: string) {
  return Effect.callback<void, ConnectionTransientError>((resume) => {
    try {
      const transaction = database.transaction(
        [THREAD_STORE_NAME, CATALOG_STORE_NAME],
        "readwrite",
      );
      const threadStore = transaction.objectStore(THREAD_STORE_NAME);
      const catalogStore = transaction.objectStore(CATALOG_STORE_NAME);
      let settled = false;
      const fail = (cause: unknown) => {
        if (settled) return;
        settled = true;
        resume(Effect.fail(catalogError("remove", cause)));
      };
      transaction.addEventListener("abort", () => {
        fail(transaction.error ?? "Unknown IndexedDB remove error");
      });
      transaction.addEventListener("complete", () => {
        if (settled) return;
        settled = true;
        resume(Effect.void);
      });
      threadStore.delete(key);
      const lruRequest = catalogStore.get(THREAD_LRU_KEY);
      lruRequest.addEventListener("error", () => {
        fail(lruRequest.error ?? "Unknown IndexedDB thread LRU error");
      });
      lruRequest.addEventListener("success", () => {
        try {
          const ordered = readLruKeys(lruRequest.result);
          const idx = ordered.indexOf(key);
          if (idx !== -1) {
            ordered.splice(idx, 1);
            catalogStore.put(ordered, THREAD_LRU_KEY);
          }
        } catch (cause) {
          fail(cause);
        }
      });
    } catch (cause) {
      resume(Effect.fail(catalogError("remove", cause)));
    }
  }).pipe(Effect.withSpan("web.connectionStorage.removeThreadValue"));
}

function clearEnvironmentThreadsOnConnection(database: IDBDatabase, environmentId: EnvironmentId) {
  const prefix = `${environmentId}:`;
  const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`);
  return Effect.callback<void, ConnectionTransientError>((resume) => {
    try {
      const transaction = database.transaction(
        [THREAD_STORE_NAME, CATALOG_STORE_NAME],
        "readwrite",
      );
      const threadStore = transaction.objectStore(THREAD_STORE_NAME);
      const catalogStore = transaction.objectStore(CATALOG_STORE_NAME);
      let settled = false;
      const fail = (cause: unknown) => {
        if (settled) return;
        settled = true;
        resume(Effect.fail(catalogError("remove", cause)));
      };
      transaction.addEventListener("abort", () => {
        fail(transaction.error ?? "Unknown IndexedDB cursor error");
      });
      transaction.addEventListener("complete", () => {
        if (settled) return;
        settled = true;
        resume(Effect.void);
      });
      const cursorRequest = threadStore.openCursor(range);
      cursorRequest.addEventListener("error", () => {
        fail(cursorRequest.error ?? "Unknown IndexedDB cursor error");
      });
      cursorRequest.addEventListener("success", () => {
        const cursor = cursorRequest.result;
        if (cursor === null) return;
        try {
          cursor.delete();
          cursor.continue();
        } catch (cause) {
          fail(cause);
        }
      });
      const lruRequest = catalogStore.get(THREAD_LRU_KEY);
      lruRequest.addEventListener("error", () => {
        fail(lruRequest.error ?? "Unknown IndexedDB thread LRU error");
      });
      lruRequest.addEventListener("success", () => {
        try {
          const ordered = readLruKeys(lruRequest.result);
          const filtered = ordered.filter((entry) => !entry.startsWith(prefix));
          if (filtered.length !== ordered.length) {
            catalogStore.put(filtered, THREAD_LRU_KEY);
          }
        } catch (cause) {
          fail(cause);
        }
      });
    } catch (cause) {
      resume(Effect.fail(catalogError("remove", cause)));
    }
  }).pipe(Effect.withSpan("web.connectionStorage.clearEnvironmentThreads"));
}

function writeDatabaseValue(
  database: DatabaseHandle,
  storeName: string,
  key: IDBValidKey,
  value: unknown,
) {
  return withDatabase(database, (opened) =>
    writeDatabaseValueOnConnection(opened, storeName, key, value),
  );
}

function removeDatabaseValue(database: DatabaseHandle, storeName: string, key: IDBValidKey) {
  return withDatabase(database, (opened) =>
    removeDatabaseValueOnConnection(opened, storeName, key),
  );
}

function removeDatabaseValuesInRange(
  database: DatabaseHandle,
  storeName: string,
  range: IDBKeyRange,
) {
  return withDatabase(database, (opened) =>
    removeDatabaseValuesInRangeOnConnection(opened, storeName, range),
  );
}

function threadCacheKey(environmentId: EnvironmentId, threadId: ThreadId) {
  return `${environmentId}:${threadId}`;
}

function vcsRefsCacheKey(environmentId: EnvironmentId, cwd: string) {
  return `${environmentId}:${cwd}`;
}

const decodeCatalog = Effect.fn("web.connectionStorage.decodeCatalog")(function* (raw: string) {
  return yield* decodeConnectionCatalogDocument(raw).pipe(
    Effect.mapError((cause) => catalogError("decode", cause)),
  );
});

const encodeCatalog = Effect.fn("web.connectionStorage.encodeCatalog")(function* (
  catalog: ConnectionCatalogDocumentType,
) {
  return yield* encodeConnectionCatalogDocument(catalog).pipe(
    Effect.mapError((cause) => catalogError("encode", cause)),
  );
});

export interface CatalogBackend {
  readonly read: Effect.Effect<string | null, ConnectionTransientError>;
  readonly write: (raw: string) => Effect.Effect<void, ConnectionTransientError>;
  readonly quarantine?: (raw: string) => Effect.Effect<void, ConnectionTransientError>;
}

export function makeCatalogBackend(database: DatabaseHandle): CatalogBackend {
  const bridge = window.desktopBridge;
  if (bridge?.getConnectionCatalog !== undefined && bridge.setConnectionCatalog !== undefined) {
    return {
      read: Effect.tryPromise({
        try: () => bridge.getConnectionCatalog!(),
        catch: (cause) => catalogError("load", cause),
      }),
      write: (raw) =>
        Effect.tryPromise({
          try: () => bridge.setConnectionCatalog!(raw),
          catch: (cause) => catalogError("save", cause),
        }).pipe(
          Effect.flatMap((stored) =>
            stored
              ? Effect.void
              : Effect.fail(
                  catalogError(
                    "save",
                    "Desktop secure storage is unavailable in this system context.",
                  ),
                ),
          ),
        ),
    };
  }

  return {
    read: readDatabaseValue(database, CATALOG_STORE_NAME, CATALOG_KEY).pipe(
      Effect.map((value) => (typeof value === "string" ? value : null)),
    ),
    write: (raw) => writeDatabaseValue(database, CATALOG_STORE_NAME, CATALOG_KEY, raw),
    quarantine: (raw) =>
      writeDatabaseValue(database, CATALOG_STORE_NAME, `${CATALOG_KEY}:corrupt:${Date.now()}`, raw),
  };
}

interface CatalogStore {
  readonly read: Effect.Effect<ConnectionCatalogDocumentType, ConnectionTransientError>;
  readonly update: (
    transform: (catalog: ConnectionCatalogDocumentType) => ConnectionCatalogDocumentType,
  ) => Effect.Effect<void, ConnectionTransientError>;
}

const CATALOG_LOCK_NAME = "studio:connection-catalog";

interface CrossContextLocks {
  readonly request: (
    name: string,
    options: { readonly signal: AbortSignal },
    callback: () => Promise<unknown>,
  ) => Promise<unknown>;
}

function crossContextLocks(): CrossContextLocks | undefined {
  const locks = (globalThis.navigator as { locks?: CrossContextLocks } | undefined)?.locks;
  return typeof locks?.request === "function" ? locks : undefined;
}

/**
 * Holds the Web Lock every renderer and tab of this origin shares, when the
 * runtime has one, around `effect`.
 */
function withCrossContextLock<A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> {
  return Effect.suspend(() => {
    const locks = crossContextLocks();
    if (locks === undefined) return effect;
    // The catalog effects need no services, so they can run inside the lock's callback.
    return Effect.flatten(
      Effect.promise(
        (signal) =>
          locks.request(CATALOG_LOCK_NAME, { signal }, () =>
            Effect.runPromiseExit(effect),
          ) as Promise<Exit.Exit<A, E>>,
      ),
    );
  });
}

const CATALOG_READ_CACHE_TTL_MS = 5_000;
const CATALOG_CHANGED_CHANNEL = "studio:connection-catalog-changed";
let catalogWriteGeneration = 0;
let catalogBroadcastChannel: BroadcastChannel | null | undefined;
let catalogStorageListenerRegistered = false;

function registerCatalogStorageListener(): void {
  if (catalogStorageListenerRegistered) return;
  catalogStorageListenerRegistered = true;
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  window.addEventListener("storage", () => {
    catalogWriteGeneration += 1;
  });
}

function getCatalogBroadcastChannel(): BroadcastChannel | null {
  if (catalogBroadcastChannel !== undefined) return catalogBroadcastChannel;
  if (typeof BroadcastChannel === "undefined") {
    catalogBroadcastChannel = null;
    return null;
  }
  try {
    const channel = new BroadcastChannel(CATALOG_CHANGED_CHANNEL);
    channel.addEventListener("message", () => {
      catalogWriteGeneration += 1;
    });
    catalogBroadcastChannel = channel;
    return channel;
  } catch {
    catalogBroadcastChannel = null;
    return null;
  }
}

function notifyCatalogUpdated(): void {
  catalogWriteGeneration += 1;
  try {
    getCatalogBroadcastChannel()?.postMessage(catalogWriteGeneration);
  } catch {
    /* best-effort cross-renderer cache invalidation */
  }
}

/**
 * Every renderer and tab shares one stored catalog. Reads are cached briefly
 * with cross-renderer invalidation to avoid repeated IPC and schema decoding,
 * while every read-modify-write (`update`) still loads the stored document
 * inside the lock so one renderer can never erase what another saved.
 */
export const makeCatalogStore = Effect.fn("web.connectionStorage.makeCatalogStore")(function* (
  backend: CatalogBackend,
) {
  const localLock = yield* Semaphore.make(1);
  const locked = <A, E>(effect: Effect.Effect<A, E>) =>
    localLock.withPermits(1)(withCrossContextLock(effect));

  // Ensure this renderer subscribes to cross-window catalog invalidations.
  getCatalogBroadcastChannel();
  registerCatalogStorageListener();

  let cachedDocument: ConnectionCatalogDocument | undefined;
  let cachedAt = 0;
  let cachedGeneration = -1;
  let lastRaw: string | null | undefined;
  let lastDecoded: ConnectionCatalogDocument | undefined;

  const loadUnlocked = Effect.fn("web.connectionStorage.loadCatalog")(function* () {
    const raw = yield* backend.read;
    if (lastRaw !== undefined && raw === lastRaw && lastDecoded !== undefined) {
      return lastDecoded;
    }
    let catalog = EMPTY_CONNECTION_CATALOG_DOCUMENT;
    let validRaw: string | null | undefined = raw;
    if (raw !== null && raw.trim() !== "") {
      catalog = yield* decodeCatalog(raw).pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            validRaw = undefined;
            yield* Effect.logWarning("Discarding a corrupt web connection catalog.", {
              error: error.message,
            });
            if (backend.quarantine !== undefined) {
              yield* backend.quarantine(raw).pipe(
                Effect.catch((cause) =>
                  Effect.logWarning("Could not quarantine the corrupt web connection catalog.", {
                    error: cause.message,
                  }),
                ),
              );
            }
            const encoded = yield* encodeCatalog(EMPTY_CONNECTION_CATALOG_DOCUMENT);
            yield* backend.write(encoded).pipe(
              Effect.catch((cause) =>
                Effect.logWarning("Could not persist the recovered web connection catalog.", {
                  error: cause.message,
                }),
              ),
            );
            validRaw = encoded;
            return EMPTY_CONNECTION_CATALOG_DOCUMENT;
          }),
        ),
      );
    }
    if (validRaw !== undefined) {
      lastRaw = validRaw;
      lastDecoded = catalog;
    }
    return catalog;
  });

  const read = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    if (
      cachedDocument !== undefined &&
      cachedGeneration === catalogWriteGeneration &&
      now - cachedAt < CATALOG_READ_CACHE_TTL_MS
    ) {
      return cachedDocument;
    }
    return yield* locked(
      Effect.gen(function* () {
        const generation = catalogWriteGeneration;
        const catalog = yield* loadUnlocked();
        cachedDocument = catalog;
        cachedAt = yield* Clock.currentTimeMillis;
        cachedGeneration = generation;
        return catalog;
      }),
    );
  });

  const update: CatalogStore["update"] = Effect.fn("web.connectionStorage.updateCatalog")(
    function* (transform) {
      yield* locked(
        Effect.gen(function* () {
          const next = transform(yield* loadUnlocked());
          const encoded = yield* encodeCatalog(next);
          yield* backend.write(encoded);
          notifyCatalogUpdated();
          lastRaw = encoded;
          lastDecoded = next;
          cachedDocument = next;
          cachedAt = yield* Clock.currentTimeMillis;
          cachedGeneration = catalogWriteGeneration;
        }),
      );
    },
  );

  return { read, update } satisfies CatalogStore;
});

const GITHUB_ROUTING_KEY_PREFIX = "studio:github-routing:";
const GITHUB_ROUTING_CHANGED = "studio:github-routing-changed";
const isStoredGitHubRoutingPermission = Schema.is(StoredGitHubRoutingPermission);
const encodeStoredGitHubRoutingPermission = Schema.encodeSync(
  Schema.fromJsonString(StoredGitHubRoutingPermission),
);

/** Each grant has its own key so stale tabs and unrelated catalog saves cannot restore trust. */
export function makeBrowserGitHubRoutingPermissions(
  browser: Pick<Window, "localStorage"> & EventTarget = window,
) {
  const read = (key: string): StoredGitHubRoutingPermission | null => {
    try {
      const raw = browser.localStorage.getItem(key);
      const value: unknown = raw === null ? null : JSON.parse(raw);
      return isStoredGitHubRoutingPermission(value) &&
        key === `${GITHUB_ROUTING_KEY_PREFIX}${value.environmentId}`
        ? value
        : null;
    } catch {
      return null;
    }
  };
  const readAll = (): ReadonlyArray<StoredGitHubRoutingPermission> => {
    try {
      const values: StoredGitHubRoutingPermission[] = [];
      const storage = browser.localStorage;
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (key?.startsWith(GITHUB_ROUTING_KEY_PREFIX)) {
          const value = read(key);
          if (value !== null) values.push(value);
        }
      }
      return values;
    } catch {
      return [];
    }
  };
  const write = (environmentId: EnvironmentId, value: StoredGitHubRoutingPermission | null) =>
    Effect.try({
      try: () => {
        const key = `${GITHUB_ROUTING_KEY_PREFIX}${environmentId}`;
        if (value === null) browser.localStorage.removeItem(key);
        else browser.localStorage.setItem(key, encodeStoredGitHubRoutingPermission(value));
        browser.dispatchEvent(new Event(GITHUB_ROUTING_CHANGED));
      },
      catch: (cause) => catalogError("save GitHub routing permissions in", cause),
    });
  return GitHubRoutingPermissions.of({
    get: (entry) =>
      Effect.sync(() => {
        const value = read(`${GITHUB_ROUTING_KEY_PREFIX}${entry.target.environmentId}`);
        return gitHubRoutingPermissionFor(entry, value === null ? [] : [value]);
      }),
    changes: Stream.callback<ReadonlyArray<StoredGitHubRoutingPermission>>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const listener = (event: Event) => {
            if (event.type === "storage") {
              const key = (event as StorageEvent).key;
              if (key !== null && !key?.startsWith(GITHUB_ROUTING_KEY_PREFIX)) return;
            }
            Queue.offerUnsafe(queue, readAll());
          };
          browser.addEventListener("storage", listener);
          browser.addEventListener(GITHUB_ROUTING_CHANGED, listener);
          Queue.offerUnsafe(queue, readAll());
          return listener;
        }),
        (listener) =>
          Effect.sync(() => {
            browser.removeEventListener("storage", listener);
            browser.removeEventListener(GITHUB_ROUTING_CHANGED, listener);
          }),
      ).pipe(Effect.asVoid),
    ),
    set: (entry, permission) => {
      const connectionKey = gitHubRoutingConnectionKey(entry);
      if (connectionKey === null)
        return Effect.fail(
          new ConnectionBlockedError({
            reason: "configuration",
            detail: "This environment does not have a saved connection endpoint.",
          }),
        );
      return write(
        entry.target.environmentId,
        permission === "off"
          ? null
          : {
              environmentId: entry.target.environmentId,
              connectionKey,
              permission,
            },
      );
    },
    forget: (environmentId) => write(environmentId, null),
  });
}

export function layerWithOptions(options?: { readonly maxCachedThreads?: number }) {
  const maxCachedThreads = options?.maxCachedThreads ?? MAX_CACHED_THREADS;
  return Layer.effectContext(
    Effect.gen(function* () {
      const { handle: database } = yield* Effect.acquireRelease(
        makeDatabaseHandle(),
        (owned) => owned.close,
      );
      const catalog = yield* makeCatalogStore(makeCatalogBackend(database));
      const githubRoutingPermissions = makeBrowserGitHubRoutingPermissions();

      const targetStore = Persistence.ConnectionTargetStore.of({
        list: catalog.read.pipe(
          Effect.map((document) => document.targets),
          Effect.mapError((cause) => persistenceError("list-targets", cause)),
        ),
        listDisabled: catalog.read.pipe(
          Effect.map((document) => document.disabledEnvironmentIds),
          Effect.mapError((cause) => persistenceError("list-disabled-targets", cause)),
        ),
      });
      const registrationStore = Persistence.ConnectionRegistrationStore.of({
        register: (registration, routes) =>
          catalog
            .update((document) => registerConnectionInCatalog(document, registration, routes))
            .pipe(Effect.mapError((cause) => persistenceError("register-connection", cause))),
        setRoutes: (environmentId, routes) =>
          catalog
            .update((document) => setRoutesInCatalog(document, environmentId, routes))
            .pipe(Effect.mapError((cause) => persistenceError("set-connection-routes", cause))),
        remove: (environmentId) =>
          catalog
            .update((document) => removeConnectionFromCatalog(document, environmentId))
            .pipe(Effect.mapError((cause) => persistenceError("remove-connection", cause))),
        setEnabled: (environmentId, enabled) =>
          catalog
            .update((document) => setConnectionEnabledInCatalog(document, environmentId, enabled))
            .pipe(Effect.mapError((cause) => persistenceError("set-connection-enabled", cause))),
      });
      const profileStore = ProfileStore.make({
        get: (connectionId) =>
          catalog.read.pipe(
            Effect.map((document) =>
              Option.fromUndefinedOr(
                document.profiles.find((profile) => profile.connectionId === connectionId),
              ),
            ),
          ),
        put: (profile) =>
          catalog.update((document) => ({
            ...document,
            profiles: replaceCatalogValue(
              document.profiles,
              (value) => value.connectionId,
              profile,
            ),
          })),
        remove: (connectionId) =>
          catalog.update((document) => ({
            ...document,
            profiles: removeCatalogValue(
              document.profiles,
              (value) => value.connectionId,
              connectionId,
            ),
          })),
      });
      const credentialStore = CredentialStore.make({
        get: (connectionId) =>
          catalog.read.pipe(
            Effect.map((document) =>
              Option.fromUndefinedOr(
                document.credentials.find((entry) => entry.connectionId === connectionId)
                  ?.credential,
              ),
            ),
          ),
        put: (connectionId, credential) =>
          catalog.update((document) => ({
            ...document,
            credentials: replaceCatalogValue(document.credentials, (value) => value.connectionId, {
              connectionId,
              credential,
            }),
          })),
        remove: (connectionId) =>
          catalog.update((document) => ({
            ...document,
            credentials: removeCatalogValue(
              document.credentials,
              (value) => value.connectionId,
              connectionId,
            ),
          })),
      });
      const remoteTokenStore = TokenStore.make({
        get: (environmentId) =>
          catalog.read.pipe(
            Effect.map((document) =>
              Option.fromUndefinedOr(
                document.remoteDpopTokens.find((token) => token.environmentId === environmentId),
              ),
            ),
          ),
        put: (token) => catalog.update((document) => putRemoteDpopTokenInCatalog(document, token)),
        remove: (environmentId) =>
          catalog.update((document) => ({
            ...document,
            remoteDpopTokens: removeCatalogValue(
              document.remoteDpopTokens,
              (value) => value.environmentId,
              environmentId,
            ),
          })),
      });
      // A save that would run with the heap near its limit fails instead, so the
      // caller keeps the snapshot as unsaved and tries again at its next window.
      const refuseUnderHeapPressure = (
        operation: "save-shell" | "save-thread" | "save-server-config",
      ) =>
        Effect.suspend(() =>
          isHeapUnderPressure(readHeap())
            ? Effect.fail(
                persistenceError(operation, "Skipped: the window's memory is nearly full."),
              )
            : Effect.void,
        );
      // A clear or a newer save must not overtake an encoding in progress.
      const shellWrites = yield* Semaphore.make(1);
      const cacheStore = Persistence.EnvironmentCacheStore.of({
        loadShell: (environmentId) =>
          readDatabaseValue(database, SHELL_STORE_NAME, environmentId).pipe(
            Effect.tap(() => Effect.promise(() => projectFaviconCache.hydrate())),
            Effect.flatMap((raw) => {
              if (typeof raw !== "string") {
                return Effect.succeedNone;
              }
              return decodeOrDiscardOrchestrationCache(
                decodeStoredShellSnapshot(raw).pipe(
                  Effect.mapError((cause) => persistenceError("load-shell", cause)),
                  Effect.map((stored) =>
                    stored.environmentId === environmentId
                      ? Option.some(stored.snapshot)
                      : Option.none(),
                  ),
                ),
                removeDatabaseValue(database, SHELL_STORE_NAME, environmentId).pipe(
                  Effect.andThen(removeCacheFingerprint(database, SHELL_STORE_NAME, environmentId)),
                ),
              );
            }),
            Effect.mapError((cause) => persistenceError("load-shell", cause)),
          ),
        saveShell: (environmentId, snapshot) =>
          Effect.gen(function* () {
            yield* refuseUnderHeapPressure("save-shell");
            const encoded = yield* encodeStoredShellSnapshot({
              schemaVersion: ORCHESTRATION_CACHE_SCHEMA_VERSION,
              environmentId,
              snapshot,
            }).pipe(Effect.mapError((cause) => persistenceError("save-shell", cause)));
            const fingerprint = yield* shellFingerprint(encoded);
            yield* refuseUnderHeapPressure("save-shell");
            yield* writeDatabaseValueIfChanged(
              database,
              SHELL_STORE_NAME,
              environmentId,
              encoded,
              fingerprint,
            );
          }).pipe(
            shellWrites.withPermits(1),
            Effect.mapError((cause) =>
              cause._tag === "ConnectionPersistenceError"
                ? cause
                : persistenceError("save-shell", cause),
            ),
          ),
        loadServerConfig: (environmentId) =>
          readDatabaseValue(database, SERVER_CONFIG_STORE_NAME, environmentId).pipe(
            Effect.flatMap((raw) => {
              if (typeof raw !== "string") {
                return Effect.succeedNone;
              }
              return decodeStoredServerConfig(raw).pipe(
                Effect.mapError((cause) => persistenceError("load-server-config", cause)),
                Effect.map((stored) =>
                  stored.environmentId === environmentId
                    ? Option.some(stored.config)
                    : Option.none(),
                ),
              );
            }),
            Effect.mapError((cause) =>
              cause._tag === "ConnectionPersistenceError"
                ? cause
                : persistenceError("load-server-config", cause),
            ),
          ),
        saveServerConfig: (environmentId, config) =>
          Effect.gen(function* () {
            yield* refuseUnderHeapPressure("save-server-config");
            const encoded = yield* encodeStoredServerConfig({
              schemaVersion: 1,
              environmentId,
              config,
            }).pipe(Effect.mapError((cause) => persistenceError("save-server-config", cause)));
            yield* writeDatabaseValueIfChanged(
              database,
              SERVER_CONFIG_STORE_NAME,
              environmentId,
              encoded,
            );
          }).pipe(
            Effect.mapError((cause) =>
              cause._tag === "ConnectionPersistenceError"
                ? cause
                : persistenceError("save-server-config", cause),
            ),
          ),
        loadThread: (environmentId, threadId) => {
          const key = threadCacheKey(environmentId, threadId);
          return readDatabaseValue(database, THREAD_STORE_NAME, key).pipe(
            Effect.flatMap((raw) => {
              if (typeof raw !== "string") {
                return Effect.succeedNone;
              }
              return decodeOrDiscardOrchestrationCache(
                decodeStoredThreadSnapshot(raw).pipe(
                  Effect.mapError((cause) => persistenceError("load-thread", cause)),
                  Effect.flatMap((stored) => {
                    if (stored.environmentId === environmentId && stored.threadId === threadId) {
                      return withDatabase(database, (opened) =>
                        touchThreadLruOnConnection(opened, key),
                      ).pipe(Effect.ignore, Effect.as(Option.some(stored.snapshot)));
                    }
                    return Effect.succeedNone;
                  }),
                ),
                withDatabase(database, (opened) => removeThreadValueOnConnection(opened, key)),
              );
            }),
            Effect.mapError((cause) => persistenceError("load-thread", cause)),
          );
        },
        saveThread: (environmentId, snapshot) =>
          Effect.gen(function* () {
            yield* refuseUnderHeapPressure("save-thread");
            const key = threadCacheKey(environmentId, snapshot.projection.thread.id);
            const encoded = yield* encodeStoredThreadSnapshot({
              schemaVersion: ORCHESTRATION_CACHE_SCHEMA_VERSION,
              environmentId,
              threadId: snapshot.projection.thread.id,
              snapshot,
            }).pipe(Effect.mapError((cause) => persistenceError("save-thread", cause)));
            yield* withDatabase(database, (opened) =>
              writeThreadValueWithEvictionOnConnection(opened, key, encoded, maxCachedThreads),
            );
          }).pipe(
            Effect.mapError((cause) =>
              cause._tag === "ConnectionPersistenceError"
                ? cause
                : persistenceError("save-thread", cause),
            ),
          ),
        loadVcsRefs: (environmentId, cwd) =>
          readDatabaseValue(
            database,
            VCS_REFS_STORE_NAME,
            vcsRefsCacheKey(environmentId, cwd),
          ).pipe(
            Effect.flatMap((raw) => {
              if (typeof raw !== "string") {
                return Effect.succeedNone;
              }
              return decodeStoredVcsRefs(raw).pipe(
                Effect.mapError((cause) => persistenceError("load-vcs-refs", cause)),
                Effect.map((stored) =>
                  stored.environmentId === environmentId && stored.cwd === cwd
                    ? Option.some(stored.refs)
                    : Option.none(),
                ),
              );
            }),
            Effect.mapError((cause) =>
              cause._tag === "ConnectionPersistenceError"
                ? cause
                : persistenceError("load-vcs-refs", cause),
            ),
          ),
        saveVcsRefs: (environmentId, cwd, refs) =>
          Effect.gen(function* () {
            const encoded = yield* encodeStoredVcsRefs({
              schemaVersion: 1,
              environmentId,
              cwd,
              refs,
            }).pipe(Effect.mapError((cause) => persistenceError("save-vcs-refs", cause)));
            yield* writeDatabaseValue(
              database,
              VCS_REFS_STORE_NAME,
              vcsRefsCacheKey(environmentId, cwd),
              encoded,
            );
          }).pipe(
            Effect.mapError((cause) =>
              cause._tag === "ConnectionPersistenceError"
                ? cause
                : persistenceError("save-vcs-refs", cause),
            ),
          ),
        removeVcsRefs: (environmentId, cwd) =>
          removeDatabaseValue(
            database,
            VCS_REFS_STORE_NAME,
            vcsRefsCacheKey(environmentId, cwd),
          ).pipe(Effect.mapError((cause) => persistenceError("remove-vcs-refs", cause))),
        clearVcsRefs: (environmentId) =>
          removeDatabaseValuesInRange(
            database,
            VCS_REFS_STORE_NAME,
            IDBKeyRange.bound(`${environmentId}:`, `${environmentId}:\uffff`),
          ).pipe(Effect.mapError((cause) => persistenceError("clear-vcs-refs", cause))),
        removeThread: (environmentId, threadId) => {
          const key = threadCacheKey(environmentId, threadId);
          return withDatabase(database, (opened) =>
            removeThreadValueOnConnection(opened, key),
          ).pipe(Effect.mapError((cause) => persistenceError("remove-thread", cause)));
        },
        clear: (environmentId) =>
          Effect.all(
            [
              Effect.promise(() => projectFaviconCache.clearEnvironment(environmentId)),
              removeDatabaseValue(database, SHELL_STORE_NAME, environmentId),
              withDatabase(database, (opened) =>
                clearEnvironmentThreadsOnConnection(opened, environmentId),
              ),
              removeDatabaseValue(database, SERVER_CONFIG_STORE_NAME, environmentId),
              removeCacheFingerprint(database, SHELL_STORE_NAME, environmentId),
              removeCacheFingerprint(database, SERVER_CONFIG_STORE_NAME, environmentId),
              removeDatabaseValuesInRange(
                database,
                VCS_REFS_STORE_NAME,
                IDBKeyRange.bound(`${environmentId}:`, `${environmentId}:\uffff`),
              ),
            ],
            { concurrency: "unbounded", discard: true },
          ).pipe(
            shellWrites.withPermits(1),
            Effect.mapError((cause) => persistenceError("clear-environment", cause)),
          ),
      });

      return Context.make(Persistence.ConnectionTargetStore, targetStore).pipe(
        Context.add(GitHubRoutingPermissions, githubRoutingPermissions),
        Context.add(Persistence.ConnectionRegistrationStore, registrationStore),
        Context.add(ProfileStore.ConnectionProfileStore, profileStore),
        Context.add(CredentialStore.ConnectionCredentialStore, credentialStore),
        Context.add(TokenStore.RemoteDpopAccessTokenStore, remoteTokenStore),
        Context.add(Persistence.EnvironmentCacheStore, cacheStore),
        Context.add(Persistence.LastConnectedStore, makeBrowserLastConnectedStore()),
      );
    }),
  );
}

export const layer = layerWithOptions();
