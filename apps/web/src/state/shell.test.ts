import {
  AVAILABLE_CONNECTION_STATE,
  BearerConnectionTarget,
  PrimaryConnectionTarget,
} from "@specweave-studio/client-runtime/connection";
import type { EnvironmentCatalogState } from "@specweave-studio/client-runtime/state/connections";
import type { EnvironmentShellState } from "@specweave-studio/client-runtime/state/shell";
import { EnvironmentId } from "@specweave-studio/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  createAllEnvironmentProjectSnapshotsReadyAtom,
  createAllEnvironmentShellsBootstrappedAtom,
  createEnvironmentShellReportsAtom,
  SHELL_REFRESH_GRACE_MS,
} from "./shell";
import { BOOTSTRAP_READ_MS } from "./shellBootstrap";

const LOCAL = EnvironmentId.make("local");
const REMOTE = EnvironmentId.make("remote");

function shellState(status: EnvironmentShellState["status"]): EnvironmentShellState {
  return {
    status,
    snapshot:
      status === "empty"
        ? Option.none()
        : Option.some({
            schemaVersion: 1,
            snapshotSequence: 1,
            projects: [],
            threads: [],
            archivedThreads: [],
          }),
    error: Option.none(),
  };
}

function catalogState(environmentIds: readonly EnvironmentId[]): EnvironmentCatalogState {
  return {
    isReady: true,
    entries: new Map(
      environmentIds.map((environmentId) => [
        environmentId,
        {
          target:
            environmentId === LOCAL
              ? new PrimaryConnectionTarget({
                  environmentId,
                  label: environmentId,
                  httpBaseUrl: `https://${environmentId}.example.test`,
                  wsBaseUrl: `wss://${environmentId}.example.test`,
                })
              : new BearerConnectionTarget({
                  environmentId,
                  connectionId: environmentId,
                  label: environmentId,
                }),
          profile: Option.none(),
          enabled: true,
        },
      ]),
    ),
  };
}

function makeHarness(requiresPrimaryEnvironment = true) {
  const catalog = Atom.make<EnvironmentCatalogState>({ isReady: false, entries: new Map() });
  const shells = Atom.family((_environmentId: EnvironmentId) =>
    Atom.make<EnvironmentShellState>(shellState("empty")),
  );
  const ready = createAllEnvironmentProjectSnapshotsReadyAtom({
    catalogValueAtom: catalog,
    shellStateValueAtom: shells,
    requiresPrimaryEnvironment,
  });
  const registry = AtomRegistry.make();
  return { catalog, shells, ready, registry };
}

describe("project snapshot readiness", () => {
  it("does not clear a saved scope while the ready catalog is still empty", () => {
    const { catalog, ready, registry } = makeHarness();
    expect(registry.get(ready)).toBe(false);
    registry.set(catalog, catalogState([]));
    expect(registry.get(ready)).toBe(false);
    registry.dispose();
  });

  it("waits for primary discovery even if a persisted remote is already live", () => {
    const { catalog, shells, ready, registry } = makeHarness();
    registry.set(catalog, catalogState([REMOTE]));
    registry.set(shells(REMOTE), shellState("live"));
    expect(registry.get(ready)).toBe(false);

    registry.set(catalog, catalogState([LOCAL, REMOTE]));
    expect(registry.get(ready)).toBe(false);
    registry.set(shells(LOCAL), shellState("live"));
    expect(registry.get(ready)).toBe(true);
    registry.dispose();
  });

  it("allows a hosted client to load projects without a primary environment", () => {
    const { catalog, shells, ready, registry } = makeHarness(false);
    registry.set(catalog, catalogState([REMOTE]));
    expect(registry.get(ready)).toBe(false);
    registry.set(shells(REMOTE), shellState("live"));
    expect(registry.get(ready)).toBe(true);
    registry.dispose();
  });

  it("waits for live snapshots through offline startup and reconnect", () => {
    const { catalog, shells, ready, registry } = makeHarness();
    registry.set(catalog, catalogState([LOCAL, REMOTE]));
    registry.set(shells(LOCAL), shellState("live"));
    expect(registry.get(ready)).toBe(false);

    // An old cache and a reconnect in progress can both omit a real project.
    registry.set(shells(REMOTE), shellState("cached"));
    expect(registry.get(ready)).toBe(false);
    registry.set(shells(REMOTE), shellState("synchronizing"));
    expect(registry.get(ready)).toBe(false);
    registry.set(shells(REMOTE), shellState("live"));
    expect(registry.get(ready)).toBe(true);

    registry.set(shells(REMOTE), shellState("cached"));
    expect(registry.get(ready)).toBe(false);
    registry.set(shells(REMOTE), shellState("live"));
    expect(registry.get(ready)).toBe(true);
    registry.dispose();
  });

  it("stops waiting for an environment only when it leaves the catalog", () => {
    const { catalog, shells, ready, registry } = makeHarness();
    registry.set(catalog, catalogState([LOCAL, REMOTE]));
    registry.set(shells(LOCAL), shellState("live"));
    expect(registry.get(ready)).toBe(false);
    registry.set(catalog, catalogState([LOCAL]));
    expect(registry.get(ready)).toBe(true);
    registry.dispose();
  });
});

