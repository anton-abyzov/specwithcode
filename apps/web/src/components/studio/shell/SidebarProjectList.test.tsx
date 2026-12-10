// @vitest-environment jsdom
import { DndContext } from "@dnd-kit/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { SidebarProjectSnapshot } from "../../../sidebarProjectGrouping";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...rest }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...(rest as object)}>{children}</a>
  ),
  useRouter: () => ({ routesById: {} }),
  useNavigate: () => () => undefined,
}));
vi.mock("../../ProjectFavicon", () => ({ ProjectFavicon: () => null }));
vi.mock("./Tip", () => ({ Tip: ({ children }: React.PropsWithChildren) => children }));
vi.mock("../../../studio/machineNickname", () => ({
  useMachineNicknames: () => (id: string) => ({ m4: "M4 Max", m1: "Ministorm" })[id] ?? id,
}));

vi.mock("../../../studio/machineIdentity", () => ({
  useMachineIdentities: () => () => ({ color: "teal" }),
}));
vi.mock("../../../state/environments", () => ({ usePrimaryEnvironmentId: () => "m4" }));

const { ProjectRow } = await import("./SidebarProjectList");

const member = (environmentId: string, projectId: string) => ({
  environmentId,
  projectId,
  workspaceRoot: `/work/${environmentId}`,
});
const copy = (environmentId: string, coordinator: string) => ({
  environmentId,
  id: `p-${environmentId}`,
  title: "EasyChamp",
  workspaceRoot: `/work/${environmentId}`,
  workspaceSettings: {
    logicalProject: {
      id: "logical:1",
      title: "EasyChamp",
      members: [member("m4", "p-m4"), member("m1", "p-m1")],
    },
    // A copy that handed its coordinator off names where it went.
    coordinatorBinding:
      environmentId === coordinator
        ? { state: "active", epoch: 1 }
        : {
            state: "transferred",
            epoch: 1,
            successor: { environmentId: coordinator, projectId: `p-${coordinator}` },
          },
  },
});

describe("ProjectRow shared badge", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function render(displayed: ReturnType<typeof copy>) {
    const members = [copy("m4", "m4"), copy("m1", "m4")];
    const group = {
      projectKey: "logical-project:logical:1",
      displayName: "EasyChamp",
      workspaceRoot: displayed.workspaceRoot,
      memberProjects: members,
    } as unknown as SidebarProjectSnapshot;
    await act(async () =>
      root.render(
        <DndContext>
          <ul>
            <ProjectRow
              group={group}
              displayedProject={displayed as never}
              archived={false}
              waiting={0}
              current={false}
              onOpen={() => {}}
              onArchive={() => {}}
            />
          </ul>
        </DndContext>,
      ),
    );
    return container.querySelector<HTMLElement>("[data-shared-project]");
  }

  it("shows the handed-off label as a hover tooltip on a workers' copy", async () => {
    const badge = await render(copy("m1", "m4"));
    expect(badge?.dataset.sharedProject).toBe("workers");
    expect(badge?.getAttribute("title")).toBe("Coordinator on M4 Max");
    expect(badge?.getAttribute("aria-label")).toBe(badge?.getAttribute("title"));
  });
});
