import {
  ConnectionTransientError,
  PrimaryConnectionTarget,
} from "@specweave-studio/client-runtime/connection";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadDetailSnapshot,
  type ServerConfig,
} from "@specweave-studio/contracts";
import {
  ConnectionCatalogDocument,
  Persistence,
  ORCHESTRATION_CACHE_SCHEMA_VERSION,
  StoredOrchestrationShellSnapshot,
} from "@specweave-studio/client-runtime/platform";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { afterEach, vi } from "vite-plus/test";

import * as ConnectionStorage from "./storage";

const now = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
const providerInstanceId = ProviderInstanceId.make("codex");
const plainEncode = Schema.encodeSync(Schema.fromJsonString(StoredOrchestrationShellSnapshot));

function shell(id: string, title = `Thread ${id}`): OrchestrationV2ThreadShell {
  const threadId = ThreadId.make(id);
  return {
    id: threadId,
    projectId: ProjectId.make("project-1"),
    title,
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId: null,
    latestRunStartedAt: now,
    activeRunId: null,
    status: "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
}

const emptyCatalog = {
  schemaVersion: 1,
  targets: [],
  profiles: [],
  credentials: [],
  remoteDpopTokens: [],
  disabledEnvironmentIds: [],
} as const;
const decodeCatalog = Schema.decodeUnknownSync(Schema.fromJsonString(ConnectionCatalogDocument));
const encodeCatalog = Schema.encodeSync(Schema.fromJsonString(ConnectionCatalogDocument));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ConnectionStorage.makeCatalogStore", () => {
  it.effect("quarantines malformed catalogs and starts from an empty document", () =>
    Effect.gen(function* () {
      const writes: string[] = [];
      const quarantined: string[] = [];
      const store = yield* ConnectionStorage.makeCatalogStore({
        read: Effect.succeed("{not-json"),
        write: (raw) => Effect.sync(() => writes.push(raw)),
        quarantine: (raw) => Effect.sync(() => quarantined.push(raw)),
      });

      expect(yield* store.read).toEqual(emptyCatalog);
      expect(quarantined).toEqual(["{not-json"]);
      expect(writes).toHaveLength(1);
      expect(decodeCatalog(writes[0]!)).toEqual(emptyCatalog);
    }),
  );

  it.effect("does not hide catalog read failures", () =>
    Effect.gen(function* () {
      const failure = new ConnectionTransientError({
        reason: "remote-unavailable",
        detail: "permission denied",
      });
      const store = yield* ConnectionStorage.makeCatalogStore({
        read: Effect.fail(failure),
        write: () => Effect.void,
      });

      expect(yield* Effect.flip(store.read)).toBe(failure);
    }),
  );

  // Two renderers of one desktop app share one stored catalog. A store that
  // writes back the copy it loaded earlier erases what the other one saved,
  // such as its Connect token, and that renderer signs in again.
  it.effect("keeps another store's saves when two stores share one catalog", () =>
    Effect.gen(function* () {
      let stored: string | null = null;
      const backend: ConnectionStorage.CatalogBackend = {
        read: Effect.sync(() => stored),
        write: (raw) =>
          Effect.sync(() => {
            stored = raw;
          }),
      };
      const first = yield* ConnectionStorage.makeCatalogStore(backend);
      const second = yield* ConnectionStorage.makeCatalogStore(backend);
      // Both stores load before either one writes.
      yield* first.read;
      yield* second.read;

      yield* first.update((document) => ({
        ...document,
        disabledEnvironmentIds: [EnvironmentId.make("env-first")],
      }));
      yield* second.update((document) => ({
        ...document,
        disabledEnvironmentIds: [
          ...document.disabledEnvironmentIds,
          EnvironmentId.make("env-second"),
        ],
      }));

      expect(decodeCatalog(stored!).disabledEnvironmentIds).toEqual(["env-first", "env-second"]);
      expect((yield* first.read).disabledEnvironmentIds).toEqual(["env-first", "env-second"]);
    }),
  );

  it.live("serializes updates through the cross-renderer lock when there is one", () =>
    Effect.gen(function* () {
      const held: string[] = [];
      let tail = Promise.resolve();
      vi.stubGlobal("navigator", {
        locks: {
          request: (name: string, _options: unknown, callback: () => Promise<unknown>) => {
            const run = tail.then(() => {
              held.push(name);
              return callback();
            });
            tail = run.then(
              () => undefined,
              () => undefined,
            );
            return run;
          },
        },
      });
      let stored: string | null = null;
      const backend: ConnectionStorage.CatalogBackend = {
        read: Effect.sync(() => stored),
        // A slow write: without the shared lock both updates read the empty catalog.
        write: (raw) =>
          Effect.sleep("5 millis").pipe(
            Effect.andThen(
              Effect.sync(() => {
                stored = raw;
              }),
            ),
          ),
      };
      const first = yield* ConnectionStorage.makeCatalogStore(backend);
      const second = yield* ConnectionStorage.makeCatalogStore(backend);
      const add = (id: string) => (document: typeof emptyCatalog | ConnectionCatalogDocument) => ({
        ...document,
        disabledEnvironmentIds: [...document.disabledEnvironmentIds, EnvironmentId.make(id)],
      });

      yield* Effect.all([first.update(add("env-a")), second.update(add("env-b"))], {
        concurrency: "unbounded",
      });

      expect([...decodeCatalog(stored!).disabledEnvironmentIds].toSorted()).toEqual([
        "env-a",
        "env-b",
      ]);
      expect(held).toContain("studio:connection-catalog");
    }),
  );

  it.effect("caches repeated reads and invalidates when another store updates", () =>
    Effect.gen(function* () {
      let stored: string | null = null;
      let reads = 0;
      const backend: ConnectionStorage.CatalogBackend = {
        read: Effect.sync(() => {
          reads += 1;
          return stored;
        }),
        write: (raw) =>
          Effect.sync(() => {
            stored = raw;
          }),
      };
      const first = yield* ConnectionStorage.makeCatalogStore(backend);
      const second = yield* ConnectionStorage.makeCatalogStore(backend);

      yield* first.read;
      yield* first.read;
      yield* first.read;
      expect(reads).toBe(1);

      yield* second.update((document) => ({
        ...document,
        disabledEnvironmentIds: [EnvironmentId.make("env-cached")],
      }));
      const afterUpdate = yield* first.read;
      expect(afterUpdate.disabledEnvironmentIds).toEqual(["env-cached"]);
      expect(reads).toBe(3);
    }),
  );
});

