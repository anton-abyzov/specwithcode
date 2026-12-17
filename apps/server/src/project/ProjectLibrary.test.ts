// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import type { ProjectId } from "@specweave-studio/contracts";

import {
  addProjectLibraryArtifact,
  readProjectLibrary,
  forgetOfficeScans,
  scanOfficeFiles,
} from "./ProjectLibrary.ts";

const roots: string[] = [];
async function project(options: { specweave?: boolean; hub?: unknown } = {}) {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "studio-library-"));
  roots.push(root);
  if (options.specweave !== false) {
    await NodeFSP.mkdir(NodePath.join(root, ".specweave/project"), { recursive: true });
    await NodeFSP.writeFile(NodePath.join(root, ".specweave/config.json"), "{}");
  }
  if (options.hub !== undefined) {
    await NodeFSP.writeFile(
      NodePath.join(root, ".specweave/project/hub.json"),
      JSON.stringify(options.hub, null, 2),
    );
  }
  return root;
}
const hub = (artifacts: unknown[] = [], revision = 3) => ({
  version: 1,
  revision,
  updatedAt: "2026-09-22T03:46:26.988Z",
  name: "SpecWeave workspace",
  goal: "Ship",
  context: "",
  artifacts,
  routines: [],
});

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => NodeFSP.rm(root, { recursive: true, force: true })),
  );
});

