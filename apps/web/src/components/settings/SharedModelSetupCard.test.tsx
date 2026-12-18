import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@specweave-studio/contracts";
import { applyServerSettingsPatch } from "@specweave-studio/shared/serverSettings";
import {
  enableSharing,
  keepSectionLocal,
  machineSetupValues,
  makeSharedTarget,
  publishLocalEdits,
  updateSharedTarget,
} from "@specweave-studio/shared/sharedModelSetup";
import { act, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

// A shared tracks section writes the empty-Complex mark and the Daily switch explicitly (1934).
const SETUP_FLAGS = { complexEmpty: false, complexFallsBackToDaily: true };
const state = vi.hoisted(() => ({
  environments: [] as unknown[],
  writable: new Set<string>(),
  snapshots: [] as unknown[],
  run: vi.fn(async (_plan: unknown, _feedback?: unknown) => ({
    savedEnvironmentIds: new Set<string>(),
    failedLabels: [],
  })),
  /** The radio group's change handler, so a test can pick another machine. */
  pick: undefined as ((value: string) => void) | undefined,
}));
vi.mock("./useNamedEnvironments", () => ({
  useNamedEnvironments: () => ({ environments: state.environments }),
}));
vi.mock("../../state/session", () => ({ useEnvironmentsWithScope: () => state.writable }));
vi.mock("../../hooks/useSettings", () => ({
  useClientSettings: (select: (settings: { machineSetupSnapshots: unknown[] }) => unknown) =>
    select({ machineSetupSnapshots: state.snapshots }),
  updateStoredClientSetting: async (_key: string, change: (stored: unknown[]) => unknown[]) => {
    state.snapshots = change(state.snapshots);
    return state.snapshots;
  },
}));
vi.mock("./useScopedSettings", () => ({ useRunScopedPlan: () => state.run }));
vi.mock("../ui/radio-group", () => ({
  RadioGroup: (props: { children?: ReactNode; onValueChange?: (value: string) => void }) => {
    state.pick = props.onValueChange;
    return props.children;
  },
  Radio: () => null,
}));
vi.mock("../ui/checkbox", () => ({
  Checkbox: (props: {
    checked?: boolean;
    disabled?: boolean;
    "aria-label"?: string;
    onCheckedChange?: (checked: boolean) => void;
  }) => (
    <input
      type="checkbox"
      checked={props.checked === true}
      disabled={props.disabled === true}
      aria-label={props["aria-label"]}
      onChange={(event) => props.onCheckedChange?.(event.target.checked)}
    />
  ),
}));
vi.mock("../ui/badge", () => ({
  Badge: ({ children }: { children?: ReactNode }) => <span data-badge>{children}</span>,
}));
vi.mock("../ui/button", () => ({
  Button: ({
    children,
    onClick,
    disabled,
    "aria-pressed": ariaPressed,
  }: {
    children?: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
    "aria-pressed"?: boolean;
  }) => (
    <button disabled={disabled} aria-pressed={ariaPressed} onClick={onClick}>
      {children}
    </button>
  ),
}));

import { machineShareState, SharedModelSetupCard } from "./SharedModelSetupCard";
import { closestMachine } from "./ShareSetupChoice";
import { diffSetupValues, rowName, unrunnableRows } from "./machineSetupDiff";

function provider(
  id: string,
  models: string[],
  over: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(id),
    displayName: id === "codex" ? "Codex" : id === "copilot" ? "GitHub Copilot" : "Claude",
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-08T10:00:00.000Z",
    version: null,
    models: models.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null })),
    slashCommands: [],
    skills: [],
    ...over,
  };
}
const sel = (instanceId: string, model: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});
const fable = sel("claudeAgent", "claude-fable-5-2");
const astra = sel("codex", "gpt-6-astra");
const neon = sel("copilot", "gemini-4-neon");
const claude = provider("claudeAgent", ["claude-fable-5-2"]);
const codex = provider("codex", ["gpt-6-astra"]);
const copilot = provider("copilot", ["gemini-4-neon"]);

const withLanes = (complex: ModelSelection[]): ServerSettings =>
  applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, { modelLanes: { complex, routine: [] } });

function machine(
  id: string,
  settings: ServerSettings | null,
  providers: ServerProvider[] = [claude, codex, copilot],
) {
  return {
    environmentId: id as EnvironmentId,
    label: id,
    connection: { phase: settings === null ? "offline" : "connected" },
    serverConfig: settings === null ? null : { settings, providers },
  };
}

let renderer: ReactTestRenderer | undefined;
const render = (environmentId: string) =>
  act(() => {
    renderer = create(<SharedModelSetupCard environmentId={environmentId as EnvironmentId} />);
  });
const text = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === "string" ? child : text(child))).join("");
const byMachine = (label: string) =>
  renderer!.root.find((node) => node.props["data-machine"] === label);
