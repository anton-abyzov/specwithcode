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
});
