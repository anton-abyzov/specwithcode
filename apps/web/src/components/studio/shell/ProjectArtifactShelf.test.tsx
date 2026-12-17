// @vitest-environment jsdom
import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const runtime = vi.hoisted(() => ({
  navigate: vi.fn(),
  openLink: vi.fn(async () => undefined),
  viewer: vi.fn(),
  viewerFrom: vi.fn(),
  reads: vi.fn(),
  readFrom: vi.fn(),
  answer: vi.fn(),
  createUrl: vi.fn(async () => "blob:shot"),
  sheetEntry: null as null | {
    id: string;
    label: string;
    icon: null;
    create: () => Promise<{ path: string; title: string } | null>;
  },
}));
vi.mock("@tanstack/react-router", () => ({ useRouter: () => ({ navigate: runtime.navigate }) }));
vi.mock("../../../browser/useOpenLink", () => ({ useOpenLink: () => runtime.openLink }));
vi.mock("../../../assets/assetUrls", () => ({
  useAssetUrlState: (_env: unknown, resource: unknown) =>
    resource === null ? { _tag: "Initial" } : { _tag: "Success", url: "blob:shot" },
  useAssetUrlRefresh: () => runtime.createUrl,
}));
vi.mock("./LibraryFileViewer", () => ({
  LibraryFileViewer: (props: { path: string; environmentId: unknown }) => {
    runtime.viewer(props.path);
    runtime.viewerFrom(props.environmentId);
    return <div data-testid="viewer">{props.path}</div>;
  },
}));
vi.mock("../../files/projectFilesQueryState", () => ({
  useProjectFileReader:
    () => async (env: unknown, _cwd: string, path: string, maxBytes?: number) => {
      runtime.reads(path);
      runtime.readFrom(env, maxBytes);
      return runtime.answer(path);
    },
}));
vi.mock("../../office/newSheetEntry", () => ({ useNewSheetEntry: () => runtime.sheetEntry }));
vi.mock("./newDocumentEntry", () => ({ useNewDocumentEntry: () => null }));
vi.mock("./newDesignEntries", () => ({
  useNewDesignEntries: (project: unknown) =>
    project === undefined
      ? []
      : ["design", "slides", "design-system"].map((id) => ({
          id,
          label: id,
          icon: null,
          create: async () => null,
        })),
}));
vi.mock("./Tip", () => ({ Tip: ({ children }: { children: unknown }) => children }));

import { useRightPanelStore } from "../../../rightPanelStore";
import { artifactPreviewCache } from "../../../studio/artifactPreview";
import { collectProjectArtifacts, type ProjectArtifact } from "../../../studio/projectArtifacts";
import { ArtifactCard, ProjectArtifactShelf } from "./ProjectArtifactShelf";

const env = "env" as EnvironmentId;
const NOW = Date.parse("2026-10-30T12:00:00.000Z");

function sample(pinned: ReadonlySet<string> = new Set()): ProjectArtifact[] {
  return collectProjectArtifacts({
    workspaceRoot: "/work/app",
    library: {
      workspaceRoot: "/work/app",
      specweave: true,
      hub: null,
      hubProblem: null,
      artifacts: [],
      folders: [],
      outputs: [
        {
          path: ".specweave/increments/1148/reports/light.png",
          byteLength: 10,
          modifiedAt: "2026-10-30T11:00:00.000Z",
          increment: "1148",
        },
        {
          path: ".specweave/reports/summary.md",
          byteLength: 10,
          modifiedAt: "2026-10-28T12:00:00.000Z",
          increment: null,
        },
      ],
    },
    designs: [],
    threadArtifacts: [],
    threadOf: (id) => ({ environmentId: env, threadId: id as ThreadId, title: "Shelf thread" }),
    pinned,
  });
}

// Past the time a card must stay near the view before it reads.
const dwell = () => act(async () => new Promise((done) => setTimeout(done, 160)));

let root: Root, container: HTMLDivElement;
const render = (artifacts: ProjectArtifact[], handlers: Partial<Record<string, unknown>> = {}) =>
  act(async () =>
    root.render(
      <ProjectArtifactShelf
        environmentId={env}
        workspaceRoot="/work/app"
        artifacts={artifacts}
        now={NOW}
        onPin={(handlers.onPin as never) ?? vi.fn()}
        onViewAll={(handlers.onViewAll as never) ?? vi.fn()}
        onOpenThread={vi.fn()}
        designProject={handlers.designProject as never}
      />,
    ),
  );

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  artifactPreviewCache.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  vi.clearAllMocks();
  runtime.answer.mockImplementation(async () => ({
    _tag: "contents",
    contents: "---\nid: x\n---\n# Shelf summary\n\nThe **shelf** ships [today](https://x).\n",
  }));
  localStorage.clear();
  runtime.sheetEntry = null;
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

