import type { StorageReclaim, StorageReclaimCategory } from "@specweave-studio/contracts";
import { act, type ReactNode } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const atoms = vi.hoisted(() => ({
  get: Symbol("get-storage-reclaim"),
  run: Symbol("run-storage-reclaim"),
}));
const state = vi.hoisted(() => ({
  canWrite: true,
  /** The session's answer for the scope; null follows canWrite (granted or denied). */
  access: null as "granted" | "denied" | "signed-out" | "unknown" | null,
  capable: true,
  level: "large",
  /** A second selected machine, under its warning size, when set. */
  secondMachine: false,
  getReclaim: vi.fn(),
  runReclaim: vi.fn(),
  confirm: vi.fn(),
}));

vi.mock("../../state/server", () => ({
  serverEnvironment: { getStorageReclaim: atoms.get, runStorageReclaim: atoms.run },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (atom: symbol) => (atom === atoms.get ? state.getReclaim : state.runReclaim),
}));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => state.canWrite,
  useEnvironmentScope: () => state.canWrite,
  useEnvironmentScopeAccess: () => state.access ?? (state.canWrite ? "granted" : "denied"),
}));
vi.mock("../../confirmDialog", () => ({ requestConfirmDialog: state.confirm }));
vi.mock("./SettingsScopeContext", () => ({
  useSettingsScope: () => ({
    connectedEnvironments: [
      {
        environmentId: "env-m4",
        label: "MacBook M4",
        serverConfig: {
          environment: { capabilities: state.capable ? { storageReclaim: true } : {} },
          storage: {
            homeUsage: {
              level: state.level,
              path: "/Users/me/.specwithcode",
              totalBytes: 172e9,
              parts: [],
              worktreeCount: 0,
              complete: true,
              checkedAt: "2026-12-10T12:00:00.000Z",
            },
          },
        },
      },
      ...(state.secondMachine
        ? [
            {
              environmentId: "env-m5",
              label: "MacBook M5",
              serverConfig: {
                environment: { capabilities: { storageReclaim: true } },
                storage: { homeUsage: { level: "ok" } },
              },
            },
          ]
        : []),
    ],
  }),
}));
vi.mock("./settingsLayout", () => ({
  SettingsSection: ({ title, children }: { title: string; children: ReactNode }) => (
    <section aria-label={title}>{children}</section>
  ),
  SettingsRow: ({
    control,
    status,
    children,
  }: {
    control: ReactNode;
    status?: ReactNode;
    children: ReactNode;
  }) => (
    <div>
      {status}
      {control}
      {children}
    </div>
  ),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: { children: ReactNode }) => <a {...props}>{children}</a>,
}));
vi.mock("../../lib/oldAppVersions", () => ({
  useCleanOldAppVersions: () => ({ isPending: () => false, clean: vi.fn() }),
}));
vi.mock("../ui/button", () => ({
  Button: ({
    children,
    onClick,
    disabled,
    ...rest
  }: {
    children: ReactNode;
    onClick?: () => void;
    disabled?: boolean;
  }) => (
    <button type="button" onClick={onClick} disabled={disabled} {...rest}>
      {children}
    </button>
  ),
}));

import { SUPPORTED_LOCALES, loadLocaleCatalogs } from "../../i18n";
import { storageReclaimLink } from "../../lib/storageReclaim";
import { StorageReclaimSection } from "./StorageReclaimSection";
import { AppFolderUsage } from "./StorageUsageBreakdown";

const category = (overrides: Partial<StorageReclaimCategory>): StorageReclaimCategory => ({
  key: "worktrees",
  heldBytes: null,
  safeBytes: 0,
  safeCount: 0,
  offered: [],
  note: null,
  available: true,
  ...overrides,
});

const MEDIA = {
  path: "/Users/me/.specwithcode/scratch/2026-11-30-reel",
  label: "2026-11-30-reel",
  bytes: 3_400_000_000,
  reasons: ["media", "git-work"],
  detail: "It holds media. It has commits that exist only here.",
};

const RECLAIM: StorageReclaim = {
  checkedAt: "2026-12-10T12:00:00.000Z",
  categories: [
    category({ key: "worktrees", heldBytes: 102e9, safeBytes: 12e9, safeCount: 3 }),
    category({ key: "dependencies", safeBytes: 0, safeCount: 0 }),
    category({
      key: "backups",
      heldBytes: 45e9,
      note: "The cleanup stopped: a copy is in use by a running update.",
    }),
    category({ key: "scratch", heldBytes: 10e9, offered: [MEDIA] }),
  ],
};
const AFTER: StorageReclaim = {
  ...RECLAIM,
  categories: [category({ key: "worktrees", heldBytes: 90e9 }), ...RECLAIM.categories.slice(1)],
};

