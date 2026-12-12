// @effect-diagnostics nodeBuiltinImport:off - scratch project folders and clones on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { ProjectId, type ProjectNestedRepository } from "@specweave-studio/contracts";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";
import * as DiskSpaceMonitor from "../observability/DiskSpaceMonitor.ts";
import * as SourceControlRepositoryService from "../sourceControl/SourceControlRepositoryService.ts";
import * as DeclaredRepositories from "./DeclaredRepositories.ts";
import {
  declaredGitRoot,
  managedCloneOfProject,
  managedRepositoryFolder,
  matchDeclaredRepository,
} from "./DeclaredRepositories.ts";
import { renderRepositoryNote } from "./ProjectRepositoryNote.ts";
import * as ProjectWorkspaceService from "./ProjectWorkspaceService.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";

const declaration = (owner: string, name: string, path: string): ProjectNestedRepository => ({
  path,
  remoteUrl: `https://github.com/${owner}/${name}`,
  key: `github.com/${owner}/${name}`,
  name: `${owner}/${name}`,
});
const app = declaration("acme", "app", "repositories/acme/app");
const cli = declaration("acme", "cli", "repositories/acme/cli");

describe("matchDeclaredRepository", () => {
  const declared = [app, cli, declaration("other", "cli", "vendor/cli")];
  it("matches a path, an owner/name and a key exactly", () => {
    for (const entry of ["repositories/acme/app", "acme/app", "ACME/App", app.key, "acme/app.git"])
      expect(matchDeclaredRepository(entry, declared)).toEqual({ kind: "one", declaration: app });
  });
  it("matches a bare name only when one repository has it", () => {
    for (const entry of ["app", "./app", "APP"])
      expect(matchDeclaredRepository(entry, declared)).toEqual({ kind: "one", declaration: app });
    expect(matchDeclaredRepository("cli", declared)).toEqual({
      kind: "several",
      names: ["acme/cli", "other/cli"],
    });
  });
  it("never guesses from a longer path or an unknown name", () => {
    for (const entry of ["repositories/other/app", "../../acme/app/src", "web", "", ".", ".."])
      expect(matchDeclaredRepository(entry, declared)).toEqual({ kind: "none" });
  });
  it("names no declaration for a path that climbs out of the project folder", () => {
    for (const entry of ["../app", "../../app", "../acme/app", "/acme/app", "/app", "x/../app"])
      expect(matchDeclaredRepository(entry, declared)).toEqual({ kind: "none" });
  });
  it("never picks between two hosts' repositories of one name", () => {
    const mirror = {
      ...app,
      key: "gitlab.example/acme/app",
      remoteUrl: "https://gitlab.example/acme/app",
    };
    expect(matchDeclaredRepository("acme/app", [...declared, mirror])).toEqual({
      kind: "several",
      names: [app.key, mirror.key],
    });
    expect(matchDeclaredRepository(mirror.key, [...declared, mirror])).toEqual({
      kind: "one",
      declaration: mirror,
    });
  });
});

let scratch: string;
beforeEach(() => {
  scratch = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swc-declared-")),
  );
});
afterEach(() => NodeFS.rmSync(scratch, { recursive: true, force: true }));

