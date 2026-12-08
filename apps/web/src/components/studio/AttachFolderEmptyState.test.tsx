// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("./shell/ProjectPaneBar", () => ({ ProjectPaneBar: () => <nav data-pane-bar /> }));
const open = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({
  useParams: (options: { select: (params: Record<string, string>) => unknown }) =>
    options.select({}),
}));
vi.mock("../../studio/projectSettingsRequests", () => ({ openProjectSettings: open }));
vi.mock("../settings/useSettingsProjectGroups", () => ({
  useSettingsProjectGroups: () => [
    { projectKey: "logical:research", memberProjects: [{ environmentId: "m4", id: "p1" }] },
  ],
}));
vi.mock("../chat/TimelineDetailMenu", () => ({
  findLogicalProjectKey: (
    groups: { projectKey: string; memberProjects: { environmentId: string; id: string }[] }[],
    ref: { environmentId: string; projectId: string },
  ) =>
    groups.find((group) =>
      group.memberProjects.some(
        (member) => member.environmentId === ref.environmentId && member.id === ref.projectId,
      ),
    )?.projectKey ?? null,
}));
import {
  AttachFolderEmptyState,
  FolderlessPane,
  useAttachProjectFolder,
} from "./AttachFolderEmptyState";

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

describe("the empty state of a project with no folder (1646)", () => {
  it("offers Attach folder or repository, which opens the folder setting", () => {
    const onAttach = vi.fn();
    act(() =>
      root.render(
        <FolderlessPane
          tab="board"
          bar={{} as never}
          title="No folder yet"
          body="The board shows the plan kept in the project's folder or repository."
          onAttach={onAttach}
          disabled={false}
        />,
      ),
    );
    // The pane keeps its tab bar, so the other tabs stay one click away.
    expect(container.querySelector("[data-pane-bar]")).not.toBeNull();
    const panel = container.querySelector('[role="tabpanel"]')!;
    expect(panel.id).toBe("sws-pane-board");
    expect(panel.textContent).toContain("No folder yet");
    const attach = [...panel.querySelectorAll("button")].find(
      (button) => button.textContent === "Attach folder or repository",
    )!;
    act(() => attach.click());
    expect(onAttach).toHaveBeenCalledOnce();
  });

  it("says what is missing without a button where it cannot attach from here", () => {
    act(() =>
      root.render(
        <AttachFolderEmptyState
          title="No folder yet"
          body="No changes to review."
          onAttach={null}
        />,
      ),
    );
    expect(container.textContent).toContain("No changes to review.");
    expect(container.querySelector("button")).toBeNull();
  });

  it("opens Project settings at the project folder row from a thread view", () => {
    open.mockReset();
    function Panel({ projectId }: { projectId: string }) {
      const attach = useAttachProjectFolder({ environmentId: "m4", id: projectId } as never);
      return (
        <AttachFolderEmptyState
          title="No folder yet"
          body="No changes to review."
          onAttach={attach}
        />
      );
    }
    act(() => root.render(<Panel projectId="p1" />));
    act(() => container.querySelector("button")!.click());
    expect(open).toHaveBeenCalledExactlyOnceWith(null, "logical:research", {
      tab: "environment",
      row: "project-folder",
    });
    // A project the sidebar does not list yet: no button that would do nothing.
    act(() => root.render(<Panel projectId="unknown" />));
    expect(container.querySelector("button")).toBeNull();
  });
});
