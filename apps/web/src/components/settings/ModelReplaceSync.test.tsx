import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  environments: [] as unknown[],
  writable: new Set<string>(),
  pending: [] as unknown[],
  run: vi.fn(),
  persist: vi.fn(() => Promise.resolve()),
}));
vi.mock("./useNamedEnvironments", () => ({
  useNamedEnvironments: () => ({ environments: state.environments }),
}));
vi.mock("../../state/session", () => ({ useEnvironmentsWithScope: () => state.writable }));
vi.mock("../../hooks/useSettings", () => ({
  useClientSettings: (select: (settings: { pendingModelReplacements: unknown[] }) => unknown) =>
    select({ pendingModelReplacements: state.pending }),
  getClientSettingsSnapshot: () => ({ pendingModelReplacements: state.pending }),
  persistClientSettingsPatch: state.persist,
}));
vi.mock("./useScopedSettings", () => ({ useRunScopedPlan: () => state.run }));

import { ModelReplaceSync, RECONNECT_SETTLE_MS } from "./ModelReplaceSync";

const codex: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-11-28T10:00:00.000Z",
  version: null,
  models: ["gpt-6.2-sol", "gpt-6.1-sol"].map((slug) => ({
    slug,
    name: slug,
    isCustom: false,
    capabilities: null,
  })),
  slashCommands: [],
  skills: [],
};
const win = (phase: string) => ({
  environmentId: "win",
  label: "win",
  connection: { phase },
  serverConfig:
    phase === "connected"
      ? {
          settings: {
            ...DEFAULT_SERVER_SETTINGS,
            modelLanes: {
              routine: [{ instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.1-sol" }],
              complex: [],
            },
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
});
