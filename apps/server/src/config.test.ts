import * as NodeServices from "@effect/platform-node/NodeServices";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

import * as ServerConfig from "./config.ts";

it.layer(NodeServices.layer)("ensureServerDirectories", (it) => {
  const ensureIn = (platform: NodeJS.Platform) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "studio-config-test-" });
      const derivedPaths = yield* ServerConfig.deriveServerPaths(baseDir, undefined);
      yield* ServerConfig.ensureServerDirectories(derivedPaths).pipe(
        Effect.provideService(HostProcessPlatform, platform),
      );
      const marker = path.join(derivedPaths.worktreesDir, ServerConfig.SPOTLIGHT_NEVER_INDEX_FILE);
      return { fs, derivedPaths, marker };
    });

  it.effect("keeps Spotlight out of the worktrees folder on macOS", () =>
    Effect.gen(function* () {
      const { fs, marker } = yield* ensureIn("darwin");
      assert.isTrue(yield* fs.exists(marker));
      assert.equal(yield* fs.readFileString(marker), "");
    }),
  );

  it.effect("never fails startup when the marker cannot be written", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "studio-config-test-" });
      const derivedPaths = yield* ServerConfig.deriveServerPaths(baseDir, undefined);
      // A folder where the marker file belongs makes the write fail.
      yield* fs.makeDirectory(
        path.join(derivedPaths.worktreesDir, ServerConfig.SPOTLIGHT_NEVER_INDEX_FILE),
        { recursive: true },
      );
      yield* ServerConfig.ensureServerDirectories(derivedPaths).pipe(
        Effect.provideService(HostProcessPlatform, "darwin"),
      );
    }),
  );

  it.effect("makes the base, state and log folders private, also when they already exist", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "studio-config-test-" });
      const baseDir = path.join(home, "base");
      const derivedPaths = yield* ServerConfig.deriveServerPaths(baseDir, undefined);
      const folders = [baseDir, derivedPaths.stateDir, derivedPaths.logsDir];
      yield* fs.makeDirectory(derivedPaths.logsDir, { recursive: true });
      for (const folder of folders) yield* fs.chmod(folder, 0o755);
      yield* ServerConfig.ensureServerDirectories(derivedPaths).pipe(
        Effect.provideService(HostProcessPlatform, "linux"),
      );
      for (const folder of folders)
        assert.equal(((yield* fs.stat(folder)).mode & 0o777).toString(8), "700");
    }),
  );

  it.effect("starts anyway when a folder cannot be chmodded, as on a vfat mount", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "studio-config-test-" });
      const folder = path.join(home, "base");
      const refusing: FileSystem.FileSystem = {
        ...fs,
        chmod: () =>
          Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "chmod",
              cause: new Error("synthetic EPERM"),
            }),
          ),
      };
      yield* ServerConfig.makePrivateDirectories(refusing, "linux", [folder]);
      assert.isTrue(yield* fs.exists(folder));
    }),
  );
});
