import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { ANTIGRAVITY_DATA_FOLDERS } from "../antigravityAuthSupport.ts";

const isNativeSessionId = Schema.is(Schema.String.check(Schema.isUUID(4)));
const decodeSessionMetadata = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ cwd: Schema.String })),
);

// A helper session's database is small. Anything larger is not one of ours.
const MAX_CLI_SESSION_BYTES = 32 * 1024 * 1024;

/**
 * Call after the process closes. The unique temporary cwd proves which session
 * we own. The bundle writes it to `<id>.meta`; the CLI keeps it only inside
 * the conversation database, so its files must contain the cwd's unique name.
 * Both layouts are checked because callers do not know the launcher.
 */
export const removeAntigravitySessionFiles = Effect.fn("removeAntigravitySessionFiles")(
  function* (input: {
    readonly profileDirectory: string;
    readonly sessionId: string | undefined;
    readonly cwd: string;
  }) {
    if (input.sessionId === undefined || !isNativeSessionId(input.sessionId)) {
      return;
    }
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const acpDirectory = path.join(input.profileDirectory, ANTIGRAVITY_DATA_FOLDERS.bundle);
    const base = path.join(acpDirectory, "conversations", input.sessionId);
    if (yield* fs.exists(`${base}.meta`)) {
      const metadata = yield* fs
        .readFileString(`${base}.meta`)
        .pipe(Effect.flatMap(decodeSessionMetadata));
      if (metadata.cwd !== input.cwd) {
        return;
      }
      for (const suffix of [".db", ".db-wal", ".db-shm", ".db-journal", ".meta"]) {
        yield* fs.remove(`${base}${suffix}`, { force: true });
      }
      yield* fs.remove(path.join(acpDirectory, "brain", input.sessionId), {
        recursive: true,
        force: true,
      });
      return;
    }

    const cliDirectory = path.join(input.profileDirectory, ANTIGRAVITY_DATA_FOLDERS.cli);
    const cliBase = path.join(cliDirectory, "conversations", input.sessionId);
    const marker = path.basename(input.cwd);
    if (!marker) return;
    let owned = false;
    for (const suffix of [".db", ".db-wal"]) {
      const info = yield* fs.stat(`${cliBase}${suffix}`).pipe(Effect.option);
      if (
        Option.isNone(info) ||
        info.value.type !== "File" ||
        Number(info.value.size) > MAX_CLI_SESSION_BYTES
      ) {
        continue;
      }
      // The path sits in a protobuf blob; plain ASCII survives a lossy decode.
      const text = new TextDecoder().decode(yield* fs.readFile(`${cliBase}${suffix}`));
      if (text.includes(marker)) {
        owned = true;
        break;
      }
    }
    if (!owned) return;
    for (const suffix of [".db", ".db-wal", ".db-shm", ".db-journal"]) {
      yield* fs.remove(`${cliBase}${suffix}`, { force: true });
    }
    yield* fs.remove(path.join(cliDirectory, "brain", input.sessionId), {
      recursive: true,
      force: true,
    });
  },
  Effect.catch(() => Effect.logWarning("Could not remove temporary Antigravity session files.")),
);

/**
 * Removes every per-process runtime temp directory under an instance's root.
 * Call once when the driver starts, before it launches any process, so a
 * previous server that was killed mid-session cannot leave unpacked runtimes
 * behind. Only Studio-owned directories are touched. The system temp directory
 * belongs to other programs and Windows does not lock data files, so sweeping
 * it could gut a live extraction.
 */
export const removeAntigravityRuntimeTempDirs = Effect.fn("removeAntigravityRuntimeTempDirs")(
  function* (tempDirectory: string) {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.remove(tempDirectory, { recursive: true, force: true });
  },
  Effect.catch(() =>
    Effect.logWarning("Could not remove leftover Antigravity runtime temp files."),
  ),
);
