/**
 * Project override changes accepted before the settings file is rewritten.
 *
 * Creating a project seeds a few overrides for it. Rewriting the whole
 * settings file on that path cost most of the request, so the seed is
 * appended as one line to a journal next to the settings file and the
 * full file is saved a moment later, in one write for every seed that arrived
 * meanwhile. The journal is the record until that save lands: a server that
 * is killed first replays it on its next start.
 *
 * The settings service owns the ordering. It admits a seed and runs every
 * ordinary write under the same lock, keeps its cached settings as the file
 * plus these patches, and calls `saved` once a full write holds them.
 *
 * Replay is exact. Each journal starts with a header naming a random id, and
 * a settings write that holds the journal's patches records that id inside
 * the same atomic file replacement (`recordIn`). A journal that outlives its
 * save, because removing it failed or the server was killed first, carries
 * the id the settings file records and is removed at start without replay.
 */
import { ProjectId, ProjectSettingsOverrideChange } from "@specweave-studio/contracts";
import type { ServerSettings, ServerSettingsPatch } from "@specweave-studio/contracts";
import { applyServerSettingsPatch } from "@specweave-studio/shared/serverSettings";
import * as Cause from "effect/Cause";
import * as Crypto from "effect/Crypto";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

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

/** The first line of a journal: the id a settings file records once it holds the patches. */
const JournalHeader = Schema.Struct({ journal: Schema.String });
const encodeJournalHeader = Schema.encodeEffect(Schema.fromJsonString(JournalHeader));
const decodeJournalHeader = Schema.decodeUnknownOption(Schema.fromJsonString(JournalHeader));

/**
 * The key a settings file records the last saved journal under. Only this
 * module reads and writes it; the settings schema ignores it.
 */
const SAVED_JOURNAL_KEY = "savedProjectSettingsJournal";
const SavedJournalRecord = Schema.Struct({
  [SAVED_JOURNAL_KEY]: Schema.optionalKey(Schema.String),
});
const decodeSavedJournalRecord = Schema.decodeUnknownOption(
  Schema.fromJsonString(SavedJournalRecord),
);

export const pendingProjectOverridesJournalPath = (settingsPath: string) =>
  `${settingsPath}.pending-overrides.jsonl`;

/** The journal id a settings file records as saved, if any. */
const readRecordedJournalId = (fs: FileSystem.FileSystem, settingsPath: string) =>
  fs.readFileString(settingsPath).pipe(
    Effect.map((raw) =>
      Option.getOrUndefined(
        decodeSavedJournalRecord(raw).pipe(Option.map((r) => r[SAVED_JOURNAL_KEY])),
      ),
    ),
    Effect.catch(() => Effect.succeed(undefined)),
  );

export const makePendingProjectOverrides = (settingsPath: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const crypto = yield* Crypto.Crypto;
    const journalPath = pendingProjectOverridesJournalPath(settingsPath);

    // Accepted in this order and not yet in a saved settings file.
    let patches: ReadonlyArray<ServerSettingsPatch> = [];
    // Whether a journal file may be on disk, so ordinary writes skip the
    // remove call when there is nothing to remove.
    let journalMayExist = true;
    // A journal whose patches are already in the settings file but that could
    // not be removed. Nothing is appended to it: its id is recorded as saved,
    // so a restart would skip anything added.
    let journalStale = false;
    // The id of the journal this server appends to, from its header. Undefined
    // when the next seed starts a new journal, or for a journal left by an
    // older app, which has no header.
    let journalId: string | undefined;
    // The journal id the settings file records as saved. Every later write
    // keeps it, so a journal that outlives its save stays recognisable. Read
    // before anything can write the file, and only when a journal is there.
    let recordedJournalId: string | undefined = (yield* fs
      .exists(journalPath)
      .pipe(Effect.orElseSucceed(() => true)))
      ? yield* readRecordedJournalId(fs, settingsPath)
      : undefined;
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
     * Writes the changes to the journal, then adds them to the pending patches.
     */
    const append = (changes: ProjectOverrideChanges) =>
      Effect.gen(function* () {
        if (journalStale) {
          yield* removeJournal;
          journalStale = false;
        }
        // A new journal is created with its header in the same write, and
        // never over a file already there.
        const newId = journalId === undefined ? yield* crypto.randomUUIDv4 : undefined;
        const header =
          newId === undefined ? "" : `${yield* encodeJournalHeader({ journal: newId })}\n`;
        const line = `${header}${yield* encodeJournalLine({ changes })}\n`;
        // Written, not synced: the line survives a killed server, as the
        // project row it belongs to does (SQLite WAL, synchronous NORMAL). A
        // sync here would cost about 4 ms on every project creation.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const file = yield* fs.open(journalPath, {
              flag: newId === undefined ? "a" : "wx",
              mode: 0o600,
            });
            yield* file.writeAll(new TextEncoder().encode(line));
          }),
        );
        journalMayExist = true;
        if (newId !== undefined) journalId = newId;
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

    /**
     * Adds the saved-journal record to a settings file's JSON. `holdsPending`
     * says whether the write holds every pending patch (a write from the
     * cached settings) or only what the file held (a migration on load).
     */
    const recordIn = (settingsJson: string, holdsPending: boolean) => {
      const id = holdsPending ? (journalId ?? recordedJournalId) : recordedJournalId;
      if (id === undefined) return settingsJson;
      const entry = `${JSON.stringify(SAVED_JOURNAL_KEY)}: ${JSON.stringify(id)}`;
      return settingsJson.trim() === "{}"
        ? `{\n  ${entry}\n}`
        : settingsJson.replace(/^\{\n/, `{\n  ${entry},\n`);
    };

    /** A full settings write holding every pending patch, recorded by `recordIn`, has landed. */
    const saved = Effect.suspend(() => {
      patches = [];
      failedSaves = 0;
      recordedJournalId = journalId ?? recordedJournalId;
      journalId = undefined;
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
     * A journal whose id the settings file records is already saved and is
     * removed without replay. A line that does not decode, such as one cut
     * short by a crash, is skipped with a warning. Returns how many patches
     * it loaded.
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
      const lines = raw.split("\n");
      const header = Option.getOrUndefined(decodeJournalHeader(lines[0] ?? ""));
      if (header !== undefined && header.journal === recordedJournalId) {
        yield* saved;
        return 0;
      }
      // A journal from an older app has no header and is replayed as it is.
      journalId = header?.journal;
      const recovered: Array<ServerSettingsPatch> = [];
      for (const [index, line] of lines.entries()) {
        if (line.trim().length === 0 || (index === 0 && header !== undefined)) continue;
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
    const saveWith = <E>(persist: Effect.Effect<unknown, E>): Effect.Effect<void> =>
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
      recordIn,
      saved,
      recover,
      scheduleSave,
      saveWith,
      get size() {
        return patches.length;
      },
    };
  });