describe("environment shell reports", () => {
  it("calls a short read-again refreshing, and a long one not", () => {
    vi.useFakeTimers();
    const { catalog, shells, registry } = makeHarness();
    const reports = createEnvironmentShellReportsAtom({
      catalogValueAtom: catalog,
      shellStateValueAtom: shells,
    });
    try {
      registry.mount(reports);
      registry.set(catalog, catalogState([LOCAL, REMOTE]));
      const remote = () => registry.get(reports).get(REMOTE);
      expect(remote()).toEqual({ arrived: false, live: false, refreshing: false, error: null });
      registry.set(shells(REMOTE), shellState("live"));
      expect(remote()).toMatchObject({ arrived: true, live: true, refreshing: false });
      registry.set(shells(REMOTE), shellState("synchronizing"));
      expect(remote()).toMatchObject({ arrived: true, live: false, refreshing: true });
      vi.advanceTimersByTime(SHELL_REFRESH_GRACE_MS - 1);
      expect(remote()?.refreshing).toBe(true);
      vi.advanceTimersByTime(1);
      expect(remote()).toMatchObject({ arrived: true, live: false, refreshing: false });
      registry.set(shells(REMOTE), shellState("live"));
      expect(remote()).toMatchObject({ live: true, refreshing: false });
      registry.set(shells(REMOTE), shellState("synchronizing"));
      expect(remote()?.refreshing).toBe(true);
      // A read that failed is said at once, and through the tries that follow.
      registry.set(shells(REMOTE), { ...shellState("cached"), error: Option.some("Failed.") });
      expect(remote()).toMatchObject({ refreshing: false, error: "Failed." });
      registry.set(shells(REMOTE), shellState("synchronizing"));
      expect(remote()).toMatchObject({ refreshing: false, error: "Failed." });
      registry.set(shells(REMOTE), shellState("live"));
      expect(remote()).toMatchObject({ live: true, error: null });
    } finally {
      registry.dispose();
      vi.useRealTimers();
    }
  });
});

describe("first load of chats", () => {
  function firstLoad() {
    const { catalog, shells, registry } = makeHarness();
    const settled = createAllEnvironmentShellsBootstrappedAtom({
      catalogAtom: Atom.make((get) => AsyncResult.success(get(catalog))),
      connectionAtom: Atom.family((_environmentId: EnvironmentId) =>
        Atom.make(
          AsyncResult.success({ ...AVAILABLE_CONNECTION_STATE, phase: "connected" as const }),
        ),
      ),
      shellStateValueAtom: shells,
    });
    registry.set(catalog, catalogState([LOCAL, REMOTE]));
    registry.set(shells(LOCAL), shellState("live"));
    registry.mount(settled);
    return { shells, registry, settled };
  }

  it("settles without a connected machine that never sends its chats", () => {
    vi.useFakeTimers();
    const { shells, registry, settled } = firstLoad();
    try {
      expect(registry.get(settled)).toBe(false);
      vi.advanceTimersByTime(BOOTSTRAP_READ_MS - 1);
      // Another machine's news does not start the wait again.
      registry.set(shells(LOCAL), shellState("synchronizing"));
      expect(registry.get(settled)).toBe(false);
      vi.advanceTimersByTime(1);
      expect(registry.get(settled)).toBe(true);
    } finally {
      registry.dispose();
      vi.useRealTimers();
    }
  });

  it("waits for several silent machines side by side", () => {
    vi.useFakeTimers();
    const { shells, registry, settled } = firstLoad();
    registry.set(shells(LOCAL), shellState("empty"));
    try {
      vi.advanceTimersByTime(BOOTSTRAP_READ_MS);
      expect(registry.get(settled)).toBe(true);
    } finally {
      registry.dispose();
      vi.useRealTimers();
    }
  });

  it("settles when a connected machine's chats cannot be read, and stays settled", () => {
    const { shells, registry, settled } = firstLoad();
    registry.set(shells(REMOTE), { ...shellState("empty"), error: Option.some("Failed.") });
    expect(registry.get(settled)).toBe(true);
    registry.set(shells(REMOTE), shellState("empty"));
    expect(registry.get(settled)).toBe(true);
    registry.dispose();
  });
});
