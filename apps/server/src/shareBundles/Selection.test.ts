// @effect-diagnostics nodeBuiltinImport:off -- Tests lay out real folders, links and hard links with node:fs.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, describe, expect, it } from "@effect/vitest";
import type { ShareSelectionChoices, ShareSelectionItem } from "@specweave-studio/contracts";

import type { SensitivePathGuard } from "../workspace/WorkspaceSensitivePaths.ts";
import {
  assemblePreview,
  type FileReading,
  NO_CHOICES,
  type PlannedFile,
  planSelection,
  readSelection,
  type SelectionOptions,
  SelectionRefusal,
} from "./Selection.ts";

const KIB = 1024;
const GITHUB_TOKEN = `ghp_${"a1".repeat(18)}`;

const roots: Array<string> = [];
afterAll(() => {
  for (const root of roots) NodeFS.rmSync(root, { recursive: true, force: true });
});

/** A generated project folder; no test reads anything a person made. */
const project = (files: Record<string, string | Uint8Array>) => {
  const root = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "share-selection-")),
  );
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, path)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, path), content);
  }
  return root;
};

const guard = (change: Partial<SensitivePathGuard> = {}): SensitivePathGuard => ({
  isDenied: () => false,
  setProviderHomes: () => undefined,
  setWorktreesDirectories: () => undefined,
  matchesProtectedIdentity: async () => false,
  isProtectedFileIdentity: async () => false,
  isInsideDeniedFolder: () => false,
  ...change,
});

const OPTIONS: SelectionOptions = {
  guard: guard(),
  // A made-up machine: the real home folder and user never appear in a test.
  identity: { homeDirs: ["/Users/ann"], userNames: ["annlee"] },
};

const pick = (...paths: Array<string>): Array<ShareSelectionItem> =>
  paths.map((relativePath) => ({ kind: "path", relativePath }));

const preview = async (
  root: string,
  items: ReadonlyArray<ShareSelectionItem>,
  choices: Partial<ShareSelectionChoices> = {},
  options: Partial<SelectionOptions> = {},
) => {
  const all = { ...NO_CHOICES, ...choices };
  const merged = { ...OPTIONS, ...options };
  const plan = await planSelection(root, items, all, merged);
  const readings = await readSelection(plan, all, merged);
  return assemblePreview({
    projectId: "project-1",
    items,
    choices: all,
    plan,
    readings,
    pages: [],
  });
};

const refusalOf = async (work: Promise<unknown>) => {
  const outcome = await work.then(
    () => null,
    (cause: unknown) => cause,
  );
  expect(outcome).toBeInstanceOf(SelectionRefusal);
  return outcome as SelectionRefusal;
};

const pathsOf = (result: { readonly files: ReadonlyArray<{ readonly path: string }> }) =>
  result.files.map((file) => file.path);
const reasonsOf = (result: {
  readonly excluded: ReadonlyArray<{ readonly path: string; readonly reason: string }>;
}) => Object.fromEntries(result.excluded.map((entry) => [entry.path, entry.reason]));

