import type {
  DesignSummary,
  EnvironmentId,
  ProjectId,
  ProjectLibrarySnapshot,
  ThreadId,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_ARTIFACT_SORT,
  nextArtifactSort,
  registeredArtifacts,
  sortArtifacts,
  type ArtifactSort,
  artifactKindOfFile,
  artifactFilterOf,
  artifactTypeCounts,
  isRecentArtifact,
  RECENT_ARTIFACT_MS,
  collectProjectArtifacts,
  filterProjectArtifacts,
  isShelfDeliverable,
  projectRelativePath,
  searchArtifacts,
  shelfArtifacts,
  splitProjectArtifacts,
  type ProjectArtifactsInput,
} from "./projectArtifacts";

const ROOT = "/Users/me/app";
const env = "env-1" as EnvironmentId;
const thread = (id: string, title: string) => ({
  environmentId: env,
  threadId: id as ThreadId,
  title,
});

const library = (patch: Partial<ProjectLibrarySnapshot> = {}): ProjectLibrarySnapshot => ({
  workspaceRoot: ROOT,
  specweave: true,
  hub: null,
  hubProblem: null,
  artifacts: [],
  folders: [],
  outputs: [],
  ...patch,
});

const design = (id: string, updatedAt: string, kind: "design" | "slides" = "design") =>
  ({
    ref: {
      owner: { kind: "project", projectId: "p" },
      designId: id,
      path: `.specweave/design/${id}`,
    },
    kind,
    title: `Design ${id}`,
    revision: 1,
    updatedAt,
    pageCount: 1,
    designSystem: null,
    ownerLabel: "App",
    thread: { environmentId: env, threadId: "t-design" },
  }) as unknown as DesignSummary;

const input = (patch: Partial<ProjectArtifactsInput>): ProjectArtifactsInput => ({
  workspaceRoot: ROOT,
  library: null,
  designs: [],
  threadArtifacts: [],
  pinned: new Set(),
  ...patch,
});

describe("collectProjectArtifacts", () => {
  it("merges every source once, pinned first, then newest", () => {
    const artifacts = collectProjectArtifacts(
      input({
        library: library({
          artifacts: [
            {
              id: "h1",
              title: "Release notes",
              location: ".specweave/reports/notes.md",
              kind: "file",
              intentId: null,
              createdAt: "2026-10-01T00:00:00.000Z",
              modifiedAt: "2026-10-02T00:00:00.000Z",
              byteLength: 40,
              missing: false,
            },
          ],
          outputs: [
            {
              path: ".specweave/reports/notes.md",
              byteLength: 40,
              modifiedAt: "2026-10-20T00:00:00.000Z",
              increment: null,
            },
            {
              path: ".specweave/increments/1148-shelf/reports/light.png",
              byteLength: 900,
              modifiedAt: "2026-10-29T00:00:00.000Z",
              increment: "1148-shelf",
            },
          ],
        }),
        designs: [design("d1", "2026-10-25T00:00:00.000Z", "slides")],
        threadArtifacts: [
          {
            thread: thread("t1", "Screenshot thread"),
            entries: [
              {
                id: "file:/Users/me/app/.specweave/increments/1148-shelf/reports/light.png",
                kind: "image",
                name: "light.png",
                path: `${ROOT}/.specweave/increments/1148-shelf/reports/light.png`,
                at: Date.parse("2026-10-30T00:00:00.000Z"),
              },
              // Source files a thread read are not its artifacts.
              { id: "file:x", kind: "code", name: "a.ts", path: `${ROOT}/src/a.ts`, at: 1 },
              // Nor is a link it mentioned.
              { id: "link:x", kind: "link", name: "Docs", url: "https://example.com/docs" },
              {
                id: "link:claude.ai/artifact/abc",
                kind: "native",
                name: "Launch page",
                url: "https://claude.ai/artifact/abc",
                at: Date.parse("2026-10-10T00:00:00.000Z"),
              },
            ],
          },
        ],
        pinned: new Set(["file:.specweave/reports/notes.md"]),
      }),
    );

    expect(artifacts.map((item) => [item.id, item.kind, item.source])).toEqual([
      ["file:.specweave/reports/notes.md", "document", "registered"],
      ["file:.specweave/increments/1148-shelf/reports/light.png", "image", "output"],
      ["design:d1", "slides", "design"],
      ["link:claude.ai/artifact/abc", "page", "thread"],
    ]);
    const [notes, screenshot] = artifacts;
    // The registered title stays; the output's newer date and size are kept.
    expect(notes).toMatchObject({
      title: "Release notes",
      pinned: true,
      updatedAt: Date.parse("2026-10-20T00:00:00.000Z"),
    });
    // The thread that named the output is credited, with its newer date.
    expect(screenshot).toMatchObject({
      byteLength: 900,
      increment: "1148-shelf",
      thread: { title: "Screenshot thread" },
      updatedAt: Date.parse("2026-10-30T00:00:00.000Z"),
    });
  });

  it("lists nothing for an empty project, and undated artifacts last", () => {
    expect(collectProjectArtifacts(input({}))).toEqual([]);
    const artifacts = collectProjectArtifacts(
      input({
        library: library({
          artifacts: [
            {
              id: "l",
              title: "Spec",
              location: "https://example.com/spec",
              kind: "link",
              intentId: null,
              createdAt: "not a date",
              missing: false,
            },
          ],
        }),
        designs: [design("d2", "2026-01-01T00:00:00.000Z")],
      }),
    );
    expect(artifacts.map((item) => item.title)).toEqual(["Design d2", "Spec"]);
  });
});