const button = (label: string) =>
  renderer!.root.find((node) => node.type === "button" && text(node) === label);
const checkboxOf = (label: string) =>
  byMachine(label).find((node) => node.type === "input" && node.props.type === "checkbox");

beforeEach(() => {
  state.environments = [];
  state.writable = new Set(["M5", "m4", "m1", "m3"]);
  state.snapshots = [];
  state.run.mockClear();
});
afterEach(() => {
  act(() => renderer?.unmount());
  renderer = undefined;
});

describe("SharedModelSetupCard", () => {
  it("offers the one-time choice with each machine's differences, and changes nothing until applied (AC-05)", async () => {
    state.environments = [
      machine("M5", withLanes([fable, astra])),
      machine("m4", withLanes([neon, fable])),
      machine("m1", null),
    ];
    render("M5");
    // Collapsed: one chip per part with counts, and no model name (1732 AC-01).
    const chip = byMachine("m4").find((node) => node.props["data-chip"] === "complex");
    expect(text(chip)).toBe("Complexadds +1removes −1");
    expect(text(byMachine("m4"))).toContain("What M5's setup changes on m4:");
    expect(text(byMachine("m4"))).not.toContain("gpt-6-astra");
    act(() => button("Show changes").props.onClick());
    const added = byMachine("m4").find((node) => node.props["data-group"] === "added");
    expect(text(added)).toBe("Adds · 1+gpt-6-astra (Codex)");
    expect(text(byMachine("m4"))).toContain("gemini-4-neon (GitHub Copilot)");
    act(() => button("Hide changes").props.onClick());
    expect(text(byMachine("m4"))).not.toContain("gpt-6-astra");
    expect(text(byMachine("m1"))).toContain("Takes the shared setup from a paired machine");
    expect(state.run).not.toHaveBeenCalled();

    await act(async () => button("Share M5's setup with all machines").props.onClick());
    expect(state.run).toHaveBeenCalledTimes(1);
    const plan = state.run.mock.calls[0]![0] as {
      serverWrites: Array<{
        environmentId: string;
        patch: {
          modelLanes?: unknown;
          sharedModelSetup?: { enabled: boolean; target?: { mode: string } };
        };
      }>;
    };
    // Each connected machine is written through its own settings write; the offline one is not.
    expect(plan.serverWrites.map((w) => w.environmentId)).toEqual(["M5", "m4"]);
    expect(plan.serverWrites[1]!.patch.modelLanes).toEqual({
      complex: [fable, astra],
      routine: [],
      ...SETUP_FLAGS,
    });
    expect(plan.serverWrites[1]!.patch.sharedModelSetup?.enabled).toBe(true);
    expect(plan.serverWrites[1]!.patch.sharedModelSetup?.target?.mode).toBe("all");
    // Each machine's previous setup is kept on this device.
    expect(
      (state.snapshots as Array<{ environmentId: string }>).map((s) => s.environmentId),
    ).toEqual(["M5", "m4"]);
  });

  it("lets a user pick one specific machine or a subset of two machines, showing diffs only for selected recipients (1808 AC-01)", async () => {
    state.environments = [
      machine("M5", withLanes([fable, astra])),
      machine("m4", withLanes([neon])),
      machine("m1", withLanes([fable])),
      machine("m3", withLanes([astra])),
    ];
    render("M5");

    // Switching to Choose machines starts blank with disabled CTA so picking 1 or 2 machines takes 1-2 clicks.
    act(() => button("Choose machines").props.onClick());
    expect(button("Pick at least one machine").props.disabled).toBe(true);
    expect(text(byMachine("m4"))).toContain("Keeps its own setup");
    expect(text(byMachine("m4"))).not.toContain("What M5's setup changes on m4:");

    // Pick only m4 -> diff appears for m4, stays hidden for m1 and m3.
    act(() => checkboxOf("m4").props.onChange({ target: { checked: true } }));
    expect(text(byMachine("m4"))).toContain("What M5's setup changes on m4:");
    expect(text(byMachine("m1"))).toContain("Keeps its own setup");
    expect(text(byMachine("m1"))).not.toContain("What M5's setup changes on m1:");
    expect(button("Share M5's setup with m4").props.disabled).toBe(false);

    // Pick m1 as well -> CTA names both m4 and m1.
    act(() => checkboxOf("m1").props.onChange({ target: { checked: true } }));
    expect(button("Share M5's setup with m4 and m1").props.disabled).toBe(false);

    // Uncheck m1 -> back to 1-to-1 M5 -> m4 and apply.
    act(() => checkboxOf("m1").props.onChange({ target: { checked: false } }));
    await act(async () => button("Share M5's setup with m4").props.onClick());

    const plan = state.run.mock.calls[0]![0] as {
      serverWrites: Array<{
        environmentId: string;
        patch: {
          sharedModelSetup?: {
            enabled: boolean;
            target?: { mode: string; environmentIds: string[] };
          };
        };
      }>;
    };
    expect(plan.serverWrites.map((w) => w.environmentId)).toEqual(["M5", "m4"]);
    expect(plan.serverWrites[0]!.patch.sharedModelSetup?.target?.mode).toBe("selected");
    expect(plan.serverWrites[0]!.patch.sharedModelSetup?.target?.environmentIds).toEqual([
      "M5",
      "m4",
    ]);
    // Only M5 and m4 were snapshotted; untouched m1 and m3 were never written or snapshotted.
    expect(
      (state.snapshots as Array<{ environmentId: string }>).map((s) => s.environmentId),
    ).toEqual(["M5", "m4"]);
  });

  it("shows each section's state, rows that cannot run here, and every machine (AC-03, AC-06)", () => {
    const enabled = enableSharing(
      machineSetupValues(withLanes([fable, astra])),
      { environmentId: "M5", label: "M5" },
      new Date("2026-12-08T15:00:00.000Z"),
    );
    const m5 = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, enabled);
    const m4Edited = applyServerSettingsPatch(m5, {
      modelLanes: { complex: [astra], routine: [] },
    });
    const m4 = applyServerSettingsPatch(m4Edited, {
      sharedModelSetup: publishLocalEdits(
        m4Edited,
        { environmentId: "m4", label: "m4" },
        new Date("2026-12-08T15:05:00.000Z"),
      )!,
    });
    const own = applyServerSettingsPatch(m5, keepSectionLocal("review"));
    state.environments = [
      // Codex is signed out on M5.
      machine("M5", m5, [
        claude,
        provider("codex", ["gpt-6-astra"], { auth: { status: "unauthenticated" } }),
        copilot,
      ]),
      machine("m4", m4),
      machine("m1", own),
      machine("mini", null),
    ];
    state.snapshots = [
      {
        environmentId: "m4",
        label: "m4",
        createdAt: "2026-12-08T15:00:00.000Z",
        values: machineSetupValues(withLanes([neon])),
      },
    ];
    render("M5");
    const tracks = renderer!.root.find((node) => node.props["data-section"] === "tracks");
    expect(text(tracks)).toContain("Shared");
    expect(text(tracks)).toContain("Last changed on M5");
    expect(text(tracks)).toContain(
      "Complex: gpt-6-astra (Codex) is skipped on this machine, signed out here. It stays in the shared setup.",
    );
    expect(text(byMachine("m4"))).toContain("Behind");
    expect(text(byMachine("m1"))).toContain("In sync");
    expect(text(byMachine("m1"))).toContain("Own setup for Review");
    expect(text(byMachine("mini"))).toContain("Offline, catches up when back");

    act(() =>
      tracks
        .find((node) => node.type === "button" && text(node) === "Keep for this machine only")
        .props.onClick(),
    );
    const keep = state.run.mock.calls[0]![0] as {
      serverWrites: Array<{ patch: { sharedModelSetup?: { addLocalOnly: string[] } } }>;
    };
    expect(keep.serverWrites[0]!.patch.sharedModelSetup?.addLocalOnly).toEqual(["tracks"]);

    act(() =>
      byMachine("m4")
        .find((node) => node.type === "button")
        .props.onClick(),
    );
    const restore = state.run.mock.calls[1]![0] as {
      serverWrites: Array<{
        environmentId: string;
        patch: { modelLanes?: unknown; sharedModelSetup?: { addLocalOnly: string[] } };
      }>;
    };
    expect(restore.serverWrites[0]!.environmentId).toBe("m4");
    expect(restore.serverWrites[0]!.patch.modelLanes).toEqual({
      complex: [neon],
      routine: [],
      ...SETUP_FLAGS,
    });
    expect(restore.serverWrites[0]!.patch.sharedModelSetup?.addLocalOnly).toEqual([
      "tracks",
      "review",
      "advisor",
      "fallback",
    ]);
  });

  it("lets a user add/remove machines and switch between Selected and All live in SharedSetupStatus (1808 AC-02)", async () => {
    const selective = enableSharing(
      machineSetupValues(withLanes([fable, astra])),
      { environmentId: "M5", label: "M5" },
      new Date("2026-12-08T15:00:00.000Z"),
      { target: ["m4"] },
    );
    const m5 = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, selective);
    const m4 = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, selective);
    const m3 = withLanes([neon]);
    state.environments = [machine("M5", m5), machine("m4", m4), machine("m3", m3)];
    render("M5");

    // Scope-aware heading and Not shared badge for excluded m3 (never "Joining").
    expect(text(renderer!.root)).toContain("Shared model setup: M5 and m4");
    expect(text(byMachine("m3"))).toContain("Not included");
    expect(text(byMachine("m3"))).not.toContain("Joining");
    expect(
      machineShareState(machine("m3", m3), "M5" as EnvironmentId, m5.sharedModelSetup).kind,
    ).toBe("not-included");

    // Check m3 to add it live -> snapshots m3, writes atomic joinSharedSetup to m3 + updateSharedTarget to M5 & m4.
    await act(async () => checkboxOf("m3").props.onChange({ target: { checked: true } }));
    const addPlan = state.run.mock.calls[0]![0] as {
      serverWrites: Array<{
        environmentId: string;
        patch: {
          modelLanes?: unknown;
          sharedModelSetup?: {
            enabled?: boolean;
            clearSections?: boolean;
            target?: { mode: string; environmentIds: string[] };
          };
        };
      }>;
    };
    expect(addPlan.serverWrites.map((w) => w.environmentId)).toEqual(["M5", "m4", "m3"]);
    const m3Write = addPlan.serverWrites.find((w) => w.environmentId === "m3")!;
    expect(m3Write.patch.modelLanes).toEqual({
      complex: [fable, astra],
      routine: [],
      ...SETUP_FLAGS,
    });
    expect(m3Write.patch.sharedModelSetup?.clearSections).toBe(true);
    expect(m3Write.patch.sharedModelSetup?.target?.environmentIds).toEqual(["M5", "m3", "m4"]);
    expect(
      (state.snapshots as Array<{ environmentId: string }>).map((s) => s.environmentId),
    ).toEqual(["m3"]);

    // Uncheck m4 on a 2-machine group -> cleanly disables sharing on both without overwriting local modelLanes.
    state.run.mockClear();
    await act(async () => checkboxOf("m4").props.onChange({ target: { checked: false } }));
    const disablePlan = state.run.mock.calls[0]![0] as {
      serverWrites: Array<{
        environmentId: string;
        patch: {
          modelLanes?: unknown;
          sharedModelSetup?: {
            enabled?: boolean;
            clearSections?: boolean;
            addLocalOnly?: string[];
          };
        };
      }>;
    };
    expect(disablePlan.serverWrites.map((w) => w.environmentId)).toEqual(["M5", "m4"]);
    for (const write of disablePlan.serverWrites) {
      expect(write.patch.modelLanes).toBeUndefined();
      expect(write.patch.sharedModelSetup?.enabled).toBe(false);
      expect(write.patch.sharedModelSetup?.clearSections).toBe(true);
      expect(write.patch.sharedModelSetup?.addLocalOnly).toEqual([
        "tracks",
        "review",
        "advisor",
        "fallback",
      ]);
    }

    // Switching from Selected to All writes joinSharedSetup to excluded m3 and mode: "all" to M5/m4.
    state.run.mockClear();
    await act(async () => button("All machines").props.onClick());
    const allPlan = state.run.mock.calls[0]![0] as {
      serverWrites: Array<{
        environmentId: string;
        patch: { sharedModelSetup?: { target?: { mode: string } } };
      }>;
    };
    expect(allPlan.serverWrites.map((w) => w.environmentId)).toEqual(["M5", "m4", "m3"]);
    expect(allPlan.serverWrites[0]!.patch.sharedModelSetup?.target?.mode).toBe("all");
  });

  it("shows excluded-machine view with Join shared setup and Share instead (1808 AC-06)", async () => {
    const selective = enableSharing(
      machineSetupValues(withLanes([fable, astra])),
      { environmentId: "M5", label: "M5" },
      new Date("2026-12-08T15:00:00.000Z"),
      { target: ["m4"] },
    );
    const m5 = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, selective);
    const m4 = applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, selective);
    const m3 = withLanes([neon]);
    state.environments = [machine("M5", m5), machine("m4", m4), machine("m3", m3)];
    render("m3");

    expect(text(renderer!.root)).toContain("This machine keeps its own model setup");
    expect(text(renderer!.root)).toContain("M5 and m4 share one model setup. m3 is not included.");

    // Clicking Join shared setup writes atomic joinSharedSetup to m3 + updateSharedTarget to M5 & m4.
    await act(async () => button("Join shared setup").props.onClick());
    const joinPlan = state.run.mock.calls[0]![0] as {
      serverWrites: Array<{
        environmentId: string;
        patch: {
          modelLanes?: unknown;
          sharedModelSetup?: { target?: { environmentIds: string[] }; clearSections?: boolean };
        };
      }>;
    };
    expect(joinPlan.serverWrites.map((w) => w.environmentId)).toEqual(["m3", "M5", "m4"]);
    expect(joinPlan.serverWrites[0]!.patch.modelLanes).toEqual({
      complex: [fable, astra],
      routine: [],
      ...SETUP_FLAGS,
    });
    expect(joinPlan.serverWrites[0]!.patch.sharedModelSetup?.clearSections).toBe(true);
    expect(joinPlan.serverWrites[0]!.patch.sharedModelSetup?.target?.environmentIds).toEqual([
      "M5",
      "m3",
      "m4",
    ]);

    // Clicking "Share m3's setup instead" opens ShareSetupChoice and excludes prior members not picked.
    state.run.mockClear();
    act(() => button("Share m3's setup instead").props.onClick());
    act(() => button("Choose machines").props.onClick());
    act(() => checkboxOf("m4").props.onChange({ target: { checked: true } }));
    await act(async () => button("Share m3's setup with m4").props.onClick());
    const replacePlan = state.run.mock.calls[0]![0] as {
      serverWrites: Array<{
        environmentId: string;
        patch: { sharedModelSetup?: { enabled?: boolean; target?: { environmentIds: string[] } } };
      }>;
    };
    expect(replacePlan.serverWrites.map((w) => w.environmentId)).toEqual(["m4", "m3", "M5"]);
    const m5Exclude = replacePlan.serverWrites.find((w) => w.environmentId === "M5")!;
    expect(m5Exclude.patch.sharedModelSetup?.enabled).toBe(false);
  });

  it("names a machine as joining when another machine already shares", () => {
    const enabled = applyServerSettingsPatch(
      DEFAULT_SERVER_SETTINGS,
      enableSharing(
        machineSetupValues(withLanes([fable])),
        { environmentId: "m4", label: "m4" },
        new Date(),
      ),
    );
    state.environments = [machine("M5", withLanes([neon])), machine("m4", enabled)];
    render("M5");
    expect(text(renderer!.root.find((node) => node.props.role === "status"))).toContain(
      "M5 takes it within a minute",
    );
    expect(
      machineShareState(machine("m4", enabled), "M5" as EnvironmentId, enabled.sharedModelSetup)
        .kind,
    ).toBe("in-sync");
  });

  it("sends atomic joinSharedSetup (not updateSharedTarget) to unsynced enabled:false members in changeTarget and joinExisting (1808)", async () => {
    const enabledAll = applyServerSettingsPatch(
      withLanes([fable, astra]),
      enableSharing(
        machineSetupValues(withLanes([fable, astra])),
        { environmentId: "M5", label: "M5" },
        new Date("2026-12-08T15:00:00.000Z"),
        { target: "all" },
      ),
    );
    // m4 is connected and included under mode "all", yet still has enabled: false locally.
    state.environments = [
      machine("M5", enabledAll),
      machine("m4", withLanes([neon])),
      machine("m3", enabledAll),
    ];
    state.writable = new Set(["M5", "m4", "m3"]);
    render("M5");

    // Active scope button ("All machines") stays enabled (not greyed out), only aria-pressed=true.
    expect(button("All machines").props.disabled).toBe(false);
    expect(button("All machines").props["aria-pressed"]).toBe(true);

    // Switching All -> Selected must send joinSharedSetup to unsynced m4 and updateSharedTarget to enabled M5/m3.
    await act(async () => button("Selected machines").props.onClick());
    const writes = (
      state.run.mock.calls[0]![0] as {
        serverWrites: Array<{
          environmentId: string;
          patch: {
            modelLanes?: unknown;
            sharedModelSetup?: { enabled?: boolean; clearSections?: boolean };
          };
        }>;
      }
    ).serverWrites;
    const m4Write = writes.find((w) => w.environmentId === "m4")!;
    expect(m4Write.patch.modelLanes).toEqual({
      complex: [fable, astra],
      routine: [],
      ...SETUP_FLAGS,
    });
    expect(m4Write.patch.sharedModelSetup?.enabled).toBe(true);
    expect(m4Write.patch.sharedModelSetup?.clearSections).toBe(true);
    const m3Write = writes.find((w) => w.environmentId === "m3")!;
    expect(m3Write.patch.sharedModelSetup?.enabled).toBeUndefined();

    // joinExisting also sends joinSharedSetup (not updateSharedTarget) to an unsynced enabled:false member.
    act(() => renderer?.unmount());
    state.run.mockClear();
    const enabledPair = applyServerSettingsPatch(
      withLanes([fable, astra]),
      enableSharing(
        machineSetupValues(withLanes([fable, astra])),
        { environmentId: "M5", label: "M5" },
        new Date("2026-12-08T15:00:00.000Z"),
        { target: ["m4"] },
      ),
    );
    state.environments = [
      machine("m3", withLanes([astra])),
      machine("M5", enabledPair),
      machine("m4", withLanes([neon])),
    ];
    state.writable = new Set(["m3", "M5", "m4"]);
    render("m3");
    await act(async () => button("Join shared setup").props.onClick());
    const joinWrites = (
      state.run.mock.calls[0]![0] as {
        serverWrites: Array<{
          environmentId: string;
          patch: {
            modelLanes?: unknown;
            sharedModelSetup?: { enabled?: boolean; clearSections?: boolean };
          };
        }>;
      }
    ).serverWrites;
    const m4JoinWrite = joinWrites.find((w) => w.environmentId === "m4")!;
    expect(m4JoinWrite.patch.modelLanes).toEqual({
      complex: [fable, astra],
      routine: [],
      ...SETUP_FLAGS,
    });
    expect(m4JoinWrite.patch.sharedModelSetup?.enabled).toBe(true);
    expect(m4JoinWrite.patch.sharedModelSetup?.clearSections).toBe(true);
    const m5JoinWrite = joinWrites.find((w) => w.environmentId === "M5")!;
    expect(m5JoinWrite.patch.sharedModelSetup?.enabled).toBeUndefined();
  });

  it("reconciles fleet-wide winning target against stale/legacy peers and floors re-enable past future-skewed disable stamp (1808)", async () => {
    const futureDisable = makeSharedTarget(
      ["M5"],
      { environmentId: "M5", label: "M5" },
      { toISOString: () => "2099-01-01T00:00:00.000Z" },
    );
    const m5Disabled = applyServerSettingsPatch(
      withLanes([fable]),
      updateSharedTarget(futureDisable),
    );
    // Stale legacy peer m4 still has enabled: true, target: undefined.
    const legacyM4 = applyServerSettingsPatch(withLanes([neon]), {
      ...enableSharing(
        machineSetupValues(withLanes([neon])),
        { environmentId: "m4", label: "m4" },
        new Date("2026-12-08T15:00:00.000Z"),
      ),
      sharedModelSetup: {
        enabled: true,
        enabledAt: "2026-12-08T15:00:00.000Z",
        sections: {},
        localOnly: [],
      },
    });
    state.environments = [machine("M5", m5Disabled), machine("m4", legacyM4)];
    state.writable = new Set(["M5", "m4"]);
    render("M5");

    // Newer inactive target on M5 wins over stale legacy m4 -> shows ShareSetupChoice, not "M5 takes it within a minute".
    expect(button("Share M5's setup with all machines")).toBeDefined();

    // Re-enabling floors target.stamp past M5's 2099 disable stamp so the write applies cleanly.
    await act(async () => button("Share M5's setup with all machines").props.onClick());
    const reenableWrite = (
      state.run.mock.calls[0]![0] as {
        serverWrites: Array<{
          environmentId: string;
          patch: { sharedModelSetup?: { target?: { stamp: { updatedAt: string } } } };
        }>;
      }
    ).serverWrites[0]!;
    expect(
      Date.parse(reenableWrite.patch.sharedModelSetup!.target!.stamp.updatedAt),
    ).toBeGreaterThan(Date.parse("2099-01-01T00:00:00.000Z"));

    // Excluded m3 with explicit target [M5, m4] alongside legacy m4 (target: undefined) still sees excluded card.
    act(() => renderer?.unmount());
    const m3ExcludedTarget = makeSharedTarget(
      ["M5", "m4"],
      { environmentId: "M5", label: "M5" },
      { toISOString: () => "2026-12-08T15:05:00.000Z" },
    );
    const m3Excluded = applyServerSettingsPatch(withLanes([astra]), {
      sharedModelSetup: { enabled: false, target: m3ExcludedTarget, clearSections: true },
    });
    state.environments = [machine("m3", m3Excluded), machine("m4", legacyM4)];
    state.writable = new Set(["m3"]);
    render("m3");
    expect(text(renderer!.root)).toContain("This machine keeps its own model setup");
    expect(button("Join shared setup")).toBeDefined();
  });

  it("disables Apply when no connected writable machine is in the chosen setup or recipients (1808)", () => {
    state.environments = [
      machine("M5", withLanes([fable])),
      machine("m4", withLanes([neon])),
      machine("m3", null),
    ];
    // M5 is writable, m4 is read-only, m3 is offline.
    state.writable = new Set(["M5"]);
    render("M5");

    // Pick Start from m4 (read-only) and Choose machines -> check only m3 (offline): zero writable members.
    act(() => state.pick!("m4"));
    act(() => button("Choose machines").props.onClick());
    act(() => checkboxOf("m3").props.onChange({ target: { checked: true } }));
    expect(button("Share m4's setup with m3").props.disabled).toBe(true);

    // Checking M5 (writable) enables Apply.
    act(() => checkboxOf("M5").props.onChange({ target: { checked: true } }));
    expect(button("Share m4's setup with M5 and m3").props.disabled).toBe(false);
  });
});

