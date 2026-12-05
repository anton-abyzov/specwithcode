// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { NewProjectFolderDisclosure } from "./NewProjectFolderDisclosure";

let root: Root, container: HTMLDivElement;
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("New project's Folder or repository row (1646)", () => {
  it("starts collapsed with no folder and expands to today's choices", () => {
    const change = vi.fn();
    act(() =>
      root.render(
        <NewProjectFolderDisclosure expanded={false} busy={false} onExpandedChange={change} />,
      ),
    );
    const toggle = container.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("Folder or repository");
    expect(container.textContent).toContain("The project starts without a folder");
    act(() => toggle.click());
    expect(change).toHaveBeenCalledWith(true);
  });

  it("collapses back to no folder from the expanded row", () => {
    const change = vi.fn();
    act(() =>
      root.render(<NewProjectFolderDisclosure expanded busy={false} onExpandedChange={change} />),
    );
    const back = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Start without a folder",
    )!;
    act(() => back.click());
    expect(change).toHaveBeenCalledWith(false);
  });
});
