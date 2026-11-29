import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  environments: [] as unknown[],
  writable: new Set<string>(),
  pending: [] as unknown[],
  run: vi.fn(),
  persist: vi.fn((_patch: unknown) => Promise.resolve()),
  scopes: new Set<string>(),
  // The machine's settings and catalog as its server reports them now; by default, its cached config's.
  live: null as unknown,
  liveProviders: null as unknown,
  readConfig: vi.fn(async ({ environmentId }: { environmentId: string }) => {
    const found = (
      state.environments as Array<{
        environmentId: string;
        serverConfig: { settings: unknown; providers: unknown } | null;
      }>
    ).find((environment) => environment.environmentId === environmentId);
    return AsyncResult.success({
      settings: state.live ?? found?.serverConfig?.settings,
      providers: state.liveProviders ?? found?.serverConfig?.providers,
    });
  }),
}));
vi.mock("./useNamedEnvironments", () => ({
  useNamedEnvironments: () => ({ environments: state.environments }),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentsWithScope: (_environments: unknown, scope: string) =>
    scope === "orchestration:operate"
      ? new Set([...state.writable].filter(() => state.scopes.has(scope)))
      : state.writable,
  readEnvironmentScope: (_id: string, scope: string) => state.scopes.has(scope),
}));
vi.mock("../../hooks/useSettings", () => ({
  useClientSettings: (select: (settings: { pendingModelReplacements: unknown[] }) => unknown) =>
    select({ pendingModelReplacements: state.pending }),
  getClientSettingsSnapshot: () => ({ pendingModelReplacements: state.pending }),
  withDeviceLock: (_name: string, work: (held: boolean) => Promise<unknown>) => work(true),
  readStoredClientSetting: async () => state.pending,
  updateStoredClientSetting: async (_key: string, change: (queue: unknown[]) => unknown[]) => {
    const next = change(state.pending);
    state.pending = next;
    await state.persist({ pendingModelReplacements: next });
    return next;
  },
}));
vi.mock("./useScopedSettings", () => ({ useRunScopedPlan: () => state.run }));
vi.mock("../../state/server", () => ({ serverEnvironment: { getConfig: {} } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.readConfig }));

import { ModelReplaceSync, READ_RETRY_MS, RECONNECT_SETTLE_MS } from "./ModelReplaceSync";
import { MODEL_REPLACE_LOCK } from "./modelReplaceWrites";

const codex: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-11-28T10:00:00.000Z",
  version: null,
  models: ["gpt-6.2-sol", "gpt-6.1-sol", "gpt-6.0-sol", "gpt-5.9-sol"].map((slug) => ({
    slug,
    name: slug,
    isCustom: false,
    capabilities: null,
  })),
  slashCommands: [],
  skills: [],
};
const codexSel = (model: string) => ({ instanceId: ProviderInstanceId.make("codex"), model });
const win = (phase: string, routine = ["gpt-6.1-sol"], id = "win") => ({
  environmentId: id,
  label: id,
  connection: { phase },
  serverConfig:
    phase === "connected"
      ? {
          settings: {
            ...DEFAULT_SERVER_SETTINGS,
            modelLanes: { routine: routine.map(codexSel), complex: [] },
          },
          providers: [codex],
          environment: { capabilities: {} },
        }
      : null,
});
const request = {
  id: "r1",
  from: { slug: "gpt-6.1-sol", name: "GPT-6.1 Sol" },
  to: { slug: "gpt-6.2-sol", name: "GPT-6.2 Sol" },
  waiting: [{ environmentId: "win", label: "win" }],
  createdAt: new Date().toISOString(),
};

let renderer: ReactTestRenderer | null = null;
async function settle() {
  await act(async () => {
    vi.advanceTimersByTime(RECONNECT_SETTLE_MS + 1);
  });
  await act(async () => {
    await Promise.resolve();
  });
}
beforeEach(() => {
  vi.useFakeTimers();
  state.pending = [request];
  state.writable = new Set(["win"]);
  state.scopes = new Set(["settings:write", "orchestration:operate"]);
  state.live = null;
  state.liveProviders = null;
  state.run.mockReset();
  state.run.mockImplementation(() =>
    Promise.resolve({ savedEnvironmentIds: new Set(["win"]), failedLabels: [] }),
  );
  state.persist.mockClear();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.useRealTimers();
});