it("keeps New and Import findable in an empty project, and opens what New made", async () => {
  const create = vi.fn(async () => ({
    path: ".specweave/reports/untitled-sheet.sheet.json",
    title: "Untitled sheet",
  }));
  runtime.sheetEntry = { id: "sheet", label: "Sheet", icon: null, create };
  await render([]);
  expect(container.querySelector("[data-artifact-empty]")?.textContent).toContain(
    "Nothing here yet",
  );
  const trigger = container.querySelector<HTMLButtonElement>("[data-artifact-new]")!;
  expect(trigger).not.toBeNull();
  await act(async () => trigger.click());
  const item = document.querySelector<HTMLElement>('[data-artifact-new-item="sheet"]');
  expect(item?.textContent).toBe("Sheet");
  await act(async () => {
    item!.click();
    await new Promise((done) => setTimeout(done, 0));
  });
  expect(create).toHaveBeenCalledOnce();
  expect(runtime.viewer).toHaveBeenLastCalledWith(".specweave/reports/untitled-sheet.sheet.json");
});

describe("with an observer", () => {
  let notify: (near: boolean) => void;
  const observed: Element[] = [];
  beforeEach(() => {
    observed.length = 0;
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: IntersectionObserverCallback) {
          notify = (isIntersecting) =>
            callback(
              observed.map((target) => ({ target, isIntersecting })) as never,
              this as never,
            );
        }
        observe(target: Element) {
          observed.push(target);
        }
        unobserve() {}
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("reads Latest with no count, while View all counts the whole list", async () => {
    const [image, summary] = sample();
    // Data stays off the shelf but counts in the Artifacts tab, and so in View all.
    const data: ProjectArtifact = {
      ...summary!,
      id: "data",
      kind: "data",
      title: "run.json",
      path: ".specweave/reports/run.json",
    };
    await render([image!, summary!, data]);
    const shelf = container.querySelector("section.sws-artifact-shelf")!;
    expect(shelf.getAttribute("aria-label")).toBe("Latest artifacts");
    expect(shelf.querySelector(".sws-artifact-shelf-toggle")?.textContent).toBe("Latest");
    expect(container.querySelectorAll("#sws-artifact-row > li")).toHaveLength(3);
    expect(container.querySelector(".sws-artifact-view-all-card")?.textContent).toBe("View all3");
  });

  it("draws a file outside the project from the machine that wrote it, an excerpt only", async () => {
    runtime.readFrom.mockClear();
    runtime.viewerFrom.mockClear();
    runtime.answer.mockImplementation(async () => ({
      _tag: "contents",
      contents: "# Site checkout\n\nAll passed.",
    }));
    const worker = "worker" as EnvironmentId;
    const outside: ProjectArtifact = {
      ...sample()[0]!,
      id: "file:/evidence/checkout.md",
      kind: "document",
      source: "thread",
      title: "checkout.md",
      path: "/evidence/checkout.md",
      root: null,
      thread: { environmentId: worker, threadId: "t" as ThreadId, title: "T" },
    };
    await render([outside]);
    await act(async () => notify(true));
    await dwell();
    expect(runtime.readFrom).toHaveBeenCalledWith(worker, 32 * 1024);
    expect(container.querySelector(".sws-artifact-page-line")?.textContent).toBe("Site checkout");
    expect(container.textContent).not.toContain("Document");
    await act(async () =>
      container.querySelector<HTMLElement>(".sws-artifact-card button")?.click(),
    );
    expect(runtime.viewerFrom).toHaveBeenCalledWith(worker);
  });

  it("treats no answer as temporary and a server refusal as final", async () => {
    runtime.answer.mockImplementation(async () => ({ _tag: "unavailable" }));
    await render(sample());
    await act(async () => notify(true));
    await dwell();
    expect(runtime.reads).toHaveBeenCalledTimes(1);
    const key = [...container.querySelectorAll(".sws-artifact-facts-title")].map(
      (node) => node.textContent,
    );
    expect(key).toContain("summary.md");
    // Not remembered: another mount tries again.
    await act(async () => root.render(<div />));
    runtime.reads.mockClear();
    runtime.answer.mockImplementation(async () => ({ _tag: "gone" }));
    await render(sample());
    await act(async () => notify(true));
    await dwell();
    expect(runtime.reads).toHaveBeenCalledTimes(1);
    // Remembered: the next mount does not read.
    await act(async () => root.render(<div />));
    runtime.reads.mockClear();
    await render(sample());
    await act(async () => notify(true));
    await dwell();
    expect(runtime.reads).not.toHaveBeenCalled();
  });

  it("asks for a new image URL on each try, and does not remember a failure", async () => {
    runtime.createUrl.mockRejectedValueOnce(new Error("no") as never);
    await render(sample());
    await act(async () => notify(true));
    await dwell();
    expect(runtime.createUrl).toHaveBeenCalledTimes(1);
    expect(container.querySelector(".sws-artifact-thumb-image")).toBeNull();
    await act(async () => root.render(<div />));
    await render(sample());
    await act(async () => notify(true));
    await dwell();
    expect(runtime.createUrl).toHaveBeenCalledTimes(2);
    expect(container.querySelector(".sws-artifact-thumb-image")?.getAttribute("src")).toBe(
      "blob:shot",
    );
  });

  it("keeps a windowed card's size and name, and renders the rest only near the view", async () => {
    const artifact = sample()[0]!;
    const card = (
      <ul>
        <ArtifactCard
          artifact={artifact}
          environmentId={env}
          workspaceRoot="/work/app"
          now={Date.now()}
          onOpen={vi.fn()}
          onPin={vi.fn()}
          windowed
        />
      </ul>
    );
    await act(async () => root.render(card));
    const item = container.querySelector(".sws-artifact-card")!;
    expect(item.hasAttribute("data-far")).toBe(true);
    expect(item.querySelector(".sws-artifact-open")?.getAttribute("aria-label")).toBe("light.png");
    expect(item.querySelector(".sws-artifact-title")).toBeNull();
    expect(item.querySelector(".sws-artifact-actions")).toBeNull();

    await act(async () => notify(true));
    expect(item.hasAttribute("data-far")).toBe(false);
    expect(item.querySelector(".sws-artifact-title")?.textContent).toBe("light.png");
    expect(item.querySelector(".sws-artifact-preview")).not.toBeNull();
    expect(item.querySelector(".sws-artifact-actions")).not.toBeNull();
  });

  it("reads nothing until a card stays near the view, and nothing again after", async () => {
    await render(sample());
    await dwell();
    expect(runtime.reads).not.toHaveBeenCalled();
    expect(container.querySelector(".sws-artifact-page")).toBeNull();
    expect(container.querySelector(".sws-artifact-facts-title")).not.toBeNull();

    // Passing through the view inside the rest time reads nothing.
    await act(async () => notify(true));
    await act(async () => notify(false));
    await dwell();
    expect(runtime.reads).not.toHaveBeenCalled();

    // While the row scrolls nothing reads; once it rests, the card does.
    await act(async () => notify(true));
    const row = container.querySelector(".sws-artifact-row")!;
    for (let step = 0; step < 3; step += 1) {
      await act(async () => new Promise((done) => setTimeout(done, 70)));
      row.dispatchEvent(new Event("scroll"));
    }
    expect(runtime.reads).not.toHaveBeenCalled();
    // A scroll elsewhere, such as a streaming chat, does not hold it back.
    const chat = document.createElement("div");
    document.body.append(chat);
    for (let step = 0; step < 3; step += 1) {
      chat.dispatchEvent(new Event("scroll"));
      await act(async () => new Promise((done) => setTimeout(done, 70)));
    }
    chat.remove();
    expect(runtime.reads).toHaveBeenCalledWith(".specweave/reports/summary.md");
    expect(container.querySelector(".sws-artifact-page-line")?.textContent).toBe("Shelf summary");

    // Scrolled away the page leaves the DOM; coming back paints it from the cache.
    await act(async () => notify(false));
    expect(container.querySelector(".sws-artifact-page")).toBeNull();
    runtime.reads.mockClear();
    await act(async () => notify(true));
    expect(container.querySelector(".sws-artifact-page-line")?.textContent).toBe("Shelf summary");
    await dwell();
    expect(runtime.reads).not.toHaveBeenCalled();
  });
});

describe("a thread's report (1776)", () => {
  const page = "thread-1-01234567-89ab-4cde-8f01-23456789abcd-html";
  const withReport = (): ProjectArtifact[] =>
    collectProjectArtifacts({
      workspaceRoot: "/work/app",
      library: {
        workspaceRoot: "/work/app",
        specweave: true,
        hub: null,
        hubProblem: null,
        artifacts: [],
        folders: [],
        outputs: [
          {
            path: "boards/flow.excalidraw",
            byteLength: 10,
            modifiedAt: "2026-10-30T10:00:00.000Z",
            increment: null,
          },
        ],
        reports: [
          {
            threadId: "thread-1",
            attachmentId: page,
            title: "Morning dashboard",
            publishedAt: "2026-10-30T11:00:00.000Z",
          },
        ],
      },
      designs: [],
      threadArtifacts: [],
      reportThreadOf: (id) => ({
        environmentId: env,
        threadId: id as ThreadId,
        title: "Shelf thread",
      }),
      pinned: new Set(),
    });
  const install = vi.fn(async () => ({ status: "cancelled" as const }));
  const openThread = vi.fn();
  const renderCard = (artifact: ProjectArtifact) =>
    act(async () =>
      root.render(
        <ArtifactCard
          artifact={artifact}
          environmentId={env}
          workspaceRoot="/work/app"
          now={NOW}
          onOpen={vi.fn()}
          onPin={vi.fn()}
          onOpenThread={openThread}
        />,
      ),
    );
  const menuItems = async (title: string) => {
    const trigger = container.querySelector<HTMLButtonElement>(`[aria-label="More for ${title}"]`)!;
    await act(async () => trigger.click());
    return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  };
  afterEach(() => {
    delete (window as { desktopBridge?: unknown }).desktopBridge;
  });

  it("lists a report as a page and offers Install as app in the desktop app", async () => {
    (window as { desktopBridge?: unknown }).desktopBridge = { installArtifactApp: install };
    const report = withReport().find((artifact) => artifact.report !== null)!;
    expect(report.kind).toBe("page");
    await renderCard(report);
    const item = (await menuItems("Morning dashboard")).find((entry) =>
      entry.textContent?.includes("Install as app"),
    );
    expect(item).toBeDefined();
    await act(async () => item!.click());
    expect(install).toHaveBeenCalledWith({
      environmentId: env,
      threadId: "thread-1",
      attachmentId: page,
      title: "Morning dashboard",
    });
  });

  it("offers no install for a whiteboard, nor for a report outside the desktop app", async () => {
    (window as { desktopBridge?: unknown }).desktopBridge = { installArtifactApp: install };
    const board = withReport().find((artifact) => artifact.kind === "whiteboard")!;
    await renderCard(board);
    expect(
      (await menuItems(board.title)).some((entry) => entry.textContent?.includes("Install as app")),
    ).toBe(false);
    await act(async () => root.render(<></>));
    delete (window as { desktopBridge?: unknown }).desktopBridge;
    await renderCard(withReport().find((artifact) => artifact.report !== null)!);
    expect(
      (await menuItems("Morning dashboard")).some((entry) =>
        entry.textContent?.includes("Install as app"),
      ),
    ).toBe(false);
  });

  it("opens a report beside its thread", async () => {
    const report = withReport().find((artifact) => artifact.report !== null)!;
    await act(async () =>
      root.render(
        <ProjectArtifactShelf
          environmentId={env}
          workspaceRoot="/work/app"
          artifacts={[report]}
          now={NOW}
          onPin={vi.fn()}
          onViewAll={vi.fn()}
          onOpenThread={openThread}
        />,
      ),
    );
    if (!container.querySelector('[aria-expanded="true"]')) {
      const toggle = container.querySelector<HTMLButtonElement>("[aria-expanded]");
      if (toggle) await act(async () => toggle.click());
    }
    await act(async () =>
      container.querySelector<HTMLButtonElement>(".sws-artifact-open")!.click(),
    );
    expect(openThread).toHaveBeenCalledWith("thread-1", env);
    const panel = useRightPanelStore.getState().byThreadKey;
    expect(JSON.stringify(panel)).toContain(page);
  });

  it("names another project's file on its card, as the List view does", async () => {
    const report = withReport().find((artifact) => artifact.report !== null)!;
    await renderCard({
      ...report,
      thread: null,
      otherProject: { id: "nested", title: "Tidebreak Run" },
    });
    const label = container.querySelector(".sws-artifact-foot [data-artifact-project]");
    expect(label?.textContent).toBe("Tidebreak Run");
    expect(
      container.querySelector(".sws-artifact-open")?.getAttribute("aria-description"),
    ).toContain("Tidebreak Run");
  });
});
