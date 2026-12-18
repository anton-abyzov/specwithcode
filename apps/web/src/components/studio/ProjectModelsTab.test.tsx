// @vitest-environment jsdom
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  type ProjectSettingsOverrides,
  type ServerSettings,
} from "@specweave-studio/contracts";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  machines: [] as unknown[],
  run: vi.fn(async (_plan: unknown, _feedback?: unknown) => ({
    savedEnvironmentIds: new Set(),
    failedLabels: [],
  })),
  confirm: vi.fn(async (_message: string, _options?: unknown) => true),
  inPart: [] as (string | null)[],
}));

const opus = { instanceId: "claudeAgent", model: "claude-opus-5-5" } as never;
const sonnet = { instanceId: "claudeAgent", model: "claude-sonnet-5-5" } as never;

function machine(
  id: string,
  options: {
    global?: Partial<ServerSettings>;
    own?: ProjectSettingsOverrides;
    connected?: boolean;
    overrideCap?: boolean;
    trackOverrides?: boolean;
  } = {},
) {
  const projectId = ProjectId.make(`project-${id}`);
  return {
    environmentId: EnvironmentId.make(id),
    label: id,
    projectId,
    connection: { phase: options.connected === false ? "offline" : "connected" },
    serverConfig: {
      providers: [],
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        threadModelMode: "tracks",
        ...options.global,
        projectSettingsOverrides: options.own ? { [projectId]: options.own } : {},
      } as ServerSettings,
      environment: {
        capabilities: {
          projectSettingsOverrides: options.overrideCap !== false,
          projectSettingsOverrideChanges: options.overrideCap !== false,
          projectTrackOverrides: options.trackOverrides !== false,
          advisor: true,
        },
      },
    },
  };
}
type Machine = ReturnType<typeof machine>;