/** A folder that is a clone of `repository`, as far as its `.git/config` says. */
const checkout = (folder: string, repository: ProjectNestedRepository) => {
  NodeFS.mkdirSync(NodePath.join(folder, ".git"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(folder, ".git", "config"), repository.remoteUrl);
  return folder;
};

/** Reads the identity `checkout` wrote: the nearest `.git/config` at or above the folder. */
const identities = Layer.succeed(RepositoryIdentityResolver.RepositoryIdentityResolver, {
  resolve: (cwd: string) =>
    Effect.sync(() => {
      for (let folder = cwd; ; folder = NodePath.dirname(folder)) {
        const config = NodePath.join(folder, ".git", "config");
        if (NodeFS.existsSync(config)) {
          const remoteUrl = NodeFS.readFileSync(config, "utf8");
          const key = remoteUrl.replace("https://", "");
          return {
            canonicalKey: key,
            displayName: key.replace("github.com/", ""),
            locator: { source: "git-remote", remoteName: "origin", remoteUrl },
          } as never;
        }
        if (NodePath.dirname(folder) === folder) return null;
      }
    }),
});

interface Machine {
  readonly root: string;
  readonly baseDir: string;
  readonly clones: Array<string>;
  /** What the next clones do: fail, or wait on this before finishing. */
  failClone?: boolean;
  gate?: Promise<void>;
  /** Called when a clone has started. */
  entered?: () => void;
}

const machine = (name: string): Machine => {
  const root = NodePath.join(scratch, name, "project");
  NodeFS.mkdirSync(root, { recursive: true });
  return { root, baseDir: NodePath.join(scratch, name, "data"), clones: [] };
};

const servicesOf = (on: Machine, note: ReadonlyArray<ProjectNestedRepository>) =>
  DeclaredRepositories.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        identities,
        Layer.succeed(ServerConfig.ServerConfig, { baseDir: on.baseDir } as never),
        Layer.mock(ProjectWorkspaceService.ProjectWorkspaceService)({
          readMemory: () => Effect.succeed({ content: renderRepositoryNote(note) } as never),
        }),
        Layer.mock(SourceControlRepositoryService.SourceControlRepositoryService)({
          cloneRepository: (input) =>
            Effect.tryPromise({
              try: async () => {
                on.clones.push(input.destinationPath);
                on.entered?.();
                await on.gate;
                if (on.failClone) throw new Error("no access");
                const repository = note.find((entry) => entry.remoteUrl === input.remoteUrl)!;
                checkout(input.destinationPath, repository);
                return { cwd: input.destinationPath, remoteUrl: repository.remoteUrl } as never;
              },
              catch: () => ({ detail: "no access" }) as never,
            }),
        }),
      ),
    ),
  );

const resolveOn = (
  on: Machine,
  entries: ReadonlyArray<string>,
  options: {
    readonly note?: ReadonlyArray<ProjectNestedRepository>;
    readonly checkouts?: ReadonlyArray<{ readonly id: string; readonly path: string }>;
    readonly refuseClone?: string;
    readonly cloneLater?: boolean;
    /** Free bytes the disk monitor reports as low. */
    readonly lowDisk?: number;
  } = {},
) =>
  DeclaredRepositories.DeclaredRepositories.pipe(
    Effect.flatMap((declared) =>
      declared.resolve({
        project: { id: ProjectId.make("p"), workspaceRoot: on.root },
        checkouts: options.checkouts ?? [],
        entries,
        ...(options.refuseClone === undefined ? {} : { refuseClone: options.refuseClone }),
        ...(options.cloneLater === undefined ? {} : { cloneLater: options.cloneLater }),
      }),
    ),
    Effect.provide(
      servicesOf(on, options.note ?? [app, cli]).pipe(
        Layer.provide(
          options.lowDisk === undefined
            ? Layer.empty
            : Layer.mock(DiskSpaceMonitor.DiskSpaceMonitor)({
                current: Effect.succeed(
                  Option.some({ level: "low", freeBytes: options.lowDisk } as never),
                ),
              }),
        ),
      ),
    ),
  );

