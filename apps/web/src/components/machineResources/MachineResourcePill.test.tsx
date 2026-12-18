import type { MachineResourceSnapshot, MachineResourceSummary } from "@specweave-studio/contracts";
import type { ReactElement, ReactNode } from "react";
import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  summary: null as MachineResourceSummary | null,
  snapshot: null as MachineResourceSnapshot | null,
  openChat: vi.fn(async () => undefined),
  navigate: vi.fn(async () => undefined),
  requests: [] as Array<{ environmentId: string | null; detail: string; enabled: boolean }>,
}));

vi.mock("../../lib/machineResourcesState", () => ({
  useMachineResources: (environmentId: string | null, detail: string, enabled = true) => {
    state.requests.push({ environmentId, detail, enabled });
    return {
      supported: state.summary !== null,
      summary: state.summary,
      snapshot: detail === "full" && enabled ? state.snapshot : null,
      error: null,
    };
  },
}));
vi.mock("../../state/environments", () => ({ usePrimaryEnvironmentId: () => "window-machine" }));
vi.mock("../sidebar/SidebarWindowMachine", () => ({ useWindowMachineName: () => "Work Mac" }));
vi.mock("../../hooks/useOpenChat", () => ({ useOpenChat: () => state.openChat }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => state.navigate }));
vi.mock("../ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => children,
  PopoverTrigger: ({ render }: { render: ReactElement }) => render,
  PopoverPopup: ({
    children,
    "aria-label": label,
  }: {
    children: ReactNode;
    "aria-label": string;
  }) => (
    <div role="dialog" aria-label={label}>
      {children}
    </div>
  ),
}));

import {
  hotAppSummary,
  hotThreadSummary,
  leaderboardSnapshot,
  quietSummary,
  unavailableSummary,
} from "./machineResources.fixtures";
import { MachineResourcePill } from "./MachineResourcePill";

let renderer: ReactTestRenderer | null = null;

async function render(summary: MachineResourceSummary | null) {
  state.summary = summary;
  await act(() => {
    renderer = create(<MachineResourcePill />);
  });
  return renderer!;
}

function text(node: ReactTestInstance): string {
  return node.children.map((child) => (typeof child === "string" ? child : text(child))).join("");
}

function pill(tree: ReactTestRenderer) {
  return tree.root.find(
    (node) => node.type === "button" && node.props.className?.includes("mr-pill"),
  );
}

function buttonNamed(tree: ReactTestRenderer, name: string) {
  // The first match: owners are listed by CPU, so the hot one comes first.
  return tree.root.findAll((node) => node.type === "button" && text(node) === name)[0]!;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  state.openChat.mockClear();
  state.navigate.mockClear();
  state.requests.length = 0;
  state.snapshot = null;
});
afterEach(async () => {
  await act(() => renderer?.unmount());
  renderer = null;
  vi.unstubAllGlobals();
});

