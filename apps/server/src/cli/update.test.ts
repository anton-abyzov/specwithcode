import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import {
  HostProcessEnvironment,
  HostProcessInvokedAs,
  HostProcessIsExecutable,
  HostProcessPlatform,
  HostProcessWorkingDirectory,
} from "@specweave-studio/shared/hostProcess";

import { nodeBundleLauncherScript } from "../cloud/pinnedRuntime.ts";
import { HttpClient, HttpClientResponse } from "effect/http";

import {
  ifIdleRestart,
  readIncludePrereleases,
  repointLauncher,
  resolveLaunchedAs,
  resolveLauncherPath,
  resolveNewestVersion,
} from "./update.ts";

const hostPlatform = process.platform === "win32" ? "win32" : "linux";
const pathDelimiter = hostPlatform === "win32" ? ";" : ":";

it.layer(NodeServices.layer)("specweave-studio update launcher", (it) => {
  it.effect("repoints a symlink that lives in a runtime versions tree", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "studio-update-" });
      const oldExe = path.join(root, "runtime/versions/1.0.0/specweave-studio");
      const newExe = path.join(root, "runtime/versions/2.0.0/specweave-studio");
      const launcher = path.join(root, "bin/specweave-studio");
      for (const file of [oldExe, newExe]) {
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, "");
      }
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.symlink(oldExe, launcher);

      const repointed = yield* repointLauncher({
        launchedAs: launcher,
        versionsDir: path.join(root, "runtime/versions"),
        targetEntryPath: newExe,
      });

      assert.deepStrictEqual(Option.getOrUndefined(repointed), launcher);
      assert.equal(yield* fs.readLink(launcher), newExe);
    }).pipe(Effect.scoped, Effect.provideService(HostProcessPlatform, "linux")),
  );

  it.effect("leaves a plain copy or a foreign symlink alone", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "studio-update-" });
      const newExe = path.join(root, "runtime/versions/2.0.0/specweave-studio");
      const copy = path.join(root, "copy/specweave-studio");
      const foreign = path.join(root, "foreign/specweave-studio");
      const elsewhere = path.join(root, "elsewhere/specweave-studio");
      // Another install's versions tree: same shape, different home.
      const otherHome = path.join(root, "other/runtime/versions/1.0.0/specweave-studio");
      const otherLauncher = path.join(root, "other/bin/specweave-studio");
      for (const file of [newExe, copy, elsewhere, otherHome]) {
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, "");
      }
      yield* fs.makeDirectory(path.dirname(foreign), { recursive: true });
      yield* fs.symlink(elsewhere, foreign);
      yield* fs.makeDirectory(path.dirname(otherLauncher), { recursive: true });
      yield* fs.symlink(otherHome, otherLauncher);

      for (const launchedAs of [copy, foreign, otherLauncher, undefined]) {
        const repointed = yield* repointLauncher({
          launchedAs,
          versionsDir: path.join(root, "runtime/versions"),
          targetEntryPath: newExe,
        });
        assert.equal(repointed._tag, "None", launchedAs ?? "undefined");
      }
      assert.equal(yield* fs.readLink(foreign), elsewhere);
      assert.equal(yield* fs.readLink(otherLauncher), otherHome);
    }).pipe(Effect.scoped, Effect.provideService(HostProcessPlatform, "linux")),
  );

  it.effect("finds the launcher a bare command name resolved to on PATH", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "studio-update-" });
      const launcher = path.join(root, "bin/specweave-studio");
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.writeFileString(launcher, "");

      const bare = yield* resolveLauncherPath.pipe(
        Effect.provideService(HostProcessInvokedAs, "specweave-studio"),
        Effect.provideService(HostProcessEnvironment, {
          PATH: `${path.join(root, "missing")}${pathDelimiter}${path.join(root, "bin")}`,
        }),
        Effect.provideService(HostProcessWorkingDirectory, root),
      );
      const relative = yield* resolveLauncherPath.pipe(
        Effect.provideService(HostProcessInvokedAs, "./bin/specweave-studio"),
        Effect.provideService(HostProcessEnvironment, { PATH: "" }),
        Effect.provideService(HostProcessWorkingDirectory, root),
      );
      const absent = yield* resolveLauncherPath.pipe(
        Effect.provideService(HostProcessInvokedAs, "specweave-studio"),
        Effect.provideService(HostProcessEnvironment, { PATH: path.join(root, "missing") }),
        Effect.provideService(HostProcessWorkingDirectory, root),
      );

      assert.equal(bare, launcher);
      assert.equal(relative, launcher);
      assert.equal(absent, undefined);
    }).pipe(Effect.scoped, Effect.provideService(HostProcessPlatform, hostPlatform)),
  );
  // The node-bundle launcher is a POSIX shell script behind a symlink; Windows
  // installs a .cmd shim instead.
  it.effect.skipIf(process.platform === "win32")(
    "repoints a node-bundle launcher found through STUDIO_CLI_NAME",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: "studio-update-node-bundle-" });
        const versionsDir = path.join(root, "runtime/versions");
        const oldLauncher = path.join(versionsDir, "1.0.0/specweave-studio");
        const newLauncher = path.join(versionsDir, "2.0.0/specweave-studio");
        for (const file of [oldLauncher, newLauncher]) {
          yield* fs.makeDirectory(path.dirname(file), { recursive: true });
          yield* fs.writeFileString(file, nodeBundleLauncherScript("/usr/bin/node", false));
          yield* fs.writeFileString(path.join(path.dirname(file), "bin.mjs"), "");
        }
        const binDir = path.join(root, "bin");
        const onPath = path.join(binDir, "specwithcode");
        yield* fs.makeDirectory(binDir, { recursive: true });
        yield* fs.symlink(oldLauncher, onPath);
        // Under the launcher script argv0 is node, never the launcher.
        const underNode = <A, E, R>(effect: Effect.Effect<A, E, R>, env: Record<string, string>) =>
          effect.pipe(
            Effect.provideService(HostProcessIsExecutable, false),
            Effect.provideService(HostProcessInvokedAs, "/usr/bin/node"),
            Effect.provideService(HostProcessEnvironment, {
              PATH: `${path.join(root, "missing")}:${binDir}`,
              ...env,
            }),
            Effect.provideService(HostProcessWorkingDirectory, root),
          );

        const withoutName = yield* underNode(resolveLaunchedAs, {});
        assert.isUndefined(withoutName);
        const untouched = yield* repointLauncher({
          launchedAs: withoutName,
          versionsDir,
          targetEntryPath: newLauncher,
        });
        assert.equal(untouched._tag, "None");
        assert.equal(yield* fs.readLink(onPath), oldLauncher);

        const launchedAs = yield* underNode(resolveLaunchedAs, { STUDIO_CLI_NAME: "specwithcode" });
        assert.equal(launchedAs, onPath);
        const repointed = yield* repointLauncher({
          launchedAs,
          versionsDir,
          targetEntryPath: newLauncher,
        });
        assert.deepStrictEqual(Option.getOrUndefined(repointed), onPath);
        assert.equal(yield* fs.readLink(onPath), newLauncher);
      }).pipe(Effect.scoped, Effect.provideService(HostProcessPlatform, "linux")),
  );
});