describe("merging across checkouts", () => {
  it("joins a worktree thread's file to the project's output, and keeps the hub's missing flag", () => {
    const worktree = "/wt/app/1148-x";
    const artifacts = collectProjectArtifacts(
      input({
        library: library({
          artifacts: [
            {
              id: "gone",
              title: "Old notes",
              location: "notes/old.md",
              kind: "file",
              intentId: null,
              createdAt: "2026-10-01T00:00:00.000Z",
              missing: true,
            },
          ],
          outputs: [
            {
              path: ".specweave/reports/r.html",
              byteLength: 5,
              modifiedAt: "2026-10-20T00:00:00.000Z",
              increment: null,
            },
          ],
        }),
        threadArtifacts: [
          {
            thread: { ...thread("t9", "Worktree thread"), root: worktree },
            entries: [
              {
                id: "a",
                kind: "html",
                name: "r.html",
                path: `${worktree}/.specweave/reports/r.html`,
              },
              { id: "b", kind: "markdown", name: "old.md", path: `${ROOT}/notes/old.md` },
              { id: "c", kind: "image", name: "wip.png", path: `${worktree}/out/wip.png:3` },
            ],
          },
        ],
      }),
    );
    const byId = new Map(artifacts.map((item) => [item.id, item]));
    expect(byId.get("file:.specweave/reports/r.html")).toMatchObject({
      path: ".specweave/reports/r.html",
      thread: { title: "Worktree thread" },
    });
    expect(byId.get("file:notes/old.md")?.missing).toBe(true);
    // Not in the project yet: its own artifact, opened from the thread's worktree.
    expect(byId.get("file:t9:out/wip.png")).toMatchObject({ path: "out/wip.png", root: worktree });
    expect(byId.get("file:.specweave/reports/r.html")?.root).toBeNull();
    expect(artifacts).toHaveLength(3);
  });

  it("keeps two threads' unlanded files apart, and reads a worktree inside the project from it", () => {
    const nested = `${ROOT}/.specwithcode/worktrees/1150-b`;
    const artifacts = collectProjectArtifacts(
      input({
        threadArtifacts: [
          {
            thread: { ...thread("ta", "A"), root: "/wt/app/1150-a" },
            entries: [{ id: "a", kind: "html", name: "s.html", path: "/wt/app/1150-a/s.html" }],
          },
          {
            thread: { ...thread("tb", "B"), root: nested },
            entries: [{ id: "b", kind: "html", name: "s.html", path: `${nested}/s.html` }],
          },
        ],
      }),
    );
    expect(artifacts.map((item) => [item.id, item.path, item.root, item.thread?.title])).toEqual(
      expect.arrayContaining([
        ["file:ta:s.html", "s.html", "/wt/app/1150-a", "A"],
        ["file:tb:s.html", "s.html", nested, "B"],
      ]),
    );
    expect(artifacts).toHaveLength(2);
  });
});

