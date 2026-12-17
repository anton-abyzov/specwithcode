import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { readIncludePrereleasesAt } from "./prereleaseSetting.ts";

describe("readIncludePrereleasesAt", () => {
  it.effect("is on only for a literal true in the machine's server settings", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const dir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "studio-prerelease-" });
      const path = `${dir}/settings.json`;
      const read = readIncludePrereleasesAt(fileSystem, path);

      // A machine that never saved settings is Stable only, without an error.
      assert.isFalse(yield* read);
      yield* fileSystem.writeFileString(path, JSON.stringify({ includePrereleases: true }));
      assert.isTrue(yield* read);
      yield* fileSystem.writeFileString(path, JSON.stringify({ includePrereleases: "true" }));
      assert.isFalse(yield* read);
      yield* fileSystem.writeFileString(path, "{ broken");
      assert.isFalse(yield* read);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );
});
