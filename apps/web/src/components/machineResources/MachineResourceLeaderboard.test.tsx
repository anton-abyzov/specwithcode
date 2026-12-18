import type { MachineResourceSnapshot } from "@specweave-studio/contracts";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  snapshot: null as MachineResourceSnapshot | null,
  error: null as string | null,
  environments: [] as Array<{
    environmentId: string;
    label: string;
    connection: { phase: string };
    serverConfig: { environment: { capabilities: { machineResources?: boolean } } } | null;
  }>,
  access: "granted" as string,
  requests: [] as Array<{ environmentId: string | null; detail: string; enabled: boolean }>,
  hash: "",
}));

vi.mock("../../lib/machineResourcesState", () => ({
  useMachineResources: (environmentId: string | null, detail: string, enabled = true) => {
    state.requests.push({ environmentId, detail, enabled });
    return {
      supported: true,
      summary: state.snapshot,
      snapshot: state.snapshot,
      error: state.error,
    };
  },
}));
vi.mock("../../state/environments", () => ({
  usePrimaryEnvironmentId: () => "window-machine",
  useEnvironments: () => ({ environments: state.environments }),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentScopeAccess: () => state.access,
}));
vi.mock("./OwnerActions", () => ({
  useCanActOnMachine: () => true,
  OwnerActions: () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  useLocation: ({ select }: { select: (location: { hash: string }) => string }) =>
    select({ hash: state.hash }),
}));

import { leaderboardSnapshot } from "./machineResources.fixtures";
import {
  MachineResourceLeaderboard,
  MachineResourceLeaderboardView,
} from "./MachineResourceLeaderboard";

let renderer: ReactTestRenderer | null = null;
let observed: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;
const scrollIntoView = vi.fn();
const endLanding = vi.hoisted(() => vi.fn());
const landOnPage = vi.hoisted(() => vi.fn((..._args: Array<unknown>) => endLanding));
vi.mock("../../lib/scrollWithinPage", () => ({
  landOnPage,
  prefersReducedMotion: () => true,
}));

class FakeIntersectionObserver {
  constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
    observed = callback;
  }
  observe() {}
  disconnect() {}
}

const machine = (
  environmentId: string,
  label: string,
  overrides: Partial<(typeof state.environments)[number]> = {},
) => ({
  environmentId,
  label,
  connection: { phase: "connected" },
  serverConfig: { environment: { capabilities: { machineResources: true } } },
  ...overrides,
});

beforeEach(() => {
  state.snapshot = leaderboardSnapshot;
  state.error = null;
  state.access = "granted";
  state.requests = [];
  state.hash = "";
  state.environments = [
    machine("window-machine", "Work Mac"),
    machine("other-machine", "Build box"),
  ];
  observed = null;
  scrollIntoView.mockClear();
  landOnPage.mockClear();
  endLanding.mockClear();
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

function textOf(node: ReactTestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : textOf(child))).join("");
}

function ownerLabels(root: ReactTestInstance): Array<string> {
  return root.findAll((node) => node.props.className === "mr-lb-label").map((node) => textOf(node));
}

function button(root: ReactTestInstance, label: string): ReactTestInstance {
  const found = root.findAll((node) => node.type === "button" && textOf(node) === label);
  expect(found, label).toHaveLength(1);
  return found[0]!;
}

async function renderView(snapshot: MachineResourceSnapshot = leaderboardSnapshot) {
  await act(() => {
    renderer = create(
      <MachineResourceLeaderboardView
        machines={[{ environmentId: "window-machine" as never, label: "Work Mac" }]}
        selectedId={"window-machine" as never}
        onSelectMachine={() => {}}
        notice={null}
        snapshot={snapshot}
        canAct
        renderActions={(owner) => <span data-actions-for={owner.id} />}
      />,
    );
  });
  return renderer!.root;
}

async function renderLive() {
  await act(() => {
    renderer = create(<MachineResourceLeaderboard />, {
      createNodeMock: () => ({ scrollIntoView }),
    });
  });
  return renderer!.root;
}