describe("machineSetupDiff", () => {
  it("lists added, removed, moved and updated rows, the Sources order and changed fields", () => {
    const before = machineSetupValues(
      applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
        modelLanes: { complex: [fable, astra], routine: [neon] },
        defaultModelProviders: [
          ProviderInstanceId.make("codex"),
          ProviderInstanceId.make("copilot"),
        ],
      }),
    );
    const after = machineSetupValues(
      applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
        modelLanes: {
          complex: [astra, { ...fable, options: [{ id: "reasoningEffort", value: "high" }] }],
          routine: [],
        },
        defaultModelProviders: [
          ProviderInstanceId.make("copilot"),
          ProviderInstanceId.make("codex"),
        ],
        adversarialReview: { tier: "frontier" },
      }),
    );
    const { lists, fields } = diffSetupValues(
      before,
      after,
      ["tracks", "review"],
      [claude, codex, copilot],
    );
    expect(lists).toEqual([
      {
        list: "daily",
        added: [],
        removed: ["gemini-4-neon (GitHub Copilot)"],
        moved: [],
        updated: [],
        blocked: [],
      },
      {
        list: "complex",
        added: [],
        removed: [],
        moved: ["gpt-6-astra (Codex)", "claude-fable-5-2 (Claude)"],
        updated: ["claude-fable-5-2 (Claude)"],
        blocked: [],
      },
      {
        list: "sources",
        added: [],
        removed: [],
        moved: ["GitHub Copilot", "Codex"],
        updated: [],
        blocked: [],
      },
    ]);
    expect(fields).toEqual([{ field: "review.tier", from: "regular", to: "frontier" }]);
  });

  it("names why a shared row cannot run on a machine", () => {
    const values = machineSetupValues(withLanes([fable, astra, sel("missing", "x")]));
    expect(
      unrunnableRows("tracks", values, [
        claude,
        provider("codex", ["gpt-6-astra"], { installed: false }),
      ]),
    ).toEqual([
      { list: "complex", row: "gpt-6-astra (Codex)", problem: "not-installed" },
      { list: "complex", row: "x (missing)", problem: "no-source" },
    ]);
  });
});