let renderer: ReactTestRenderer | undefined;

// Languages other than English load on demand; have them all ready for these checks.
beforeAll(() => Promise.all(SUPPORTED_LOCALES.map(loadLocaleCatalogs)));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  state.canWrite = true;
  state.access = null;
  state.capable = true;
  state.level = "large";
  state.secondMachine = false;
  state.getReclaim.mockReset();
  state.runReclaim.mockReset();
  state.confirm.mockReset();
  state.getReclaim.mockResolvedValue({ _tag: "Success", value: RECLAIM });
  state.runReclaim.mockResolvedValue({
    _tag: "Success",
    value: { removedCount: 3, removedBytes: 12e9, reclaim: AFTER },
  });
});
afterEach(() => {
  if (renderer) act(() => renderer?.unmount());
  renderer = undefined;
});

const mount = async () => {
  await act(async () => {
    renderer = create(<StorageReclaimSection />);
  });
};
const root = () => renderer!.root;
const text = (node: ReactTestInstance = root()) => {
  const parts: Array<string> = [];
  const walk = (child: ReactTestInstance | string): void => {
    if (typeof child === "string") parts.push(child);
    else child.children.forEach(walk);
  };
  walk(node);
  return parts.join("");
};
const row = (key: string) =>
  root().find((node) => node.type === "li" && node.props["data-reclaim-category"] === key);
const runButtons = () =>
  root().findAll((node) => node.type === "button" && node.props["data-reclaim-run"] !== undefined);
const press = async (target: ReactTestInstance) => {
  await act(async () => {
    target.props.onClick();
  });
};

