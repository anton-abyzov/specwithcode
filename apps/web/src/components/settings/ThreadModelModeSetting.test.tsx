// @vitest-environment jsdom
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  type ProjectSettingsOverrides,
  type ServerSettings,
} from "@specweave-studio/contracts";
import { resolveProjectSettings } from "@specweave-studio/shared/projectSettings";
import { act, createContext, type ReactNode, useContext, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  scopeKind: "project" as "project" | "all",
  machines: [] as unknown[],
  run: vi.fn(async (_plan: unknown, _feedback?: unknown) => ({
    savedEnvironmentIds: new Set(),
    failedLabels: [],
  })),
}));

function machine(
  id: string,
  options: {
    global?: Partial<ServerSettings>;
    own?: ProjectSettingsOverrides;
    connected?: boolean;
    supportsOverrides?: boolean;
  } = {},
) {
  const projectId = ProjectId.make(`project-${id}`);
  return {
    environmentId: EnvironmentId.make(id),
    label: id,
    projectId,
    connection: { phase: options.connected === false ? "offline" : "connected" },
    serverConfig:
      options.connected === false
        ? null
        : {
            providers: [],
            settings: {
              ...DEFAULT_SERVER_SETTINGS,
              threadModelMode: "tracks",
              ...options.global,
              projectSettingsOverrides: options.own ? { [projectId]: options.own } : {},
            } as ServerSettings,
            environment: {
              capabilities: {
                projectSettingsOverrides: options.supportsOverrides !== false,
                projectSettingsOverrideChanges: options.supportsOverrides !== false,
              },
            },
          },
  };
}
type Machine = ReturnType<typeof machine>;

function buildScopeContext() {
  const machines = state.machines as Machine[];
  const connected = machines.filter(
    (entry) => entry.connection.phase === "connected" && entry.serverConfig !== null,
  );
  const targets = connected.map((entry) => {
    const resolved =
      state.scopeKind === "project"
        ? resolveProjectSettings(entry.serverConfig!.settings, entry.projectId)
        : resolveProjectSettings(entry.serverConfig!.settings, null);
    return {
      environmentId: entry.environmentId,
      label: entry.label,
      projectId: state.scopeKind === "project" ? entry.projectId : null,
      settings: resolved.settings,
      sources: resolved.sources,
      overrides: resolved.overrides,
    };
  });
  return {
    scope:
      state.scopeKind === "project"
        ? {
            kind: "project" as const,
            label: "Persi",
            members: machines.map((entry) => ({
              id: entry.projectId,
              environmentId: entry.environmentId,
              environmentLabel: entry.label,
              physicalProjectKey: `${entry.environmentId}:${entry.projectId}`,
              workspaceRoot: null,
            })),
            environmentIds: machines.map((entry) => entry.environmentId),
          }
        : {
            kind: "all" as const,
            label: "All machines",
            members: [],
            environmentIds: machines.map((entry) => entry.environmentId),
          },
    environments: machines,
    connectedEnvironments: connected,
    targets,
    target: targets[0] ?? null,
  };
}

vi.mock("./SettingsScopeContext", () => ({
  useSettingsScope: () => buildScopeContext(),
  useOptionalSettingsScope: () => buildScopeContext(),
}));

vi.mock("./useScopedSettings", async () => {
  const actual = await vi.importActual<typeof import("./scopedSettings")>("./scopedSettings");
  return {
    useRunScopedPlan: () => state.run,
    useScopedSettings: () => buildScopeContext().target?.settings ?? DEFAULT_SERVER_SETTINGS,
    useScopedSettingsMixed: (keys: readonly (keyof ServerSettings)[]) =>
      actual.scopedSettingsAreMixed(buildScopeContext().targets, keys),
    useScopedSettingSource: (keys: readonly (keyof ServerSettings)[]) =>
      actual.scopedSettingsSource(buildScopeContext().targets, keys),
  };
});

vi.mock("../../i18n", () => ({
  useLocale: () => "en",
  useTx: () => (text: string, values?: Record<string, unknown>) =>
    text.replace(/\{(\w+)\}/g, (_, key: string) => String(values?.[key] ?? "")),
}));

vi.mock("./settingsLayout", () => ({
  SettingResetButton: (props: { label: string; onClick: () => void }) => (
    <button type="button" data-reset-button aria-label={props.label} onClick={props.onClick}>
      Reset
    </button>
  ),
  SettingsRow: (props: {
    title: ReactNode;
    description?: ReactNode;
    status?: ReactNode;
    control?: ReactNode;
    resetAction?: ReactNode;
    onResetOverride?: () => void;
    mixed?: boolean;
  }) => {
    const unavailable = buildScopeContext().connectedEnvironments.length === 0;
    return (
      <div
        data-settings-row
        data-mixed={String(Boolean(props.mixed))}
        data-unavailable={String(unavailable)}
      >
        <h3>{props.title}</h3>
        {props.description ? <p data-row-description>{props.description}</p> : null}
        {props.status ? <div data-row-status>{props.status}</div> : null}
        {props.onResetOverride ? (
          <button type="button" data-row-reset-override onClick={props.onResetOverride}>
            Reset override
          </button>
        ) : (
          props.resetAction
        )}
        <div data-row-control {...(unavailable ? { inert: true } : {})}>
          {props.control}
        </div>
      </div>
    );
  },
}));

