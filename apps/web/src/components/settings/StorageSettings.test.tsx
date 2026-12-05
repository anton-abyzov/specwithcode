import type { SidebarProjectGroupMember } from "../../sidebarProjectGrouping";
import {
  DEFAULT_SERVER_SETTINGS,
  DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  EnvironmentId,
} from "@specweave-studio/contracts";
import { act, type ReactNode } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
const state = vi.hoisted(() => ({
  settings: {} as typeof DEFAULT_SERVER_SETTINGS,
  update: vi.fn(),
  multiple: false,
  storage: undefined as unknown,
  targets: [{ environmentId: "fixture" }] as Array<Record<string, unknown>>,
  member: undefined as
    | Pick<SidebarProjectGroupMember, "environmentId" | "workspaceSettings">
    | undefined,
}));
vi.mock("./SettingsScopeContext", () => ({
  useSettingsScope: () => ({
    scope: state.member ? { kind: "checkout", members: [state.member] } : { kind: "environment" },
    targets: state.targets,
    target: state.targets[0] ?? null,
    connectedEnvironments: (state.multiple ? ["one", "two"] : ["one"]).map((environmentId) => ({
      environmentId,
      serverConfig: {
        environment: {
          capabilities: {
            worktreeLocationMode: true,
            storageCleanup: true,
            projectWorktreeCleanup: true,
          },
          defaultWorktreesDirectory: "/app/worktrees",
        },
        storage: state.storage,
      },
      label: environmentId,
    })),
  }),
}));
vi.mock("./useScopedSettings", () => ({
  useScopedSettings: () => state.settings,
  useUpdateScopedSettings: () => state.update,
  useScopedSettingsMixed: () => false,
  useClearScopedSettings: () => vi.fn(),
}));
vi.mock("./SettingsScopeNotice", () => ({ SettingsScopeNotice: () => null }));
vi.mock("./InactiveThreadArchiveSetting", () => ({ InactiveThreadArchiveSetting: () => null }));
vi.mock("../ui/switch", () => ({
  Switch: (props: { "aria-label": string; checked: boolean; mixed?: boolean }) => (
    <input
      type="checkbox"
      aria-label={props["aria-label"]}
      checked={props.checked}
      data-mixed={props.mixed ? "" : undefined}
      readOnly
    />
  ),
}));
vi.mock("../ui/number-field", () => ({
  NumberField: () => null,
  NumberFieldDecrement: () => null,
  NumberFieldGroup: () => null,
  NumberFieldIncrement: () => null,
  NumberFieldInput: () => null,
}));
vi.mock("./settingsLayout", () => ({
  SettingsRow: ({
    title,
    description,
    control,
  }: {
    title: string;
    description: string;
    control: ReactNode;
  }) => (
    <section aria-label={title}>
      {description}
      {control}
    </section>
  ),
  SettingResetButton: () => null,
  SettingsPageContainer: ({ children }: { children: ReactNode }) => children,
  SettingsSection: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../ui/select", () => ({
  Select: ({
    value,
    onValueChange,
    children,
  }: {
    value: string;
    onValueChange: (value: string) => void;
    children: ReactNode;
  }) => (
    <select value={value} onChange={(event) => onValueChange(event.target.value)}>
      {children}
    </select>
  ),
  SelectItem: ({
    value,
    children,
    disabled,
  }: {
    value: string;
    children: ReactNode;
    disabled?: boolean;
  }) => (
    <option value={value} disabled={disabled}>
      {children}
    </option>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectPopup: ({ children }: { children: ReactNode }) => children,
}));
import { StorageSettingsPanel, WorktreesDirectoryRow } from "./StorageSettings";
import { WorkspaceModeControl } from "../chat/WorkspaceModeControl";
let renderer: ReactTestRenderer;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  state.settings = { ...DEFAULT_SERVER_SETTINGS };
  state.multiple = false;
  state.storage = undefined;
  state.member = undefined;
  state.targets = [{ environmentId: "fixture" }];
  state.update.mockClear();
});
afterEach(() => {
  if (renderer) act(() => renderer.unmount());
});
it("shows the authoritative managed path and saves explicit placement", () => {
  act(() => {
    renderer = create(<WorktreesDirectoryRow />);
  });
  expect(JSON.stringify(renderer.toJSON())).toContain("/app/worktrees");
  act(() => renderer.root.findByType("select").props.onChange({ target: { value: "project" } }));
  expect(state.update).toHaveBeenCalledWith({ worktreeLocationMode: "project" });
});
it("preserves legacy custom storage and limits custom paths to one machine", () => {
  state.settings = { ...DEFAULT_SERVER_SETTINGS, worktreesDirectory: "/legacy" };
  state.multiple = true;
  act(() => {
    renderer = create(<WorktreesDirectoryRow />);
  });
  expect(renderer.root.findByType("select").props.value).toBe("custom");
  expect(renderer.root.findByProps({ "aria-label": "Worktree location" }).props.disabled).toBe(
    true,
  );
  act(() => renderer.root.findByType("select").props.onChange({ target: { value: "custom" } }));
  expect(state.update).not.toHaveBeenCalled();
});
it("makes opting out explicit and never changes a saved local choice on render", () => {
  const onChange = vi.fn();
  act(() => {
    renderer = create(<WorkspaceModeControl mode="local" onChange={onChange} />);
  });
  expect(renderer.root.findByType("input").props.checked).toBe(false);
  expect(onChange).not.toHaveBeenCalled();
  expect(JSON.stringify(renderer.toJSON())).toContain("Current checkout");
  act(() => renderer.root.findByType("input").props.onChange({ target: { checked: true } }));
  expect(onChange).toHaveBeenCalledWith("worktree");
});