describe("DeclaredRepositories.resolve", () => {
  it.effect("resolves the same name on two machines whose project folders differ", () =>
    Effect.gen(function* () {
      // The coordinator's folder is an umbrella; the other machine's is the cli checkout itself.
      const umbrella = machine("one");
      checkout(NodePath.join(umbrella.root, "repositories", "acme", "app"), app);
      checkout(NodePath.join(umbrella.root, "repositories", "acme", "cli"), cli);
      const single = machine("two");
      checkout(single.root, cli);
      for (const entry of ["repositories/acme/app", "acme/app", "app"]) {
        const there = yield* resolveOn(umbrella, [entry]);
        expect(there.checkouts).toEqual([]);
        expect(NodePath.resolve(umbrella.root, there.entries[0]!)).toBe(
          NodePath.join(umbrella.root, "repositories", "acme", "app"),
        );
        const here = yield* resolveOn(single, [entry]);
        const folder = managedRepositoryFolder(single.baseDir, "p", app);
        expect(here).toEqual({ entries: [entry], checkouts: [{ id: entry, path: folder }] });
        expect(NodeFS.existsSync(NodePath.join(folder, ".git"))).toBe(true);
      }
      // Cloned once, into the app's folder, never at the umbrella's path inside the cli checkout.
      expect(single.clones).toHaveLength(1);
      expect(NodeFS.existsSync(NodePath.join(single.root, "repositories"))).toBe(false);
      // The project folder's own repository is the folder itself.
      expect((yield* resolveOn(single, ["repositories/acme/cli"])).entries).toEqual(["."]);
      expect(umbrella.clones).toEqual([]);
    }),
  );

  it.effect("uses a checkout the project already has, by origin and not by folder name", () =>
    Effect.gen(function* () {
      const here = machine("one");
      // This copy keeps the clone somewhere else in its folder.
      checkout(NodePath.join(here.root, "code", "application"), app);
      expect((yield* resolveOn(here, ["acme/app"])).entries).toEqual(["code/application"]);
      // A saved environment repository with that origin is the explicit binding.
      const saved = checkout(NodePath.join(scratch, "approved", "app"), app);
      const bound = yield* resolveOn(machine("two"), ["app"], {
        checkouts: [{ id: "app-main", path: saved }],
      });
      expect(bound.entries).toEqual(["app-main"]);
      // Two clones of one repository are never picked between, unless one sits at the declared path.
      checkout(NodePath.join(here.root, "code", "copy"), app);
      const several = yield* resolveOn(here, ["acme/app"]).pipe(Effect.flip);
      expect(several).toContain(
        "several clones in the project folder: code/application, code/copy",
      );
      checkout(NodePath.join(here.root, "repositories", "acme", "app"), app);
      expect((yield* resolveOn(here, ["acme/app"])).entries).toEqual(["repositories/acme/app"]);
      expect(here.clones).toEqual([]);
    }),
  );

  it.effect("leaves what it does not know to the caller's own resolver", () =>
    Effect.gen(function* () {
      const here = machine("one");
      checkout(NodePath.join(here.root, "tools"), declaration("acme", "tools", "tools"));
      // `../app` climbs out of the project folder: no declaration, whatever its last segment.
      const input = ["tools", "/elsewhere/app", "saved", "../unknown", "../app", "web"];
      const result = yield* resolveOn(here, input, {
        checkouts: [{ id: "saved", path: NodePath.join(scratch, "nowhere") }],
      });
      expect(result.entries).toEqual(input);
      expect(here.clones).toEqual([]);
      expect(
        yield* resolveOn(here, ["cli"], {
          note: [cli, declaration("other", "cli", "vendor/cli")],
        }).pipe(Effect.flip),
      ).toContain("could be any of acme/cli, other/cli.");
    }),
  );

  it.effect("clones once for concurrent requests, and a failed clone can be tried again", () =>
    Effect.gen(function* () {
      const here = machine("one");
      const folder = managedRepositoryFolder(here.baseDir, "p", app);
      here.failClone = true;
      const failed = yield* resolveOn(here, ["app"]).pipe(Effect.flip);
      expect(failed).toContain("acme/app could not be cloned from https://github.com/acme/app");
      expect(failed).toContain("no access");
      expect(NodeFS.existsSync(folder)).toBe(false);
      expect(NodeFS.readdirSync(NodePath.dirname(folder))).toEqual([]);
      here.failClone = false;
      let open!: () => void;
      here.gate = new Promise((resolve) => (open = resolve));
      // One service, as on a real machine: both requests meet the same clone.
      const both = yield* Effect.gen(function* () {
        const declared = yield* DeclaredRepositories.DeclaredRepositories;
        const ask = declared.resolve({
          project: { id: ProjectId.make("p"), workspaceRoot: here.root },
          checkouts: [],
          entries: ["app"],
        });
        // The clone finishes only after it has started, so the second request finds it running
        // or finished, never absent.
        const started = new Promise<void>((resolve) => (here.entered = resolve));
        const opened = Effect.promise(() => started).pipe(Effect.tap(() => Effect.sync(open)));
        return yield* Effect.all([ask, ask, opened], { concurrency: "unbounded" });
      }).pipe(Effect.provide(servicesOf(here, [app])));
      expect(both[0]).toEqual(both[1]);
      expect(both[0].checkouts).toEqual([{ id: "app", path: folder }]);
      expect(here.clones).toHaveLength(2);
      expect(NodeFS.existsSync(NodePath.join(folder, ".git"))).toBe(true);
    }),
  );

  it.effect("never adopts or replaces a folder that holds something else", () =>
    Effect.gen(function* () {
      const here = machine("one");
      const folder = managedRepositoryFolder(here.baseDir, "p", app);
      checkout(folder, cli);
      NodeFS.writeFileSync(NodePath.join(folder, "kept.txt"), "mine");
      expect(yield* resolveOn(here, ["app"]).pipe(Effect.flip)).toContain(
        "holds another repository",
      );
      NodeFS.rmSync(NodePath.join(folder, ".git"), { recursive: true });
      expect(yield* resolveOn(here, ["app"]).pipe(Effect.flip)).toContain(
        "holds files that are not a Git checkout",
      );
      expect(NodeFS.readFileSync(NodePath.join(folder, "kept.txt"), "utf8")).toBe("mine");
      expect(here.clones).toEqual([]);
      // A remote that answers with another repository is not kept either.
      const other = machine("two");
      const lying = yield* resolveOn(other, ["app"], {
        note: [{ ...app, key: "github.com/acme/renamed" }],
      }).pipe(Effect.flip);
      expect(lying).toContain("The remote is not the declared repository");
      expect(NodeFS.existsSync(managedRepositoryFolder(other.baseDir, "p", app))).toBe(false);
      // On a disk under the app's low-space limit a launch clones nothing either.
      const full = machine("four");
      const refused = yield* resolveOn(full, ["app"], { lowDisk: 2e9 }).pipe(Effect.flip);
      expect(refused).toContain("so acme/app was not cloned");
      expect(full.clones).toEqual([]);
      // A low disk clones nothing, and says so.
      expect(
        yield* resolveOn(machine("three"), ["app"], { refuseClone: "The disk is low." }).pipe(
          Effect.flip,
        ),
      ).toBe("The disk is low.");
    }),
  );

  it.effect("names where a missing clone will go without making it before the thread exists", () =>
    Effect.gen(function* () {
      const here = machine("one");
      const folder = managedRepositoryFolder(here.baseDir, "p", app);
      const named = yield* resolveOn(here, ["acme/app"], { cloneLater: true });
      expect(named.checkouts).toEqual([{ id: "acme/app", path: folder }]);
      expect(here.clones).toEqual([]);
      expect(NodeFS.existsSync(folder)).toBe(false);
    }),
  );

  it.effect("runs a single-repository launch in a saved checkout with that origin", () =>
    Effect.gen(function* () {
      const here = machine("one");
      const saved = checkout(NodePath.join(scratch, "elsewhere", "application"), app);
      const root = yield* Effect.gen(function* () {
        const declared = yield* DeclaredRepositories.DeclaredRepositories;
        return yield* declaredGitRoot(
          declared,
          ProjectId.make("p"),
          { workspaceRoot: here.root },
          "acme/app",
          { checkouts: [{ id: "application", path: saved }] },
        );
      }).pipe(Effect.provide(servicesOf(here, [app])));
      expect(root).toEqual({ cwd: saved, repository: { id: "application", path: saved } });
      expect(here.clones).toEqual([]);
    }),
  );

  it("takes a folder as a project's managed clone only by its real path", async () => {
    const here = machine("one");
    const mine = checkout(managedRepositoryFolder(here.baseDir, "p", app), app);
    const theirs = checkout(managedRepositoryFolder(here.baseDir, "q", app), app);
    expect(await managedCloneOfProject(here.baseDir, "p", mine)).toBe(mine);
    // Another project's clone, a folder inside a clone, and the project's folder itself.
    expect(await managedCloneOfProject(here.baseDir, "p", theirs)).toBeNull();
    expect(await managedCloneOfProject(here.baseDir, "p", NodePath.join(mine, ".git"))).toBeNull();
    expect(await managedCloneOfProject(here.baseDir, "p", NodePath.dirname(mine))).toBeNull();
    // A link placed where a clone would be leads out of the project's folder.
    const outside = NodePath.join(scratch, "outside");
    NodeFS.mkdirSync(outside);
    const link = managedRepositoryFolder(here.baseDir, "p", cli);
    NodeFS.mkdirSync(NodePath.dirname(link), { recursive: true });
    NodeFS.symlinkSync(outside, link);
    expect(await managedCloneOfProject(here.baseDir, "p", link)).toBeNull();
  });
});