describe("MachineResourcePill (AC-09)", () => {
  it("asks for the window machine's summary, not a full snapshot", async () => {
    await render(quietSummary);
    expect(
      state.requests.filter((request) => request.enabled && request.detail === "full"),
    ).toEqual([]);
    expect(state.requests[0]).toEqual({
      environmentId: "window-machine",
      detail: "summary",
      enabled: true,
    });
  });

  it("renders nothing for a server without the stream or with no sample", async () => {
    expect((await render(null)).toJSON()).toBeNull();
    await act(() => renderer?.unmount());
    expect((await render(unavailableSummary)).toJSON()).toBeNull();
  });

  it("is a quiet meter with cores and the memory metric in its accessible name", async () => {
    const button = pill(await render(quietSummary));
    expect(button.props["data-tone"]).toBe("quiet");
    expect(text(button)).toBe("8% CPU · 31% RAM");
    expect(button.props["aria-label"]).toBe(
      "Machine resources: 1.4 of 18 cores busy, 39.7 of 128 GB system RAM in use (physical footprint)",
    );
  });

  it("names a hot Persi task and lets the popover open its thread in its own project", async () => {
    const tree = await render(hotThreadSummary);
    const button = pill(tree);
    expect(button.props["data-tone"]).toBe("hot-persi");
    expect(text(button)).toBe("Lighthouse Run preview · 12.4 cores");
    expect(button.props["aria-label"]).toBe(
      "Machine resources: Character demo with WebGL uses 12.4 of 18 cores",
    );
    const dialog = tree.root.find((node) => node.props.role === "dialog");
    expect(dialog.props["aria-label"]).toBe("Machine resources");
    expect(text(dialog)).toContain("Work Mac · 18 cores · 128 GB RAM");
    expect(text(dialog)).toContain("Hidden preview tab still drawing");
    // Read-only: navigation only, no stop or pause controls.
    const labels = tree.root
      .findAll((node) => node.type === "button" && node !== button)
      .map((node) => text(node));
    expect(labels.filter((label) => /stop|pause|close|kill/i.test(label))).toEqual([]);
    expect(labels).toContain("Open thread");
    expect(labels).toContain("Open leaderboard");
    await act(() => buttonNamed(tree, "Open thread").props.onClick());
    expect(state.openChat).toHaveBeenCalledWith({
      environmentId: "window-machine",
      threadId: "thread-light",
      projectId: "project-light",
    });
  });

  it("opens a row onto its busiest processes and keeps it open across readings", async () => {
    const tree = await render(hotThreadSummary);
    const toggle = () =>
      tree.root.find(
        (node) =>
          node.type === "button" &&
          node.props["aria-label"]?.startsWith("Character demo with WebGL:"),
      );
    expect(toggle().props["aria-expanded"]).toBe(false);
    // Closed rows cost nothing: only the summary is asked for.
    const fullStreams = () =>
      state.requests.filter((request) => request.detail === "full" && request.enabled).length;
    expect(fullStreams()).toBe(0);
    const popoverBefore = tree.root.find((node) => node.props.className === "mr-popover");
    await act(() => toggle().props.onClick());
    expect(toggle().props["aria-expanded"]).toBe(true);
    expect(fullStreams()).toBeGreaterThan(0);
    // The same popover element, not a rebuilt one: focus and scroll position stay.
    expect(tree.root.find((node) => node.props.className === "mr-popover")).toBe(popoverBefore);
    const dialog = tree.root.find((node) => node.props.role === "dialog");
    expect(text(dialog)).toContain("Reading processes…");

    state.snapshot = leaderboardSnapshot;
    await act(() => renderer!.update(<MachineResourcePill />));
    const list = tree.root.find(
      (node) => node.type === "ul" && node.props["aria-label"]?.startsWith("Processes of"),
    );
    const names = list.findAllByType("li").map((row) => text(row.children[0] as ReactTestInstance));
    // Busiest first, four at most, the rest one click away.
    expect(names).toEqual([
      "Preview tab: Lighthouse Run • Cast studio",
      "Preview tab renderer",
      "codex app-server",
      "node server.mjs",
    ]);
    expect(text(dialog)).toContain("The agent is idle. Processes it started are still running.");
    expect(text(dialog)).toContain("and 6 smaller, counted in the total");
    await act(() => buttonNamed(tree, "Show 1 more").props.onClick());
    expect(list.findAllByType("li")).toHaveLength(5);
    // Opening the row never opened the thread.
    expect(state.openChat).not.toHaveBeenCalled();
    // A new reading keeps the row open.
    state.summary = { ...hotThreadSummary };
    await act(() => renderer!.update(<MachineResourcePill />));
    expect(toggle().props["aria-expanded"]).toBe(true);
    await act(() => toggle().props.onClick());
    expect(toggle().props["aria-expanded"]).toBe(false);
  });

  it("marks a hot app as not Persi and links to the leaderboard", async () => {
    const tree = await render(hotAppSummary);
    const button = pill(tree);
    expect(button.props["data-tone"]).toBe("hot-other");
    expect(text(button)).toBe("Google Chrome · 6.0 cores · not Persi");
    expect(button.props["aria-label"]).toContain("not started by Persi");
    await act(() => buttonNamed(tree, "Open leaderboard").props.onClick());
    expect(state.navigate).toHaveBeenCalledWith({
      to: "/",
      hash: "machine-resources",
      hashScrollIntoView: false,
    });
  });
});