describe("artifact types", () => {
  it("reads a file's kind from its name", () => {
    expect(artifactKindOfFile("a/report.html")).toBe("page");
    expect(artifactKindOfFile("a/shot.PNG")).toBe("image");
    expect(artifactKindOfFile("a/run.mp4")).toBe("video");
    expect(artifactKindOfFile("deck.pptx")).toBe("slides");
    expect(artifactKindOfFile("data.json")).toBe("data");
    expect(artifactKindOfFile("notes.md")).toBe("document");
  });
});

describe("helpers", () => {
  it("reads paths from the project root", () => {
    expect(projectRelativePath(`${ROOT}/docs/a.md`, `${ROOT}/`)).toBe("docs/a.md");
    expect(projectRelativePath("./docs/a.md", ROOT)).toBe("docs/a.md");
    expect(projectRelativePath("/tmp/out.png", ROOT)).toBe("/tmp/out.png");
    expect(projectRelativePath("C:\\app\\r\\a.md", "C:\\app")).toBe("r/a.md");
    expect(projectRelativePath("c:\\App\\r\\a.md", "C:\\app")).toBe("r/a.md");
    expect(projectRelativePath("/wt/x/a.md", ROOT, ["/wt/x"])).toBe("a.md");
  });

  it("never lists a pull request, whichever source names it", () => {
    const url = "https://github.com/me/app/pull/7";
    const artifacts = collectProjectArtifacts(
      input({
        library: library({
          artifacts: [
            {
              id: "h1",
              title: "The PR",
              location: url,
              kind: "link",
              intentId: null,
              createdAt: "2026-10-28T00:00:00.000Z",
              missing: false,
            },
          ],
        }),
        threadArtifacts: [
          {
            thread: thread("t1", "Thread"),
            entries: [
              { id: "pr:github.com/me/app#7", kind: "link", name: "#7", url },
              { id: "native:x", kind: "native", name: "#7", url },
            ],
          },
        ],
      }),
    );
    expect(artifacts).toEqual([]);
  });

  it("keeps pull requests out of the hub's registered list", () => {
    const entry = (kind: string, location: string) => ({ kind, location });
    expect(
      registeredArtifacts([
        entry("link", "https://github.com/me/app/pull/7"),
        entry("link", "https://example.com/docs"),
        entry("file", "pull/7"),
      ]).map((item) => item.location),
    ).toEqual(["https://example.com/docs", "pull/7"]);
  });

  it("sorts by a column, with pinned first and missing values last", () => {
    const at = (day: number) => `2026-10-${day}T00:00:00.000Z`;
    const artifacts = collectProjectArtifacts(
      input({
        library: library({
          outputs: [
            { path: "b.md", byteLength: 30, modifiedAt: at(10), increment: null },
            { path: "a10.md", byteLength: 10, modifiedAt: at(12), increment: null },
            { path: "a2.md", byteLength: 20, modifiedAt: at(11), increment: null },
          ],
        }),
        pinned: new Set(["file:b.md"]),
      }),
    );
    const titles = (sort: ArtifactSort) => sortArtifacts(artifacts, sort).map((a) => a.title);
    expect(titles({ column: "name", descending: false })).toEqual(["b.md", "a2.md", "a10.md"]);
    expect(titles({ column: "size", descending: true })).toEqual(["b.md", "a2.md", "a10.md"]);
    expect(titles(DEFAULT_ARTIFACT_SORT)).toEqual(["b.md", "a10.md", "a2.md"]);
    expect(nextArtifactSort(DEFAULT_ARTIFACT_SORT, "modified").descending).toBe(false);
    expect(nextArtifactSort(DEFAULT_ARTIFACT_SORT, "name").descending).toBe(false);
  });
});

