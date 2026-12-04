/**
 * Project override changes accepted before the settings file is rewritten.
 *
 * Creating a project seeds a few overrides for it. Rewriting the whole
 * settings file on that path cost most of the request, so the seed is
 * appended as one synced line to a journal next to the settings file and the
 * full file is saved a moment later, in one write for every seed that arrived
 * meanwhile. The journal is the durable record until that save lands: a
 * server that dies first replays it on its next start.
 *
 * The settings service owns the ordering. It admits a seed and runs every
 * ordinary write under the same lock, keeps its cached settings as the file
 * plus these patches, and calls `saved` once a full write holds them.
 */
import { ProjectId, ProjectSettingsOverrideChange } from "@specweave-studio/contracts";
import type { ServerSettings, ServerSettingsPatch } from "@specweave-studio/contracts";
import { applyServerSettingsPatch } from "@specweave-studio/shared/serverSettings";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { syncFolder } from "./atomicWrite.ts";

export type ProjectOverrideChanges = NonNullable<
  ServerSettingsPatch["projectSettingsOverrideChanges"]
>;

/** More pending seeds than this and the next one waits for an ordinary write. */
const PENDING_PROJECT_OVERRIDES_LIMIT = 32;

/** The first save waits this long so seeds arriving together share one write. */
const FIRST_SAVE_DELAY = Duration.millis(100);
/** A save that keeps failing is retried no less often than this. */
const LONGEST_SAVE_DELAY = Duration.seconds(30);

const JournalLine = Schema.Struct({
  changes: Schema.Record(ProjectId, ProjectSettingsOverrideChange),
});
const encodeJournalLine = Schema.encodeEffect(Schema.fromJsonString(JournalLine));
const decodeJournalLineExit = Schema.decodeUnknownExit(Schema.fromJsonString(JournalLine));

export const pendingProjectOverridesJournalPath = (settingsPath: string) =>
  `${settingsPath}.pending-overrides.jsonl`;