describe("MachineResourceLeaderboardView (AC-10)", () => {
  it("exposes the threads and their own preview controls when the shared browser is expanded", async () => {
    const [one, two] = leaderboardSnapshot.owners;
    const { threadId: _id, ...withoutThread } = one!;
    const shared = {
      ...withoutThread,
      id: "preview-shared:400",
      shared: true,
      label: "Shared preview browser",
      actions: [],
      sharedThreadIds: [one!.threadId!, two!.threadId!],
      detail: "Shared by 2 threads: First and second",
      cpuCores: 15,
      processCount: 1,
    };
    const root = await renderView({
      ...leaderboardSnapshot,
      owners: [shared, one!, { ...two!, actions: ["pause-preview", "stop-thread"] }],
      processes: [],
    });
    const row = root.findAll((node) => node.props.className === "mr-lb-owner")[0]!;
    expect(textOf(row)).toContain("Shared by 2 threads: First and second");
    await act(() => row.findByType("button").props.onClick());
    const targets = root
      .findAll((node) => node.props["data-actions-for"])
      .map((node) => node.props["data-actions-for"]);
    expect(targets).toEqual([one!.id, two!.id]);
  });

  it("groups children under their parent and retains orphans", async () => {
    const [base] = leaderboardSnapshot.processes;
    const root = await renderView({
      ...leaderboardSnapshot,
      processes: [
        { ...base!, pid: 3, ppid: 2, name: "worker", cpuCores: 4 },
        { ...base!, pid: 2, ppid: 1, name: "parent", cpuCores: 1 },
        { ...base!, pid: 4, ppid: 99, name: "orphan", cpuCores: 0 },
      ],
    });
    await act(() =>
      root.findAll((node) => node.props.className === "mr-lb-toggle")[0]!.props.onClick(),
    );
    expect(root.findAll((node) => node.props.className === "mr-lb-proc-name").map(textOf)).toEqual([
      "parent",
      "worker",
      "orphan",
    ]);
  });

  it("sorts by CPU, then by memory when asked", async () => {
    const root = await renderView();
    expect(ownerLabels(root).slice(0, 3)).toEqual([
      "Character demo with WebGL",
      "Build and test the desktop app",
      "Persi app",
    ]);
    await act(() => button(root, "RAM").props.onClick());
    expect(ownerLabels(root).slice(0, 3)).toEqual([
      "Google Chrome",
      "System and other users",
      "Persi app",
    ]);
  });

  it("filters by kind; system counts as another app", async () => {
    const root = await renderView();
    await act(() => button(root, "Persi tasks").props.onClick());
    expect(ownerLabels(root)).toEqual([
      "Character demo with WebGL",
      "Build and test the desktop app",
      "Review the release notes",
      "Plan the onboarding tour",
    ]);
    await act(() => button(root, "Persi app").props.onClick());
    expect(ownerLabels(root)).toEqual(["Persi app"]);
    await act(() => button(root, "Other apps").props.onClick());
    const others = ownerLabels(root);
    expect(others).toContain("System and other users");
    expect(others).toContain("Google Chrome");
    expect(others).not.toContain("Persi app");
  });

  it("expands a row into its processes, sorted like the table, with the owner's actions", async () => {
    const root = await renderView();
    const toggle = root.findAll(
      (node) => node.type === "button" && node.props.className === "mr-lb-toggle",
    )[0]!;
    expect(toggle.props["aria-expanded"]).toBe(false);
    expect(root.findAll((node) => node.props.className === "mr-lb-proc-name")).toHaveLength(0);
    await act(() => toggle.props.onClick());
    expect(toggle.props["aria-expanded"]).toBe(true);
    const names = root
      .findAll((node) => node.props.className === "mr-lb-proc-name")
      .map((node) => textOf(node));
    expect(names[0]).toBe("Preview tab: Lighthouse Run • Cast studio");
    expect(names).toHaveLength(5);
    const details = root
      .findAll((node) => node.props.className === "mr-lb-proc-detail")
      .map((node) => textOf(node));
    expect(details[0]).toBe("GPU process, software WebGL · PID 15934");
    expect(
      root.findAll((node) => node.props["data-actions-for"] === "thread:thread-light"),
    ).toHaveLength(1);
    // Rows without processes or actions cannot expand.
    const chrome = root.findAll(
      (node) => node.props["data-kind"] === "app" && textOf(node).includes("Google Chrome"),
    )[0]!;
    expect(chrome.findAll((node) => node.type === "button")).toHaveLength(0);
  });

  it("marks other apps with the OTHER badge and flags the hot row in words", async () => {
    const root = await renderView();
    const rows = root.findAll((node) => node.props.className === "mr-lb-owner");
    for (const row of rows.filter((node) => node.props["data-kind"] === "app")) {
      const badge = row.find((node) => node.props.className === "mr-badge");
      expect(textOf(badge)).toBe("Other");
      expect(badge.props["data-badge"]).toBe("other");
    }
    const hot = rows.find((row) => row.props["data-flagged"] === "");
    expect(textOf(hot!)).toContain("Hidden preview tab still drawing");
    const footnote = root.find((node) => node.props.className === "mr-lb-foot mr-muted");
    expect(textOf(footnote)).toContain("physical footprint, as in Activity Monitor");
    expect(textOf(root.find((node) => node.type === "table"))).not.toMatch(/spec\s*with\s*code/i);
  });

  it("names the memory metric of the frame", async () => {
    const root = await renderView({ ...leaderboardSnapshot, memoryMetric: "private" });
    const footnote = root.find((node) => node.props.className === "mr-lb-foot mr-muted");
    expect(textOf(footnote)).toContain("RAM is private bytes.");
  });
});