describe("ModelReplaceSync", () => {
  it("does nothing while the waiting machine is offline (AC-05)", async () => {
    state.environments = [win("offline")];
    await act(async () => {
      renderer = create(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).not.toHaveBeenCalled();
    expect(state.persist).not.toHaveBeenCalled();
  });

  it("applies on the machine's own settings once it has stayed connected, then stops waiting (AC-05)", async () => {
    state.environments = [win("connected")];
    await act(async () => {
      renderer = create(<ModelReplaceSync />);
    });
    // Its config may still be the copy cached before it went away.
    expect(state.run).not.toHaveBeenCalled();
    await settle();
    expect(state.run).toHaveBeenCalledTimes(1);
    const [plan, feedback] = state.run.mock.calls[0]!;
    expect(plan.serverWrites[0].environmentId).toBe("win");
    expect(plan.serverWrites[0].patch.modelLanes.routine[0].model).toBe("gpt-6.2-sol");
    expect(feedback.title).toBe("GPT-6.2 Sol replaces GPT-6.1 Sol on win");
    expect(state.persist).toHaveBeenCalledWith({ pendingModelReplacements: [] });
  });

  it("keeps waiting when the machine refuses the write, and asks once per connection", async () => {
    state.environments = [win("connected")];
    state.run.mockImplementation(() =>
      Promise.resolve({ savedEnvironmentIds: new Set(), failedLabels: ["win"] }),
    );
    await act(async () => {
      renderer = create(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(state.persist).not.toHaveBeenCalled();
    // A new environments array on the same connection does not ask again.
    state.environments = [win("connected")];
    await act(async () => {
      renderer!.update(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).toHaveBeenCalledTimes(1);
    // After it reconnects it is asked again.
    state.environments = [win("offline")];
    await act(async () => {
      renderer!.update(<ModelReplaceSync />);
    });
    state.environments = [win("connected")];
    await act(async () => {
      renderer!.update(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).toHaveBeenCalledTimes(2);
  });

  it("waits while this window cannot write settings there", async () => {
    state.environments = [win("connected")];
    state.writable = new Set();
    await act(async () => {
      renderer = create(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).not.toHaveBeenCalled();
  });

  it("plans a machine's second request from its live settings after the first write", async () => {
    state.environments = [win("connected", ["gpt-6.1-sol", "gpt-5.9-sol"])];
    // The machine's settings take each write, as its server would.
    state.run.mockImplementation(
      async (plan: { serverWrites: Array<{ patch: { modelLanes?: unknown } }> }) => {
        const base = (state.live ??
          (state.environments[0] as { serverConfig: { settings: object } }).serverConfig
            .settings) as Record<string, unknown>;
        state.live = {
          ...base,
          modelLanes: plan.serverWrites[0]!.patch.modelLanes ?? base.modelLanes,
        };
        return { savedEnvironmentIds: new Set(["win"]), failedLabels: [] };
      },
    );
    state.pending = [
      request,
      {
        ...request,
        id: "r2",
        from: { slug: "gpt-5.9-sol", name: "GPT-5.9 Sol" },
        to: { slug: "gpt-6.0-sol", name: "GPT-6.0 Sol" },
      },
    ];
    await act(async () => {
      renderer = create(<ModelReplaceSync />);
    });
    await settle();
    await settle();
    expect(state.run).toHaveBeenCalledTimes(2);
    const routine = (call: number) =>
      state.run.mock.calls[call]![0].serverWrites[0].patch.modelLanes.routine.map(
        (entry: { model: string }) => entry.model,
      );
    expect(routine(0)).toEqual(["gpt-6.2-sol", "gpt-5.9-sol"]);
    // Planned from the settings that hold the first write, so it is kept.
    expect(routine(1)).toEqual(["gpt-6.2-sol", "gpt-6.0-sol"]);
    expect(state.pending).toEqual([]);
  });

  it("skips a request cancelled while an earlier write ran", async () => {
    state.environments = [win("connected"), win("connected", ["gpt-6.1-sol"], "m3")];
    state.writable = new Set(["win", "m3"]);
    const r2 = { ...request, id: "r2", waiting: [{ environmentId: "m3", label: "m3" }] };
    state.pending = [request, r2];
    let release: () => void = () => undefined;
    state.run.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ savedEnvironmentIds: new Set(["win"]), failedLabels: [] });
        }),
    );
    await act(async () => {
      renderer = create(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).toHaveBeenCalledTimes(1);
    // Cancel r2 while win's write is still running.
    state.pending = [request];
    await act(async () => {
      release();
      await Promise.resolve();
    });
    await settle();
    expect(state.run).toHaveBeenCalledTimes(1);
  });

  it("builds Undo under the replace lock from the machine's settings read when it is pressed", async () => {
    state.environments = [win("connected")];
    await act(async () => {
      renderer = create(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).toHaveBeenCalledTimes(1);
    const feedback = state.run.mock.calls[0]![1];
    expect(feedback.undoLock).toBe(MODEL_REPLACE_LOCK);
    const base = (state.environments[0] as { serverConfig: { settings: object } }).serverConfig
      .settings;
    const lanes = (routine: string[]) => ({
      ...base,
      modelLanes: { routine: routine.map(codexSel), complex: [] },
    });
    // The machine holds the replace: Undo puts 6.1 back.
    state.live = lanes(["gpt-6.2-sol"]);
    const undo = await feedback.undoLater();
    expect(
      undo.plan.serverWrites[0].patch.modelLanes.routine.map(
        (entry: { model: string }) => entry.model,
      ),
    ).toEqual(["gpt-6.1-sol"]);
    // Another write changed the list since, though this window's copy still says 6.1:
    // the live read keeps it as it is.
    state.live = lanes(["gpt-6.0-sol"]);
    const kept = await feedback.undoLater();
    expect(kept.plan).toBeNull();
    expect(kept.description).toContain("1 list changed");
  });

  it("skips a request cancelled while its machine's config was being read", async () => {
    state.environments = [win("connected")];
    const read = state.readConfig.getMockImplementation()!;
    state.readConfig.mockImplementationOnce(async (input: { environmentId: string }) => {
      // Cancel lands while the read is in flight.
      state.pending = [];
      return read(input);
    });
    await act(async () => {
      renderer = create(<ModelReplaceSync />);
    });
    await settle();
    expect(state.readConfig).toHaveBeenCalled();
    expect(state.run).not.toHaveBeenCalled();
  });

  it("plans a request that needed a grant again once that machine's settings change", async () => {
    state.scopes = new Set(["settings:write"]);
    const legacy = (scripts: boolean) => {
      const base = win("connected") as ReturnType<typeof win> & {
        serverConfig: { settings: Record<string, unknown> };
      };
      base.serverConfig.settings = {
        ...base.serverConfig.settings,
        modelLanes: { routine: [], complex: [] },
        projectSettingsOverrides: {
          p1: {
            modelLanes: { routine: [codexSel("gpt-6.1-sol")] },
            ...(scripts ? { defaultProjectScripts: [] } : {}),
          },
        } as never,
      };
      return base;
    };
    state.environments = [legacy(true)];
    await act(async () => {
      renderer = create(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).not.toHaveBeenCalled();
    state.environments = [legacy(false)];
    await act(async () => {
      renderer!.update(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).toHaveBeenCalledTimes(1);
  });

  it("plans a request that needed a grant again once the grant arrives", async () => {
    state.scopes = new Set(["settings:write"]);
    const base = win("connected") as ReturnType<typeof win> & {
      serverConfig: { settings: Record<string, unknown> };
    };
    base.serverConfig.settings = {
      ...base.serverConfig.settings,
      modelLanes: { routine: [], complex: [] },
      projectSettingsOverrides: {
        p1: { modelLanes: { routine: [codexSel("gpt-6.1-sol")] }, defaultProjectScripts: [] },
      } as never,
    };
    state.environments = [base];
    await act(async () => {
      renderer = create(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).not.toHaveBeenCalled();
    // Same settings object; only the grant changes.
    state.scopes = new Set(["settings:write", "orchestration:operate"]);
    await act(async () => {
      renderer!.update(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).toHaveBeenCalledTimes(1);
  });

  it("plans from the machine's live settings, keeping a list it changed while away", async () => {
    // This window cached Complex empty; the machine changed it while disconnected.
    state.environments = [win("connected")];
    const cached = (state.environments[0] as { serverConfig: { settings: { modelLanes: object } } })
      .serverConfig.settings;
    state.live = {
      ...cached,
      modelLanes: { routine: [codexSel("gpt-6.1-sol")], complex: [codexSel("gpt-5.9-sol")] },
    };
    await act(async () => {
      renderer = create(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).toHaveBeenCalledTimes(1);
    const patch = state.run.mock.calls[0]![0].serverWrites[0].patch;
    expect(patch.modelLanes.routine.map((entry: { model: string }) => entry.model)).toEqual([
      "gpt-6.2-sol",
    ]);
    expect(patch.modelLanes.complex.map((entry: { model: string }) => entry.model)).toEqual([
      "gpt-5.9-sol",
    ]);
  });

  it("judges billing on the machine's live catalog, not the cached one", async () => {
    state.environments = [win("connected")];
    // While away, the machine's source started billing GPT-6.2 Sol per token.
    state.liveProviders = [
      {
        ...codex,
        models: codex.models.map((model) =>
          model.slug === "gpt-6.2-sol" ? { ...model, billing: "api" } : model,
        ),
      },
    ];
    await act(async () => {
      renderer = create(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).not.toHaveBeenCalled();
  });

  it("reads a machine again after a failed read, with nothing else changing", async () => {
    state.environments = [win("connected")];
    state.readConfig.mockImplementationOnce(
      async () => AsyncResult.failure(Cause.fail(new Error("timeout"))) as never,
    );
    await act(async () => {
      renderer = create(<ModelReplaceSync />);
    });
    await settle();
    expect(state.run).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(READ_RETRY_MS + 1);
    });
    await settle();
    expect(state.run).toHaveBeenCalledTimes(1);
  });
});