describe("readable machine differences (1732)", () => {
  const named = (id: string, label: string, models: Array<[string, string]>): ServerProvider => ({
    ...provider(id, []),
    displayName: label,
    models: models.map(([slug, name]) => ({ slug, name, isCustom: false, capabilities: null })),
  });
  const enterprise = named("acp_2", "Copilot Enterprise (abycrash)", [
    ["gemini-4-neon", "Gemini 4 Neon"],
  ]);
  const codexNamed = named("codex", "Codex", [["gpt-6.2-sol", "GPT-6.2 Sol"]]);
  const never = (models: Array<{ model: string; instanceId?: string }>) =>
    machineSetupValues(
      applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, {
        providerLimitExcludedModels: models.map((entry) =>
          entry.instanceId === undefined
            ? { model: entry.model }
            : { model: entry.model, instanceId: ProviderInstanceId.make(entry.instanceId) },
        ),
      }),
    );

  it("names a row from another machine's catalog when this one knows neither source nor model (AC-03)", () => {
    const row = sel("acp_2", "gemini-4-neon");
    expect(rowName(row, [claude])).toBe("gemini-4-neon (acp_2)");
    expect(rowName(row, [claude], [[enterprise]])).toBe(
      "Gemini 4 Neon (Copilot Enterprise (abycrash))",
    );
    // The source is here but does not list the model: its name comes from elsewhere.
    expect(rowName(sel("codex", "gpt-6.2-sol"), [codex], [[codexNamed]])).toBe(
      "GPT-6.2 Sol (Codex)",
    );
    // The receiving machine's own label for a source wins.
    expect(rowName(astra, [codex], [[named("codex", "Codex (work)", [])]])).toBe(
      "gpt-6-astra (Codex)",
    );
  });

  it("names a sourceless exclusion from any catalog and never reports a reorder (AC-03, AC-04)", () => {
    const before = never([{ model: "gpt-6.2-sol" }, { model: "gpt-5-mini" }]);
    const after = never([{ model: "gpt-5-mini" }, { model: "gpt-6.2-sol" }]);
    expect(diffSetupValues(before, after, ["fallback"], [claude]).lists).toEqual([]);
    const { lists } = diffSetupValues(never([]), before, ["fallback"], [claude], [[codexNamed]]);
    expect(lists[0]!.added).toEqual(["GPT-6.2 Sol", "gpt-5-mini"]);
  });

  it("says which added rows cannot run on the receiving machine, and why (AC-05)", () => {
    const { lists } = diffSetupValues(
      machineSetupValues(withLanes([fable])),
      machineSetupValues(withLanes([fable, astra, sel("acp_2", "gemini-4-neon")])),
      ["tracks"],
      [claude, provider("codex", ["gpt-6-astra"], { auth: { status: "unauthenticated" } })],
      [[enterprise]],
    );
    expect(lists[0]!.blocked).toEqual([
      { index: 0, row: "gpt-6-astra (Codex)", problem: "signed-out" },
      { index: 1, row: "Gemini 4 Neon (Copilot Enterprise (abycrash))", problem: "no-source" },
    ]);
    // The receiving machine has that account under another id: say so.
    const renamed = diffSetupValues(
      machineSetupValues(withLanes([fable])),
      machineSetupValues(withLanes([fable, sel("acp_2", "gemini-4-neon")])),
      ["tracks"],
      [claude, { ...enterprise, instanceId: ProviderInstanceId.make("copilotEnterprise") }],
      [[enterprise]],
    );
    expect(renamed.lists[0]!.blocked).toEqual([
      {
        index: 0,
        row: "Gemini 4 Neon (Copilot Enterprise (abycrash))",
        problem: "no-source",
        otherId: true,
      },
    ]);
    // The source is on the machine but switched off: that is not another id.
    const off = diffSetupValues(
      machineSetupValues(withLanes([fable])),
      machineSetupValues(withLanes([fable, sel("acp_2", "gemini-4-neon")])),
      ["tracks"],
      [
        claude,
        { ...enterprise, enabled: false },
        { ...enterprise, instanceId: ProviderInstanceId.make("copilotEnterprise") },
      ],
    );
    expect(off.lists[0]!.blocked).toEqual([
      { index: 0, row: "Gemini 4 Neon (Copilot Enterprise (abycrash))", problem: "no-source" },
    ]);

    state.environments = [
      machine("M5", withLanes([fable, astra, sel("acp_2", "gemini-4-neon")]), [
        claude,
        codex,
        enterprise,
      ]),
      machine("m4", withLanes([fable]), [claude, codex]),
    ];
    render("M5");
    expect(text(byMachine("m4"))).toContain("Added rows that cannot run on m4: 1");
    act(() => button("Show changes").props.onClick());
    expect(text(byMachine("m4"))).toContain(
      "Gemini 4 Neon (Copilot Enterprise (abycrash))Skipped on m4: its source is not set up",
    );
  });

  it("does not borrow another source's name for a generic id such as default", () => {
    const grok = named("grok", "Grok Build", []);
    const other = named("claudeAgent", "Claude", [["default", "Claude Default (Sonnet 5.5)"]]);
    expect(rowName(sel("grok", "default"), [grok], [[other]])).toBe("default (Grok Build)");
    const { lists } = diffSetupValues(
      never([]),
      never([{ model: "default" }]),
      ["fallback"],
      [grok],
      [[other]],
    );
    expect(lists[0]!.added).toEqual(["default"]);
  });

  it("keeps an advisor model's name out of the chip (AC-01)", () => {
    const withAdvisor = (model: ModelSelection) =>
      applyServerSettingsPatch(withLanes([fable]), { advisor: { enabled: true, model } });
    state.environments = [machine("M5", withAdvisor(fable)), machine("m4", withAdvisor(astra))];
    render("M5");
    expect(text(byMachine("m4"))).not.toContain("cannot run on m4");

    // An advisor model m4 cannot run is counted and explained like an added row.
    act(() => renderer?.unmount());
    state.environments = [
      machine("M5", withAdvisor(fable)),
      machine("m4", withAdvisor(astra), [codex, copilot]),
    ];
    render("M5");
    expect(text(byMachine("m4"))).toContain("Added rows that cannot run on m4: 1");
    act(() => button("Show changes").props.onClick());
    expect(
      text(byMachine("m4").find((node) => node.props["data-field"] === "advisor.model")),
    ).toContain("Skipped on m4: its source is not set up");
  });

  it("marks the other machine nearest this one's setup, whichever is selected (AC-06)", () => {
    const environments = [
      machine("M5", withLanes([fable, astra])),
      machine("m4", withLanes([fable])),
      machine("m1", withLanes([neon])),
      machine("mini", null),
    ];
    expect(closestMachine(environments, "M5" as EnvironmentId)).toBe("m4");
    // A machine that is already the same, a tie, or one differing machine: no badge.
    expect(
      closestMachine(
        [...environments, machine("m2", withLanes([fable, astra]))],
        "M5" as EnvironmentId,
      ),
    ).toBeNull();
    expect(
      closestMachine(
        [environments[0]!, environments[1]!, machine("m1", withLanes([astra]))],
        "M5" as EnvironmentId,
      ),
    ).toBeNull();
    expect(closestMachine(environments.slice(0, 2), "M5" as EnvironmentId)).toBeNull();
    state.environments = environments;
    render("M5");
    expect(text(byMachine("m4"))).toContain("Closest to this machine");
    expect(text(byMachine("m1"))).not.toContain("Closest to this machine");
  });
});
