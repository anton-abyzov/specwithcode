// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFSP from "node:fs/promises";
import * as NodeURL from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { EXPECTED_SCHEMA_FINGERPRINT } from "@muse-code/sdk";
import { MuseSettings } from "@specweave-studio/contracts";
import { join, nodePath } from "../../nodePath.ts";
import { museServeArgs } from "./MuseConnection.ts";
import { makeMuseRuntime } from "./MuseRuntime.ts";
import { isSameOrInside, museWorkspaceTrusted } from "./MuseWorkspaceTrust.ts";

const decodeMuseSettings = Schema.decodeUnknownSync(MuseSettings);
const encodeMuseSettings = Schema.encodeSync(MuseSettings);
const realpath = (path: string) => NodeFSP.realpath(path);
const trusted = (...args: Parameters<typeof museWorkspaceTrusted>) =>
  Effect.promise(() => museWorkspaceTrusted(...args));

/** A new private temp folder with these subfolders; removed with the test's scope. */
const tempTree = (...folders: ReadonlyArray<ReadonlyArray<string>>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const base = yield* fs.makeTempDirectoryScoped({ prefix: "studio-muse-trust-" });
    const made: string[] = [];
    for (const parts of folders) {
      const path = join(base, ...parts);
      yield* fs.makeDirectory(path, { recursive: true });
      made.push(path);
    }
    return { base, made };
  });

it.layer(NodeServices.layer)("museWorkspaceTrusted", (it) => {
  it.effect("trusts a listed folder and folders inside it, on a path boundary", () =>
    Effect.gen(function* () {
      const {
        base,
        made: [root, inside, sibling],
      } = yield* tempTree(["work"], ["work", "repo", "nested"], ["work-other"]);
      expect(yield* trusted(root!, [root!], realpath)).toBe(true);
      expect(yield* trusted(inside!, [root!], realpath)).toBe(true);
      expect(yield* trusted(sibling!, [root!], realpath)).toBe(false);
      expect(yield* trusted(base, [root!], realpath)).toBe(false);
    }),
  );

  it.effect("compares real paths, so links on either side resolve first", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const {
        base,
        made: [root, inside, outside],
      } = yield* tempTree(["real-root"], ["real-root", "thread"], ["elsewhere"]);
      yield* fs.symlink(root!, join(base, "root-link"));
      yield* fs.symlink(outside!, join(root!, "escape"));
      // A listed link covers the folder it points to.
      expect(yield* trusted(inside!, [join(base, "root-link")], realpath)).toBe(true);
      // A link inside the root that leads out of it is not trusted.
      expect(yield* trusted(join(root!, "escape"), [root!], realpath)).toBe(false);
    }),
  );

  it.effect("never trusts with an empty list, empty or relative entries, or failures", () =>
    Effect.gen(function* () {
      const {
        base,
        made: [root],
      } = yield* tempTree(["root"]);
      expect(yield* trusted(root!, [], realpath)).toBe(false);
      expect(yield* trusted(root!, undefined, realpath)).toBe(false);
      expect(yield* trusted(root!, ["", "  ", "root", "./root"], realpath)).toBe(false);
      // A missing or relative thread folder is never trusted.
      expect(yield* trusted(join(root!, "gone"), [root!], realpath)).toBe(false);
      expect(yield* trusted("root", [root!], realpath)).toBe(false);
      // A missing root is skipped; the next listed root still counts.
      expect(yield* trusted(root!, [join(base, "missing"), root!], realpath)).toBe(true);
      const failing = async (path: string) => {
        if (path === root) throw new Error("EACCES");
        return path;
      };
      expect(yield* trusted(root!, [root!], failing)).toBe(false);
    }),
  );

  it.effect("expands ~ with the given home and ignores it without one", () =>
    Effect.gen(function* () {
      const {
        base: home,
        made: [inside],
      } = yield* tempTree(["projects", "app"]);
      expect(yield* trusted(inside!, ["~/projects"], realpath, home)).toBe(true);
      expect(yield* trusted(inside!, ["~"], realpath, home)).toBe(true);
      expect(yield* trusted(inside!, ["~/projects"], realpath)).toBe(false);
      expect(yield* trusted(inside!, ["~/other"], realpath, home)).toBe(false);
    }),
  );

  /** A host that records its arguments, then runs the shared MSP fixture. */
  const recordingHost = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const { base: cwd } = yield* tempTree();
    for (const name of ["serve.cjs", "muse-1.4.13-turn.json"]) {
      yield* fs.copyFile(
        NodeURL.fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)),
        join(cwd, name === "serve.cjs" ? "serve-fixture.cjs" : name),
      );
    }
    yield* fs.writeFileString(
      join(cwd, "serve"),
      [
        'require("node:fs").writeFileSync("argv.json", JSON.stringify(process.argv.slice(2)));',
        'require("./serve-fixture.cjs");',
        "",
      ].join("\n"),
    );
    return cwd;
  });
  const serveArgs = (cwd: string, trustedWorkspaceRoots: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* Effect.scoped(
        makeMuseRuntime({
          cwd,
          settings: { enabled: true, binaryPath: process.execPath, trustedWorkspaceRoots },
          environment: { ...process.env, MUSE_TEST_FINGERPRINT: EXPECTED_SCHEMA_FINGERPRINT },
        }),
      );
      return JSON.parse(yield* fs.readFileString(join(cwd, "argv.json"))) as string[];
    });

  it.effect("starts muse serve with --trust-workspace only in a listed folder", () =>
    Effect.gen(function* () {
      const cwd = yield* recordingHost;
      const { base: elsewhere } = yield* tempTree();
      expect(yield* serveArgs(cwd, [cwd])).toEqual(["--trust-workspace"]);
      expect(yield* serveArgs(cwd, [elsewhere])).toEqual([]);
      expect(yield* serveArgs(cwd, [])).toEqual([]);
    }),
  );
});

describe("Muse trust helpers", () => {
  it("checks Windows paths on a segment boundary, ignoring letter case", () => {
    const win32 = nodePath.win32;
    expect(isSameOrInside("C:\\work\\app", "c:\\Work\\App\\thread", win32)).toBe(true);
    expect(isSameOrInside("C:\\work\\app", "C:\\work\\app-two", win32)).toBe(false);
    expect(isSameOrInside("C:\\work\\app", "D:\\work\\app", win32)).toBe(false);
    expect(isSameOrInside("/work/app", "/work/app/..x", nodePath.posix)).toBe(true);
  });

  it("builds muse serve arguments with the flag only when asked", () => {
    expect(museServeArgs()).toEqual(["serve"]);
    expect(museServeArgs(false)).toEqual(["serve"]);
    expect(museServeArgs(true)).toEqual(["serve", "--trust-workspace"]);
  });

  it("decodes the setting to an empty list when settings.json leaves it out", () => {
    expect(decodeMuseSettings({}).trustedWorkspaceRoots).toEqual([]);
    const saved = { binaryPath: "muse", trustedWorkspaceRoots: ["/work/app", "~/projects"] };
    const decoded = decodeMuseSettings(saved);
    expect(decoded.trustedWorkspaceRoots).toEqual(saved.trustedWorkspaceRoots);
    expect(encodeMuseSettings(decoded)).toMatchObject(saved);
  });
});