const SelectCtx = createContext<{
  value: string | null;
  onValueChange: (value: string | null) => void;
}>({ value: null, onValueChange: () => undefined });

vi.mock("../ui/select", () => ({
  Select: (props: {
    value: string | null;
    onValueChange: (value: string | null) => void;
    children: ReactNode;
  }) => (
    <SelectCtx value={{ value: props.value, onValueChange: props.onValueChange }}>
      <div data-select>{props.children}</div>
    </SelectCtx>
  ),
  SelectTrigger: (props: { "aria-label"?: string; className?: string; children: ReactNode }) => (
    <button
      type="button"
      role="combobox"
      aria-label={props["aria-label"]}
      className={props.className}
      data-select-trigger
    >
      {props.children}
    </button>
  ),
  SelectValue: (props: { children: (value: string | null) => ReactNode }) => {
    const ctx = useContext(SelectCtx);
    return <span data-select-value>{props.children(ctx.value)}</span>;
  },
  SelectPopup: (props: { children: ReactNode }) => <div role="listbox">{props.children}</div>,
  SelectItem: (props: { value: string; children: ReactNode }) => {
    const ctx = useContext(SelectCtx);
    return (
      <button
        type="button"
        role="option"
        data-select-item={props.value}
        onClick={() => ctx.onValueChange(props.value)}
      >
        {props.children}
      </button>
    );
  },
}));

const PopoverCtx = createContext<{ open: boolean; toggle: () => void }>({
  open: false,
  toggle: () => undefined,
});

vi.mock("../ui/popover", () => ({
  Popover: (props: { children: ReactNode }) => {
    const [open, setOpen] = useState(false);
    return (
      <PopoverCtx value={{ open, toggle: () => setOpen((current) => !current) }}>
        {props.children}
      </PopoverCtx>
    );
  },
  PopoverTrigger: (props: { render: ReactNode; children: ReactNode }) => {
    const ctx = useContext(PopoverCtx);
    const ariaLabel =
      typeof props.render === "object" &&
      props.render !== null &&
      "props" in props.render &&
      typeof (props.render as { props?: { "aria-label"?: string } }).props?.["aria-label"] ===
        "string"
        ? (props.render as { props: { "aria-label": string } }).props["aria-label"]
        : undefined;
    return (
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={ctx.open}
        data-thread-model-mode-details-trigger
        onClick={ctx.toggle}
      >
        {props.children}
      </button>
    );
  },
  PopoverPopup: (props: { children: ReactNode }) => {
    const ctx = useContext(PopoverCtx);
    return ctx.open ? <div data-thread-model-mode-details-popup>{props.children}</div> : null;
  },
}));

import { ThreadModelModeSetting } from "./ThreadModelModeSetting";

let container: HTMLDivElement;
let root: Root;