it("reads a single configured repository from the actual project member settings shape", () => {
  state.settings = { ...DEFAULT_SERVER_SETTINGS, worktreeLocationMode: "project" };
  state.member = {
    environmentId: EnvironmentId.make("fixture"),
    workspaceSettings: {
      ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
      environment: {
        additionalFolders: [],
        repositories: [
          {
            id: "application",
            url: "https://github.com/example/application.git",
            localPath: "/workspace/application",
          },
        ],
      },
    },
  } satisfies Pick<SidebarProjectGroupMember, "environmentId" | "workspaceSettings">;
  act(() => {
    renderer = create(<WorktreesDirectoryRow />);
  });
  expect(JSON.stringify(renderer.toJSON())).toContain(
    "/workspace/application/.specwithcode/worktrees",
  );
});
it("keeps the selected repository unknown when its checkout is unprepared", () => {
  state.settings = { ...DEFAULT_SERVER_SETTINGS, worktreeLocationMode: "project" };
  state.member = {
    environmentId: EnvironmentId.make("fixture"),
    workspaceSettings: {
      ...DEFAULT_PROJECT_WORKSPACE_SETTINGS,
      environment: {
        additionalFolders: [],
        repositories: [
          { id: "application", url: "https://github.com/example/application.git", localPath: null },
        ],
      },
    },
  } satisfies Pick<SidebarProjectGroupMember, "environmentId" | "workspaceSettings">;
  act(() => {
    renderer = create(<WorktreesDirectoryRow />);
  });
  expect(JSON.stringify(renderer.toJSON())).toContain(
    "<selected Git repository>/.specwithcode/worktrees",
  );
});

it("shows a cleanup switch as mixed, not on, when the selected machines disagree", () => {
  const machine = (worktreeOnDelete: boolean) => ({
    environmentId: worktreeOnDelete ? "m4" : "m1",
    sources: {},
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, worktreeOnDelete },
    },
  });
  state.targets = [machine(true), machine(false)];
  state.settings = state.targets[0]!.settings as typeof DEFAULT_SERVER_SETTINGS;
  state.multiple = true;
  act(() => {
    renderer = create(<StorageSettingsPanel />);
  });
  const toggle = (label: string) =>
    renderer.root.find((node) => node.type === "input" && node.props["aria-label"] === label).props;
  expect(toggle("Delete worktrees with deleted threads")).toMatchObject({
    checked: false,
    "data-mixed": "",
  });
  // Rules the machines agree on keep their real state.
  expect(toggle("Delete merged worktrees")["data-mixed"]).toBeUndefined();
});

it("keeps a retention rule on when machines only differ in day counts", () => {
  const machine = (environmentId: string, worktreeAfterDays: number | null) => ({
    environmentId,
    sources: {},
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, worktreeAfterDays },
    },
  });
  const toggle = () =>
    renderer.root.find(
      (node) => node.type === "input" && node.props["aria-label"] === "Delete inactive worktrees",
    ).props;
  state.multiple = true;
  state.targets = [machine("m4", 7), machine("m1", 14)];
  state.settings = state.targets[0]!.settings as typeof DEFAULT_SERVER_SETTINGS;
  act(() => {
    renderer = create(<StorageSettingsPanel />);
  });
  expect(toggle()).toMatchObject({ checked: true, "data-mixed": undefined });
  act(() => renderer.unmount());
  state.targets = [machine("m4", 7), machine("m1", null)];
  act(() => {
    renderer = create(<StorageSettingsPanel />);
  });
  expect(toggle()).toMatchObject({ checked: false, "data-mixed": "" });
});

