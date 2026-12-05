/**
 * New project's folder and Git matrix (1642): parents spelled every way a
 * person's disk can spell them, and what the create does in each kind of folder.
 */
import { assert, it } from "@effect/vitest";
import { ProjectCreateNewInput } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as NodeOS from "node:os";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as ServerConfig from "../config.ts";
import * as ManagedProjectFolders from "./ManagedProjectFolders.ts";
import * as ProjectService from "./ProjectService.ts";
import {
  TEST_IDENTITY,
  git,
  gitOutput,
  withGitEnv,
  withScratch,
} from "./ManagedProjectFolders.test-fixtures.ts";

/** The create as the app sends it: decoded from the wire first, as the server does. */
const decodeCreateNewInput = Schema.decodeUnknownSync(ProjectCreateNewInput);
const createOverWire = (input: { readonly name: string; readonly parentPath: string }) =>
  Effect.gen(function* () {
    const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
    const decoded = decodeCreateNewInput(input);
    return yield* folders.createNamedProject(decoded);
  });

// Windows drops a trailing space from a name and needs rights for links, so
// those cases run on macOS and Linux, where people's disks can hold them.
const onWindows = HostProcessPlatform.defaultValue() === "win32";
const itPosix = onWindows ? it.effect.skip : it.effect;
/** A trailing space where the platform can hold one. */
const edge = onWindows ? "" : " ";

const PARENT_SPELLINGS = [
  "trip notes ",
  " leading space",
  "inner  two  spaces",
  "café nfc",
  "café nfd",
  "Проекты",
  "rocket 🚀",
  "quote's & (parens) #1",
];

it.effect("creates inside a parent spelled with spaces at either end, unicode or symbols", () =>
  withScratch(({ baseDir }) =>
    withGitEnv(
      TEST_IDENTITY,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        for (const spelling of PARENT_SPELLINGS.filter(
          (name) => !onWindows || name === name.trimEnd(),
        )) {
          const parentPath = path.join(baseDir, spelling);
          yield* fs.makeDirectory(path.join(parentPath, "video"), { recursive: true });
          const result = yield* createOverWire({ name: "quorum", parentPath });
          assert.equal(result.workspaceRoot, path.join(parentPath, "quorum"), spelling);
          assert.equal(
            yield* gitOutput(result.workspaceRoot, ["log", "--format=%s"]),
            "Initial commit",
          );
          // The person's own folder is left as it was.
          assert.deepEqual((yield* fs.readDirectory(parentPath)).toSorted(), ["quorum", "video"]);
        }
      }),
    ),
  ),
);

itPosix("creates through a trailing slash and through a symbolic link to the parent", () =>
  withScratch(({ baseDir }) =>
    withGitEnv(
      TEST_IDENTITY,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const real = path.join(baseDir, "real parent ");
        yield* fs.makeDirectory(real);
        const slashed = yield* createOverWire({ name: "Slashed", parentPath: `${real}/` });
        assert.equal(slashed.workspaceRoot, path.join(real, "slashed"));

        const link = path.join(baseDir, "linked parent");
        yield* fs.symlink(real, link);
        const linked = yield* createOverWire({ name: "Linked", parentPath: link });
        assert.equal(linked.workspaceRoot, path.join(link, "linked"));
        assert.isTrue(yield* fs.exists(path.join(real, "linked", ".git")));
      }),
    ),
  ),
);

it.effect("names the exact parent when it is missing, a file, or a home shorthand", () =>
  withScratch(({ baseDir }) =>
    Effect.gen(function* () {
      const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      // Only "trip notes " exists; the trimmed spelling does not.
      yield* fs.makeDirectory(path.join(baseDir, `trip notes${edge}`));
      const trimmed = path.join(baseDir, onWindows ? "absent notes" : "trip notes");
      const missing = yield* Effect.flip(createOverWire({ name: "quorum", parentPath: trimmed }));
      assert.deepEqual(ManagedProjectFolders.projectCreateFailureOf(missing).projectCreateFailure, {
        reason: "parent_missing",
        folder: trimmed,
      });

      const file = path.join(baseDir, "notes.txt");
      yield* fs.writeFileString(file, "mine");
      const notFolder = yield* Effect.flip(createOverWire({ name: "quorum", parentPath: file }));
      assert.include(notFolder.message, "existing directory");

      // `~` is the client's to expand; the server never guesses whose home it means.
      const home = yield* Effect.flip(
        folders.createNamedProject({ name: "quorum", parentPath: "~/Projects" }),
      );
      assert.include(home.message, "absolute");
      assert.isFalse(yield* fs.exists(path.join(NodeOS.homedir(), "Projects", "quorum", ".git")));
    }),
  ),
);