describe("MachineResourceLeaderboard (AC-10, AC-11)", () => {
  function notice(root: ReactTestInstance): string | null {
    const found = root.findAll((node) => node.props.className === "mr-lb-notice");
    return found.length === 0 ? null : textOf(found[0]!);
  }

  it("holds the full stream only while the section is on screen", async () => {
    await renderLive();
    expect(state.requests.at(-1)).toEqual({
      environmentId: "window-machine",
      detail: "full",
      enabled: false,
    });
    await act(() => observed?.([{ isIntersecting: true }]));
    expect(state.requests.at(-1)?.enabled).toBe(true);
    await act(() => observed?.([{ isIntersecting: false }]));
    expect(state.requests.at(-1)?.enabled).toBe(false);
  });

  it("reads another machine over its own connection", async () => {
    const root = await renderLive();
    await act(() => button(root, "Build box").props.onClick());
    expect(state.requests.at(-1)?.environmentId).toBe("other-machine");
    expect(button(root, "Build box").props["aria-pressed"]).toBe(true);
  });

  it("says why an older machine shows nothing, never an empty table", async () => {
    state.environments = [
      machine("window-machine", "Work Mac", {
        serverConfig: { environment: { capabilities: {} } },
      }),
    ];
    state.snapshot = null;
    const root = await renderLive();
    expect(notice(root)).toBe(
      "Work Mac runs an older version of Persi that does not report its resources. Update it to see them here.",
    );
    expect(root.findAll((node) => node.type === "table")).toHaveLength(0);
  });

  it("says when the session may not read diagnostics, or the machine is offline or unavailable", async () => {
    state.access = "denied";
    state.snapshot = null;
    let root = await renderLive();
    expect(notice(root)).toContain("may not read Work Mac's diagnostics");
    act(() => renderer?.unmount());

    state.access = "granted";
    state.environments = [
      machine("window-machine", "Work Mac", { connection: { phase: "offline" } }),
    ];
    root = await renderLive();
    expect(notice(root)).toContain("Work Mac is not connected");
    act(() => renderer?.unmount());

    state.environments = [machine("window-machine", "Work Mac")];
    state.snapshot = {
      ...leaderboardSnapshot,
      status: "unavailable",
      reason: "The resource monitor is restarting.",
    };
    root = await renderLive();
    expect(notice(root)).toBe(
      "Work Mac cannot read its resources right now: The resource monitor is restarting.",
    );
    expect(root.findAll((node) => node.type === "table")).toHaveLength(0);
  });

  it("scrolls the page to itself, not every ancestor, when it arrives with the pill's link", async () => {
    state.hash = "machine-resources";
    const root = await renderLive();
    expect(root.find((node) => node.type === "section").props.id).toBe("machine-resources");
    expect(landOnPage).toHaveBeenCalledTimes(1);
    expect(landOnPage.mock.calls[0]![1]).toEqual({ smooth: false, margin: 12 });
    // scrollIntoView would also move the clipped shell around the page.
    expect(scrollIntoView).not.toHaveBeenCalled();
    // Leaving the page ends a landing that is still waiting for rows.
    expect(endLanding).not.toHaveBeenCalled();
    act(() => renderer?.unmount());
    renderer = null;
    expect(endLanding).toHaveBeenCalledTimes(1);
  });
});