export const makePendingProjectOverrides = (settingsPath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const journalPath = pendingProjectOverridesJournalPath(settingsPath);
    const journalDirectory = path.dirname(journalPath);

    // Accepted in this order and not yet in a saved settings file.
    let patches: ReadonlyArray<ServerSettingsPatch> = [];
    // Whether a journal file may be on disk, so ordinary writes skip the
    // remove call when there is nothing to remove.
    let journalMayExist = true;
    // A journal whose patches are already in the settings file but that could
    // not be removed. Nothing is appended to it: a later replay would lay those
    // old patches over newer settings.
    let journalStale = false;
    let failedSaves = 0;
    let saveScheduled = false;

    const overlay = (settings: ServerSettings): ServerSettings =>
      patches.reduce((next, patch) => applyServerSettingsPatch(next, patch), settings);

    const removeJournal = fs.remove(journalPath).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.void,
      ),
    );

    /**
     * Records the changes durably, then adds them to the pending patches.
     * Returns once the line is synced, as a settings save returns once its
     * file and folder are.
     */
    const append = (changes: ProjectOverrideChanges) =>
      Effect.gen(function* () {
        if (journalStale) {
          yield* removeJournal;
          journalStale = false;
        }
        const line = `${yield* encodeJournalLine({ changes })}\n`;
        const created = !(yield* fs.exists(journalPath));
        yield* Effect.scoped(
          Effect.gen(function* () {
            const file = yield* fs.open(journalPath, { flag: "a", mode: 0o600 });
            yield* file.writeAll(new TextEncoder().encode(line));
            yield* file.sync;
          }),
        );
        // A new file's name is durable only once its folder is synced.
        if (created) yield* syncFolder(fs, journalDirectory);
        journalMayExist = true;
        patches = [...patches, { projectSettingsOverrideChanges: changes }];
      });

    /**
     * Admits a seed: unless too many wait or `refused` says no, journals it
     * and hands the new settings to `accept`. Returns the settings before and
     * after, or undefined when the caller must take the awaited write instead.
     * The caller holds the settings write lock.
     */
    const admit = <E, R>(
      changes: ProjectOverrideChanges,
      io: {
        readonly current: Effect.Effect<ServerSettings, E, R>;
        readonly refused: (current: ServerSettings, next: ServerSettings) => boolean;
        readonly accept: (next: ServerSettings) => Effect.Effect<void, never, R>;
      },
    ) =>
      Effect.gen(function* () {
        // Many seeds waiting means saves are failing or slow: wait for one.
        if (patches.length >= PENDING_PROJECT_OVERRIDES_LIMIT) return undefined;
        const current = yield* io.current;
        const next = applyServerSettingsPatch(current, { projectSettingsOverrideChanges: changes });
        if (io.refused(current, next)) return undefined;
        const journaled = yield* append(changes).pipe(
          Effect.as(true),
          Effect.catchCause((cause) =>
            Effect.logWarning("Could not journal new project settings; saving them now", {
              cause,
            }).pipe(Effect.as(false)),
          ),
        );
        if (!journaled) return undefined;
        yield* io.accept(next);
        return { before: current, after: next };
      });

    /** A full settings write holding every pending patch has landed. */
    const saved = Effect.suspend(() => {
      patches = [];
      failedSaves = 0;
      if (!journalMayExist) return Effect.void;
      return removeJournal.pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            journalMayExist = false;
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            journalStale = true;
          }).pipe(
            Effect.andThen(
              Effect.logWarning("Could not remove the saved project settings journal", {
                journalPath,
                error,
              }),
            ),
          ),
        ),
      );
    });

    /**
     * Loads the journal a server that stopped before its save left behind.
     * A line that does not decode, such as one cut short by a crash, is
     * skipped with a warning. Returns how many patches it loaded.
     */
    const recover = Effect.gen(function* () {
      const raw = yield* fs.readFileString(journalPath).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.succeed(undefined),
        ),
        Effect.catch((error) =>
          Effect.logWarning("Could not read the pending project settings journal", {
            journalPath,
            error,
          }).pipe(Effect.as(undefined)),
        ),
      );
      if (raw === undefined) {
        journalMayExist = false;
        return 0;
      }
      const recovered: Array<ServerSettingsPatch> = [];
      const lines = raw.split("\n");
      for (const [index, line] of lines.entries()) {
        if (line.trim().length === 0) continue;
        const decoded = decodeJournalLineExit(line);
        if (Exit.isSuccess(decoded)) {
          recovered.push({ projectSettingsOverrideChanges: decoded.value.changes });
          continue;
        }
        yield* Effect.logWarning("Skipped an unreadable line in the project settings journal", {
          journalPath,
          line: index + 1,
          last: index >= lines.length - 2,
          issues: Cause.pretty(decoded.cause),
        });
      }
      patches = [...recovered, ...patches];
      return recovered.length;
    });

    /**
     * Saves the pending patches through `persist`, a full settings write that
     * calls `saved` once it lands. A failure keeps the patches and the
     * journal; the next write or timer retries.
     */
    const saveWith = (persist: Effect.Effect<unknown, unknown>): Effect.Effect<void> =>
      Effect.suspend(() =>
        patches.length === 0
          ? Effect.void
          : persist.pipe(
              Effect.asVoid,
              Effect.catchCause((cause) =>
                Effect.sync(() => {
                  failedSaves += 1;
                }).pipe(
                  Effect.andThen(
                    Effect.logWarning("Could not save new project settings; the save is retried", {
                      cause,
                    }),
                  ),
                ),
              ),
            ),
      );

    /**
     * Runs `save` after a delay that grows while saves fail, and again while
     * patches remain. A server stopping during the wait saves at once.
     */
    const scheduleSave = (save: Effect.Effect<void>, scope: Scope.Scope): Effect.Effect<void> =>
      Effect.suspend(() => {
        if (saveScheduled || patches.length === 0) return Effect.void;
        saveScheduled = true;
        const delay = Duration.min(
          Duration.times(FIRST_SAVE_DELAY, 2 ** Math.min(failedSaves, 16)),
          LONGEST_SAVE_DELAY,
        );
        return Effect.sleep(delay).pipe(
          Effect.ensuring(
            Effect.suspend(() => {
              saveScheduled = false;
              return save;
            }),
          ),
          Effect.andThen(scheduleSave(save, scope)),
          Effect.ignoreCause({ log: true }),
          Effect.forkIn(scope),
          Effect.asVoid,
        );
      });

    return {
      overlay,
      admit,
      saved,
      recover,
      scheduleSave,
      saveWith,
      get size() {
        return patches.length;
      },
    };
  });