describe("share bundle selection (1930 AC-01, AC-02)", () => {
  it("lists a picked folder's files relative to it, with sizes, types and a total", async () => {
    const root = project({
      "course/index.html": "<h1>Course</h1>",
      "course/week 1/notes.md": "# Notes",
      "course/media/clip.mp4": new Uint8Array(2 * KIB),
      "other/unrelated.txt": "not picked",
    });
    const result = await preview(root, pick("course"));

    expect(result.base).toBe("course");
    expect(result.files).toEqual([
      {
        path: "index.html",
        sourcePath: "course/index.html",
        size: 15,
        type: "page",
        scan: "checked",
      },
      {
        path: "media/clip.mp4",
        sourcePath: "course/media/clip.mp4",
        size: 2 * KIB,
        type: "video",
        scan: "not-checked-binary",
      },
      {
        path: "week 1/notes.md",
        sourcePath: "course/week 1/notes.md",
        size: 7,
        type: "markdown",
        scan: "checked",
      },
    ]);
    expect(result.count).toBe(3);
    expect(result.totalBytes).toBe(15 + 2 * KIB + 7);
    expect(result.scan).toEqual({
      checked: 2,
      partlyChecked: 0,
      notCheckedBinary: 1,
      notCheckedBudget: 0,
    });
    expect(result.excluded).toEqual([]);
    expect(result.conflict).toBeNull();
  });

  it("names several picks from the folder they share, and one file by its own name", async () => {
    const root = project({ "docs/a/one.md": "1", "docs/b/two.md": "2", "docs/three.md": "3" });
    const several = await preview(root, pick("docs/a", "docs/b/two.md"));
    expect(several.base).toBe("docs");
    expect(pathsOf(several)).toEqual(["a/one.md", "b/two.md"]);

    const one = await preview(root, pick("docs/three.md"));
    expect(pathsOf(one)).toEqual(["three.md"]);
    // A file picked twice, alone and inside its folder, is one entry.
    expect(pathsOf(await preview(root, pick("docs/a", "docs/a/one.md")))).toEqual(["a/one.md"]);
  });

  it("never follows or includes a link: to a secret, out of the selection, or to a folder", async () => {
    const root = project({ "course/index.html": "<h1>Course</h1>", "course/.env": "KEY=1" });
    const outside = project({ "private/notes.txt": "elsewhere" });
    NodeFS.symlinkSync(".env", NodePath.join(root, "course/settings.txt"));
    NodeFS.symlinkSync(
      NodePath.join(outside, "private/notes.txt"),
      NodePath.join(root, "course/notes.txt"),
    );
    NodeFS.symlinkSync(NodePath.join(outside, "private"), NodePath.join(root, "course/more"));
    NodeFS.symlinkSync("missing-target", NodePath.join(root, "course/dangling"));

    const result = await preview(root, pick("course"));
    expect(pathsOf(result)).toEqual(["index.html"]);
    expect(reasonsOf(result)).toEqual({
      "course/.env": "secret-name",
      "course/dangling": "link",
      "course/more": "link",
      "course/notes.txt": "link",
      "course/settings.txt": "link",
    });
    expect(result.excluded.every((entry) => entry.override === "never")).toBe(true);

    // Not by name either: a link stays out whatever the owner asks.
    const forced = await preview(root, pick("course"), {
      addBack: ["course/settings.txt", "course/more", "course/.env"],
    });
    expect(pathsOf(forced)).toEqual(["index.html"]);
  });

  it("leaves out a path picked through a folder that is a link", async () => {
    const root = project({ "index.html": "x" });
    const outside = project({ "private/secret.txt": "elsewhere" });
    NodeFS.symlinkSync(NodePath.join(outside, "private"), NodePath.join(root, "dir-link"));

    const result = await preview(root, pick("index.html", "dir-link/secret.txt"));
    expect(pathsOf(result)).toEqual(["index.html"]);
    expect(reasonsOf(result)).toEqual({ "dir-link/secret.txt": "link" });
    expect(reasonsOf(await preview(root, pick("dir-link")))).toEqual({ "dir-link": "link" });
  });

  it("leaves out a file with a second name on disk even when added back by name", async () => {
    const root = project({ "course/a.txt": "shared bytes", "course/b.txt": "own bytes" });
    const outside = project({});
    NodeFS.linkSync(NodePath.join(root, "course/a.txt"), NodePath.join(outside, "alias.txt"));

    const result = await preview(root, pick("course"));
    expect(pathsOf(result)).toEqual(["b.txt"]);
    expect(result.excluded).toEqual([
      { path: "course/a.txt", reason: "hard-link", override: "never" },
    ]);
    const added = await preview(root, pick("course"), { addBack: ["course/a.txt"] });
    expect(pathsOf(added)).toEqual(["b.txt"]);
  });

  it.each([".env/production", ".env.production/settings", ".envs/.production/.postgres"])(
    "never descends into or adds back an environment directory or its picked child %s",
    async (file) => {
      const root = project({ [file]: "DB_PASSWORD=synthetic", "ok.txt": "public" });
      const folder = file.split("/")[0]!;
      for (const addBack of [[], [folder, file]]) {
        const walked = await preview(root, pick("."), { addBack });
        expect(pathsOf(walked)).toEqual(["ok.txt"]);
        expect(walked.excluded).toEqual([
          { path: folder, reason: "secret-name", override: "never" },
        ]);
        const direct = await preview(root, pick(file), { addBack });
        expect(direct.files).toEqual([]);
        expect(direct.excluded).toEqual([{ path: file, reason: "secret-name", override: "never" }]);
      }
    },
  );

  it.each([
    "Library/Application Support/glab-cli/config.yml",
    "AppData/Roaming/Cyborus/forgejo-cli/data/keys.json",
    "Library/Preferences/.wrangler/config/default.toml",
  ])("protects platform credential names in backups regardless of case: %s", async (name) => {
    for (const file of [name, name.toUpperCase(), name.toLowerCase()]) {
      const path = "home-backup/" + file;
      const root = project({ [path]: "fixture" });
      const result = await preview(root, pick(path), { addBack: [path] });
      expect(result.excluded).toEqual([{ path, reason: "secret-name", override: "never" }]);
    }
  });

  it("matches .GIT and .Env in upper case, and lists an excluded folder once", async () => {
    const root = project({
      "course/index.html": "x",
      "course/.GIT/config": "[core]",
      "course/.GIT/objects/aa/bb": "blob",
      "course/.Env": "KEY=1",
      "course/Node_Modules/pkg/index.js": "x",
      "course/.Claude/settings.json": "{}",
    });
    const result = await preview(root, pick("course"));
    expect(pathsOf(result)).toEqual(["index.html"]);
    expect(reasonsOf(result)).toEqual({
      "course/.Claude": "tool-settings",
      "course/.Env": "secret-name",
      "course/.GIT": "version-control",
      "course/Node_Modules": "rebuildable",
    });
  });

  it("applies the default exclusions, each with its reason", async () => {
    const root = project({
      "p/index.html": "x",
      "p/.git/HEAD": "ref",
      "p/.specweave/config.json": "{}",
      "p/specweave-studio.json": "{}",
      "p/opencode.jsonc": "{}",
      "p/node_modules/a/index.js": "x",
      "p/build/out.js": "x",
      "p/.DS_Store": "x",
      "p/Thumbs.db": "x",
      "p/.notes.md.swp": "x",
      "p/test-evidence/shot.png": "x",
      "p/scratch/tmp.txt": "x",
      "p/quiz.form.json": "{}",
      "p/quiz-responses.sheet.json": "{}",
      "p/.mcp.json": "{}",
      "p/keys/server.pem": "x",
    });
    const result = await preview(root, pick("p"));
    expect(pathsOf(result)).toEqual(["index.html", "quiz.form.json"]);
    expect(reasonsOf(result)).toEqual({
      "p/.DS_Store": "system-file",
      "p/.git": "version-control",
      "p/.mcp.json": "secret-name",
      "p/.notes.md.swp": "system-file",
      "p/.specweave": "tool-settings",
      "p/Thumbs.db": "system-file",
      "p/build": "rebuildable",
      "p/keys/server.pem": "secret-name",
      "p/node_modules": "rebuildable",
      "p/opencode.jsonc": "tool-settings",
      "p/quiz-responses.sheet.json": "form-responses",
      "p/scratch": "working-notes",
      "p/specweave-studio.json": "tool-settings",
      "p/test-evidence": "working-notes",
    });
  });

  it("lets the owner add an excluded path back and remove an included one, never a secret", async () => {
    const root = project({
      "p/index.html": "x",
      "p/draft.md": "x",
      "p/build/app.js": "x",
      "p/.env": "KEY=1",
    });
    const result = await preview(root, pick("p"), {
      addBack: ["p/build", "p/.env"],
      remove: ["p/draft.md"],
    });
    expect(pathsOf(result)).toEqual(["build/app.js", "index.html"]);
    expect(reasonsOf(result)).toEqual({ "p/.env": "secret-name", "p/draft.md": "removed" });
  });

  it("takes a rebuildable folder the owner picked itself, and a settings folder only by name", async () => {
    const root = project({
      "site/dist/index.html": "x",
      "site/dist/node_modules/a.js": "x",
      ".specweave/artifacts/plan.sheet.json": "{}",
    });
    const dist = await preview(root, pick("site/dist"));
    expect(pathsOf(dist)).toEqual(["index.html"]);
    expect(reasonsOf(dist)).toEqual({ "site/dist/node_modules": "rebuildable" });

    const sheet = pick(".specweave/artifacts/plan.sheet.json");
    expect(reasonsOf(await preview(root, sheet))).toEqual({
      ".specweave/artifacts/plan.sheet.json": "tool-settings",
    });
    const named = await preview(root, sheet, {
      addBack: [".specweave/artifacts/plan.sheet.json"],
    });
    expect(pathsOf(named)).toEqual(["plan.sheet.json"]);
  });

  it("accounts for every path on disk: included, or left out with one reason", async () => {
    const root = project({
      "p/index.html": "x",
      "p/a/b/c.txt": "x",
      "p/.git/HEAD": "x",
      "p/dist/app.js": "x",
      "p/.env": "x",
      "p/name:colon.txt": "x",
    });
    NodeFS.symlinkSync("index.html", NodePath.join(root, "p/link.html"));
    const result = await preview(root, pick("p"));

    const onDisk: Array<string> = [];
    const walk = (folder: string) => {
      for (const entry of NodeFS.readdirSync(NodePath.join(root, folder), {
        withFileTypes: true,
      })) {
        const rel = `${folder}/${entry.name}`;
        if (entry.isDirectory()) walk(rel);
        else onDisk.push(rel);
      }
    };
    walk("p");
    const included = new Set(result.files.map((file) => file.sourcePath));
    const excluded = result.excluded.map((entry) => entry.path);
    for (const path of onDisk) {
      const covered = excluded.filter((entry) => path === entry || path.startsWith(`${entry}/`));
      expect(Number(included.has(path)) + covered.length, path).toBe(1);
    }
    expect(reasonsOf(result)["p/name:colon.txt"]).toBe("unsafe-name");
  });

  it("refuses a path outside the project, a missing one and the reserved manifest name", async () => {
    const root = project({
      "p/index.html": "x",
      "p/persi-share.json": "{}",
      "p/sub/Persi-Share.JSON": "{}",
    });
    for (const path of ["../elsewhere", "/etc/hosts", "p/../../x", "p\\index.html", "C:/x"]) {
      expect((await refusalOf(preview(root, pick(path)))).code, path).toBe("outside_project");
    }
    expect((await refusalOf(preview(root, pick("p/nope.txt")))).code).toBe("not_found");

    const reserved = await refusalOf(preview(root, pick("p")));
    expect(reserved.code).toBe("reserved_name");
    expect(reserved.path).toBe("p/persi-share.json");
    // Below the top the name is an ordinary file, and so is the top one once removed.
    const allowed = await preview(root, pick("p"), { remove: ["p/persi-share.json"] });
    expect(pathsOf(allowed)).toEqual(["index.html", "sub/Persi-Share.JSON"]);
    // In any spelling at the top.
    expect((await refusalOf(preview(root, pick("p/sub")))).code).toBe("reserved_name");
  });

  it.each(["persi-share.json", "PERSI-SHARE.JSON"])(
    "reserves the top-level folder %s for the manifest",
    async (folder) => {
      const root = project({
        [`p/${folder}/x`]: "reserved",
        "p/docs/persi-share.json": "nested",
        "p/persi-share.json.bak": "backup",
      });
      const refusal = await refusalOf(preview(root, pick("p")));
      expect(refusal.code).toBe("reserved_name");
      expect(refusal.path).toBe(`p/${folder}/x`);
      const allowed = await preview(root, pick("p"), { remove: [`p/${folder}`] });
      expect(pathsOf(allowed)).toEqual(["docs/persi-share.json", "persi-share.json.bak"]);
    },
  );

  it("refuses more entries or bytes than a bundle holds, counting what the freeze will add", async () => {
    const root = project({ "p/a.txt": "aaaa", "p/b.txt": "bbbb", "p/c.txt": "cccc" });
    const few = { maxEntries: 2, maxBytes: 1024 };
    expect((await refusalOf(preview(root, pick("p"), {}, { limits: few }))).code).toBe(
      "too_many_entries",
    );
    const small = { maxEntries: 10, maxBytes: 11 };
    expect((await refusalOf(preview(root, pick("p"), {}, { limits: small }))).code).toBe(
      "too_large",
    );
    const exact = { maxEntries: 3, maxBytes: 12 };
    expect(pathsOf(await preview(root, pick("p"), {}, { limits: exact }))).toHaveLength(3);
    expect(
      (
        await refusalOf(
          preview(root, pick("p"), {}, { limits: exact, generated: { entries: 1, bytes: 0 } }),
        )
      ).code,
    ).toBe("too_many_entries");
    expect(
      (
        await refusalOf(
          preview(root, pick("p"), {}, { limits: exact, generated: { entries: 0, bytes: 1 } }),
        )
      ).code,
    ).toBe("too_large");
  });

  it("leaves out what the sensitive-path service denies, by name and by the opened file", async () => {
    const root = project({ "p/index.html": "x", "p/vault/data.bin": "x", "p/twin.txt": "x" });
    const byName = await preview(
      root,
      pick("p"),
      { addBack: ["p/vault"] },
      { guard: guard({ isDenied: (path) => path.endsWith(`${NodePath.sep}vault`) }) },
    );
    expect(reasonsOf(byName)).toEqual({ "p/vault": "protected" });

    for (const items of [pick("p"), pick("p/vault/data.bin")]) {
      const guarded = await preview(
        root,
        items,
        {},
        {
          guard: guard({
            matchesProtectedIdentity: async (path) => path.endsWith(NodePath.sep + "vault"),
          }),
        },
      );
      expect(guarded.excluded).toMatchObject([{ reason: "protected", override: "never" }]);
      expect(pathsOf(guarded)).not.toContain("vault/data.bin");
    }
    const twin = NodeFS.statSync(NodePath.join(root, "p/twin.txt"), { bigint: true });
    const byIdentity = await preview(
      root,
      pick("p"),
      {},
      { guard: guard({ isProtectedFileIdentity: async (stat) => stat.ino === twin.ino }) },
    );
    expect(reasonsOf(byIdentity)).toEqual({ "p/twin.txt": "protected" });
    expect(pathsOf(byIdentity)).toEqual(["index.html", "vault/data.bin"]);
  });
});