describe("readProjectLibrary", () => {
  it("lists hub artifacts with their file state and the SpecWeave folders that exist", async () => {
    const root = await project({
      hub: hub([
        {
          id: "a",
          title: "Video analysis",
          location: ".specweave/reports/video.md",
          kind: "file",
          intentId: null,
          createdAt: "2026-09-22T03:46:26.987Z",
        },
        {
          id: "b",
          title: "Gone",
          location: "missing.md",
          kind: "file",
          intentId: null,
          createdAt: "2026-09-22T03:46:26.987Z",
        },
        {
          id: "c",
          title: "Docs site",
          location: "https://spec-weave.com/",
          kind: "link",
          intentId: null,
          createdAt: "2026-09-22T03:46:26.987Z",
        },
      ]),
    });
    await NodeFSP.mkdir(NodePath.join(root, ".specweave/reports"), { recursive: true });
    await NodeFSP.writeFile(NodePath.join(root, ".specweave/reports/video.md"), "# Video\n");

    const library = await readProjectLibrary(root);

    expect(library.specweave).toBe(true);
    expect(library.hub).toEqual({
      name: "SpecWeave workspace",
      revision: 3,
      updatedAt: "2026-09-22T03:46:26.988Z",
    });
    expect(library.artifacts.map((item) => [item.id, item.missing, item.byteLength])).toEqual([
      ["a", false, 8],
      ["b", true, undefined],
      ["c", false, undefined],
    ]);
    expect(library.folders.map((folder) => folder.label)).toEqual(["Reports"]);
  });

  it("reports a corrupt hub instead of failing the Library", async () => {
    const root = await project();
    await NodeFSP.writeFile(NodePath.join(root, ".specweave/project/hub.json"), "{nope");
    const library = await readProjectLibrary(root);
    expect(library.hub).toBeNull();
    expect(library.hubProblem).toMatch(/corrupt/);
  });

  it("treats a folder without SpecWeave as an empty Library", async () => {
    const root = await project({ specweave: false });
    const library = await readProjectLibrary(root);
    expect(library).toMatchObject({ specweave: false, hub: null, artifacts: [], folders: [] });
  });

  it("lists output files from reports folders, newest first, without following symlinks", async () => {
    const root = await project();
    const write = async (relative: string, at: number) => {
      const file = NodePath.join(root, relative);
      await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
      await NodeFSP.writeFile(file, "x".repeat(10));
      await NodeFSP.utimes(file, at, at);
    };
    await write(".specweave/reports/threads/summary.md", 1_800_000_000);
    await write(".specweave/increments/1148-shelf/reports/light.png", 1_800_000_300);
    await write(".specweave/increments/1148-shelf/reports/run/dark.png", 1_800_000_200);
    await write(".specweave/increments/1148-shelf/spec.md", 1_800_000_400);
    await write(".specweave/reports/.hidden.md", 1_800_000_500);
    const outside = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "studio-outside-"));
    roots.push(outside);
    await NodeFSP.writeFile(NodePath.join(outside, "secret.txt"), "secret");
    await NodeFSP.symlink(outside, NodePath.join(root, ".specweave/reports/linked"));
    await NodeFSP.symlink(
      NodePath.join(outside, "secret.txt"),
      NodePath.join(root, ".specweave/reports/secret.txt"),
    );

    const library = await readProjectLibrary(root);
    expect(library.outputs).toEqual([
      {
        path: ".specweave/increments/1148-shelf/reports/light.png",
        byteLength: 10,
        modifiedAt: new Date(1_800_000_300_000).toISOString(),
        increment: "1148-shelf",
      },
      {
        path: ".specweave/increments/1148-shelf/reports/run/dark.png",
        byteLength: 10,
        modifiedAt: new Date(1_800_000_200_000).toISOString(),
        increment: "1148-shelf",
      },
      {
        path: ".specweave/reports/threads/summary.md",
        byteLength: 10,
        modifiedAt: new Date(1_800_000_000_000).toISOString(),
        increment: null,
      },
    ]);
  });

  it("lists sheets and whiteboards in the artifacts folder and its subfolders", async () => {
    const root = await project();
    const file = NodePath.join(root, ".specweave/artifacts/budget.sheet.json");
    await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
    await NodeFSP.writeFile(file, "x".repeat(10));
    await NodeFSP.utimes(file, 1_800_000_000, 1_800_000_000);
    const nested = NodePath.join(root, ".specweave/artifacts/team/q4/flow.excalidraw");
    await NodeFSP.mkdir(NodePath.dirname(nested), { recursive: true });
    await NodeFSP.writeFile(nested, "x");
    await NodeFSP.utimes(nested, 1_700_000_000, 1_700_000_000);
    // Hidden folders stay out, as everywhere in the Library.
    await NodeFSP.mkdir(NodePath.join(root, ".specweave/artifacts/.cache"));
    await NodeFSP.writeFile(NodePath.join(root, ".specweave/artifacts/.cache/x.excalidraw"), "x");

    const library = await readProjectLibrary(root);
    expect(library.outputs).toEqual([
      {
        path: ".specweave/artifacts/budget.sheet.json",
        byteLength: 10,
        modifiedAt: new Date(1_800_000_000_000).toISOString(),
        increment: null,
      },
      {
        path: ".specweave/artifacts/team/q4/flow.excalidraw",
        byteLength: 1,
        modifiedAt: new Date(1_700_000_000_000).toISOString(),
        increment: null,
      },
    ]);
  });

  it("keeps every whiteboard listed next to more reports than the report limit", async () => {
    const root = await project();
    const reports = NodePath.join(root, ".specweave/reports");
    const boards = NodePath.join(root, ".specweave/artifacts");
    await NodeFSP.mkdir(reports, { recursive: true });
    await NodeFSP.mkdir(boards, { recursive: true });
    const old = 1_700_000_000;
    for (let index = 0; index < 150; index += 1) {
      const board = NodePath.join(boards, `board-${index}.excalidraw`);
      await NodeFSP.writeFile(board, "x");
      await NodeFSP.utimes(board, old, old);
    }
    for (let index = 0; index < 130; index += 1) {
      await NodeFSP.writeFile(NodePath.join(reports, `report-${index}.md`), "x");
    }

    const outputs = (await readProjectLibrary(root)).outputs ?? [];
    expect(outputs.filter((item) => item.path.endsWith(".excalidraw"))).toHaveLength(150);
    expect(outputs.filter((item) => item.path.endsWith(".md"))).toHaveLength(120);
  });

  it("finds a new file in an old increment's subfolder past a large reports tree", async () => {
    const root = await project();
    const bulk = NodePath.join(root, ".specweave/reports/bulk");
    await NodeFSP.mkdir(bulk, { recursive: true });
    await Promise.all(
      Array.from({ length: 4100 }, (_, index) =>
        NodeFSP.writeFile(NodePath.join(bulk, `old-${index}.md`), "x"),
      ),
    );
    const old = 1_700_000_000;
    for (const name of await NodeFSP.readdir(bulk)) {
      await NodeFSP.utimes(NodePath.join(bulk, name), old, old);
    }
    await NodeFSP.utimes(bulk, old, old);
    const run = NodePath.join(root, ".specweave/increments/0900-x/reports/run");
    await NodeFSP.mkdir(run, { recursive: true });
    await NodeFSP.utimes(NodePath.join(root, ".specweave/increments/0900-x/reports"), old, old);
    await NodeFSP.writeFile(NodePath.join(run, "new.png"), "png");

    const outputs = (await readProjectLibrary(root)).outputs ?? [];
    expect(outputs).toHaveLength(120);
    expect(outputs[0]?.path).toBe(".specweave/increments/0900-x/reports/run/new.png");
  });

  it("finds a report rewritten in place in an old folder behind 120 newer files", async () => {
    const root = await project();
    const recent = NodePath.join(root, ".specweave/reports");
    await NodeFSP.mkdir(recent, { recursive: true });
    const hourAgo = Date.now() / 1000 - 3600;
    for (let index = 0; index < 130; index += 1) {
      const file = NodePath.join(recent, `recent-${index}.md`);
      await NodeFSP.writeFile(file, "x");
      await NodeFSP.utimes(file, hourAgo, hourAgo);
    }
    const old = NodePath.join(root, ".specweave/increments/1100-x/reports");
    await NodeFSP.mkdir(old, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(old, "report.html"), "v1");
    const week = Date.now() / 1000 - 7 * 86_400;
    await NodeFSP.utimes(old, week, week);
    // Rewritten in place: the file is new, its folder keeps last week's time.
    await NodeFSP.writeFile(NodePath.join(old, "report.html"), "v2");
    await NodeFSP.utimes(old, week, week);

    const outputs = (await readProjectLibrary(root)).outputs ?? [];
    expect(outputs[0]?.path).toBe(".specweave/increments/1100-x/reports/report.html");
  });

  it("lists no outputs through a symlinked .specweave", async () => {
    const real = await project();
    await NodeFSP.mkdir(NodePath.join(real, ".specweave/reports"), { recursive: true });
    await NodeFSP.writeFile(NodePath.join(real, ".specweave/reports/a.md"), "a");
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "studio-library-"));
    roots.push(root);
    await NodeFSP.symlink(NodePath.join(real, ".specweave"), NodePath.join(root, ".specweave"));
    expect((await readProjectLibrary(root)).outputs).toEqual([]);
  });
});