it.effect("sets up an empty folder or one named like the project, and binds a non-Git one", () =>
  withScratch(({ baseDir }) =>
    withGitEnv(
      TEST_IDENTITY,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        // An empty folder named like the project gets the repository in place.
        const empty = path.join(baseDir, `space parent${edge}`, "quorum");
        yield* fs.makeDirectory(empty, { recursive: true });
        yield* fs.writeFileString(path.join(empty, ".DS_Store"), "");
        const inEmpty = yield* createOverWire({ name: "quorum", parentPath: empty });
        assert.equal(inEmpty.workspaceRoot, empty);
        assert.isTrue(yield* fs.exists(path.join(empty, ".git")));

        // A non-empty folder that is not a project gets a new project inside it.
        const plain = path.join(baseDir, "my files");
        yield* fs.makeDirectory(plain);
        yield* fs.writeFileString(path.join(plain, "notes.txt"), "mine");
        const inPlain = yield* createOverWire({ name: "quorum", parentPath: plain });
        assert.equal(inPlain.workspaceRoot, path.join(plain, "quorum"));
        assert.equal(yield* fs.readFileString(path.join(plain, "notes.txt")), "mine");

        // One with files and the project's name is used as it is, Git untouched.
        const named = path.join(baseDir, "elsewhere", "quorum");
        yield* fs.makeDirectory(named, { recursive: true });
        yield* fs.writeFileString(path.join(named, "draft.md"), "draft");
        const bound = yield* createOverWire({ name: "quorum", parentPath: named });
        assert.equal(bound.workspaceRoot, named);
        assert.isTrue(bound.existing);
        assert.deepEqual(yield* fs.readDirectory(named), ["draft.md"]);
      }),
    ),
  ),
);

it.effect("binds an existing repository whose path has spaces and unicode, as is", () =>
  withScratch(({ baseDir }) =>
    withGitEnv(
      TEST_IDENTITY,
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const repo = path.join(baseDir, `trip notes${edge}`, "together-we-go é");
        yield* fs.makeDirectory(repo, { recursive: true });
        yield* git(repo, ["init", "--quiet", "--initial-branch=trunk"]);
        yield* git(repo, ["commit", "--quiet", "--allow-empty", "-m", "Theirs"]);
        const result = yield* createOverWire({ name: "Together", parentPath: repo });
        assert.equal(result.workspaceRoot, repo);
        assert.isTrue(result.existing);
        assert.equal(yield* gitOutput(repo, ["log", "--format=%s"]), "Theirs");
        assert.equal(yield* gitOutput(repo, ["branch", "--show-current"]), "trunk");
        const project = Option.getOrThrow(yield* projects.getById(result.projectId));
        assert.equal(project.workspaceRoot, repo);
      }),
    ),
  ),
);

itPosix("gives a folder inside another repository its own new repository", () =>
  withScratch(({ baseDir }) =>
    withGitEnv(
      TEST_IDENTITY,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const outer = path.join(baseDir, "outer repo");
        const inner = path.join(outer, "docs folder");
        yield* fs.makeDirectory(inner, { recursive: true });
        yield* git(outer, ["init", "--quiet"]);
        const result = yield* createOverWire({ name: "Nested", parentPath: inner });
        assert.equal(result.workspaceRoot, path.join(inner, "nested"));
        assert.equal(
          yield* gitOutput(result.workspaceRoot, ["rev-parse", "--show-toplevel"]),
          yield* fs.realPath(result.workspaceRoot),
        );
      }),
    ),
  ),
);

itPosix("refuses a project folder whose own name ends in a space, saying why", () =>
  withScratch(({ baseDir }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const repo = path.join(baseDir, "trip guide ");
      yield* fs.makeDirectory(path.join(repo, ".git"), { recursive: true });
      const failure = yield* Effect.flip(createOverWire({ name: "Trip", parentPath: repo }));
      assert.include(failure.message, "begins or ends with a space");
      assert.notInclude(failure.message, "does not exist");
      assert.deepEqual((yield* fs.readDirectory(repo)).toSorted(), [".git"]);
    }),
  ),
);

itPosix("previews the exact folder a parent with a trailing space creates", () =>
  withScratch(({ baseDir }) =>
    Effect.gen(function* () {
      const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const parentPath = path.join(baseDir, "trip notes ");
      yield* fs.makeDirectory(parentPath);
      const outcome = yield* folders.previewNamedProject({ name: "quorum", parentPath });
      assert.deepEqual(Option.getOrThrow(outcome), {
        kind: "creates",
        path: path.join(parentPath, "quorum"),
      });
    }),
  ),
);

itPosix("previews no outcome for a project folder whose own name ends in a space", () =>
  withScratch(({ baseDir }) =>
    Effect.gen(function* () {
      const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const repo = path.join(baseDir, "trip guide ");
      yield* fs.makeDirectory(path.join(repo, ".git"), { recursive: true });
      // The create refuses it as the project, so the footer must not say "Uses".
      assert.isTrue(
        Option.isNone(yield* folders.previewNamedProject({ name: "Trip", parentPath: repo })),
      );
    }),
  ),
);

// 1642 review: a missing outcome from a new server means the create would refuse
// the folder, so the client must not fall back to its own "Creates" guess.
it.effect("marks a listing it checked, with or without an outcome", () =>
  withScratch(({ baseDir }) =>
    Effect.gen(function* () {
      const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(config.stateDir, { recursive: true });
      type Checked = {
        readonly parentPath: string;
        readonly outcomeChecked?: boolean;
        readonly outcome?: { kind: string };
      };
      const refused: Checked = yield* ManagedProjectFolders.withCreateOutcome(folders, "quorum", {
        parentPath: config.stateDir,
      });
      assert.equal(refused.outcomeChecked, true);
      assert.isUndefined(refused.outcome);
      const fine: Checked = yield* ManagedProjectFolders.withCreateOutcome(folders, "quorum", {
        parentPath: baseDir,
      });
      assert.equal(fine.outcomeChecked, true);
      assert.equal(fine.outcome?.kind, "creates");
      // Unasked, the listing is left as it was.
      const unasked = yield* ManagedProjectFolders.withCreateOutcome(folders, undefined, {
        parentPath: baseDir,
      });
      assert.deepEqual(unasked, { parentPath: baseDir });
    }),
  ),
);