describe("share bundle selection scan (1930 AC-01, AC-03)", () => {
  it("leaves out a file with a token past its first 256 KiB until its name is typed", async () => {
    const filler = "lesson text\n".repeat(Math.ceil((300 * KIB) / 12));
    const root = project({
      "p/index.html": "<p>hello</p>",
      "p/data/notes.txt": `${filler}token = ${GITHUB_TOKEN}\n`,
      "p/about.md": "made on /Users/ann/course by annlee",
    });
    const result = await preview(root, pick("p"));
    expect(pathsOf(result)).toEqual(["about.md", "index.html"]);
    expect(result.excluded).toEqual([
      { path: "p/data/notes.txt", reason: "token", override: "type-name" },
    ]);
    expect(result.findings).toEqual([
      { path: "p/about.md", finding: "home-path", detail: null, scan: "checked", included: true },
      { path: "p/about.md", finding: "user-name", detail: null, scan: "checked", included: true },
      {
        path: "p/data/notes.txt",
        finding: "token",
        detail: "GitHub token",
        scan: "checked",
        included: false,
      },
    ]);
    expect(JSON.stringify(result)).not.toContain(GITHUB_TOKEN);

    const typed = await preview(root, pick("p"), { includeFlagged: ["p/data/notes.txt"] });
    expect(pathsOf(typed)).toEqual(["about.md", "data/notes.txt", "index.html"]);
    expect(typed.findings.find((entry) => entry.finding === "token")?.included).toBe(true);
    expect(typed.digest).not.toBe(result.digest);
  });

  it("does not let a binary file eat the scan budget, and says which text it could not reach", async () => {
    const scanLimits = { sniffBytes: 8 * KIB, maxFileBytes: 64 * KIB, maxTotalBytes: 40 * KIB };
    const root = project({
      "p/a-video.mp4": new Uint8Array(512 * KIB),
      "p/b-notes.txt": "b".repeat(30 * KIB),
      "p/c-long.txt": "c".repeat(30 * KIB),
      "p/d-short.txt": "d".repeat(5 * KIB),
    });
    const result = await preview(root, pick("p"), {}, { scanLimits });
    expect(Object.fromEntries(result.files.map((file) => [file.path, file.scan]))).toEqual({
      "a-video.mp4": "not-checked-binary",
      "b-notes.txt": "checked",
      "c-long.txt": "not-checked-budget",
      "d-short.txt": "checked",
    });
    expect(result.scan).toEqual({
      checked: 2,
      partlyChecked: 0,
      notCheckedBinary: 1,
      notCheckedBudget: 1,
    });
  });

  it("refuses a file that changes while it is read", async () => {
    const root = project({ "p/a.txt": "steady", "p/log.txt": "line 1\n" });
    const refusal = await refusalOf(
      preview(
        root,
        pick("p"),
        {},
        {
          onOpened: async (path) => {
            if (path === "p/log.txt") NodeFS.appendFileSync(NodePath.join(root, path), "line 2\n");
          },
        },
      ),
    );
    expect(refusal.code).toBe("changed");
    expect(refusal.path).toBe("p/log.txt");
  });

  it("gives the same digest for the same files and another once one is swapped for a same-size copy", async () => {
    const root = project({ "p/index.html": "version one", "p/b.txt": "b" });
    const first = await preview(root, pick("p"));
    expect((await preview(root, pick("p"))).digest).toBe(first.digest);

    const file = NodePath.join(root, "p/index.html");
    const before = NodeFS.statSync(file);
    NodeFS.writeFileSync(`${file}.new`, "version two");
    NodeFS.utimesSync(`${file}.new`, before.atime, before.mtime);
    NodeFS.renameSync(`${file}.new`, file);
    const second = await preview(root, pick("p"));
    expect(second.files).toEqual(first.files);
    expect(second.digest).not.toBe(first.digest);
  });

  it("binds binary tails to confirmation even with identical metadata", async () => {
    const data = new Uint8Array(2 * 1024 * KIB);
    const root = project({ "p/file.bin": data });
    const items = pick("p");
    const plan = await planSelection(root, items, NO_CHOICES, OPTIONS);
    const readings = await readSelection(plan, NO_CHOICES, OPTIONS);
    data[data.length - 1] = 1;
    NodeFS.writeFileSync(NodePath.join(root, "p/file.bin"), data);
    const updated = await readSelection(
      await planSelection(root, items, NO_CHOICES, OPTIONS),
      NO_CHOICES,
      OPTIONS,
    );
    const digest = (sha256: string | null) =>
      assemblePreview({
        projectId: "project-1",
        items,
        choices: NO_CHOICES,
        plan,
        readings: [{ ...readings[0]!, sha256 }],
        pages: [],
      }).digest;
    expect(digest(updated[0]!.sha256)).not.toBe(digest(readings[0]!.sha256));
  });

  it("refuses a file swapped for another between the walk and the read", async () => {
    const root = project({ "p/a.txt": "original" });
    const plan = await planSelection(root, pick("p"), NO_CHOICES, OPTIONS);
    NodeFS.writeFileSync(NodePath.join(root, "p/a.new"), "replaced");
    NodeFS.renameSync(NodePath.join(root, "p/a.new"), NodePath.join(root, "p/a.txt"));
    expect((await refusalOf(readSelection(plan, NO_CHOICES, OPTIONS))).code).toBe("changed");

    const linked = await planSelection(root, pick("p"), NO_CHOICES, OPTIONS);
    NodeFS.rmSync(NodePath.join(root, "p/a.txt"));
    NodeFS.symlinkSync(
      NodePath.join(project({ "other.txt": "outside" }), "other.txt"),
      NodePath.join(root, "p/a.txt"),
    );
    expect((await refusalOf(readSelection(linked, NO_CHOICES, OPTIONS))).code).toBe("changed");
  });

  it("refuses a moved parent replaced by a link to the same file", async () => {
    const root = project({ "p/a.txt": "original" });
    const plan = await planSelection(root, pick("p"), NO_CHOICES, OPTIONS);
    const moved = NodePath.join(root, "moved");
    NodeFS.renameSync(NodePath.join(root, "p"), moved);
    NodeFS.symlinkSync(moved, NodePath.join(root, "p"));
    expect((await refusalOf(readSelection(plan, NO_CHOICES, OPTIONS))).code).toBe("changed");
  });

  it("lists a picked build folder inside another pick only once", async () => {
    const root = project({ "p/build/page.html": "page" });
    const result = await preview(root, pick("p", "p/build"));
    expect(pathsOf(result)).toEqual(["p/build/page.html"]);
    expect(result.excluded).toEqual([]);
  });

  it("hands a sink exactly the bytes it scanned, and nothing for a file it leaves out", async () => {
    const root = project({
      "p/big.bin": new Uint8Array(3 * 1024 * KIB).fill(7),
      "p/key.txt": GITHUB_TOKEN,
      "p/ok.txt": "fine",
    });
    const plan = await planSelection(root, pick("p"), NO_CHOICES, OPTIONS);
    const kept: Record<string, number> = {};
    const discarded: Array<string> = [];
    const readings = await readSelection(plan, NO_CHOICES, OPTIONS, async (file) => {
      const hash = NodeCrypto.createHash("sha256");
      let bytes = 0;
      return {
        write: async (chunk) => {
          hash.update(chunk);
          bytes += chunk.byteLength;
        },
        commit: async () => {
          kept[file.path] = bytes;
          return { bytes, sha256: hash.digest("hex") };
        },
        discard: async () => {
          discarded.push(file.path);
        },
      };
    });
    expect(kept).toEqual({ "big.bin": 3 * 1024 * KIB, "ok.txt": 4 });
    expect(discarded).toEqual(["key.txt"]);
    expect(
      readings.map((reading) => [
        reading.file.path,
        reading.outcome,
        reading.stored?.bytes ?? null,
      ]),
    ).toEqual([
      ["big.bin", "included", 3 * 1024 * KIB],
      ["key.txt", "token", null],
      ["ok.txt", "included", 4],
    ]);
  });
});

