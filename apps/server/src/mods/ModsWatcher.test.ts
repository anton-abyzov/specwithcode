import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import * as ModsWatcher from "./ModsWatcher.ts";

/**
 * The next change count after `act` started. `act` is repeated until the
 * watcher reports it: attaching a watch is not instant, so one write could
 * land before the watch exists.
 */
const nextChange = (
  watcher: ModsWatcher.ModsWatcher["Service"],
  act: Effect.Effect<void>,
  every: Duration.Input = "500 millis",
) =>
  Effect.gen(function* () {
    const next = yield* watcher.changes.pipe(Stream.drop(1), Stream.runHead, Effect.forkChild);
    const acting = yield* act.pipe(Effect.repeat(Schedule.spaced(every)), Effect.forkChild);
    const count = yield* Fiber.join(next);
    yield* Fiber.interrupt(acting);
    return count;
  });

describe("ModsWatcher", () => {
  it.live("reports a file written inside a watched mods folder", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const modsDir = path.join(
        yield* fs.makeTempDirectoryScoped({ prefix: "mods-watcher-" }),
        "mods",
      );
      const watcher = yield* ModsWatcher.make([modsDir]);
      assert.isTrue(yield* fs.exists(modsDir), "the watched folder is created");
      yield* fs.makeDirectory(path.join(modsDir, "usage-pane"), { recursive: true });
      let edit = 0;
      const count = yield* nextChange(
        watcher,
        Effect.suspend(() =>
          fs.writeFileString(
            path.join(modsDir, "usage-pane", "register.js"),
            `export function register(on) {} // ${edit++}\n`,
          ),
        ).pipe(Effect.orDie),
      );
      assert.isTrue(count._tag === "Some" && count.value > 0);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("reports writes that never pause, within the 5 seconds an edit may take", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const modsDir = path.join(
        yield* fs.makeTempDirectoryScoped({ prefix: "mods-watcher-" }),
        "mods",
      );
      const watcher = yield* ModsWatcher.make([modsDir]);
      let edit = 0;
      // Writes arrive faster than the reporting window, so no quiet gap ever comes.
      const count = yield* nextChange(
        watcher,
        Effect.suspend(() =>
          fs.writeFileString(path.join(modsDir, "mod.json"), `{"edit":${edit++}}`),
        ).pipe(Effect.orDie),
        "20 millis",
      ).pipe(Effect.timeoutOption("5 seconds"));
      assert.isTrue(
        count._tag === "Some" && count.value._tag === "Some" && count.value.value > 0,
        "continuous writes are reported",
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("reports a change no folder holds, and a folder added later", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const base = yield* fs.makeTempDirectoryScoped({ prefix: "mods-watcher-" });
      const watcher = yield* ModsWatcher.make([]);
      assert.equal(Option.getOrNull(yield* watcher.changes.pipe(Stream.runHead)), 0);
      yield* watcher.notify;
      assert.equal(Option.getOrNull(yield* watcher.changes.pipe(Stream.runHead)), 1);

      const projectMods = path.join(base, "project", ".specweave", "mods");
      yield* watcher.watch(projectMods);
      yield* watcher.watch(projectMods);
      let edit = 0;
      const count = yield* nextChange(
        watcher,
        Effect.suspend(() =>
          fs.writeFileString(path.join(projectMods, "mod.json"), `{"edit":${edit++}}`),
        ).pipe(Effect.orDie),
      );
      assert.isTrue(count._tag === "Some" && count.value > 1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
