import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { act, type ReactElement, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  environments: [] as unknown[],
  writable: new Set<string>(),
  pending: [] as unknown[],
  run: vi.fn(),
  persist: vi.fn((_patch: unknown) => Promise.resolve()),
  gate: Promise.resolve() as Promise<void>,
  // The device lock held right now, and what each read and write ran under.
  held: null as string | null,
  heldAt: [] as Array<string | null>,
  // The machine's settings as its server reports them at Replace; by default, the preview's.
  live: null as unknown,
  readConfig: vi.fn(async ({ environmentId }: { environmentId: string }) => {
    state.heldAt.push(state.held);
    const found = (
      state.environments as Array<{
        environmentId: string;
        serverConfig: { settings: unknown; providers: unknown } | null;
      }>
    ).find((environment) => environment.environmentId === environmentId);
    const { AsyncResult } = await import("effect/reactivity");
    return AsyncResult.success({
      settings: state.live ?? found?.serverConfig?.settings,
      providers: found?.serverConfig?.providers,
    });
  }),
  Pass: ({ children }: { children?: unknown }) => children as never,
}));
vi.mock("./useNamedEnvironments", () => ({
  useNamedEnvironments: () => ({ environments: state.environments }),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentsWithScope: () => state.writable,
  readEnvironmentScope: () => true,
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => [{ environmentId: "M5", id: "p1", title: "specweave" }],
}));
vi.mock("../../hooks/useSettings", () => ({
  useClientSettings: (select: (settings: { pendingModelReplacements: unknown[] }) => unknown) =>
    select({ pendingModelReplacements: state.pending }),
  getClientSettingsSnapshot: () => ({ pendingModelReplacements: state.pending }),
  withDeviceLock: async (name: string, work: (held: boolean) => Promise<unknown>) => {
    state.held = name;
    try {
      return await work(true);
    } finally {
      state.held = null;
    }
  },
  updateStoredClientSetting: async (_key: string, change: (queue: unknown[]) => unknown[]) => {
    await state.gate;
    const next = change(state.pending);
    state.pending = next;
    await state.persist({ pendingModelReplacements: next });
    return next;
  },
}));
vi.mock("./useScopedSettings", () => ({ useRunScopedPlan: () => state.run }));
vi.mock("../../state/server", () => ({ serverEnvironment: { getConfig: {} } }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.readConfig }));
vi.mock("../ui/dialog", () => ({
  Dialog: state.Pass,
  DialogDescription: state.Pass,
  DialogFooter: state.Pass,
  DialogHeader: state.Pass,
  DialogPanel: state.Pass,
  DialogPopup: state.Pass,
  DialogTitle: state.Pass,
}));
vi.mock("../ui/select", () => ({
  Select: state.Pass,
  SelectItem: state.Pass,
  SelectPopup: state.Pass,
  SelectTrigger: state.Pass,
  SelectValue: state.Pass,
}));
vi.mock("../ui/radio-group", () => ({ RadioGroup: state.Pass, Radio: () => null }));
vi.mock("../ui/badge", () => ({
  Badge: ({ children }: { children?: ReactNode }) => <span data-badge>{children}</span>,
}));
vi.mock("../ui/button", () => ({
  Button: ({
    children,
    onClick,
    disabled,
  }: {
    children?: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
  }) => (
    <button onClick={onClick} disabled={disabled}>
      {children}
    </button>
  ),
}));