describe("share bundle entry conflicts (1930 AC-05)", () => {
  const planned = (path: string): PlannedFile => ({
    path,
    sourcePath: `p/${path}`,
    absolute: `/nowhere/p/${path}`,
    identity: { dev: "1", ino: path, size: 1, mtimeNs: "1", ctimeNs: "1", nlink: 1 },
  });
  // Built by hand: a disk that folds case cannot hold both names.
  const conflictOf = (...paths: Array<string>) => {
    const files = paths.map(planned);
    const readings: Array<FileReading<never>> = files.map((file) => ({
      file,
      outcome: "included",
      scan: { state: "checked", findings: [] },
      sha256: "0".repeat(64),
      stored: null,
    }));
    return assemblePreview({
      projectId: "project-1",
      items: pick("p"),
      choices: NO_CHOICES,
      plan: { root: "/nowhere", base: "p", files, excluded: new Map() },
      readings,
      pages: [],
    }).conflict;
  };

  it("reports two paths that collide after case folding, and a decomposed twin", () => {
    expect(conflictOf("Readme.md", "index.html", "README.md")).toEqual({
      kind: "same-name",
      first: "Readme.md",
      second: "README.md",
    });
    expect(conflictOf("café.txt", "cafe\u0301.txt")?.kind).toBe("same-name");
  });

  it("reports a/b beside a/b/c", () => {
    expect(conflictOf("a/b", "a/b/c")).toEqual({
      kind: "folder-and-file",
      first: "a/b",
      second: "a/b/c",
    });
    expect(conflictOf("a/b.txt", "a/c.txt")).toBeNull();
  });
});