describe("StorageReclaimSection", () => {
  it.each([
    ["the app folder is under its warning size", { level: "ok", capable: true }],
    ["the server cannot answer the view", { level: "large", capable: false }],
  ])("shows nothing when %s", async (_why, { level, capable }) => {
    state.level = level;
    state.capable = capable;
    await mount();
    expect(renderer!.toJSON()).toBeNull();
    expect(state.getReclaim).not.toHaveBeenCalled();
  });

  it("loads on its own and shows each category with a button only where something is safe", async () => {
    await mount();
    expect(state.getReclaim).toHaveBeenCalledWith({ environmentId: "env-m4", input: {} });
    expect(text(row("worktrees"))).toContain("Finished worktrees");
    expect(text(row("worktrees"))).toContain("Holds 102 GB.");
    expect(text(row("worktrees"))).toContain("Safe to remove now: 12 GB in 3 items.");
    expect(text(row("dependencies"))).toContain("Not measured on its own.");
    expect(text(row("dependencies"))).toContain("Nothing safe to remove right now.");
    expect(text(row("backups"))).toContain("Database copies made before updates");
    expect(text(row("scratch"))).toContain("Scratch folders");
    // One button, for the one category with something safe.
    expect(runButtons().map((button) => button.props["data-reclaim-run"])).toEqual(["worktrees"]);
    expect(text(runButtons()[0]!)).toBe("Remove 12 GB");
    // Why the backup cleanup stopped shows under its row.
    const note = row("backups").find((node) => node.props["data-reclaim-note"] !== undefined);
    expect(text(note)).toBe("The cleanup stopped: a copy is in use by a running update.");
  });

  it("removes one category, says what went and shows the view the run returned", async () => {
    await mount();
    await press(runButtons()[0]!);
    expect(state.runReclaim).toHaveBeenCalledWith({
      environmentId: "env-m4",
      input: { category: "worktrees" },
    });
    const status = root().find((node) => node.type === "p" && node.props.role === "status");
    expect(text(status)).toBe("Removed 3 items, at least 12 GB.");
    expect(text(row("worktrees"))).toContain("Holds 90 GB.");
    expect(runButtons()).toHaveLength(0);
  });

  it("removes an offered folder only after the person confirms", async () => {
    await mount();
    const offer = () =>
      root().find(
        (node) => node.type === "button" && node.props["data-reclaim-offer"] !== undefined,
      );
    expect(text(row("scratch"))).toContain("Holds media · Unsaved Git work");

    state.confirm.mockResolvedValue(false);
    await press(offer());
    expect(state.confirm).toHaveBeenCalledWith(expect.stringContaining("Remove 2026-11-30-reel?"), {
      variant: "destructive",
      confirmLabel: "Remove",
    });
    expect(state.runReclaim).not.toHaveBeenCalled();

    // No confirm host answers undefined: that removes nothing either.
    state.confirm.mockReturnValue(undefined);
    await press(offer());
    expect(state.runReclaim).not.toHaveBeenCalled();

    state.confirm.mockResolvedValue(true);
    await press(offer());
    expect(state.runReclaim).toHaveBeenCalledWith({
      environmentId: "env-m4",
      input: { category: "scratch", offeredPath: MEDIA.path },
    });
  });

  it("asks nothing from a connection without the settings scope", async () => {
    // The server answers the view only to the settings scope.
    state.canWrite = false;
    state.getReclaim.mockResolvedValue({ _tag: "Failure", cause: "not authorized" });
    await mount();
    expect(state.getReclaim).not.toHaveBeenCalled();
    const checkButton = root().find(
      (node) => node.type === "button" && node.props["data-storage-reclaim-check"] !== undefined,
    );
    expect(checkButton.props.disabled).toBe(true);
    expect(text(checkButton)).toBe("Check");
    // Even if the disabled button is pressed, nothing is asked.
    await press(checkButton);
    expect(state.getReclaim).not.toHaveBeenCalled();
    expect(root().findAll((node) => node.props.role === "alert")).toHaveLength(0);
    expect(runButtons()).toHaveLength(0);
    expect(text()).toContain("This connection cannot change this machine's storage.");
  });

  it.each(["unknown", "signed-out"] as const)(
    "does not report a missing permission while the session is %s",
    async (access) => {
      state.canWrite = false;
      state.access = access;
      await mount();
      expect(state.getReclaim).not.toHaveBeenCalled();
      const checkButton = root().find(
        (node) => node.type === "button" && node.props["data-storage-reclaim-check"] !== undefined,
      );
      expect(checkButton.props.disabled).toBe(true);
      expect(root().findAll((node) => node.props.role === "alert")).toHaveLength(0);
      expect(text()).not.toContain("This connection cannot change this machine's storage.");
    },
  );

  it("loads once the connection gains the settings scope", async () => {
    state.canWrite = false;
    await mount();
    expect(state.getReclaim).not.toHaveBeenCalled();
    state.canWrite = true;
    await act(async () => {
      renderer!.update(<StorageReclaimSection />);
    });
    expect(state.getReclaim).toHaveBeenCalledTimes(1);
    expect(text(row("worktrees"))).toContain("Finished worktrees");
  });

  it("never runs once the scope is lost after the view loaded", async () => {
    await mount();
    state.canWrite = false;
    await act(async () => {
      renderer!.update(<StorageReclaimSection />);
    });
    expect(runButtons()[0]!.props.disabled).toBe(true);
    // Even if the disabled button is pressed, the hook refuses before any request.
    await press(runButtons()[0]!);
    expect(state.runReclaim).not.toHaveBeenCalled();
    expect(text()).toContain("This connection cannot change this machine's storage.");
  });

  it.each([
    ["one machine is selected", false, null],
    ["several are selected and only this one is over its size", true, "MacBook M4"],
  ])("names the machine when %s", async (_why, secondMachine, label) => {
    state.secondMachine = secondMachine;
    await mount();
    const machineRow = root().find(
      (node) => typeof node.type === "function" && node.props["data-storage-reclaim"] === "env-m4",
    );
    expect(machineRow.props.title).toBe(label ?? "The app folder is over its warning size");
    expect(machineRow.props.literal).toBe(label !== null);
    // Only the machine over its size gets a view.
    expect(
      root().findAll(
        (node) =>
          typeof node.type === "function" && node.props["data-storage-reclaim"] === "env-m5",
      ),
    ).toHaveLength(0);
  });
});

describe("links to the Reclaim view", () => {
  it("always names the machine, so Settings never keeps showing another one", () => {
    // The low disk space notice and the folder status both navigate with this.
    expect(storageReclaimLink("env-m4" as never)).toEqual({
      to: "/settings/storage",
      search: { machine: "env-m4" },
      hash: "storage-reclaim",
      hashScrollIntoView: false,
      state: { settingsTargetHighlight: true },
    });
  });

  it.each([
    ["large and capable", "large", true, true],
    ["under the warning size", "growing", true, false],
    ["without the capability", "large", false, false],
  ])("links the folder status only when the view shows (%s)", (_name, level, capable, linked) => {
    state.level = level;
    state.capable = capable;
    act(() => {
      renderer = create(<AppFolderUsage />);
    });
    const links = root().findAll(
      (node) => node.type === "a" && node.props["data-storage-reclaim-link"] !== undefined,
    );
    expect(links.length).toBe(linked ? 1 : 0);
    if (linked) expect(links[0]!.props).toMatchObject(storageReclaimLink("env-m4" as never));
  });
});