describe("update --if-idle", () => {
  const answer = (result: {
    idle: boolean;
    held?: boolean;
    holdToken?: string;
    openTerminals?: number;
    blockers?: Array<{ kind: "run"; count: number }>;
  }) =>
    Option.some(
      Option.some({
        idle: result.idle,
        held: result.held,
        holdToken: result.holdToken,
        blockers: (result.blockers ?? []).map((blocker) => ({
          ...blocker,
          projectId: null,
          threadId: null,
          threadTitle: null,
        })),
        stoppedThreads: 0,
        openTerminals: result.openTerminals ?? 0,
      } as never),
    );

  it("restarts only under a hold the service took, or with no service running", () => {
    assert.deepStrictEqual(ifIdleRestart(answer({ idle: true, held: true, holdToken: "owned" })), {
      held: true,
      holdToken: "owned",
    });
    assert.deepStrictEqual(ifIdleRestart(Option.some(Option.none())), { held: false });
  });

  it("refuses an inconsistent idle lease reply with running terminals", () => {
    const result = ifIdleRestart(
      answer({ idle: true, held: true, holdToken: "owned", openTerminals: 1 }),
    );
    assert.equal(result.held, false);
    assert.match(result.notRestarted ?? "", /1 open terminals/);
  });

  it("keeps a busy, unreachable or older service running", () => {
    assert.match(
      ifIdleRestart(answer({ idle: false, held: false, blockers: [{ kind: "run", count: 2 }] }))
        .notRestarted ?? "",
      /still running 2 run/,
    );
    assert.match(
      ifIdleRestart(answer({ idle: true })).notRestarted ?? "",
      /predates update --if-idle/,
    );
    assert.match(ifIdleRestart(Option.none()).notRestarted ?? "", /could not be asked/);
    // Old services report an existing foreign hold but do not acknowledge lease ownership.
    for (const idle of [true, false]) {
      assert.equal(ifIdleRestart(answer({ idle, held: true })).held, false);
      assert.equal(ifIdleRestart(answer({ idle, held: true, holdToken: "" })).held, false);
    }
    assert.equal(
      ifIdleRestart(answer({ idle: false, held: true, holdToken: "owned" })).held,
      false,
    );
  });
});