describe("shelfArtifacts", () => {
  const output = (path: string, at = "2026-11-08T20:00:00.000Z") => ({
    path,
    byteLength: 10,
    modifiedAt: at,
    increment: ".specweave/increments/0007-bot",
  });
  const collect = (pinned: ReadonlySet<string> = new Set()) =>
    collectProjectArtifacts(
      input({
        pinned,
        library: library({
          artifacts: [
            {
              id: "h1",
              title: "Backtest results",
              location: ".specweave/reports/results.json",
              kind: "file",
              intentId: null,
              createdAt: "2026-11-08T19:00:00.000Z",
              modifiedAt: "2026-11-08T19:00:00.000Z",
              byteLength: 40,
              missing: false,
            },
          ],
          outputs: [
            output(".specweave/increments/0007-bot/reports/task-T-04.txt"),
            output(".specweave/increments/0007-bot/reports/build.log"),
            output(".specweave/increments/0007-bot/reports/metrics.json"),
            output(".specweave/increments/0007-bot/reports/run.py"),
            output(".specweave/increments/0007-bot/reports/summary.md"),
            output(".specweave/increments/0007-bot/reports/report.html"),
            output(".specweave/increments/0007-bot/reports/equity.png"),
            output(".specweave/increments/0007-bot/reports/demo.mp4"),
            output(".specweave/increments/0007-bot/reports/findings.pdf"),
          ],
        }),
      }),
    );
  const titles = (pinned?: ReadonlySet<string>) =>
    shelfArtifacts(collect(pinned)).map((artifact) => artifact.title);

  it("shows deliverables and leaves task logs, code and unregistered data off the shelf", () => {
    expect(titles().toSorted()).toEqual(
      [
        "Backtest results",
        "demo.mp4",
        "equity.png",
        "findings.pdf",
        "report.html",
        "summary.md",
      ].toSorted(),
    );
  });

  it("keeps every log in the full list the Library shows", () => {
    expect(collect().map((artifact) => artifact.title)).toEqual(
      expect.arrayContaining(["task-T-04.txt", "build.log", "metrics.json", "run.py"]),
    );
  });

  it("puts a pinned log back on the shelf", () => {
    const pinned = new Set(["file:.specweave/increments/0007-bot/reports/task-T-04.txt"]);
    expect(titles(pinned)[0]).toBe("task-T-04.txt");
  });

  it("judges a published link and a design by kind, never by path", () => {
    expect(
      isShelfDeliverable({
        ...collect()[0]!,
        kind: "link",
        path: null,
        source: "thread",
        pinned: false,
      }),
    ).toBe(true);
  });
});