vi.mock("../settings/SettingsScopeContext", () => ({
  useSettingsScope: () => {
    const machines = state.machines as Machine[];
    const connected = machines.filter((entry) => entry.connection.phase === "connected");
    const targets = connected.map((entry) => {
      const resolved = resolveProjectSettings(entry.serverConfig.settings, entry.projectId);
      return {
        environmentId: entry.environmentId,
        label: entry.label,
        projectId: entry.projectId,
        settings: resolved.settings,
        sources: resolved.sources,
        overrides: resolved.overrides,
      };
    });
    return {
      scope: {
        kind: "project",
        members: machines.map((entry) => ({
          id: entry.projectId,
          environmentId: entry.environmentId,
          environmentLabel: entry.label,
        })),
        environmentIds: machines.map((entry) => entry.environmentId),
      },
      environments: machines,
      connectedEnvironments: connected,
      targets,
      target: targets[0] ?? null,
    };
  },
}));
vi.mock("../settings/useScopedSettings", () => ({
  useRunScopedPlan: () => state.run,
  useScopedSettingsWriteAllowed: () => true,
  projectPartNotice: (unreachable: readonly string[]) =>
    unreachable.length > 0 ? { description: `Not changed on ${unreachable.join(", ")}` } : {},
}));
vi.mock("../../confirmDialog", () => ({ requestConfirmDialog: state.confirm }));
vi.mock("../../i18n", () => ({
  useLocale: () => "en",
  useTx: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? "")),
}));
vi.mock("../settings/projectPartMode", () => ({
  ProjectPartMode: (props: { label: string; children: ReactNode }) => (
    <div data-part-mode={props.label}>{props.children}</div>
  ),
}));
vi.mock("../settings/ModelTracksSettings", () => ({
  ModelTracksSettings: (props: { tracks: readonly string[] }) => (
    <p data-track-editor={props.tracks.join(",")} />
  ),
}));
vi.mock("../settings/AdversarialReviewSettings", () => ({
  AdversarialReviewSettings: () => <p data-depth-editor="" />,
}));
vi.mock("../settings/AdvisorSettings", () => ({
  AdvisorSettings: () => <p data-advisor-editor="" />,
  advisorSettingsAvailable: () => true,
}));
vi.mock("../settings/ProviderLimitSettings", () => ({
  ProviderLimitSettings: (props: { part?: string }) => (
    <p data-limit-editor={props.part ?? "all"} />
  ),
}));
vi.mock("../settings/FoldedSettingsSection", () => ({
  FoldedSettingsSection: (props: { children: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../settings/SettingsGroup", () => ({
  SettingsGroup: (props: { children: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../settings/ThreadModelModeSetting", () => ({
  ThreadModelModeSetting: (props: { personal?: boolean }) => (
    <p data-thread-model-mode-personal={String(Boolean(props.personal))}>
      {props.personal ? "New topics use" : "New threads use"}
    </p>
  ),
}));
vi.mock("../ui/switch", () => ({
  Switch: (props: {
    checked: boolean;
    disabled?: boolean;
    onCheckedChange: (value: boolean) => void;
    "aria-label": string;
  }) => (
    <button
      role="switch"
      aria-label={props["aria-label"]}
      aria-checked={props.checked}
      disabled={props.disabled}
      onClick={() => props.onCheckedChange(!props.checked)}
    />
  ),
}));
vi.mock("../ui/toggle-group", () => ({
  ToggleGroup: (props: {
    value: readonly string[];
    onValueChange: (value: string[]) => void;
    children: ReactNode;
  }) => (
    <div data-auto-review={props.value[0]}>
      {["follow", "on", "off"].map((value) => (
        <button
          key={value}
          data-auto={value}
          onClick={() => props.onValueChange(props.value[0] === value ? [] : [value])}
        />
      ))}
      {props.children}
    </div>
  ),
  Toggle: (props: { children: ReactNode }) => <span>{props.children}</span>,
}));

import { ProjectModelsTab } from "./ProjectModelsTab";

let container: HTMLDivElement;
let root: Root;
const openGlobal = vi.fn();

async function render(machines: readonly Machine[], personal = false) {
  state.machines = [...machines];
  await act(async () =>
    root.render(
      <ProjectModelsTab
        personal={personal}
        disabled={false}
        coordinator={<p>Coordinator model</p>}
        worker={<p>Recommended model for threads</p>}
        onOpenGlobal={openGlobal}
      />,
    ),
  );
}
const part = (id: string) =>
  container.querySelector<HTMLElement>(`[data-project-model-part="${id}"]`)!;
const button = (scope: ParentNode, text: string) =>
  [...scope.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === text);
const click = async (element: Element | undefined | null) => {
  expect(element).toBeTruthy();
  await act(async () => (element as HTMLElement).click());
};
const customize = () =>
  container.querySelector<HTMLButtonElement>('[aria-label="Customize for this project"]')!;
/** The override change the last run wrote, per machine. */
const lastWrites = () => {
  const plan = state.run.mock.calls.at(-1)![0] as unknown as {
    serverWrites: { environmentId: string; patch: { projectSettingsOverrideChanges: object } }[];
  };
  return Object.fromEntries(
    plan.serverWrites.map((write) => [
      write.environmentId,
      Object.values(write.patch.projectSettingsOverrideChanges)[0],
    ]),
  );
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  state.run.mockClear();
  state.confirm.mockClear();
  state.confirm.mockResolvedValue(true);
  openGlobal.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("Project settings > Models", () => {
  it("opens one part as a draft on Customize and saves nothing until it changes", async () => {
    await render([machine("M5")]);
    await click(customize());
    expect(customize().getAttribute("aria-checked")).toBe("true");
    await click(button(part("complex"), "Customize"));
    expect(
      part("complex").querySelector("[data-track-editor]")?.getAttribute("data-track-editor"),
    ).toBe("complex");
    expect(part("complex").textContent).toContain("Still following global");
    expect(part("daily").querySelector("[data-track-editor]")).toBeNull();
    expect(state.run).not.toHaveBeenCalled();
    // Off again with nothing owned: no question, nothing written.
    await click(customize());
    expect(state.confirm).not.toHaveBeenCalled();
    expect(state.run).not.toHaveBeenCalled();
    expect(container.querySelector("[data-part-mode]")).toBeNull();
  });

  it("opens an owned part with its chip, the global line and a reset of that part only", async () => {
    await render([
      machine("M5", {
        global: { modelLanes: { routine: [opus], complex: [] } },
        own: { modelLanes: { routine: [opus, sonnet] } as never },
      }),
    ]);
    expect(container.textContent).toContain("Global setup, with 1 part of its own");
    expect(customize().getAttribute("aria-checked")).toBe("true");
    const daily = part("daily");
    expect(daily.getAttribute("data-owned")).toBe("true");
    expect(daily.textContent).toContain("This project");
    expect(daily.textContent).toContain("Global is claude-opus-5-5.");
    expect(daily.querySelector("[data-track-editor]")).not.toBeNull();
    expect(part("complex").getAttribute("data-owned")).toBe("false");
    await click(button(daily, "Reset to global"));
    expect(state.confirm).not.toHaveBeenCalled();
    // The last field of the key: the key is cleared.
    expect(lastWrites()).toEqual({ M5: { clear: ["modelLanes"] } });
    expect((state.run.mock.calls[0]![1] as { undo: unknown }).undo).toBeDefined();
  });

  it("names the machines when only some own a part, and saves the view's value on all", async () => {
    const own = { modelLanes: { routine: [opus, sonnet] } as never };
    await render([machine("M5", { own }), machine("m4", { own }), machine("win")]);
    const daily = part("daily");
    expect(daily.textContent).toContain(
      "Not the same on every machine: this project's own on M5 and m4; following global on win.",
    );
    await click(button(daily, "Use this on all 3 machines"));
    expect(lastWrites()).toEqual({
      M5: { set: { modelLanes: { routine: [opus, sonnet] } } },
      m4: { set: { modelLanes: { routine: [opus, sonnet] } } },
      win: { set: { modelLanes: { routine: [opus, sonnet] } } },
    });
  });

  it("asks once before Customize off resets every owned part, on every machine", async () => {
    const machines = [
      machine("M5", {
        own: {
          modelLanes: { routine: [opus] } as never,
          adversarialReview: { reviewers: [sonnet] } as never,
        },
      }),
      machine("m4", { own: { modelLanes: { routine: [opus] } as never } }),
    ];
    await render(machines);
    state.confirm.mockResolvedValueOnce(false);
    await click(customize());
    expect(state.confirm).toHaveBeenCalledTimes(1);
    expect(state.confirm.mock.calls[0]![0]).toContain("Daily track, Reviewer order");
    expect(state.confirm.mock.calls[0]![0]).toContain("M5 and m4");
    expect(state.run).not.toHaveBeenCalled();
    await click(customize());
    expect(lastWrites()).toEqual({
      M5: { clear: ["modelLanes", "adversarialReview"] },
      m4: { clear: ["modelLanes"] },
    });
  });

  it("names a machine that stores tracks whole before a reset there takes its other parts", async () => {
    await render([
      machine("old", {
        trackOverrides: false,
        own: { modelLanes: { routine: [opus], complex: [sonnet] } as never },
      }),
    ]);
    await click(button(part("daily"), "Reset to global"));
    expect(state.confirm).toHaveBeenCalledTimes(1);
    expect(state.confirm.mock.calls[0]![0]).toContain("On old the server stores these together");
    expect(lastWrites()).toEqual({ old: { clear: ["modelLanes"] } });
  });

  it("makes automatic review a three-way choice that writes every machine", async () => {
    await render([
      machine("M5", {
        global: {
          adversarialReview: {
            ...DEFAULT_SERVER_SETTINGS.adversarialReview,
            autoOnFeatureComplete: true,
          },
        },
      }),
      machine("win"),
    ]);
    // Following: a line, no control, until Customize is on.
    expect(part("autoReview").textContent).toContain("On: each finished increment is reviewed");
    expect(part("autoReview").textContent).toContain("Global differs by machine");
    expect(container.querySelector("[data-auto-review]")).toBeNull();
    await click(customize());
    expect(container.querySelector("[data-auto-review]")?.getAttribute("data-auto-review")).toBe(
      "follow",
    );
    expect(part("autoReview").textContent).toContain("Follow global (On)");
    // On is saved on M5 too, where global is already on.
    await click(container.querySelector('[data-auto="on"]'));
    expect(lastWrites()).toEqual({
      M5: { set: { adversarialReview: { autoOnFeatureComplete: true } } },
      win: { set: { adversarialReview: { autoOnFeatureComplete: true } } },
    });
    await click(button(part("autoReview"), "Make global the same on all machines"));
    expect(openGlobal).toHaveBeenCalledWith(true);
  });

  it("returns an owned automatic review to Follow global by removing the field", async () => {
    await render([
      machine("M5", {
        own: { adversarialReview: { autoOnFeatureComplete: false, reviewers: [opus] } as never },
      }),
    ]);
    expect(container.querySelector("[data-auto-review]")?.getAttribute("data-auto-review")).toBe(
      "off",
    );
    await click(container.querySelector('[data-auto="follow"]'));
    expect(lastWrites()).toEqual({ M5: { set: { adversarialReview: { reviewers: [opus] } } } });
  });

  it("says which machines a save cannot reach without calling outdated connected machines disconnected", async () => {
    await render([
      machine("M5"),
      machine("old-mac", { overrideCap: false }),
      machine("m3", { connected: false }),
    ]);
    expect(container.textContent).toContain("Not connected, so not shown or changed here: m3.");
    expect(container.textContent).not.toContain("old-mac and m3");
    await click(customize());
    await click(container.querySelector('[data-auto="off"]'));
    expect(Object.keys(lastWrites())).toEqual(["M5"]);
    expect((state.run.mock.calls[0]![1] as { description: string }).description).toContain("m3");
    expect((state.run.mock.calls[0]![1] as { description: string }).description).toContain(
      "old-mac",
    );
  });

  it("shows the project mode even when the machine uses the opposite mode", async () => {
    await render([machine("M5", { own: { threadModelMode: "model" } })]);
    expect(container.textContent).toContain("Recommended model for threads");
    expect(container.querySelector('[data-project-model-part="daily"]')).toBeNull();
    await render([
      machine("M5", { global: { threadModelMode: "model" }, own: { threadModelMode: "tracks" } }),
    ]);
    expect(container.textContent).not.toContain("Recommended model for threads");
    expect(part("daily")).toBeTruthy();
  });

  it("drops the tracks in One model mode and automatic review for the assistant", async () => {
    await render([machine("M5", { global: { threadModelMode: "model" } })], true);
    expect(
      [...container.querySelectorAll("[data-project-model-part]")].map((row) =>
        row.getAttribute("data-project-model-part"),
      ),
    ).toEqual(["reviewOrder", "reviewDepth", "limits", "advisor"]);
    expect(container.textContent).toContain("Recommended model for threads");
  });

  it("keeps Customize on after the last owned part is reset", async () => {
    await render([machine("M5", { own: { modelLanes: { routine: [opus] } as never } })]);
    await click(button(part("daily"), "Reset to global"));
    // The server now reports nothing of the project's own.
    await render([machine("M5")]);
    expect(customize().getAttribute("aria-checked")).toBe("true");
    expect(container.textContent).toContain("Still following Settings > Models.");
    expect(button(part("daily"), "Customize")).toBeDefined();
  });

  it("follows global everywhere when the machine in view follows and another owns the part", async () => {
    // M5 is in view and follows global (off); win holds the project's own On.
    const machines = [
      machine("M5"),
      machine("win", { own: { adversarialReview: { autoOnFeatureComplete: true } as never } }),
    ];
    await render(machines);
    expect(container.querySelector("[data-auto-review]")?.getAttribute("data-auto-review")).toBe(
      "follow",
    );
    // Each of the three ways removes win's value; none makes M5 own Off.
    const expected = { win: { clear: ["adversarialReview"] } };
    await click(button(part("autoReview"), "Use this on all 2 machines"));
    expect(lastWrites()).toEqual(expected);
    await click(button(part("autoReview"), "Reset to global"));
    expect(lastWrites()).toEqual(expected);
    // Pressing the selected Follow global again: the group reports nothing selected.
    await click(container.querySelector('[data-auto="follow"]'));
    expect(lastWrites()).toEqual(expected);
    expect(state.run).toHaveBeenCalledTimes(3);
  });

  it("saves the list of the machine in view when another machine owns a track", async () => {
    await render([
      machine("M5", { global: { modelLanes: { routine: [opus], complex: [] } } }),
      machine("win", { own: { modelLanes: { routine: [sonnet] } as never } }),
    ]);
    await click(button(part("daily"), "Use this on all 2 machines"));
    expect(lastWrites()).toEqual({
      M5: { set: { modelLanes: { routine: [opus] } } },
      win: { set: { modelLanes: { routine: [opus] } } },
    });
  });

  it("leaves the page as it is when a reset saves nowhere", async () => {
    await render([machine("M5", { own: { modelLanes: { routine: [opus] } as never } })]);
    state.confirm.mockResolvedValueOnce(true);
    await click(customize());
    // The mocked run saved on no machine: Customize stays on.
    expect(customize().getAttribute("aria-checked")).toBe("true");
  });

  it("shows both One model and Tracks parts when machines use different modes", async () => {
    // Viewed machine M5 uses One model, while m4 uses Tracks and owns a Daily track override.
    await render(
      [
        machine("M5", { own: { threadModelMode: "model" } }),
        machine("m4", {
          own: {
            threadModelMode: "tracks",
            modelLanes: { routine: [opus, sonnet] } as never,
          },
        }),
      ],
      true,
    );
    expect(
      container
        .querySelector("[data-thread-model-mode-personal]")
        ?.getAttribute("data-thread-model-mode-personal"),
    ).toBe("true");
    // One model picker renders with an explicit scope note naming both sides.
    expect(container.textContent).toContain("Recommended model for threads");
    expect(container.querySelector("[data-project-models-worker-scope]")?.textContent).toContain(
      "Applies on machines using One model (M5). Machines on Tracks (m4) use the Daily and Complex tracks below.",
    );
    // Daily and Complex tracks also render, and m4's Daily override is counted in the banner.
    expect(part("daily")).toBeTruthy();
    expect(part("complex")).toBeTruthy();
    expect(container.textContent).toContain("Global setup, with 1 part of its own");
    expect(part("daily").getAttribute("data-owned")).toBe("true");
  });
});