it("shows the app folder breakdown and saves the warning size and scratch retention", () => {
  state.storage = {
    level: "ok",
    freeBytes: 40e9,
    totalBytes: 994e9,
    checkedAt: "2026-11-03T12:00:00.000Z",
    homeUsage: {
      level: "large",
      path: "/Users/anton/.specwithcode",
      totalBytes: 172e9,
      warnAboveBytes: 50e9,
      parts: [
        { key: "worktrees", bytes: 102e9 },
        { key: "scratch", bytes: 10e9, grewBytes: 6e9 },
      ],
      worktreeCount: 40,
      complete: true,
      checkedAt: "2026-11-03T12:00:00.000Z",
    },
  };
  state.targets = [
    {
      environmentId: "one",
      label: "one",
      projectId: null,
      settings: DEFAULT_SERVER_SETTINGS,
      sources: { worktreeCleanup: "environment" },
    },
  ];
  act(() => {
    renderer = create(<StorageSettingsPanel />);
  });
  const text = JSON.stringify(renderer.toJSON());
  expect(renderer.root.findByProps({ "aria-label": "App folder size: 172 GB" })).toBeTruthy();
  expect(text).toContain("worktrees 102 GB, 40 checkouts · scratch folders 10 GB (+6.0 GB)");
  const warning = renderer.root
    .findAllByType("select")
    .find((select) => select.props.value === "50")!;
  act(() => warning.props.onChange({ target: { value: "100" } }));
  expect(state.update).toHaveBeenCalledWith({ storageCleanup: { homeSizeWarningGb: 100 } });
  act(() => warning.props.onChange({ target: { value: "off" } }));
  expect(state.update).toHaveBeenCalledWith({ storageCleanup: { homeSizeWarningGb: null } });
  const scratch = renderer.root.findByProps({ "aria-label": "Delete old scratch folders" });
  // Off by default; turning it on starts at 14 days.
  expect(scratch.findByType("input").props.checked).toBe(false);
  const scratchSwitch = renderer.root
    .findAllByProps({ "aria-label": "Delete old scratch folders" })
    .find((node) => typeof node.props.onCheckedChange === "function")!;
  act(() => scratchSwitch.props.onCheckedChange(true));
  expect(state.update).toHaveBeenCalledWith({ storageCleanup: { scratchAfterDays: 14 } });
});

const oneMachine = () => {
  state.targets = [
    {
      environmentId: "one",
      label: "one",
      projectId: null,
      settings: DEFAULT_SERVER_SETTINGS,
      sources: { worktreeCleanup: "environment" },
    },
  ];
};

it("switches machine-wide removal of resolved chats' worktrees, on by default", () => {
  oneMachine();
  act(() => {
    renderer = create(<StorageSettingsPanel />);
  });
  const toggle = () =>
    renderer.root.find(
      (node) =>
        node.type === "input" && node.props["aria-label"] === "Delete worktrees of resolved chats",
    );
  expect(toggle().props.checked).toBe(true);
  expect(
    renderer.root.findByProps({ "aria-label": "Delete worktrees of resolved chats" }).props
      .children,
  ).toContain(
    "Removes the worktree of a resolved or archived chat after 2 quiet days once everything in it is committed and pushed, including verified Git-ignored build outputs (dist, dist-electron, .astro, .build, .generated, plugins/*/lib, *.tsbuildinfo). When a project has automatic worktree cleanup enabled, kept finished worktrees still prune idle Git-ignored node_modules after 2 quiet days (reinstall dependencies if reopened). The branch stays, so a reopened chat gets its folder back.",
  );
  const control = renderer.root
    .findAllByProps({ "aria-label": "Delete worktrees of resolved chats" })
    .find((node) => typeof node.props.onCheckedChange === "function")!;
  act(() => control.props.onCheckedChange(false));
  // A machine setting: never routed into a project's worktree rules.
  expect(state.update).toHaveBeenCalledWith({
    storageCleanup: { removeResolvedWorktrees: false },
  });
});

it("leaves the resolved-chats switch out of a project's settings", () => {
  oneMachine();
  state.member = {
    environmentId: EnvironmentId.make("fixture"),
    workspaceSettings: DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  };
  act(() => {
    renderer = create(<StorageSettingsPanel />);
  });
  // The panel did render, with the project's own cleanup mode.
  expect(renderer.root.findByProps({ "aria-label": "Automatic worktree cleanup" })).toBeTruthy();
  expect(JSON.stringify(renderer.toJSON())).not.toContain("Delete worktrees of resolved chats");
});

it("updates merged clone cleanup only for machine settings", () => {
  oneMachine();
  act(() => {
    renderer = create(<StorageSettingsPanel />);
  });
  const control = renderer.root
    .findAllByProps({ "aria-label": "Delete merged scratch clones" })
    .find((node) => typeof node.props.onCheckedChange === "function")!;
  expect(control.props.checked).toBe(true);
  act(() => control.props.onCheckedChange(false));
  expect(state.update).toHaveBeenCalledWith({ storageCleanup: { removeMergedClones: false } });
  state.member = {
    environmentId: EnvironmentId.make("fixture"),
    workspaceSettings: DEFAULT_PROJECT_WORKSPACE_SETTINGS,
  };
  act(() => renderer.update(<StorageSettingsPanel />));
  expect(
    renderer.root.findAllByProps({ "aria-label": "Delete merged scratch clones" }),
  ).toHaveLength(0);
});

it("no longer promises that an open chat always keeps its folder", () => {
  oneMachine();
  act(() => {
    renderer = create(<StorageSettingsPanel />);
  });
  const text = JSON.stringify(renderer.toJSON());
  expect(text).not.toContain("Folders of open threads are always kept");
  expect(text).toContain(
    "after 2 quiet days. A chat that is running or waiting always keeps its folder.",
  );
});
