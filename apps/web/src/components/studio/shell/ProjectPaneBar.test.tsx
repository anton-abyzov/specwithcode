// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const env = vi.hoisted(() => ({ isElectron: false }));
vi.mock("../../../env", () => env);

import { ProjectPaneBar, type ProjectPaneBarProps } from "./ProjectPaneBar";

let container: HTMLDivElement;
let root: Root;
const props = (overrides: Partial<ProjectPaneBarProps> = {}): ProjectPaneBarProps => ({
  tab: "threads",
  onTabChange: vi.fn(),
  counts: {
    threads: { value: 2, label: "need you", tone: "waiting" },
    artifacts: { value: 1, label: "artifacts" },
  },
  onNewThread: vi.fn(),
  expanded: false,
  onToggleExpanded: vi.fn(),
  onClose: vi.fn(),
  ...overrides,
});
const render = (bar: ProjectPaneBarProps, tools?: ReactNode) =>
  act(() => root.render(<ProjectPaneBar {...bar} tools={tools} />));

beforeEach(() => {
  env.isElectron = false;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("the project panel's header row", () => {
  it("holds the tabs, the tab's tools, expand and close in one row", async () => {
    await render(props(), <button type="button" aria-label="Find a thread" />);
    const rows = container.querySelectorAll(".sws-pane-head");
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect([...row.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent?.trim())).toEqual(
      ["Threads2 need you", "Artifacts1 artifacts", "Board", "Library", "PRs", "Routines"],
    );
    for (const label of [
      "Ask the coordinator for a thread",
      "Find a thread",
      "Expand panel",
      "Hide overview",
    ])
      expect(row.querySelector(`[aria-label="${label}"]`)).not.toBeNull();
    expect(row.classList.contains("drag-region")).toBe(false);
  });
  it("leaves out the Board tab for a project without SpecWeave, also from the arrow keys", async () => {
    const bar = props({ hiddenTabs: ["board"] });
    await render(bar);
    const tabs = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((tab) => tab.dataset.tab)).toEqual([
      "threads",
      "artifacts",
      "library",
      "prs",
      "scheduled",
    ]);
    await act(async () => {
      tabs[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(bar.onTabChange).toHaveBeenCalledWith("artifacts");
  });
  it("asks the coordinator in one click and offers no Plan or Usage items", async () => {
    const bar = props();
    await render(bar);
    const plus = container.querySelector<HTMLButtonElement>(
      '[aria-label="Ask the coordinator for a thread"]',
    )!;
    await act(async () => plus.click());
    expect(bar.onNewThread).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toMatch(/Plan|Usage/);
  });
  it("drags the window from the title row in the desktop app", async () => {
    env.isElectron = true;
    await render(props());
    expect(container.querySelector(".sws-pane-head")?.classList.contains("drag-region")).toBe(true);
  });
  it("moves between tabs with the arrow keys and names the expand state", async () => {
    const bar = props({ tab: "prs", expanded: true });
    await render(bar);
    const selected = container.querySelector<HTMLButtonElement>('[aria-selected="true"]')!;
    expect(selected.dataset.tab).toBe("prs");
    await act(async () =>
      selected.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })),
    );
    expect(bar.onTabChange).toHaveBeenCalledWith("scheduled");
  });
  it("puts Artifacts right after Threads with a neutral count", async () => {
    const bar = props();
    await render(bar);
    const artifacts = container.querySelector<HTMLButtonElement>('[data-tab="artifacts"]')!;
    expect(artifacts.querySelector(".sws-count")?.classList.contains("sws-count-waiting")).toBe(
      false,
    );
    const threads = container.querySelector<HTMLButtonElement>('[data-tab="threads"]')!;
    await act(async () =>
      threads.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })),
    );
    expect(bar.onTabChange).toHaveBeenCalledWith("artifacts");
  });
  it("names the expand state", async () => {
    const bar = props({ tab: "prs", expanded: true });
    await render(bar);
    const restore = container.querySelector<HTMLButtonElement>('[aria-label="Restore panel"]')!;
    expect(restore.getAttribute("aria-pressed")).toBe("true");
    await act(async () => restore.click());
    expect(bar.onToggleExpanded).toHaveBeenCalledTimes(1);
  });
  it("says topics and Persi for the personal assistant", async () => {
    await render(
      props({ personal: true, counts: { threads: { value: 1, label: "threads need you" } } }),
    );
    const words = [
      container.textContent ?? "",
      ...[...container.querySelectorAll("[aria-label]")].map(
        (node) => node.getAttribute("aria-label") ?? "",
      ),
    ].join("\n");
    expect(words).toContain("Topics");
    expect(container.querySelector('[aria-label="Ask Persi for a topic"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Persi panel"]')).not.toBeNull();
    expect(words).not.toMatch(/\bthreads?\b|coordinator/i);
  });
  it("names the routines tab Agenda for the personal assistant only (1682 AC-03)", async () => {
    await render(props({ personal: true }));
    const agenda = container.querySelector<HTMLButtonElement>('[data-tab="scheduled"]')!;
    expect(agenda.querySelector(".sws-pane-tab-label")?.textContent).toBe("Agenda");
    expect(agenda.id).toBe("sws-pane-tab-scheduled");
    expect(agenda.getAttribute("aria-controls")).toBe("sws-pane-scheduled");
    act(() => root.unmount());
    root = createRoot(container);
    await render(props());
    const routines = container.querySelector<HTMLButtonElement>('[data-tab="scheduled"]')!;
    expect(routines.querySelector(".sws-pane-tab-label")?.textContent).toBe("Routines");
    expect(routines.id).toBe("sws-pane-tab-scheduled");
    expect(container.textContent).not.toContain("Agenda");
  });
});