import {
  queueWaiting,
  replaceChoices,
  ReplaceModelControls,
  ReplaceModelDialog,
} from "./ReplaceModelDialog";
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
  models: [
    { slug: "gpt-6.2-sol", name: "GPT-6.2 Sol", isCustom: false, capabilities: null },
    { slug: "gpt-6.1-sol", name: "GPT-6.1 Sol", isCustom: false, capabilities: null },
  ],
  slashCommands: [],
  skills: [],
};
const sol61: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-6.1-sol",
};
const SOL_61 = { slug: "gpt-6.1-sol", name: "GPT-6.1 Sol" };
const SOL_62 = { slug: "gpt-6.2-sol", name: "GPT-6.2 Sol" };
const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  modelLanes: { routine: [sol61], complex: [] },
  projectSettingsOverrides: { p1: { modelLanes: { complex: [sol61] } } },
};
const connected = (id: string) => ({
  environmentId: id,
  label: id,
  connection: { phase: "connected" },
  serverConfig: {
    settings,
    providers: [codex],
    environment: {
      capabilities: { projectSettingsOverrides: true, projectSettingsOverrideChanges: true },
    },
  },
});

let renderer: ReactTestRenderer | null = null;
const text = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === "string" ? child : text(child))).join("");

beforeEach(() => {
  state.environments = [
    connected("M5"),
    {
      environmentId: "win",
      label: "win",
      connection: { phase: "offline" },
      serverConfig: null,
    },
  ];
  state.writable = new Set(["M5"]);
  state.pending = [];
  state.run.mockReset();
  state.run.mockImplementation(() =>
    Promise.resolve({ savedEnvironmentIds: new Set(["M5"]), failedLabels: [] }),
  );
  state.persist.mockClear();
  state.gate = Promise.resolve();
  state.live = null;
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

function render(node: ReactElement) {
  act(() => {
    renderer = create(node);
  });
  return renderer!.root;
}

describe("ReplaceModelDialog", () => {
  it("previews each machine's rows and the machines that wait (AC-04, AC-05)", () => {
    const root = render(
      <ReplaceModelDialog
        open
        onOpenChange={() => undefined}
        environmentId={"M5" as EnvironmentId}
        initial={{ from: SOL_61, to: SOL_62 }}
      />,
    );
    const machines = root.findAll((node) => node.props["data-machine"] !== undefined);
    expect(machines.map((node) => node.props["data-machine"])).toEqual(["M5", "win"]);
    const m5 = text(machines[0]!);
    expect(m5).toContain("2 rows change");
    expect(m5).toContain("Daily, machine list, #1: GPT-6.1 Sol → GPT-6.2 Sol");
    expect(m5).toContain("Complex, project specweave, #1: GPT-6.1 Sol → GPT-6.2 Sol");
    expect(m5).toContain("Review: built-in order, already follows the newest release");
    expect(text(machines[1]!)).toContain("Applies when win next connects to this app.");
  });

  it("writes the connected machine and queues the offline one (AC-04, AC-05)", async () => {
    const root = render(
      <ReplaceModelDialog
        open
        onOpenChange={() => undefined}
        environmentId={"M5" as EnvironmentId}
        initial={{ from: SOL_61, to: SOL_62 }}
      />,
    );
    const replace = root.findAll((node) => node.type === "button" && text(node) === "Replace")[0]!;
    await act(async () => {
      replace.props.onClick();
    });
    expect(state.run).toHaveBeenCalledTimes(1);
    const [plan, feedback] = state.run.mock.calls[0]!;
    expect(
      plan.serverWrites.map((write: { environmentId: string }) => write.environmentId),
    ).toEqual(["M5"]);
    expect(feedback.title).toBe("GPT-6.2 Sol replaces GPT-6.1 Sol");
    expect(typeof feedback.undoLater).toBe("function");
    expect(typeof feedback.onUndone).toBe("function");
    // Undo says which waiting machines it took back, even when no saved list could be restored.
    expect(feedback.onUndone()).toBe("win will not take it when they reconnect.");
    const [patch] = state.persist.mock.calls[0] as unknown as [
      { pendingModelReplacements: Array<{ waiting: unknown }> },
    ];
    expect(patch.pendingModelReplacements[0]?.waiting).toEqual([
      { environmentId: "win", label: "win" },
    ]);
  });

  it("reads, plans and writes under the lock the reconnect sync takes", async () => {
    state.heldAt = [];
    state.run.mockImplementationOnce(async () => {
      state.heldAt.push(state.held);
      return { savedEnvironmentIds: new Set(["M5"]), failedLabels: [] };
    });
    const root = render(
      <ReplaceModelDialog
        open
        onOpenChange={() => undefined}
        environmentId={"M5" as EnvironmentId}
        initial={{ from: SOL_61, to: SOL_62 }}
      />,
    );
    const replace = root.findAll((node) => node.type === "button" && text(node) === "Replace")[0]!;
    await act(async () => {
      replace.props.onClick();
    });
    expect(state.run).toHaveBeenCalledTimes(1);
    expect(state.heldAt.length).toBeGreaterThan(1);
    expect(state.heldAt.every((name) => name === MODEL_REPLACE_LOCK)).toBe(true);
  });

  it("keeps a machine whose write failed waiting", async () => {
    state.run.mockImplementation(() =>
      Promise.resolve({ savedEnvironmentIds: new Set(), failedLabels: ["M5"] }),
    );
    const root = render(
      <ReplaceModelDialog
        open
        onOpenChange={() => undefined}
        environmentId={"M5" as EnvironmentId}
        initial={{ from: SOL_61, to: SOL_62 }}
      />,
    );
    await act(async () => {
      root
        .findAll((node) => node.type === "button" && text(node) === "Replace")[0]!
        .props.onClick();
    });
    const [patch] = state.persist.mock.calls[0] as unknown as [
      { pendingModelReplacements: Array<{ waiting: Array<{ environmentId: string }> }> },
    ];
    expect(
      patch.pendingModelReplacements[0]?.waiting.map((machine) => machine.environmentId),
    ).toEqual(["win", "M5"]);
  });
});

describe("ReplaceModelControls", () => {
  it("offers the newer release with the rows that still name the old one (AC-06)", () => {
    const root = render(
      <ReplaceModelControls
        environmentId={"M5" as EnvironmentId}
        settings={settings as never}
        providers={[codex]}
      />,
    );
    const offer = root.findAll((node) => node.props.role === "status")[0]!;
    expect(text(offer)).toContain("GPT-6.2 Sol is out. 2 rows still name GPT-6.1 Sol.");
    expect(text(offer)).toContain("Replace…");
  });
});

describe("queueWaiting", () => {
  it("adds machines to the request for the same two models instead of a second request", () => {
    const first = queueWaiting(
      [],
      SOL_61,
      SOL_62,
      [{ environmentId: "win", label: "win" }],
      new Date(0),
    );
    const second = queueWaiting(
      first,
      SOL_61,
      SOL_62,
      [
        { environmentId: "win", label: "win" },
        { environmentId: "m3", label: "m3" },
      ],
      new Date(1),
    );
    expect(second).toHaveLength(1);
    expect(second[0]?.waiting.map((machine) => machine.environmentId)).toEqual(["win", "m3"]);
    // m3 joined now, so the request's 30 days start again.
    expect(second[0]?.createdAt).toBe(new Date(1).toISOString());
  });
});

describe("Undo of an apply", () => {
  it("takes back only the machines that apply queued, never an earlier request's", async () => {
    state.pending = [
      {
        id: "earlier",
        from: SOL_61,
        to: SOL_62,
        waiting: [{ environmentId: "win", label: "win" }],
        createdAt: new Date().toISOString(),
      },
    ];
    const root = render(
      <ReplaceModelDialog
        open
        onOpenChange={() => undefined}
        environmentId={"M5" as EnvironmentId}
        initial={{ from: SOL_61, to: SOL_62 }}
      />,
    );
    await act(async () => {
      root
        .findAll((node) => node.type === "button" && text(node) === "Replace")[0]!
        .props.onClick();
    });
    const [, feedback] = state.run.mock.calls[0]!;
    let said: unknown;
    await act(async () => {
      said = feedback.onUndone();
    });
    expect(
      (state.pending as Array<{ waiting: Array<{ environmentId: string }> }>)[0]?.waiting.map(
        (machine) => machine.environmentId,
      ),
    ).toEqual(["win"]);
    // win still waits for the earlier request, so Undo does not say it was taken back.
    expect(said).toBeUndefined();
  });

  it("takes back the queued machines when Undo is pressed before the queue write lands", async () => {
    let open: () => void = () => undefined;
    state.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const root = render(
      <ReplaceModelDialog
        open
        onOpenChange={() => undefined}
        environmentId={"M5" as EnvironmentId}
        initial={{ from: SOL_61, to: SOL_62 }}
      />,
    );
    await act(async () => {
      root
        .findAll((node) => node.type === "button" && text(node) === "Replace")[0]!
        .props.onClick();
    });
    const [, feedback] = state.run.mock.calls[0]!;
    feedback.onUndone();
    state.gate = Promise.resolve();
    await act(async () => {
      open();
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });
    expect(state.pending).toEqual([]);
  });

  it("plans each machine again from its live settings at Replace, keeping a list changed since the preview", async () => {
    state.live = {
      ...settings,
      modelLanes: { routine: [sol61], complex: [{ ...sol61, model: "gpt-6.2-sol" }] },
    };
    const root = render(
      <ReplaceModelDialog
        open
        onOpenChange={() => undefined}
        environmentId={"M5" as EnvironmentId}
        initial={{ from: SOL_61, to: SOL_62 }}
      />,
    );
    await act(async () => {
      root
        .findAll((node) => node.type === "button" && text(node) === "Replace")[0]!
        .props.onClick();
    });
    const [plan] = state.run.mock.calls[0]!;
    const lanes = plan.serverWrites[0].patch.modelLanes;
    expect(lanes.routine.map((entry: { model: string }) => entry.model)).toEqual(["gpt-6.2-sol"]);
    expect(lanes.complex.map((entry: { model: string }) => entry.model)).toEqual(["gpt-6.2-sol"]);
  });

  it("includes a connected machine that named the model only after the preview", async () => {
    // The preview found nothing on M5; by Replace it names GPT-6.1 Sol on Daily.
    state.environments = [
      {
        ...connected("M5"),
        serverConfig: {
          ...connected("M5").serverConfig,
          settings: { ...DEFAULT_SERVER_SETTINGS, modelLanes: { routine: [], complex: [] } },
        },
      },
    ];
    state.live = { ...DEFAULT_SERVER_SETTINGS, modelLanes: { routine: [sol61], complex: [] } };
    const root = render(
      <ReplaceModelDialog
        open
        onOpenChange={() => undefined}
        environmentId={"M5" as EnvironmentId}
        initial={{ from: SOL_61, to: SOL_62 }}
      />,
    );
    const button = root.findAll((node) => node.type === "button" && text(node) === "Replace")[0]!;
    // The preview shows nothing to change, yet Replace can be pressed: it reads each machine live.
    expect(button.props.disabled).toBe(false);
    await act(async () => {
      button.props.onClick();
    });
    expect(state.run).toHaveBeenCalledTimes(1);
    const [plan] = state.run.mock.calls[0]!;
    expect(plan.serverWrites[0].patch.modelLanes.routine[0].model).toBe("gpt-6.2-sol");
  });
});

describe("replaceChoices", () => {
  it("offers a model the person added as a target", () => {
    const custom = {
      ...codex,
      models: [
        ...codex.models,
        { slug: "my-sol", name: "My Sol", isCustom: true, capabilities: null },
      ],
    };
    const environment = connected("M5");
    const choices = replaceChoices([
      { ...environment, serverConfig: { ...environment.serverConfig, providers: [custom] } },
    ] as never);
    expect(choices.listed.map((model) => model.slug)).toContain("my-sol");
  });
});