describe("the Artifacts tab's types", () => {
  const out = (path: string, modifiedAt = "2026-11-25T00:00:00.000Z") => ({
    path,
    byteLength: 10,
    modifiedAt,
    increment: null,
  });
  const app = {
    installId: "i-1",
    name: "Budget planner",
    environmentId: env,
    threadId: "t-app",
    attachmentId: "a-1",
    title: "budget.html",
    installedAt: "2026-11-25T00:00:00.000Z",
  };
  const all = () =>
    collectProjectArtifacts(
      input({
        library: library({
          outputs: [
            out(".specweave/artifacts/flow.excalidraw"),
            out(".specweave/reports/deck.pptx"),
            out(".specweave/reports/budget.xlsx"),
            out(".specweave/reports/rows.csv"),
            out(".specweave/reports/notes.md", "2026-10-01T00:00:00.000Z"),
            out(".specweave/forms/intake.form.json"),
          ],
        }),
        designs: [
          design("d1", "2026-11-01T00:00:00.000Z"),
          design("s1", "2026-11-02T00:00:00.000Z", "slides"),
        ],
        apps: [app],
        threadOf: (id) => (id === "t-app" ? thread("t-app", "Budget thread") : null),
      }),
    );

  it("lists an installed app as an app with its thread", () => {
    const found = all().find((artifact) => artifact.source === "app")!;
    expect(found.title).toBe("Budget planner");
    expect(found.app?.installId).toBe("i-1");
    expect(found.thread?.title).toBe("Budget thread");
    expect(artifactFilterOf(found)).toBe("apps");
  });

  it("puts Excel and CSV under Sheets, decks under Slides and boards under Whiteboards", () => {
    const byName = new Map(all().map((artifact) => [artifact.title, artifactFilterOf(artifact)]));
    expect(byName.get("budget.xlsx")).toBe("sheets");
    expect(byName.get("rows.csv")).toBe("sheets");
    expect(byName.get("deck.pptx")).toBe("slides");
    expect(byName.get("Design s1")).toBe("slides");
    expect(byName.get("Design d1")).toBe("designs");
    expect(byName.get("flow.excalidraw")).toBe("whiteboards");
  });

  it("counts each type present, All first, in filter order", () => {
    const counts = artifactTypeCounts(all());
    expect(counts[0]).toEqual({ filter: "all", count: all().length });
    const filters = counts.map((chip) => chip.filter);
    expect(filters.indexOf("whiteboards")).toBeLessThan(filters.indexOf("slides"));
    expect(counts.find((chip) => chip.filter === "sheets")?.count).toBe(2);
    expect(counts.find((chip) => chip.filter === "apps")?.count).toBe(1);
    expect(counts.every((chip) => chip.count > 0)).toBe(true);
  });

  it("calls an artifact recent within 7 days, or when pinned", () => {
    const now = Date.parse("2026-11-28T00:00:00.000Z");
    const notes = all().find((artifact) => artifact.title === "notes.md")!;
    const board = all().find((artifact) => artifact.title === "flow.excalidraw")!;
    expect(isRecentArtifact(board, now)).toBe(true);
    expect(isRecentArtifact(notes, now)).toBe(false);
    expect(isRecentArtifact({ ...notes, pinned: true }, now)).toBe(true);
    expect(isRecentArtifact(board, now + RECENT_ARTIFACT_MS)).toBe(false);
  });

  it("lists a spreadsheet a thread wrote, and still leaves its other data files out", () => {
    const made = collectProjectArtifacts(
      input({
        threadArtifacts: [
          {
            thread: thread("t-sheet", "Budget thread"),
            entries: [
              {
                id: "file:b",
                kind: "file",
                name: "budget.xlsx",
                path: `${ROOT}/out/budget.xlsx`,
                at: 2,
              },
              {
                id: "file:d",
                kind: "file",
                name: "dump.json",
                path: `${ROOT}/out/dump.json`,
                at: 1,
              },
            ],
          },
        ],
      }),
    );
    expect(made.map((artifact) => artifact.title)).toEqual(["budget.xlsx"]);
    expect(artifactFilterOf(made[0]!)).toBe("sheets");
  });

  it("finds a type by its label", () => {
    expect(
      searchArtifacts(all(), "sheets")
        .map((artifact) => artifact.title)
        .toSorted(),
    ).toEqual(["budget.xlsx", "rows.csv"]);
    expect(searchArtifacts(all(), "app").some((artifact) => artifact.source === "app")).toBe(true);
  });
});

describe("filterProjectArtifacts", () => {
  const out = (path: string, modifiedAt: string) => ({
    path,
    byteLength: 1,
    modifiedAt,
    increment: null,
  });
  const artifacts = collectProjectArtifacts(
    input({
      library: library({
        outputs: [
          out(".specweave/artifacts/old.excalidraw", "2026-09-01T00:00:00.000Z"),
          out(".specweave/artifacts/new.excalidraw", "2026-11-27T00:00:00.000Z"),
          out(".specweave/reports/budget.xlsx", "2026-11-27T00:00:00.000Z"),
        ],
      }),
    }),
  );
  const now = Date.parse("2026-11-28T00:00:00.000Z");

  it("narrows by type, and counts every type under the search", () => {
    const { visible, chips } = filterProjectArtifacts({
      artifacts,
      query: "",
      type: "whiteboards",
      recent: false,
      now,
    });
    expect(visible.map((artifact) => artifact.title).toSorted()).toEqual([
      "new.excalidraw",
      "old.excalidraw",
    ]);
    expect(chips).toEqual([
      { filter: "all", count: 3 },
      { filter: "whiteboards", count: 2 },
      { filter: "sheets", count: 1 },
    ]);
  });

  it("combines Recent with a type and a search", () => {
    const { visible } = filterProjectArtifacts({
      artifacts,
      query: "excalidraw",
      type: "whiteboards",
      recent: true,
      now,
    });
    expect(visible.map((artifact) => artifact.title)).toEqual(["new.excalidraw"]);
  });

  it("keeps the chosen type's chip at 0 so it can be turned off", () => {
    const { visible, chips } = filterProjectArtifacts({
      artifacts,
      query: "budget",
      type: "whiteboards",
      recent: false,
      now,
    });
    expect(visible).toHaveLength(0);
    expect(chips).toContainEqual({ filter: "whiteboards", count: 0 });
  });
});

