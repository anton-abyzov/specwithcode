/**
 * ModsWatcher - tells clients when this machine's mods changed, so they list
 * them again without a reload.
 *
 * It watches only the folders it is given (the machine's mods folder to start
 * with), never a project tree. Two kinds of change reach it: files in a
 * watched folder, grouped because one save is several events, and `notify`
 * for changes no watched folder holds, such as an approval.
 *
 * @module ModsWatcher
 */
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";

/**
 * One save writes several events; clients re-list once per window. The window
 * opens at the first event and always closes, so writes that never pause are
 * still reported.
 */
export const MODS_WATCH_WINDOW = Duration.millis(150);
/** Events one window holds before it is reported early. */
const MODS_WATCH_WINDOW_EVENTS = 4096;
/** How long before a folder that could not be watched is tried again. */
const REATTACH_AFTER = Duration.seconds(5);

export class ModsWatcher extends Context.Service<
  ModsWatcher,
  {
    /** The change count now, then each new count. A new value means "list again". */
    readonly changes: Stream.Stream<number>;
    /** Reports a change no watched folder holds. */
    readonly notify: Effect.Effect<void>;
    /**
     * Also watches this folder, and everything inside it. The folder is
     * created when missing. Watching a folder twice changes nothing.
     */
    readonly watch: (folder: string) => Effect.Effect<void>;
  }
>()("specweave-studio/mods/ModsWatcher") {}

export const make = Effect.fn("ModsWatcher.make")(function* (
  initialFolders: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const count = yield* SubscriptionRef.make(0);
  const watched = yield* Ref.make<ReadonlySet<string>>(new Set());
  const watcherScope = yield* Scope.make("sequential");
  yield* Effect.addFinalizer(() => Scope.close(watcherScope, Exit.void));

  const notify = SubscriptionRef.update(count, (current) => current + 1);

  /** Follows one folder until the service stops; a lost watch is attached again. */
  const follow = (folder: string) =>
    Effect.gen(function* () {
      yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 }).pipe(Effect.ignore);
      yield* Stream.runForEach(
        fs
          .watch(folder, { recursive: true })
          .pipe(Stream.groupedWithin(MODS_WATCH_WINDOW_EVENTS, MODS_WATCH_WINDOW)),
        () => notify,
      );
    }).pipe(
      Effect.ignoreCause({ log: true }),
      Effect.andThen(Effect.sleep(REATTACH_AFTER)),
      Effect.forever,
    );

  const watch = (folder: string) =>
    Effect.gen(function* () {
      const resolved = path.resolve(folder);
      const isNew = yield* Ref.modify(watched, (current) =>
        current.has(resolved)
          ? ([false, current] as const)
          : ([true, new Set([...current, resolved])] as const),
      );
      if (!isNew) return;
      // Made here, not in the watch loop, so the caller can write into it at once.
      yield* fs.makeDirectory(resolved, { recursive: true, mode: 0o700 }).pipe(Effect.ignore);
      yield* follow(resolved).pipe(Effect.forkIn(watcherScope));
    });

  yield* Effect.forEach(initialFolders, watch, { discard: true });

  return ModsWatcher.of({ changes: SubscriptionRef.changes(count), notify, watch });
});

/** Watches the machine's own mods folder; later callers add more with `watch`. */
export const layer = Layer.effect(
  ModsWatcher,
  Effect.gen(function* () {
    const { modsDir } = yield* ServerConfig.ServerConfig;
    return yield* make([modsDir]);
  }),
);

/** For callers that list mods once and never follow them, such as the CLI and tests. */
export const layerSilent = Layer.succeed(
  ModsWatcher,
  ModsWatcher.of({ changes: Stream.empty, notify: Effect.void, watch: () => Effect.void }),
);
