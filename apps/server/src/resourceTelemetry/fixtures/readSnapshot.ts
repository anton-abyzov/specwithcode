import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as NodeURL from "node:url";

const ReplayRow = Schema.Tuple([
  Schema.Int, // pid
  Schema.Int, // ppid
  Schema.Int, // startTimeMs
  Schema.Number, // cpuPercent
  Schema.Int, // memoryBytes
  Schema.String, // exePathOrName
  Schema.NullOr(Schema.String), // command
]);
export type ReplayRow = typeof ReplayRow.Type;

const decodeRows = Schema.decodeEffect(Schema.Array(Schema.fromJsonString(ReplayRow)));
const decodeMetadata = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      cpuCount: Schema.Int,
      totalMemoryBytes: Schema.Int,
      persi: Schema.Struct({
        serverPid: Schema.Int,
        electronMainPid: Schema.Int,
        sidecarPid: Schema.Int,
      }),
      processCount: Schema.Int,
    }),
  ),
);

/** Both replay tests run against exactly the same unabridged process table. */
export const fixture = await Effect.runPromise(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const read = (name: string) =>
      fs.readFileString(NodeURL.fileURLToPath(new URL(name, import.meta.url)));
    const meta = yield* decodeMetadata(yield* read("./2026-12-17-snapshot.json"));
    const lines = yield* read("./2026-12-17-processes.jsonl");
    const processes = yield* decodeRows(lines.trimEnd().split("\n"));
    if (processes.length !== meta.processCount)
      return yield* Effect.die("Incomplete resource monitor replay");
    return { ...meta, processes };
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);
