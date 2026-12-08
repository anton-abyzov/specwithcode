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
  publishLocalEdits,
} from "@specweave-studio/shared/sharedModelSetup";
import { act, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  environments: [] as unknown[],
  writable: new Set<string>(),
  snapshots: [] as unknown[],
  run: vi.fn(async (_plan: unknown, _feedback?: unknown) => ({
    savedEnvironmentIds: new Set<string>(),
    failedLabels: [],
  })),
  Pass: ({ children }: { children?: unknown }) => children as never,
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
vi.mock("../ui/radio-group", () => ({ RadioGroup: state.Pass, Radio: () => null }));
vi.mock("../ui/badge", () => ({
  Badge: ({ children }: { children?: ReactNode }) => <span data-badge>{children}</span>,
}));
vi.mock("../ui/button", () => ({
  Button: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => (
    <button onClick={onClick}>{children}</button>
  ),
}));

import { machineShareState, SharedModelSetupCard } from "./SharedModelSetupCard";
import { diffSetupValues, unrunnableRows } from "./machineSetupDiff";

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

beforeEach(() => {
  state.environments = [];
  state.writable = new Set(["M5", "m4", "m1"]);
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
    expect(text(byMachine("m4"))).toContain(
      "Complex: adds gpt-6-astra (Codex); removes gemini-4-neon (GitHub Copilot)",
    );
    expect(text(byMachine("m1"))).toContain("Takes the shared setup from a paired machine");
    expect(state.run).not.toHaveBeenCalled();

    await act(async () => button("Share M5's setup with every machine").props.onClick());
    expect(state.run).toHaveBeenCalledTimes(1);
    const plan = state.run.mock.calls[0]![0] as {
      serverWrites: Array<{
        environmentId: string;
        patch: { modelLanes?: unknown; sharedModelSetup?: { enabled: boolean } };
      }>;
    };
    // Each connected machine is written through its own settings write; the offline one is not.
    expect(plan.serverWrites.map((w) => w.environmentId)).toEqual(["M5", "m4"]);
    expect(plan.serverWrites[1]!.patch.modelLanes).toEqual({
      complex: [fable, astra],
      routine: [],
    });
    expect(plan.serverWrites[1]!.patch.sharedModelSetup?.enabled).toBe(true);
    // Each machine's previous setup is kept on this device.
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
    expect(restore.serverWrites[0]!.patch.modelLanes).toEqual({ complex: [neon], routine: [] });
    expect(restore.serverWrites[0]!.patch.sharedModelSetup?.addLocalOnly).toEqual([
      "tracks",
      "review",
      "advisor",
      "fallback",
    ]);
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
      },
      {
        list: "complex",
        added: [],
        removed: [],
        moved: ["gpt-6-astra (Codex)", "claude-fable-5-2 (Claude)"],
        updated: ["claude-fable-5-2 (Claude)"],
      },
      { list: "sources", added: [], removed: [], moved: ["GitHub Copilot", "Codex"], updated: [] },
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

describe("SharedModelSetupCard phrases", () => {
  it("translates every phrase the card shows in every language (AC-07)", async () => {
    const NodeFS = await import("node:fs");
    const NodeURL = await import("node:url");
    const source = NodeFS.readFileSync(
      NodeURL.fileURLToPath(new URL("./SharedModelSetupCard.tsx", import.meta.url)),
      "utf8",
    );
    const phrases = new Set<string>(
      [...source.matchAll(/\btx\(\s*("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]!) as string),
    );
    for (const block of ["SECTION_LABELS", "LIST_LABELS", "FIELD_LABELS", "PROBLEMS"]) {
      const start = source.indexOf(`${block}:`);
      const body = source.slice(start, source.indexOf("};", start));
      for (const m of body.matchAll(/:\s*("(?:[^"\\]|\\.)*"),/g))
        phrases.add(JSON.parse(m[1]!) as string);
    }
    expect(phrases.size).toBeGreaterThan(50);
    const catalogs = await Promise.all(
      ["de", "es", "fr", "ja", "ko", "pt", "ru", "zh"].map(
        async (lang) =>
          (await import(`../../i18n/phrases/${lang}.ts`)) as Record<string, Record<string, string>>,
      ),
    );
    for (const module of catalogs) {
      const catalog = Object.values(module)[0]!;
      expect([...phrases].filter((phrase) => !Object.hasOwn(catalog, phrase))).toEqual([]);
    }
  });
});