async function render(
  machines: readonly Machine[],
  options: { personal?: boolean; scopeKind?: "project" | "all" } = {},
) {
  state.machines = [...machines];
  state.scopeKind = options.scopeKind ?? "project";
  await act(async () => {
    root.render(<ThreadModelModeSetting personal={options.personal === true} />);
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  state.run.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("ThreadModelModeSetting", () => {
  it("shows personal assistant copy and omits breakdown when machines agree", async () => {
    await render([machine("M5", { own: { threadModelMode: "model" } })], { personal: true });
    expect(container.querySelector("h3")?.textContent).toBe("New topics use");
    expect(container.querySelector("[data-select-value]")?.textContent).toBe("One model");
    const description = container.querySelector("[data-row-description]")?.textContent ?? "";
    expect(description).toContain("New topics without a named model take the model below");
    expect(description).toContain(
      "Persi's model, explicit model picks, and pinned routines do not change.",
    );
    expect(container.querySelector("[data-row-status]")).toBeNull();
    const options = [...container.querySelectorAll("[role='option']")].map((el) =>
      el.textContent?.trim(),
    );
    expect(options).toEqual(["Tracks (Recommended)", "One model"]);
  });

  it("shows Varies by machine (not Mixed), concise breakdown, and accessible per-machine popover", async () => {
    await render(
      [
        machine("m4", { own: { threadModelMode: "tracks" } }),
        machine("linux-mini", { own: { threadModelMode: "model" } }),
        machine("m1", { own: { threadModelMode: "model" } }),
        machine("win", { own: { threadModelMode: "model" } }),
        machine("M5", { own: { threadModelMode: "model" } }),
      ],
      { personal: true },
    );
    expect(container.querySelector("[data-select-value]")?.textContent).toBe("Varies by machine");
    expect(container.textContent).not.toContain("Mixed");
    const options = [...container.querySelectorAll("[role='option']")].map((el) =>
      el.textContent?.trim(),
    );
    expect(options).toEqual(["Tracks (Recommended)", "One model"]);
    expect(container.querySelector("[data-thread-model-mode-summary]")?.textContent).toBe(
      "Tracks on m4; One model on linux-mini, m1, win +1 more.",
    );

    const trigger = container.querySelector<HTMLButtonElement>(
      "[data-thread-model-mode-details-trigger]",
    );
    expect(trigger).toBeTruthy();
    expect(trigger?.getAttribute("aria-label")).toBe("Machine details for all 5 machines");
    await act(async () => trigger!.click());

    const rows = [...container.querySelectorAll("[data-thread-model-mode-machine]")];
    expect(rows.map((row) => row.getAttribute("data-thread-model-mode-machine"))).toEqual([
      "m4",
      "linux-mini",
      "m1",
      "win",
      "M5",
    ]);
    expect(rows[0]!.textContent).toContain("Tracks");
    expect(rows[0]!.textContent).toContain("Project override");
    expect(rows[4]!.textContent).toContain("One model");

    // Selecting Tracks writes to all 5 connected machines.
    const tracksOption = container.querySelector<HTMLButtonElement>('[data-select-item="tracks"]');
    await act(async () => tracksOption!.click());
    expect(state.run).toHaveBeenCalledTimes(1);
    const plan = state.run.mock.calls[0]![0] as { serverWrites: { environmentId: string }[] };
    expect(plan.serverWrites.map((w) => w.environmentId)).toEqual([
      "m4",
      "linux-mini",
      "m1",
      "win",
      "M5",
    ]);
  });

  it("classifies outdated connected and disconnected machines into single non-overlapping buckets", async () => {
    await render([
      machine("m4", { global: { threadModelMode: "tracks" } }),
      machine("M5", { own: { threadModelMode: "model" } }),
      machine("old-mac", {
        global: { threadModelMode: "model" },
        supportsOverrides: false,
      }),
      machine("m3", { connected: false }),
    ]);

    expect(container.querySelector("[data-thread-model-mode-outdated]")?.textContent).toBe(
      "Needs app update (not changed here): old-mac.",
    );
    expect(container.querySelector("[data-thread-model-mode-disconnected]")?.textContent).toBe(
      "Not connected (not changed here): m3.",
    );

    const trigger = container.querySelector<HTMLButtonElement>(
      "[data-thread-model-mode-details-trigger]",
    )!;
    await act(async () => trigger.click());

    const rows = [...container.querySelectorAll("[data-thread-model-mode-machine]")];
    // Strictly one entry per machine — old-mac is never double-counted.
    expect(rows.map((row) => row.getAttribute("data-thread-model-mode-machine"))).toEqual([
      "m4",
      "M5",
      "old-mac",
      "m3",
    ]);
    expect(rows.map((row) => row.getAttribute("data-thread-model-mode-status"))).toEqual([
      "connected",
      "connected",
      "needs-update",
      "disconnected",
    ]);
    expect(rows[2]!.textContent).toContain("One model");
    expect(rows[2]!.textContent).toContain("Needs app update, not changed here");
    expect(rows[3]!.textContent).toContain("Not connected, not changed here");

    // Resetting in project scope uses onResetOverride with skipped-machine feedback.
    const resetBtn = container.querySelector<HTMLButtonElement>("[data-row-reset-override]")!;
    await act(async () => resetBtn.click());
    expect(state.run).toHaveBeenCalledTimes(1);
    const feedback = state.run.mock.calls[0]![1] as { title: string; description: string };
    expect(feedback.title).toBe("New threads use saved");
    expect(feedback.description).toContain("old-mac, m3");
  });

  it("keeps Machine details openable in status slot when every machine is disconnected", async () => {
    await render([machine("m3", { connected: false }), machine("win", { connected: false })], {
      personal: true,
    });
    expect(container.querySelector("[data-select-value]")?.textContent).toBe("Unavailable");
    const status = container.querySelector("[data-row-status]")!;
    expect(status.closest("[inert]")).toBeNull();
    const trigger = status.querySelector<HTMLButtonElement>(
      "[data-thread-model-mode-details-trigger]",
    )!;
    await act(async () => trigger.click());
    const rows = [...container.querySelectorAll("[data-thread-model-mode-machine]")];
    expect(rows.map((row) => row.getAttribute("data-thread-model-mode-machine"))).toEqual([
      "m3",
      "win",
    ]);
    expect(rows[0]!.textContent).toContain("Not connected, not changed here");
  });

  it("uses environment-scoped copy without project-only phrases in global scope", async () => {
    await render(
      [
        machine("m4", { global: { threadModelMode: "tracks" } }),
        machine("M5", { global: { threadModelMode: "model" } }),
      ],
      { scopeKind: "all" },
    );
    expect(container.querySelector("[data-select-value]")?.textContent).toBe("Varies by machine");
    const description = container.querySelector("[data-row-description]")?.textContent ?? "";
    expect(description).not.toContain("Persi's model");
    expect(description).not.toContain("coordinator's model");
    expect(description).not.toContain("model below");
    expect(description).toContain("Explicit model picks and pinned routines do not change.");
  });
});