describe("update release choice", () => {
  // GitHub's list-releases JSON as served, so the decode is what is under test.
  const zip = (version: string) => [
    { name: `studio-${version}-linux-x64.tar.gz`, state: "uploaded" },
    { name: "SHA256SUMS", state: "uploaded" },
  ];
  const releasesJson = JSON.stringify([
    { tag_name: "v1.2.7", draft: false, prerelease: true, body: null, assets: zip("1.2.7") },
    {
      tag_name: "v1.2.6",
      draft: false,
      prerelease: true,
      body: "<!-- release-train: hold: attach failed -->",
      assets: zip("1.2.6"),
    },
    { tag_name: "v1.2.5", draft: false, prerelease: false, body: "Notes", assets: zip("1.2.5") },
  ]);
  const serving = (json: string) =>
    HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          new Response(request.url.includes("page=1") ? json : "[]"),
        ),
      ),
    );
  const newest = (includePrereleases: boolean, json = releasesJson) =>
    resolveNewestVersion("stable", "linux-x64", { includePrereleases }).pipe(
      Effect.provideService(HttpClient.HttpClient, serving(json)),
    );

  it.effect("takes only a promoted release with Include pre-releases off", () =>
    Effect.gen(function* () {
      assert.equal(yield* newest(false), "1.2.5");
    }),
  );

  it.effect("takes an unheld pre-release with Include pre-releases on", () =>
    Effect.gen(function* () {
      assert.equal(yield* newest(true), "1.2.7");
    }),
  );

  it.effect("waits for a pre-release's checksum file to finish uploading", () =>
    Effect.gen(function* () {
      const uploading = JSON.stringify([
        {
          tag_name: "v1.2.7",
          prerelease: true,
          assets: [
            { name: "studio-1.2.7-linux-x64.tar.gz", state: "uploaded" },
            { name: "SHA256SUMS", state: "starter" },
          ],
        },
        { tag_name: "v1.2.5", prerelease: false, assets: zip("1.2.5") },
      ]);
      assert.equal(yield* newest(true, uploading), "1.2.5");
    }),
  );

  it.effect("skips a held build even with Include pre-releases on", () =>
    Effect.gen(function* () {
      const heldOnly = JSON.stringify([
        {
          tag_name: "v1.2.6",
          prerelease: true,
          body: "<!-- release-train: hold: attach failed -->",
          assets: zip("1.2.6"),
        },
      ]);
      const exit = yield* newest(true, heldOnly).pipe(Effect.exit);
      assert.isTrue(Exit.isFailure(exit));
    }),
  );
});

it.layer(NodeServices.layer)("update Include pre-releases setting", (it) => {
  it.effect("reads only a literal true from the machine's settings file", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "studio-update-settings-" });
      const settingsPath = path.join(root, "settings.json");
      assert.isFalse(yield* readIncludePrereleases(settingsPath));
      yield* fs.writeFileString(settingsPath, JSON.stringify({ includePrereleases: true }));
      assert.isTrue(yield* readIncludePrereleases(settingsPath));
      yield* fs.writeFileString(settingsPath, JSON.stringify({ includePrereleases: "true" }));
      assert.isFalse(yield* readIncludePrereleases(settingsPath));
    }).pipe(Effect.scoped),
  );
});