const fixedHandle = (database: IDBDatabase) => ({
  get: Effect.succeed(database),
  invalidate: () => Effect.void,
});

describe("ConnectionStorage.makeCatalogBackend", () => {
  it.effect("reports a closed IndexedDB connection as a typed read and write failure", () =>
    Effect.gen(function* () {
      vi.stubGlobal("window", {});
      const database = {
        transaction: () => {
          throw new DOMException("The database connection is closing.", "InvalidStateError");
        },
      } as unknown as IDBDatabase;
      const backend = ConnectionStorage.makeCatalogBackend(fixedHandle(database));

      const readError = yield* Effect.flip(backend.read);
      const writeError = yield* Effect.flip(backend.write("{}"));

      expect(readError).toBeInstanceOf(ConnectionTransientError);
      expect(readError.message).toContain("The database connection is closing.");
      expect(writeError).toBeInstanceOf(ConnectionTransientError);
    }),
  );

  it.effect("fails writes when desktop secure storage declines the catalog", () =>
    Effect.gen(function* () {
      const setConnectionCatalog = vi.fn().mockResolvedValue(false);
      vi.stubGlobal("window", {
        desktopBridge: {
          getConnectionCatalog: vi.fn().mockResolvedValue(null),
          setConnectionCatalog,
        },
      });
      const backend = ConnectionStorage.makeCatalogBackend(fixedHandle({} as IDBDatabase));

      const error = yield* backend.write("{}").pipe(Effect.flip);

      expect(error).toBeInstanceOf(ConnectionTransientError);
      expect(error.message).toContain("Desktop secure storage is unavailable");
      expect(setConnectionCatalog).toHaveBeenCalledWith("{}");
    }),
  );

  it.effect("fails IndexedDB writes whose commit aborts", () =>
    Effect.gen(function* () {
      vi.stubGlobal("window", {});
      const transaction = Object.assign(new EventTarget(), {
        error: null as DOMException | null,
        objectStore: () => ({
          put: () => {
            // A failed commit aborts the transaction without an "error" event.
            queueMicrotask(() => {
              transaction.error = new DOMException("Quota exceeded", "QuotaExceededError");
              transaction.dispatchEvent(new Event("abort"));
            });
          },
        }),
      });
      const backend = ConnectionStorage.makeCatalogBackend(
        fixedHandle({ transaction: () => transaction } as unknown as IDBDatabase),
      );

      const error = yield* backend.write("{}").pipe(Effect.flip);

      expect(error.message).toContain("QuotaExceededError");
    }),
  );
});

