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
vi.mock("../ui/badge", () => ({
  Badge: ({ children }: { children?: ReactNode }) => <span data-badge>{children}</span>,
}));
vi.mock("../ui/button", () => ({
  Button: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => (
    <button onClick={onClick}>{children}</button>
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

  it("keeps a long group behind Show all, and Never continue on closed (AC-02)", () => {
    const many = Array.from({ length: 8 }, (_, index) => sel("claudeAgent", `model-${index}`));
    const wide = applyServerSettingsPatch(withLanes(many), {
      providerLimitExcludedModels: [{ model: "gpt-5-mini" }, { model: "gpt-5.1" }],
    });
    state.environments = [machine("M5", wide), machine("m4", withLanes([]))];
    render("M5");
    act(() => button("Show changes").props.onClick());
    const list = (key: string) => byMachine("m4").find((node) => node.props["data-list"] === key);
    expect(text(list("complex"))).toContain("model-5 (Claude)");
    expect(text(list("complex"))).not.toContain("model-6 (Claude)");
    expect(text(list("excluded"))).toBe("Never continue onAdds · 2Show models");
    act(() => button("Show all 8").props.onClick());
    expect(text(list("complex"))).toContain("model-7 (Claude)");
    act(() => button("Show models").props.onClick());
    expect(text(list("excluded"))).toContain("gpt-5.1");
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

  it("labels a skipped row by its place, not its name, when two rows share a name", () => {
    const twin = named("acp_3", "Copilot Enterprise (abycrash)", [
      ["gemini-4-neon", "Gemini 4 Neon"],
    ]);
    state.environments = [
      machine(
        "M5",
        withLanes([fable, sel("acp_3", "gemini-4-neon"), sel("acp_2", "gemini-4-neon")]),
        [claude, enterprise, twin],
      ),
      // m4 has the first of the two sources only.
      machine("m4", withLanes([fable]), [claude, twin]),
    ];
    render("M5");
    act(() => button("Show changes").props.onClick());
    const added = byMachine("m4").find((node) => node.props["data-group"] === "added");
    expect(text(added)).toBe(
      "Adds · 2+Gemini 4 Neon (Copilot Enterprise (abycrash))" +
        "+Gemini 4 Neon (Copilot Enterprise (abycrash))Skipped on m4: this source has another id there",
    );
  });

  it("offers Show changes only when there are rows to show, and closes it on another choice", () => {
    const advisorOff = applyServerSettingsPatch(withLanes([fable]), {
      advisor: { enabled: false },
    });
    const advisorOn = applyServerSettingsPatch(withLanes([fable]), { advisor: { enabled: true } });
    state.environments = [
      machine("M5", advisorOn),
      machine("m4", advisorOff),
      machine("m1", withLanes([neon])),
    ];
    render("M5");
    // m4 differs in a switch only: the chip says it all.
    expect(text(byMachine("m4"))).toContain("AdvisorOff → On");
    expect(byMachine("m4").findAll((node) => node.type === "button")).toEqual([]);
    act(() => button("Show changes").props.onClick());
    expect(text(byMachine("m1"))).toContain("gemini-4-neon (GitHub Copilot)");
    act(() => state.pick!("m4"));
    expect(text(byMachine("m1"))).not.toContain("gemini-4-neon");
    expect(text(byMachine("m1"))).toContain("What m4's setup changes on m1:");
  });

  it("keeps an advisor model's name out of the chip (AC-01)", () => {
    const withAdvisor = (model: ModelSelection) =>
      applyServerSettingsPatch(withLanes([fable]), { advisor: { enabled: true, model } });
    state.environments = [machine("M5", withAdvisor(fable)), machine("m4", withAdvisor(astra))];
    render("M5");
    const chip = byMachine("m4").find((node) => node.props["data-chip"] === "advisor.model");
    expect(text(chip)).toBe("Advisor modelchanged");
    act(() => button("Show changes").props.onClick());
    expect(text(byMachine("m4").find((node) => node.props["data-field"] === "advisor.model"))).toBe(
      "Advisor modelgpt-6-astra (Codex) → claude-fable-5-2 (Claude)",
    );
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

describe("SharedModelSetupCard phrases", () => {
  it("translates every phrase the card shows in every language (AC-07)", async () => {
    const NodeFS = await import("node:fs");
    const NodeURL = await import("node:url");
    const source = ["SharedModelSetupCard.tsx", "ShareSetupChoice.tsx", "sharedSetupLabels.ts"]
      .map((file) =>
        NodeFS.readFileSync(NodeURL.fileURLToPath(new URL(`./${file}`, import.meta.url)), "utf8"),
      )
      .join("\n");
    const phrases = new Set<string>(
      [...source.matchAll(/\btx\(\s*("(?:[^"\\]|\\.)*")/g)].map((m) => JSON.parse(m[1]!) as string),
    );
    for (const block of [
      "SECTION_LABELS",
      "LIST_LABELS",
      "FIELD_LABELS",
      "PROBLEMS",
      "PROBLEMS_THERE",
    ]) {
      const start = source.indexOf(`${block}:`);
      const body = source.slice(start, source.indexOf("};", start));
      for (const m of body.matchAll(/:\s*("(?:[^"\\]|\\.)*"),/g))
        phrases.add(JSON.parse(m[1]!) as string);
    }
    expect(phrases.size).toBeGreaterThan(65);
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