describe("reports from the project's threads (1776)", () => {
  const page = (thread: string, n: number) =>
    `${thread}-0000000${n}-0000-4000-8000-00000000000${n}-html`;
  const library = (
    reports: NonNullable<ProjectLibrarySnapshot["reports"]>,
  ): ProjectLibrarySnapshot => ({
    workspaceRoot: ROOT,
    specweave: true,
    hub: null,
    hubProblem: null,
    artifacts: [],
    folders: [],
    outputs: [],
    reports,
  });
  const threadOf = (id: string) =>
    id === "elsewhere"
      ? null
      : { environmentId: env, threadId: id as ThreadId, title: `Thread ${id}` };
  const at = "2026-12-10T10:00:00.000Z";

  it("lists a report as a page of its thread, ready to install", () => {
    const [report] = collectProjectArtifacts({
      workspaceRoot: ROOT,
      library: library([
        { threadId: "t1", attachmentId: page("t1", 1), title: "Weekly", publishedAt: at },
      ]),
      designs: [],
      threadArtifacts: [],
      reportThreadOf: threadOf,
      pinned: new Set(),
    });
    expect(report).toMatchObject({
      kind: "page",
      title: "Weekly",
      updatedAt: Date.parse(at),
      thread: { threadId: "t1" },
      report: { environmentId: env, threadId: "t1", attachmentId: page("t1", 1), title: "Weekly" },
    });
    expect(artifactFilterOf(report!)).toBe("pages");
  });

  it("drops a report of another project's thread or with a page id its thread could not mint", () => {
    const artifacts = collectProjectArtifacts({
      workspaceRoot: ROOT,
      library: library([
        { threadId: "elsewhere", attachmentId: page("elsewhere", 1), title: "A", publishedAt: at },
        { threadId: "t1", attachmentId: page("t2", 2), title: "B", publishedAt: at },
        { threadId: "t1", attachmentId: "../../etc/passwd", title: "C", publishedAt: at },
      ]),
      designs: [],
      threadArtifacts: [],
      reportThreadOf: threadOf,
      pinned: new Set(),
    });
    expect(artifacts).toEqual([]);
  });

  it("lists no report without a lookup for the Library's own machine", () => {
    const artifacts = collectProjectArtifacts({
      workspaceRoot: ROOT,
      library: library([
        { threadId: "t1", attachmentId: page("t1", 1), title: "Weekly", publishedAt: at },
      ]),
      designs: [],
      threadArtifacts: [],
      threadOf,
      pinned: new Set(),
    });
    expect(artifacts).toEqual([]);
  });

  it("keeps the newer page when one report is named twice", () => {
    const [report] = collectProjectArtifacts({
      workspaceRoot: ROOT,
      library: library([
        { threadId: "t1", attachmentId: page("t1", 1), title: "Weekly", publishedAt: at },
        {
          threadId: "t1",
          attachmentId: page("t1", 2),
          title: "Weekly",
          publishedAt: "2026-12-10T12:00:00.000Z",
        },
      ]),
      designs: [],
      threadArtifacts: [],
      reportThreadOf: threadOf,
      pinned: new Set(),
    });
    expect(report!.report!.attachmentId).toBe(page("t1", 2));
  });

  it("shows an installed report once, as its app", () => {
    const artifacts = collectProjectArtifacts({
      workspaceRoot: ROOT,
      library: library([
        { threadId: "t1", attachmentId: page("t1", 1), title: "Weekly", publishedAt: at },
      ]),
      designs: [],
      threadArtifacts: [],
      reportThreadOf: threadOf,
      pinned: new Set(),
      apps: [
        {
          installId: "0123456789abcdef0123456789abcdef",
          name: "Weekly",
          environmentId: env,
          threadId: "t1",
          attachmentId: page("t1", 1),
          title: "Weekly",
          installedAt: at,
        },
      ],
    });
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]!.app).not.toBeNull();
    expect(artifacts[0]!.report).toBeNull();
  });
});