describe("environment cache removal", () => {
  it.effect("fails both removal operations when IndexedDB aborts their commits", () =>
    Effect.gen(function* () {
      vi.stubGlobal("window", {});
      vi.stubGlobal("IDBKeyRange", { bound: () => ({}) });
      const database = Object.assign(new EventTarget(), {
        transaction: () => {
          const transaction = Object.assign(new EventTarget(), {
            error: new DOMException("Commit aborted", "AbortError"),
            objectStore: () => ({
              get: () => {
                const request = Object.assign(new EventTarget(), {
                  result: undefined,
                  error: null,
                });
                queueMicrotask(() => request.dispatchEvent(new Event("success")));
                return request;
              },
              put: () => new EventTarget(),
              delete: () => queueMicrotask(() => transaction.dispatchEvent(new Event("abort"))),
              openCursor: () => {
                queueMicrotask(() => transaction.dispatchEvent(new Event("abort")));
                return new EventTarget();
              },
            }),
          });
          return transaction;
        },
        close: vi.fn(),
      }) as unknown as IDBDatabase;
      const openRequest = Object.assign(new EventTarget(), { result: database, error: null });
      vi.stubGlobal("indexedDB", {
        open: () => {
          queueMicrotask(() => openRequest.dispatchEvent(new Event("success")));
          return openRequest;
        },
      });

      const [threadError, refsError] = yield* Effect.gen(function* () {
        const cache = yield* Persistence.EnvironmentCacheStore;
        return [
          yield* Effect.flip(
            cache.removeThread(EnvironmentId.make("env"), ThreadId.make("thread")),
          ),
          yield* Effect.flip(cache.clearVcsRefs(EnvironmentId.make("env"))),
        ] as const;
      }).pipe(Effect.provide(ConnectionStorage.layer));

      expect(threadError.message).toContain("Commit aborted");
      expect(refsError.message).toContain("Commit aborted");
      expect(database.close).toHaveBeenCalledOnce();
    }),
  );
});

describe("IndexedDB connection recovery", () => {
  it.effect("reports an initial open failure from the cache operation", () =>
    Effect.gen(function* () {
      vi.stubGlobal("window", {});
      const open = vi.fn(() => {
        throw new DOMException("Storage is unavailable", "InvalidStateError");
      });
      vi.stubGlobal("indexedDB", { open });

      yield* Effect.gen(function* () {
        const cache = yield* Persistence.EnvironmentCacheStore;
        expect(open).not.toHaveBeenCalled();
        const error = yield* Effect.flip(
          cache.loadThread(EnvironmentId.make("env"), ThreadId.make("thread")),
        );
        expect(error.message).toContain("Storage is unavailable");
      }).pipe(Effect.provide(ConnectionStorage.layer));

      expect(open).toHaveBeenCalledOnce();
    }),
  );

  it.effect("reopens after a forced close and finalizes the current connection", () =>
    Effect.gen(function* () {
      vi.stubGlobal("window", {});
      const makeDatabase = () =>
        Object.assign(new EventTarget(), {
          close: vi.fn(),
          transaction: () => ({
            objectStore: () => ({
              get: () => {
                const request = Object.assign(new EventTarget(), {
                  result: undefined,
                  error: null,
                });
                queueMicrotask(() => request.dispatchEvent(new Event("success")));
                return request;
              },
            }),
          }),
        }) as unknown as IDBDatabase;
      const first = makeDatabase();
      const second = makeDatabase();
      const databases = [first, second];
      let openCount = 0;
      const open = vi.fn(() => {
        const request = Object.assign(new EventTarget(), {
          result: databases[openCount++],
          error: null,
        });
        queueMicrotask(() => request.dispatchEvent(new Event("success")));
        return request;
      });
      vi.stubGlobal("indexedDB", { open });

      yield* Effect.gen(function* () {
        const cache = yield* Persistence.EnvironmentCacheStore;
        const environmentId = EnvironmentId.make("env");
        const threadId = ThreadId.make("thread");
        expect(Option.isNone(yield* cache.loadThread(environmentId, threadId))).toBe(true);
        expect(open).toHaveBeenCalledTimes(1);

        first.dispatchEvent(new Event("close"));
        const recovered = yield* Effect.all(
          [cache.loadThread(environmentId, threadId), cache.loadThread(environmentId, threadId)],
          { concurrency: 2 },
        );
        expect(recovered.every(Option.isNone)).toBe(true);
        expect(open).toHaveBeenCalledTimes(2);
      }).pipe(Effect.provide(ConnectionStorage.layer));

      expect(first.close).not.toHaveBeenCalled();
      expect(second.close).toHaveBeenCalledOnce();
    }),
  );
});

describe("IndexedDB connection closed without a close event", () => {
  it.effect("reopens and retries the failing operation once", () =>
    Effect.gen(function* () {
      vi.stubGlobal("window", {});
      const closing = Object.assign(new EventTarget(), {
        close: vi.fn(),
        transaction: () => {
          // Chromium force-closed this connection; this tab never saw "close".
          throw new DOMException("The database connection is closing.", "InvalidStateError");
        },
      }) as unknown as IDBDatabase;
      const fresh = Object.assign(new EventTarget(), {
        close: vi.fn(),
        transaction: () => ({
          objectStore: () => ({
            get: () => {
              const request = Object.assign(new EventTarget(), { result: undefined, error: null });
              queueMicrotask(() => request.dispatchEvent(new Event("success")));
              return request;
            },
          }),
        }),
      }) as unknown as IDBDatabase;
      const databases = [closing, fresh];
      let openCount = 0;
      const open = vi.fn(() => {
        const request = Object.assign(new EventTarget(), {
          result: databases[openCount++],
          error: null,
        });
        queueMicrotask(() => request.dispatchEvent(new Event("success")));
        return request;
      });
      vi.stubGlobal("indexedDB", { open });

      yield* Effect.gen(function* () {
        const cache = yield* Persistence.EnvironmentCacheStore;
        const loaded = yield* cache.loadThread(EnvironmentId.make("env"), ThreadId.make("thread"));
        expect(Option.isNone(loaded)).toBe(true);
        expect(open).toHaveBeenCalledTimes(2);
      }).pipe(Effect.provide(ConnectionStorage.layer));
    }),
  );
});

