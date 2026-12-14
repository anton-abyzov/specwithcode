// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { EnvironmentId } from "@specweave-studio/contracts";

import { useViewerOverlayStore } from "~/viewerOverlayStore";

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({}),
}));
vi.mock("~/state/entities", () => ({
  useProject: () => null,
  useThreadShell: () => null,
}));
vi.mock("./chat/ViewerLinkedPane", () => ({
  ViewerLinkedPane: () => <div data-mock-linked="true" />,
  viewerLinkHeader: (target: { kind: string; file?: { path: string } }) => ({
    title: target.file?.path.split("/").at(-1) ?? "PR",
    kind: target.kind === "file" ? "Document" : "Pull request",
    badge: "MD",
    detail: null,
  }),
}));
vi.mock("./chat/ThreadArtifacts", () => ({
  ArtifactViewer: () => null,
  ThreadArtifactStrip: () => null,
  useThreadViewables: () => [],
}));
vi.mock("./chat/OverlayThread", () => ({
  OverlayThread: () => null,
  useThreadCwd: () => null,
}));

import { ToastProvider } from "./ui/toast";
import { ViewerOverlayHost } from "./ViewerOverlayHost";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useViewerOverlayStore.setState({
    active: null,
    linked: null,
    linkedHistory: [],
    linkedFocusHistory: [],
    linkedFrom: null,
    threadCollapsed: false,
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("shows stack depth badge, clickable breadcrumb trail, and offsets top-right toasts below the overlay header", async () => {
  await act(() =>
    root.render(
      <ToastProvider position="top-right">
        <ViewerOverlayHost />
      </ToastProvider>,
    ),
  );

  const viewportClosed = document.querySelector('[data-slot="toast-viewport"]');
  expect(viewportClosed).not.toBeNull();
  expect(viewportClosed?.getAttribute("data-viewer-overlay-open")).toBeNull();

  await act(() => {
    useViewerOverlayStore.getState().open({
      key: "trial-lab",
      title: "trial-lab.html",
      kind: "HTML",
      badge: "HTML",
      detail: null,
      threadRef: null,
      origin: "Interview prep",
      trail: [],
      onBack: null,
    });
  });

  const viewportOpen = document.querySelector('[data-slot="toast-viewport"]');
  expect(viewportOpen?.getAttribute("data-viewer-overlay-open")).toBe("true");
  expect(viewportOpen?.className).toContain("top-[6.5rem]");
  expect(document.querySelector("[data-viewer-depth]")).toBeNull();

  await act(() => {
    useViewerOverlayStore.getState().showLinked({
      kind: "file",
      file: {
        environmentId: "env-1" as EnvironmentId,
        threadRef: null,
        cwd: "/repo",
        path: "docs/field-guide.md",
        line: undefined,
      },
    });
    useViewerOverlayStore.getState().showLinked({
      kind: "file",
      file: {
        environmentId: "env-1" as EnvironmentId,
        threadRef: null,
        cwd: "/repo",
        path: "docs/checklist.md",
        line: undefined,
      },
    });
  });

  const depthBadge = document.querySelector("[data-viewer-depth]");
  expect(depthBadge?.getAttribute("data-viewer-depth")).toBe("3");
  expect(depthBadge?.textContent).toBe("3 levels");

  // Click the base trail button to jump straight back to depth 0.
  const baseButton = Array.from(document.querySelectorAll(".viewer-overlay-crumb-btn")).find(
    (button) => button.textContent === "trial-lab.html",
  ) as HTMLButtonElement | undefined;
  expect(baseButton).toBeDefined();
  await act(() => baseButton!.click());
  expect(useViewerOverlayStore.getState().linked).toBeNull();
  expect(document.querySelector("[data-viewer-depth]")).toBeNull();
});