describe("a project file installed as an app (1776)", () => {
  const fileApp = {
    installId: "fedcba9876543210fedcba9876543210",
    name: "Brand board",
    environmentId: env,
    threadId: "project-file",
    attachmentId: "project-file",
    title: "brand.html",
    installedAt: "2026-12-10T00:00:00.000Z",
    source: { kind: "project-file" as const, projectId: "p", path: "reports/brand.html" },
  };

  it("joins the file's own row, which opens the app", () => {
    const artifacts = collectProjectArtifacts(
      input({
        library: library({
          outputs: [
            {
              path: "reports/brand.html",
              byteLength: 10,
              modifiedAt: "2026-12-01T00:00:00.000Z",
              increment: null,
            },
          ],
        }),
        apps: [fileApp],
      }),
    );
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]!.id).toBe("file:reports/brand.html");
    expect(artifacts[0]!.path).toBe("reports/brand.html");
    expect(artifacts[0]!.app?.installId).toBe(fileApp.installId);
    expect(artifacts[0]!.thread).toBeNull();
  });

  it("does not hide a thread's report that shares the file's title", () => {
    const artifacts = collectProjectArtifacts(
      input({
        library: {
          ...library(),
          reports: [
            {
              threadId: "t1",
              attachmentId: "t1-00000001-0000-4000-8000-000000000001-html",
              title: "brand.html",
              publishedAt: "2026-12-02T00:00:00.000Z",
            },
          ],
        },
        reportThreadOf: (id) => (id === "t1" ? thread("t1", "Brand") : null),
        apps: [fileApp],
      }),
    );
    expect(artifacts.map((artifact) => artifact.id).toSorted()).toEqual([
      "file:reports/brand.html",
      "report:t1:brand.html",
    ]);
  });
});

describe("files only other projects' threads worked on (1905)", () => {
  const tidebreak = { projectId: "p-tide" as ProjectId, title: "Tidebreak Run" };
  const foreign = (name: string) => ({
    path: `.specweave/increments/1832/reports/${name}`,
    byteLength: 4,
    modifiedAt: "2026-12-01T00:00:00.000Z",
    increment: "1832",
    project: tidebreak,
  });

  it("lists them apart, each naming its project, found by that name", () => {
    const all = collectProjectArtifacts(
      input({
        library: library({
          outputs: [
            {
              path: ".specweave/reports/own.md",
              byteLength: 2,
              modifiedAt: "2026-11-01T00:00:00.000Z",
              increment: null,
            },
          ],
          otherOutputs: [foreign("plan.md")],
        }),
      }),
    );
    // One flat list for direct callers; the split gives this project's and the others.
    expect(all).toHaveLength(2);
    const { artifacts, others } = splitProjectArtifacts(all);
    expect(artifacts.map((item) => item.title)).toEqual(["own.md"]);
    expect(others).toEqual([
      expect.objectContaining({
        title: "plan.md",
        source: "output",
        increment: "1832",
        otherProject: { id: "p-tide", title: "Tidebreak Run" },
      }),
    ]);
    expect(searchArtifacts(all, "tidebreak").map((item) => item.title)).toEqual(["plan.md"]);
    expect(
      sortArtifacts(all, { column: "thread", descending: false }).map((item) => item.title),
    ).toEqual(["plan.md", "own.md"]);
  });

  it("counts a file as this project's once its thread named it, the hub registered it or it is pinned", () => {
    const named = foreign("named.png");
    const registered = foreign("registered.md");
    const pinned = foreign("pinned.html");
    const all = collectProjectArtifacts(
      input({
        library: library({
          artifacts: [
            {
              id: "r",
              title: "Registered",
              location: registered.path,
              kind: "file",
              intentId: null,
              createdAt: "2026-10-01T00:00:00.000Z",
              missing: false,
            },
          ],
          otherOutputs: [named, registered, pinned, foreign("other.md")],
        }),
        threadArtifacts: [
          {
            thread: thread("t1", "Our thread"),
            entries: [{ id: "a", kind: "image", name: "named.png", path: `${ROOT}/${named.path}` }],
          },
        ],
        pinned: new Set([`file:${pinned.path}`]),
      }),
    );
    const { artifacts, others } = splitProjectArtifacts(all);
    expect(others.map((item) => item.title)).toEqual(["other.md"]);
    expect(artifacts.map((item) => item.id).toSorted()).toEqual(
      [`file:${named.path}`, `file:${pinned.path}`, `file:${registered.path}`].toSorted(),
    );
    expect(artifacts.every((item) => item.otherProject === undefined)).toBe(true);
  });
});
