// @vitest-environment jsdom
import type { DesignSystemId, DesignSystemSummary, ProjectId } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("~/studio/design", () => ({ design: {} }));
vi.mock("~/studio/designSystemImport", () => ({ designSystemImport: {} }));
vi.mock("~/state/query", () => ({ useEnvironmentQuery: () => null }));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => async () => null }));
vi.mock("~/state/environments", () => ({ usePrimaryEnvironmentId: () => null }));

const {
  ProjectSystemsStrip,
  ProjectSystemsStripView,
  stripDistinctions,
} = await import("./ProjectSystemsStrip");

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
});

const summary = (systemId: string, name: string, tokenCount: number, componentCount: number) =>
  ({
    ref: {
      owner: { kind: "project", environmentId: "host" as never, projectId: "harbor" as ProjectId },
      systemId: systemId as DesignSystemId,
      path: `.specweave/design/systems/${systemId}/system.json`,
    },
    name,
    revision: 3,
    updatedAt: "2026-10-22T10:00:00.000Z",
    tokenCount,
    componentCount,
    sources: [],
    ownerLabel: "Harbor",
  }) satisfies DesignSystemSummary;

const copyOf = (
  system: DesignSystemSummary,
  owner: NonNullable<DesignSystemSummary["copiedFrom"]>["owner"],
): DesignSystemSummary => ({
  ...system,
  copiedFrom: { owner, id: "ec-uikit", revision: 1, copiedAt: "2026-10-22T10:00:00.000Z" },
});
const FROM_PLAYGROUND = { kind: "playground", environmentId: "host" as never } as const;
const FROM_ATLAS = {
  kind: "project",
  environmentId: "host" as never,
  projectId: "atlas" as ProjectId,
} as const;
const ownerTitle = (owner: { readonly kind: string; readonly projectId?: string }) =>
  owner.kind === "playground" ? "Playground" : owner.projectId === "atlas" ? "Atlas" : undefined;

describe("ProjectSystemsStripView", () => {
  it("tells same-named systems apart by where a copy came from, else by folder", () => {
    const systems = [
      summary("ec-uikit", "ec-uikit", 84, 23),
      copyOf(summary("ec-uikit-2", "ec-uikit", 84, 23), FROM_PLAYGROUND),
      copyOf(summary("ec-uikit-3", "EC-UIKIT ", 84, 23), FROM_ATLAS),
      summary("s_dock", "Dock kit", 1, 1),
    ];
    act(() =>
      root.render(
        <ProjectSystemsStripView
          systems={systems}
          canWrite={false}
          onOpen={() => undefined}
          onNew={() => undefined}
          ownerTitle={ownerTitle}
        />,
      ),
    );
    const cards = [...container.querySelectorAll<HTMLElement>('[data-testid="strip-system"]')];
    expect(
      cards.map(
        (card) =>
          card.querySelector('[data-testid="strip-system-distinction"]')?.textContent ?? null,
      ),
    ).toEqual(["Folder ec-uikit", "Copied from Playground", "Copied from Atlas", null]);
    expect(
      cards[0]!.querySelector('[data-testid="strip-system-distinction"]')!.getAttribute("title"),
    ).toBe(".specweave/design/systems/ec-uikit/system.json");
  });

  it("falls back to the folder when two copies came from the same owner", () => {
    const lines = stripDistinctions(
      [
        copyOf(summary("ec-uikit-2", "ec-uikit", 1, 1), FROM_PLAYGROUND),
        copyOf(summary("ec-uikit-3", "ec-uikit", 1, 1), FROM_PLAYGROUND),
        copyOf(summary("kit", "kit", 1, 1), FROM_ATLAS),
        copyOf(summary("kit-2", "kit", 1, 1), { ...FROM_ATLAS, projectId: "gone" as ProjectId }),
      ],
      ownerTitle,
    );
    expect([...lines.values()]).toEqual([
      "Folder ec-uikit-2",
      "Folder ec-uikit-3",
      "Copied from Atlas",
      "Folder kit-2",
    ]);
  });

  it("says when the list is loading or the project has no system", () => {
    const view = (systems: readonly DesignSystemSummary[] | null) =>
      act(() =>
        root.render(
          <ProjectSystemsStripView
            systems={systems}
            canWrite={false}
            onOpen={() => undefined}
            onNew={() => undefined}
          />,
        ),
      );
    view([]);
    expect(container.querySelector('[data-testid="strip-new-system"]')).toBeNull();
  });
});

describe("ProjectSystemsStrip", () => {
  it("shows nothing until this machine is connected", () => {
    act(() => root.render(<ProjectSystemsStrip projectId={"harbor" as ProjectId} canWrite />));
    expect(container.innerHTML).toBe("");
  });
});