describe("readProjectLibrary safety", () => {
  const link = (id: string, location: string) => ({
    id,
    title: id,
    location,
    kind: "link",
    intentId: null,
    createdAt: "2026-09-22T03:46:26.988Z",
  });

  it("never offers a link that is not plain HTTPS, and lists a repeated id once", async () => {
    const root = await project({
      hub: hub([
        link("00000000-0000-4000-8000-000000000001", "javascript:alert(1)"),
        link("00000000-0000-4000-8000-000000000002", "https://user:pw@example.com/"),
        link("00000000-0000-4000-8000-000000000003", "https://spec-weave.com/"),
        link("00000000-0000-4000-8000-000000000003", "https://spec-weave.com/again"),
      ]),
    });
    const library = await readProjectLibrary(root);
    expect(library.artifacts.map((item) => [item.location, item.missing])).toEqual([
      ["javascript:alert(1)", true],
      ["https://user:pw@example.com/", true],
      ["https://spec-weave.com/", false],
    ]);
  });

  it("refuses a symlinked project folder, as the CLI does", async () => {
    const root = await project({ hub: hub() });
    const elsewhere = await project({ hub: hub([], 9) });
    await NodeFSP.rm(NodePath.join(root, ".specweave/project"), { recursive: true });
    await NodeFSP.symlink(
      NodePath.join(elsewhere, ".specweave/project"),
      NodePath.join(root, ".specweave/project"),
    );
    const library = await readProjectLibrary(root);
    expect(library.hub).toBeNull();
    expect(library.hubProblem).toMatch(/symlink/);
    await expect(
      addProjectLibraryArtifact(root, {
        title: "N",
        location: "https://spec-weave.com/",
        expectedRevision: 9,
      }),
    ).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("addProjectLibraryArtifact", () => {
  it("appends a file artifact, bumps the revision and keeps the CLI's fields", async () => {
    const root = await project({ hub: hub() });
    await NodeFSP.writeFile(NodePath.join(root, "notes.md"), "notes");

    const library = await addProjectLibraryArtifact(root, {
      title: " Notes ",
      location: "./notes.md",
      expectedRevision: 3,
    });

    expect(library.hub?.revision).toBe(4);
    expect(library.artifacts).toHaveLength(1);
    expect(library.artifacts[0]).toMatchObject({
      title: "Notes",
      location: "notes.md",
      kind: "file",
    });
    const stored = JSON.parse(
      await NodeFSP.readFile(NodePath.join(root, ".specweave/project/hub.json"), "utf8"),
    );
    expect(Object.keys(stored)).toEqual([
      "version",
      "revision",
      "updatedAt",
      "name",
      "goal",
      "context",
      "artifacts",
      "routines",
    ]);
    expect(Object.keys(stored.artifacts[0])).toEqual([
      "id",
      "title",
      "location",
      "kind",
      "intentId",
      "createdAt",
    ]);
    await expect(
      NodeFSP.access(NodePath.join(root, ".specweave/project/hub.json.lock")),
    ).rejects.toThrow();
  });

  it("creates the hub on first add and normalizes HTTPS links", async () => {
    const root = await project();
    const library = await addProjectLibraryArtifact(root, {
      title: "Site",
      location: "https://spec-weave.com",
      expectedRevision: 0,
    });
    expect(library.hub?.revision).toBe(1);
    expect(library.artifacts[0]).toMatchObject({
      kind: "link",
      location: "https://spec-weave.com/",
    });
  });

  it("refuses a stale revision, a held lock, paths outside the project and non-SpecWeave folders", async () => {
    const root = await project({ hub: hub() });
    await NodeFSP.writeFile(NodePath.join(root, "notes.md"), "notes");
    await expect(
      addProjectLibraryArtifact(root, { title: "N", location: "notes.md", expectedRevision: 2 }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      addProjectLibraryArtifact(root, {
        title: "N",
        location: "../outside.md",
        expectedRevision: 3,
      }),
    ).rejects.toMatchObject({ code: "invalid" });
    await expect(
      addProjectLibraryArtifact(root, {
        title: "N",
        location: "https://user:pw@example.com",
        expectedRevision: 3,
      }),
    ).rejects.toMatchObject({ code: "invalid" });
    await NodeFSP.writeFile(NodePath.join(root, ".specweave/project/hub.json.lock"), "{}");
    await expect(
      addProjectLibraryArtifact(root, { title: "N", location: "notes.md", expectedRevision: 3 }),
    ).rejects.toMatchObject({ code: "conflict" });
    // A lock someone else holds is theirs to remove.
    await expect(
      NodeFSP.access(NodePath.join(root, ".specweave/project/hub.json.lock")),
    ).resolves.toBeUndefined();

    const plain = await project({ specweave: false });
    await expect(
      addProjectLibraryArtifact(plain, { title: "N", location: "x", expectedRevision: 0 }),
    ).rejects.toMatchObject({ code: "not_specweave" });
  });

  it("refuses a link the CLI would store past its 2,000-character limit", async () => {
    const root = await project({ hub: hub() });
    // Spaces count once here but grow to %20 once normalized.
    const location = `https://example.com/${"a b".repeat(600)}`;
    expect(location.length).toBeLessThan(2000);
    await expect(
      addProjectLibraryArtifact(root, { title: "Long", location, expectedRevision: 3 }),
    ).rejects.toMatchObject({ code: "invalid" });
    const stored = JSON.parse(
      await NodeFSP.readFile(NodePath.join(root, ".specweave/project/hub.json"), "utf8"),
    );
    expect(stored.revision).toBe(3);
    await expect(
      NodeFSP.access(NodePath.join(root, ".specweave/project/hub.json.lock")),
    ).rejects.toThrow();
  });
});

describe("office files anywhere in the project (1728)", () => {
  const write = async (root: string, relative: string, text = "{}") => {
    await NodeFSP.mkdir(NodePath.dirname(NodePath.join(root, relative)), { recursive: true });
    await NodeFSP.writeFile(NodePath.join(root, relative), text);
  };

  it("lists boards, sheets and forms in a project without SpecWeave", async () => {
    const root = await project({ specweave: false });
    await write(root, "course/extras/transistor-binary/diagrams/logic-gates.excalidraw");
    await write(root, "course/extras/transistor-binary/diagrams/logic-gates.png");
    await write(root, "budget.sheet.json");
    await write(root, "forms/signup.form.json");
    await write(root, "notes.json");
    const library = await readProjectLibrary(root);
    expect(library.specweave).toBe(false);
    expect(library.outputs?.map((file) => file.path).toSorted()).toEqual([
      "budget.sheet.json",
      "course/extras/transistor-binary/diagrams/logic-gates.excalidraw",
      "forms/signup.form.json",
    ]);
    expect(library.outputsTruncated).toBeUndefined();
  });

  it("lists them next to the artifacts folder, each file once", async () => {
    const root = await project();
    await write(root, ".specweave/artifacts/plan.excalidraw");
    await write(root, "docs/flow.excalidraw");
    const paths = (await readProjectLibrary(root)).outputs?.map((file) => file.path) ?? [];
    expect(paths.toSorted()).toEqual([
      ".specweave/artifacts/plan.excalidraw",
      "docs/flow.excalidraw",
    ]);
  });

  it("skips hidden, dependency and build folders, symlinks and nested checkouts", async () => {
    const root = await project({ specweave: false });
    const outside = await project({ specweave: false });
    await write(outside, "secret.excalidraw");
    await write(root, "kept/a.excalidraw");
    for (const skipped of [".cache", "node_modules/pkg", "dist", "build", "target", "vendor"])
      await write(root, `${skipped}/x.excalidraw`);
    await write(root, "repositories/other/.git/HEAD", "ref");
    await write(root, "repositories/other/board.excalidraw");
    await NodeFSP.symlink(outside, NodePath.join(root, "linked"), "dir");
    await NodeFSP.symlink(
      NodePath.join(outside, "secret.excalidraw"),
      NodePath.join(root, "kept", "link.excalidraw"),
    );
    const paths = (await readProjectLibrary(root)).outputs?.map((file) => file.path);
    expect(paths).toEqual(["kept/a.excalidraw"]);
  });

  it("stops at its folder and file limits and says so", async () => {
    const root = await project({ specweave: false });
    for (let index = 0; index < 12; index += 1) await write(root, `f${index}/b.excalidraw`);
    const byFolders = await scanOfficeFiles(await NodeFSP.realpath(root), {
      depth: 8,
      folders: 5,
      files: 500,
    });
    expect(byFolders.truncated).toBe(true);
    expect(byFolders.foldersRead).toBe(5);
    const byFiles = await scanOfficeFiles(await NodeFSP.realpath(root), {
      depth: 8,
      folders: 5000,
      files: 3,
    });
    expect(byFiles.truncated).toBe(true);
    expect(byFiles.files).toHaveLength(3);
    // Exactly as many files as the limit, and nothing left unread, is a whole list.
    const exact = await scanOfficeFiles(await NodeFSP.realpath(root), {
      depth: 8,
      folders: 5000,
      files: 12,
    });
    expect(exact.truncated).toBe(false);
    expect(exact.files).toHaveLength(12);
    // A slow disk: the scan stops when its time is up and says the list is partial.
    let clock = 0;
    const slow = await scanOfficeFiles(await NodeFSP.realpath(root), {
      depth: 8,
      folders: 5000,
      files: 500,
      timeMs: 100,
      now: () => (clock += 30),
    });
    expect(slow.truncated).toBe(true);
    expect(slow.foldersRead).toBe(3);
    const whole = await scanOfficeFiles(await NodeFSP.realpath(root));
    expect(whole.truncated).toBe(false);
    expect(whole.files).toHaveLength(12);
    // One listing per folder: the root and its 12 folders.
    expect(whole.foldersRead).toBe(13);
  });

  it("skips build folders in any letter case, and hidden files", async () => {
    const root = await project({ specweave: false });
    await write(root, "Build/a.excalidraw");
    await write(root, "Node_Modules/pkg/b.excalidraw");
    await write(root, "boards/._c.excalidraw");
    await write(root, "boards/c.excalidraw");
    const scan = await scanOfficeFiles(await NodeFSP.realpath(root));
    expect(scan.files.map((file) => file.path)).toEqual(["boards/c.excalidraw"]);
  });

  it("reuses a scan for a moment instead of walking the folder on every read", async () => {
    const root = await project({ specweave: false });
    await write(root, "a.excalidraw");
    expect((await readProjectLibrary(root)).outputs).toHaveLength(1);
    await write(root, "b.excalidraw");
    expect((await readProjectLibrary(root)).outputs).toHaveLength(1);
    forgetOfficeScans();
    expect((await readProjectLibrary(root)).outputs).toHaveLength(2);
  });
});

describe("output files of other projects in this folder (1905)", () => {
  const nested = { projectId: "nested" as ProjectId, title: "Nested" };
  const files = async (root: string, folder: string, count: number, at = 1_800_000_000) => {
    const dir = NodePath.join(root, folder);
    await NodeFSP.mkdir(dir, { recursive: true });
    await Promise.all(
      Array.from({ length: count }, async (_, index) => {
        const file = NodePath.join(dir, `file-${index}.md`);
        await NodeFSP.writeFile(file, "x");
        await NodeFSP.utimes(file, at + index, at + index);
      }),
    );
  };

  it("lists an increment only another project worked on apart, each side capped", async () => {
    const root = await project();
    await files(root, ".specweave/reports", 2);
    await files(root, ".specweave/increments/0001-own/reports", 130);
    await files(root, ".specweave/increments/0002-theirs/reports", 130, 1_900_000_000);
    await NodeFSP.mkdir(NodePath.join(root, ".specweave/increments/0003-no-reports"));
    const asked: Array<{ ids: string[]; realRoot: string }> = [];
    const library = await readProjectLibrary(root, {
      foreignIncrements: async (ids, realRoot) => {
        asked.push({ ids: [...ids].toSorted(), realRoot });
        return new Map([["0002-theirs", nested]]);
      },
    });
    expect(asked).toEqual([
      { ids: ["0001-own", "0002-theirs"], realRoot: await NodeFSP.realpath(root) },
    ]);
    const outputs = library.outputs ?? [];
    expect(outputs).toHaveLength(120);
    expect(outputs.every((file) => file.increment !== "0002-theirs")).toBe(true);
    const others = library.otherOutputs ?? [];
    expect(others).toHaveLength(120);
    expect(others[0]).toMatchObject({
      path: ".specweave/increments/0002-theirs/reports/file-129.md",
      increment: "0002-theirs",
      project: nested,
    });
  });

  it("answers an added artifact with the same split the Library reads", async () => {
    const root = await project();
    await files(root, ".specweave/increments/0001-own/reports", 1);
    await files(root, ".specweave/increments/0002-theirs/reports", 1);
    const library = await addProjectLibraryArtifact(
      root,
      { title: "Site", location: "https://spec-weave.com", expectedRevision: 0 },
      { foreignIncrements: async () => new Map([["0002-theirs", nested]]) },
    );
    expect(library.outputs?.map((file) => file.increment)).toEqual(["0001-own"]);
    expect(library.otherOutputs?.map((file) => file.increment)).toEqual(["0002-theirs"]);
  });

  it("omits other projects' files when there are none, and reads as before without options", async () => {
    const root = await project();
    await files(root, ".specweave/reports", 3);
    await files(root, ".specweave/increments/0001-own/reports", 3);
    const before = await readProjectLibrary(root);
    expect(before.outputs).toHaveLength(6);
    expect("otherOutputs" in before).toBe(false);
    expect(await readProjectLibrary(root, { foreignIncrements: async () => new Map() })).toEqual(
      before,
    );
  });

  it("walks increments newest first, so the folder budget never drops the latest", async () => {
    const root = await project();
    const increments = NodePath.join(root, ".specweave/increments");
    for (let start = 1; start <= 3001; start += 500) {
      await Promise.all(
        Array.from({ length: Math.min(500, 3002 - start) }, (_, offset) =>
          NodeFSP.mkdir(
            NodePath.join(increments, `${String(start + offset).padStart(4, "0")}-x/reports`),
            { recursive: true },
          ),
        ),
      );
    }
    await NodeFSP.writeFile(NodePath.join(increments, "3001-x/reports/latest.md"), "x");
    const paths = (await readProjectLibrary(root)).outputs?.map((file) => file.path);
    expect(paths).toEqual([".specweave/increments/3001-x/reports/latest.md"]);
  });

  it("reads at most a few hundred files of one increment, leaving the budget to the rest", async () => {
    const root = await project();
    await files(root, ".specweave/increments/0002-frames/reports", 4100, 1_700_000_000);
    const old = NodePath.join(root, ".specweave/increments/0001-x/reports");
    await NodeFSP.mkdir(old, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(old, "new.png"), "png");
    await NodeFSP.utimes(old, 1_600_000_000, 1_600_000_000);
    const outputs = (await readProjectLibrary(root)).outputs ?? [];
    expect(outputs[0]?.path).toBe(".specweave/increments/0001-x/reports/new.png");
  });

  it("skips another project's folder nested in this one, but never this folder itself", async () => {
    const root = await project({ specweave: false });
    const write = async (relative: string) => {
      await NodeFSP.mkdir(NodePath.dirname(NodePath.join(root, relative)), { recursive: true });
      await NodeFSP.writeFile(NodePath.join(root, relative), "{}");
    };
    await write("kept/a.excalidraw");
    // A project root with no `.git`, so only the skip list keeps it out.
    await write("apps/nested/board.excalidraw");
    const outside = await project({ specweave: false });
    const skipRoots = [
      NodePath.join(root, "apps/nested"),
      root,
      outside,
      NodePath.join(root, "gone"),
    ];
    const paths = (await readProjectLibrary(root, { skipRoots })).outputs?.map((file) => file.path);
    expect(paths).toEqual(["kept/a.excalidraw"]);
    forgetOfficeScans();
    const onlyRoot = await readProjectLibrary(root, { skipRoots: [root] });
    expect(onlyRoot.outputs?.map((file) => file.path).toSorted()).toEqual([
      "apps/nested/board.excalidraw",
      "kept/a.excalidraw",
    ]);
    const anyCase = await scanOfficeFiles(await NodeFSP.realpath(root), undefined, ["apps/nested"]);
    await write("Apps2/Nested/b.excalidraw");
    const mixed = await scanOfficeFiles(await NodeFSP.realpath(root), undefined, ["apps2/nested"]);
    expect(anyCase.files.map((file) => file.path)).toEqual(["kept/a.excalidraw"]);
    // Folders compare in lower case: `Apps2/Nested` is the skipped `apps2/nested`.
    expect(mixed.files.map((file) => file.path).toSorted()).toEqual([
      "apps/nested/board.excalidraw",
      "kept/a.excalidraw",
    ]);
  });
});
