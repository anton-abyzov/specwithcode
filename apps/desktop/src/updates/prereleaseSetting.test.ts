import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import {
  attachedServerSettingsPath,
  readIncludePrereleasesAt,
  updaterSettingsPath,
} from "./prereleaseSetting.ts";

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

const join = (...segments: string[]) => segments.join("/");

describe("attachedServerSettingsPath", () => {
  it("is null without an attached service: the app's own settings apply", () => {
    assert.isNull(attachedServerSettingsPath(null, join));
  });

  it("reads the service's userdata folder under its home", () => {
    assert.equal(
      attachedServerSettingsPath({ baseDir: "/home/a/.specwithcode/m4" }, join),
      "/home/a/.specwithcode/m4/userdata/settings.json",
    );
  });

  it("reads an explicit state folder before the home's userdata folder", () => {
    assert.equal(
      attachedServerSettingsPath(
        { baseDir: "/home/a/.specwithcode/m4", stateDir: "/var/lib/persi/state" },
        join,
      ),
      "/var/lib/persi/state/settings.json",
    );
  });
});

describe("updaterSettingsPath", () => {
  const service = { baseDir: "/home/a/.specwithcode/m4" };

  it("is not known while startup still looks for the local service", () => {
    assert.isUndefined(
      updaterSettingsPath(
        { attached: null, ownsBundledService: false, localEnvironmentEnabled: true },
        join,
      ),
    );
  });

  it("is the attached service's file once attached", () => {
    assert.equal(
      updaterSettingsPath(
        { attached: service, ownsBundledService: false, localEnvironmentEnabled: true },
        join,
      ),
      "/home/a/.specwithcode/m4/userdata/settings.json",
    );
  });

  it("is the app's own file once it started its own server, or runs without one", () => {
    assert.isNull(
      updaterSettingsPath(
        { attached: null, ownsBundledService: true, localEnvironmentEnabled: true },
        join,
      ),
    );
    assert.isNull(
      updaterSettingsPath(
        { attached: null, ownsBundledService: false, localEnvironmentEnabled: false },
        join,
      ),
    );
  });
});