describe("browser GitHub routing permissions", () => {
  it.effect("revokes across runtimes before storage events and resists stale catalog writes", () =>
    Effect.gen(function* () {
      const values = new Map<string, string>();
      const localStorage: Storage = {
        get length() {
          return values.size;
        },
        key: (index) => [...values.keys()][index] ?? null,
        getItem: (key) => values.get(key) ?? null,
        setItem: (key, value) => {
          values.set(key, value);
        },
        removeItem: (key) => {
          values.delete(key);
        },
        clear: () => {
          values.clear();
        },
      };
      const firstBrowser = Object.assign(new EventTarget(), { localStorage });
      const secondBrowser = Object.assign(new EventTarget(), { localStorage });
      const first = ConnectionStorage.makeBrowserGitHubRoutingPermissions(firstBrowser);
      const second = ConnectionStorage.makeBrowserGitHubRoutingPermissions(secondBrowser);
      const entry = {
        target: new PrimaryConnectionTarget({
          environmentId: EnvironmentId.make("first"),
          label: "First",
          httpBaseUrl: "http://localhost:3000",
          wsBaseUrl: "ws://localhost:3000",
        }),
        profile: Option.none(),
        enabled: true,
      };
      const other = {
        ...entry,
        target: new PrimaryConnectionTarget({
          ...entry.target,
          environmentId: EnvironmentId.make("second"),
        }),
      };
      expect(yield* first.get(entry)).toBe("off");
      yield* first.set(entry, "read-write");
      expect(yield* second.get(entry)).toBe("read-write");
      const oldPermissions = Option.getOrThrow(yield* Stream.runHead(first.changes));
      const staleCatalog = yield* ConnectionStorage.makeCatalogStore({
        read: Effect.succeed(
          encodeCatalog({ ...emptyCatalog, githubRoutingPermissions: oldPermissions }),
        ),
        write: () => Effect.void,
      });
      yield* staleCatalog.read;
      const listening = yield* Deferred.make<void>();
      const revoked = yield* Deferred.make<void>();
      yield* second.changes.pipe(
        Stream.runForEach((permissions) =>
          Deferred.succeed(permissions.length > 0 ? listening : revoked, undefined),
        ),
        Effect.forkChild,
      );
      yield* Deferred.await(listening);

      yield* first.set(entry, "off");
      expect(yield* second.get(entry)).toBe("off");
      secondBrowser.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
      yield* Deferred.await(revoked);
      yield* second.set(other, "read");
      yield* staleCatalog.update((document) => ({ ...document, accountId: "updated" }));
      expect(yield* second.get(entry)).toBe("off");
      expect(yield* first.get(other)).toBe("read");
      expect(
        yield* ConnectionStorage.makeBrowserGitHubRoutingPermissions(firstBrowser).get(entry),
      ).toBe("off");

      yield* first.set(entry, "read-write");
      yield* second.forget(entry.target.environmentId);
      expect(yield* first.get(entry)).toBe("off");
      expect(yield* first.get(other)).toBe("read");
      vi.spyOn(localStorage, "setItem").mockImplementation(() => {
        throw new Error("Storage unavailable");
      });
      expect(yield* first.set(entry, "read-write").pipe(Effect.flip)).toBeInstanceOf(
        ConnectionTransientError,
      );
      expect(yield* second.get(entry)).toBe("off");
    }).pipe(Effect.scoped),
  );
});

describe("ConnectionStorage environment cache optimizations", () => {
  const now = DateTime.makeUnsafe("2026-06-20T00:00:00.000Z");
  const envId = EnvironmentId.make("env-cache-opt");

  function makeServerConfig(seq: number): ServerConfig {
    return {
      environment: {
        environmentId: envId,
        label: `Host ${seq}`,
        platform: { os: "darwin", arch: "arm64" },
        serverVersion: "1.1.79",
        capabilities: { repositoryIdentity: false },
      },
      auth: {
        policy: "loopback-browser",
        bootstrapMethods: ["one-time-token"],
        sessionMethods: ["browser-session-cookie", "bearer-access-token"],
        sessionCookieName: "studio_session",
      },
      cwd: `/repo-${seq}`,
      keybindingsConfigPath: "/tmp/keybindings.json",
      keybindings: [],
      issues: [],
      providers: [],
      availableEditors: [],
      observability: {
        logsDirectoryPath: "/tmp/logs",
        localTracingEnabled: false,
        otlpTracesEnabled: false,
        otlpMetricsEnabled: false,
        otlpLogsEnabled: false,
      },
      settings: DEFAULT_SERVER_SETTINGS,
    };
  }

  function makeShellSnapshot(sequence: number): OrchestrationV2ShellSnapshot {
    return {
      schemaVersion: 1,
      snapshotSequence: sequence,
      projects: [],
      threads: [],
      archivedThreads: [],
    };
  }

  function makeThreadSnapshot(id: string, sequence = 1): OrchestrationV2ThreadDetailSnapshot {
    const threadId = ThreadId.make(id);
    const projectId = ProjectId.make("project-1");
    const providerInstanceId = ProviderInstanceId.make("codex");
    return {
      snapshotSequence: sequence,
      projection: {
        thread: {
          id: threadId,
          projectId,
          title: `Thread ${id}`,
          providerInstanceId,
          modelSelection: { instanceId: providerInstanceId, model: "gpt-5.4" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: null,
          lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
          forkedFrom: null,
          createdBy: "user",
          creationSource: "web",
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
        runs: [],
        attempts: [],
        nodes: [],
        subagents: [],
        providerSessions: [],
        providerThreads: [],
        providerTurns: [],
        runtimeRequests: [],
        messages: [],
        plans: [],
        turnItems: [],
        checkpointScopes: [],
        checkpoints: [],
        contextHandoffs: [],
        contextTransfers: [],
        visibleTurnItems: [],
        updatedAt: now,
      },
    };
  }

  function installInMemoryIndexedDb(initialStores?: Record<string, Map<string, unknown>>) {
    const stores = new Map<string, Map<string, unknown>>(
      Object.entries(initialStores ?? {}).map(([name, entries]) => [name, new Map(entries)]),
    );
    const putCounts = new Map<string, number>();
    const getCounts = new Map<string, number>();
    const getStoreMap = (name: string) => {
      let store = stores.get(name);
      if (!store) {
        store = new Map();
        stores.set(name, store);
      }
      return store;
    };

    const database = Object.assign(new EventTarget(), {
      close: vi.fn(),
      objectStoreNames: { contains: () => true },
      transaction: (storeNames: string | ReadonlyArray<string>) => {
        const allowedStores = new Set(Array.isArray(storeNames) ? storeNames : [storeNames]);
        const tx = Object.assign(new EventTarget(), { error: null, abort: () => {} });
        let pendingRequests = 0;
        let completed = false;
        const scheduleComplete = () => {
          queueMicrotask(() => {
            if (!completed && pendingRequests === 0) {
              completed = true;
              tx.dispatchEvent(new Event("complete"));
            }
          });
        };
        scheduleComplete();
        return Object.assign(tx, {
          objectStore: (requestedName: string) => {
            if (!allowedStores.has(requestedName)) {
              throw new Error(`Store ${requestedName} not in transaction`);
            }
            const map = getStoreMap(requestedName);
            return {
              get: (key: string) => {
                getCounts.set(requestedName, (getCounts.get(requestedName) ?? 0) + 1);
                const req = Object.assign(new EventTarget(), { result: map.get(key), error: null });
                pendingRequests++;
                queueMicrotask(() => {
                  req.dispatchEvent(new Event("success"));
                  pendingRequests--;
                  scheduleComplete();
                });
                return req;
              },
              put: (value: unknown, key: string) => {
                putCounts.set(requestedName, (putCounts.get(requestedName) ?? 0) + 1);
                map.set(key, value);
                const req = Object.assign(new EventTarget(), { result: key, error: null });
                pendingRequests++;
                queueMicrotask(() => {
                  req.dispatchEvent(new Event("success"));
                  pendingRequests--;
                  scheduleComplete();
                });
                return req;
              },
              delete: (keyOrRange: string | { readonly lower: string; readonly upper: string }) => {
                if (typeof keyOrRange === "string") {
                  map.delete(keyOrRange);
                } else {
                  for (const key of map.keys()) {
                    if (key >= keyOrRange.lower && key <= keyOrRange.upper) {
                      map.delete(key);
                    }
                  }
                }
                const req = Object.assign(new EventTarget(), { result: undefined, error: null });
                pendingRequests++;
                queueMicrotask(() => {
                  req.dispatchEvent(new Event("success"));
                  pendingRequests--;
                  scheduleComplete();
                });
                return req;
              },
              getKey: (key: string) => {
                const req = Object.assign(new EventTarget(), {
                  result: map.has(key) ? key : undefined,
                  error: null,
                });
                pendingRequests++;
                queueMicrotask(() => {
                  req.dispatchEvent(new Event("success"));
                  pendingRequests--;
                  scheduleComplete();
                });
                return req;
              },
              getAllKeys: () => {
                const req = Object.assign(new EventTarget(), {
                  result: [...map.keys()],
                  error: null,
                });
                pendingRequests++;
                queueMicrotask(() => {
                  req.dispatchEvent(new Event("success"));
                  pendingRequests--;
                  scheduleComplete();
                });
                return req;
              },
              openCursor: (range?: { readonly lower: string; readonly upper: string }) => {
                const keys = [...map.keys()].filter((key) =>
                  range === undefined ? true : key >= range.lower && key <= range.upper,
                );
                let index = 0;
                const req = Object.assign(new EventTarget(), {
                  result: null as null | {
                    readonly key: string;
                    delete: () => void;
                    continue: () => void;
                  },
                  error: null,
                });
                const emitNext = () => {
                  pendingRequests++;
                  queueMicrotask(() => {
                    if (index < keys.length) {
                      const currentKey = keys[index++]!;
                      req.result = {
                        key: currentKey,
                        delete: () => {
                          map.delete(currentKey);
                        },
                        continue: () => {
                          emitNext();
                        },
                      };
                    } else {
                      req.result = null;
                    }
                    req.dispatchEvent(new Event("success"));
                    pendingRequests--;
                    scheduleComplete();
                  });
                };
                emitNext();
                return req;
              },
            };
          },
        });
      },
    }) as unknown as IDBDatabase;

    vi.stubGlobal("window", {});
    vi.stubGlobal("IDBKeyRange", {
      bound: (lower: string, upper: string) => ({ lower, upper }),
    });
    vi.stubGlobal("indexedDB", {
      open: () => {
        const req = Object.assign(new EventTarget(), { result: database, error: null });
        queueMicrotask(() => req.dispatchEvent(new Event("success")));
        return req;
      },
    });
    return { stores, putCounts, getCounts, getStoreMap };
  }

  it.effect(
    "saves large mixed shells byte for byte and orders a concurrent clear after the save",
    () =>
      Effect.gen(function* () {
        const { getStoreMap, putCounts } = installInMemoryIndexedDb();
        const snapshot = {
          ...makeShellSnapshot(11),
          threads: Array.from({ length: 257 }, (_, i) => shell(String(i), "世界 " + i)),
          archivedThreads: Array.from({ length: 129 }, (_, i) => ({
            ...shell("archive-" + i),
            archivedAt: now,
          })),
        };
        const expected = plainEncode({
          schemaVersion: ORCHESTRATION_CACHE_SCHEMA_VERSION,
          environmentId: envId,
          snapshot,
        });
        yield* Effect.gen(function* () {
          const cache = yield* Persistence.EnvironmentCacheStore;
          yield* cache.saveShell(envId, snapshot);
          expect(getStoreMap("shell").get(envId)).toBe(expected);
          yield* cache.saveShell(envId, snapshot);
          expect(putCounts.get("shell")).toBe(1);
          yield* Effect.all(
            [cache.saveShell(envId, { ...snapshot, snapshotSequence: 12 }), cache.clear(envId)],
            { concurrency: "unbounded" },
          );
          expect(getStoreMap("shell").has(envId)).toBe(false);
          expect(getStoreMap("catalog").has(`cache-fingerprint:shell:${envId}`)).toBe(false);
        }).pipe(Effect.provide(ConnectionStorage.layer));
      }),
  );

  it.effect("skips redundant IndexedDB writes when saveShell receives an unchanged snapshot", () =>
    Effect.gen(function* () {
      const { putCounts } = installInMemoryIndexedDb();
      yield* Effect.gen(function* () {
        const cache = yield* Persistence.EnvironmentCacheStore;
        const first = makeShellSnapshot(1);
        yield* cache.saveShell(envId, first);
        yield* cache.saveShell(envId, first);
        yield* cache.saveShell(envId, makeShellSnapshot(1));
        expect(putCounts.get("shell")).toBe(1);

        yield* cache.saveShell(envId, makeShellSnapshot(2));
        expect(putCounts.get("shell")).toBe(2);

        // clear() resets the dedupe marker so saving snapshot 2 again writes to IDB.
        yield* cache.clear(envId);
        yield* cache.saveShell(envId, makeShellSnapshot(2));
        expect(putCounts.get("shell")).toBe(3);
      }).pipe(Effect.provide(ConnectionStorage.layer));
    }),
  );

  it.effect("saveShell compares by the stored fingerprint and never reads the stored copy", () =>
    Effect.gen(function* () {
      const { getCounts, getStoreMap, putCounts } = installInMemoryIndexedDb();
      yield* Effect.gen(function* () {
        const cache = yield* Persistence.EnvironmentCacheStore;
        yield* cache.saveShell(envId, makeShellSnapshot(1));
        yield* cache.saveShell(envId, makeShellSnapshot(1));
        yield* cache.saveShell(envId, makeShellSnapshot(2));
        expect(putCounts.get("shell")).toBe(2);
        expect(getCounts.get("shell") ?? 0).toBe(0);
        expect(getStoreMap("catalog").get(`cache-fingerprint:shell:${envId}`)).toEqual(
          expect.stringMatching(/^\d+:[0-9a-z]+:[0-9a-z]+$/),
        );
      }).pipe(Effect.provide(ConnectionStorage.layer));
    }),
  );

  it.effect("clear removes the fingerprints with the values", () =>
    Effect.gen(function* () {
      const { getStoreMap, putCounts } = installInMemoryIndexedDb();
      yield* Effect.gen(function* () {
        const cache = yield* Persistence.EnvironmentCacheStore;
        yield* cache.saveShell(envId, makeShellSnapshot(1));
        expect(getStoreMap("catalog").has(`cache-fingerprint:shell:${envId}`)).toBe(true);
        yield* cache.clear(envId);
        expect(getStoreMap("catalog").has(`cache-fingerprint:shell:${envId}`)).toBe(false);
        expect(getStoreMap("catalog").has(`cache-fingerprint:server-config:${envId}`)).toBe(false);
        yield* cache.saveShell(envId, makeShellSnapshot(1));
        expect(putCounts.get("shell")).toBe(2);
      }).pipe(Effect.provide(ConnectionStorage.layer));
    }),
  );

  it.effect("skips shell and thread saves while the heap is near its limit, then saves again", () =>
    Effect.gen(function* () {
      const { putCounts } = installInMemoryIndexedDb();
      const memory = { usedJSHeapSize: 3_500, jsHeapSizeLimit: 4_000 };
      vi.stubGlobal("performance", { memory });
      const stringify = vi.spyOn(JSON, "stringify");
      yield* Effect.gen(function* () {
        const cache = yield* Persistence.EnvironmentCacheStore;
        const shell = yield* Effect.flip(cache.saveShell(envId, makeShellSnapshot(1)));
        expect(shell.operation).toBe("save-shell");
        const thread = yield* Effect.flip(cache.saveThread(envId, makeThreadSnapshot("t1")));
        expect(thread.operation).toBe("save-thread");
        const config = yield* Effect.flip(cache.saveServerConfig(envId, makeServerConfig(1)));
        expect(config.operation).toBe("save-server-config");
        expect(putCounts.get("shell") ?? 0).toBe(0);
        expect(putCounts.get("thread") ?? 0).toBe(0);
        expect(putCounts.get("server-config") ?? 0).toBe(0);
        expect(stringify).not.toHaveBeenCalled();

        stringify.mockRestore();
        memory.usedJSHeapSize = 1_000;
        yield* cache.saveShell(envId, makeShellSnapshot(1));
        yield* cache.saveThread(envId, makeThreadSnapshot("t1"));
        yield* cache.saveServerConfig(envId, makeServerConfig(1));
        expect(putCounts.get("shell")).toBe(1);
        expect(putCounts.get("thread")).toBe(1);
        expect(putCounts.get("server-config")).toBe(1);
      }).pipe(Effect.provide(ConnectionStorage.layer));
    }),
  );

  it.effect("bounds cached threads with LRU eviction and refreshes recency on loadThread", () =>
    Effect.gen(function* () {
      const { getStoreMap } = installInMemoryIndexedDb();
      yield* Effect.gen(function* () {
        const cache = yield* Persistence.EnvironmentCacheStore;
        yield* cache.saveThread(envId, makeThreadSnapshot("t1"));
        yield* cache.saveThread(envId, makeThreadSnapshot("t2"));
        yield* cache.saveThread(envId, makeThreadSnapshot("t3"));
        // Touch t1 so t2 becomes least-recently-used.
        const loaded = yield* cache.loadThread(envId, ThreadId.make("t1"));
        expect(Option.isSome(loaded)).toBe(true);

        yield* cache.saveThread(envId, makeThreadSnapshot("t4"));
        const threadStore = getStoreMap("thread");
        expect([...threadStore.keys()].sort()).toEqual([
          `${envId}:t1`,
          `${envId}:t3`,
          `${envId}:t4`,
        ]);
      }).pipe(Effect.provide(ConnectionStorage.layerWithOptions({ maxCachedThreads: 3 })));
    }),
  );

  it.effect(
    "trims pre-existing oversized thread stores down to maxCachedThreads on first save",
    () =>
      Effect.gen(function* () {
        const preexisting = new Map<string, unknown>([
          [`${envId}:old-1`, "legacy-1"],
          [`${envId}:old-2`, "legacy-2"],
          [`${envId}:old-3`, "legacy-3"],
          [`${envId}:old-4`, "legacy-4"],
        ]);
        const { getStoreMap } = installInMemoryIndexedDb({ thread: preexisting });
        yield* Effect.gen(function* () {
          const cache = yield* Persistence.EnvironmentCacheStore;
          yield* cache.saveThread(envId, makeThreadSnapshot("fresh-1"));
          const keys = [...getStoreMap("thread").keys()];
          expect(keys).toHaveLength(3);
          expect(keys).toContain(`${envId}:fresh-1`);
          expect(keys).not.toContain(`${envId}:old-1`);
          expect(keys).not.toContain(`${envId}:old-2`);
        }).pipe(Effect.provide(ConnectionStorage.layerWithOptions({ maxCachedThreads: 3 })));
      }),
  );

  it.effect(
    "enforces maxCachedThreads and shell/config writes across two same-origin renderers sharing IndexedDB",
    () =>
      Effect.gen(function* () {
        const { getStoreMap, putCounts } = installInMemoryIndexedDb();
        const rendererA = yield* Persistence.EnvironmentCacheStore.pipe(
          Effect.provide(ConnectionStorage.layerWithOptions({ maxCachedThreads: 2 })),
        );
        const rendererB = yield* Persistence.EnvironmentCacheStore.pipe(
          Effect.provide(ConnectionStorage.layerWithOptions({ maxCachedThreads: 2 })),
        );

        // Two renderers saving distinct threads still respect the shared cap of 2.
        yield* rendererA.saveThread(envId, makeThreadSnapshot("a1"));
        yield* rendererB.saveThread(envId, makeThreadSnapshot("b1"));
        yield* rendererA.saveThread(envId, makeThreadSnapshot("a2"));
        expect([...getStoreMap("thread").keys()].sort()).toEqual([`${envId}:a2`, `${envId}:b1`]);

        // Renderer B clearing or overwriting shell does not fool Renderer A into skipping a write.
        const shell1 = makeShellSnapshot(1);
        const shell2 = makeShellSnapshot(2);
        yield* rendererA.saveShell(envId, shell1);
        expect(putCounts.get("shell")).toBe(1);
        yield* rendererA.saveShell(envId, shell1);
        expect(putCounts.get("shell")).toBe(1);

        yield* rendererB.clear(envId);
        expect(Option.isNone(yield* rendererA.loadShell(envId))).toBe(true);
        yield* rendererA.saveShell(envId, shell1);
        expect(putCounts.get("shell")).toBe(2);
        expect(Option.isSome(yield* rendererB.loadShell(envId))).toBe(true);

        yield* rendererB.saveShell(envId, shell2);
        expect(putCounts.get("shell")).toBe(3);
        yield* rendererA.saveShell(envId, shell1);
        expect(putCounts.get("shell")).toBe(4);
        const reloaded = yield* rendererB.loadShell(envId);
        expect(Option.isSome(reloaded)).toBe(true);
        if (Option.isSome(reloaded)) {
          expect(reloaded.value.snapshotSequence).toBe(1);
        }
      }),
  );

  it.effect(
    "does not recreate an evicted or cleared thread key in thread_lru during a racing loadThread touch",
    () =>
      Effect.gen(function* () {
        const { getStoreMap } = installInMemoryIndexedDb();
        const threadStore = getStoreMap("thread");
        const catalogStore = getStoreMap("catalog");

        // Wrap indexedDB.open so after saveThread finishes, the next
        // transaction on ["thread", "catalog"] (touchThreadLruOnConnection from
        // loadThread) runs after the thread row has already been evicted/cleared.
        const origOpen = indexedDB.open;
        let armed = false;
        let clearedBeforeTouch = false;
        vi.stubGlobal("indexedDB", {
          open: (...args: Parameters<IDBFactory["open"]>) => {
            const req = origOpen.apply(indexedDB, args);
            const origAddEventListener = req.addEventListener.bind(req);
            req.addEventListener = ((
              type: string,
              listener: EventListenerOrEventListenerObject | null,
              options?: boolean | AddEventListenerOptions,
            ) => {
              if (type === "success" && typeof listener === "function") {
                return origAddEventListener(
                  type,
                  (event) => {
                    const db = req.result;
                    const origTx = db.transaction.bind(db);
                    db.transaction = ((
                      storeNames: string | Iterable<string>,
                      mode?: IDBTransactionMode,
                    ) => {
                      const names = Array.isArray(storeNames) ? storeNames : [storeNames];
                      if (
                        armed &&
                        !clearedBeforeTouch &&
                        mode === "readwrite" &&
                        names.includes("thread") &&
                        names.includes("catalog")
                      ) {
                        clearedBeforeTouch = true;
                        // Simulate a concurrent clear/eviction winning the
                        // transaction lock just before touchThreadLruOnConnection.
                        threadStore.delete(`${envId}:t1`);
                        catalogStore.set("thread_lru", []);
                      }
                      return origTx(storeNames, mode);
                    }) as typeof db.transaction;
                    listener(event);
                  },
                  options,
                );
              }
              return origAddEventListener(
                type,
                listener as EventListenerOrEventListenerObject,
                options,
              );
            }) as typeof req.addEventListener;
            return req;
          },
        });

        yield* Effect.gen(function* () {
          const cache = yield* Persistence.EnvironmentCacheStore;
          yield* cache.saveThread(envId, makeThreadSnapshot("t1"));
          armed = true;
          const loaded = yield* cache.loadThread(envId, ThreadId.make("t1"));
          expect(Option.isSome(loaded)).toBe(true);
          expect(clearedBeforeTouch).toBe(true);
          expect(threadStore.has(`${envId}:t1`)).toBe(false);
          expect(catalogStore.get("thread_lru")).toEqual([]);
        }).pipe(Effect.provide(ConnectionStorage.layerWithOptions({ maxCachedThreads: 2 })));
      }),
  );
});
