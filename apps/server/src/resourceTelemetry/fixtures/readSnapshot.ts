import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as NodeURL from "node:url";

export type ReplayRow = readonly [
  pid: number,
  ppid: number,
  startTimeMs: number,
  cpuPercent: number,
  memoryBytes: number,
  exePathOrName: string,
  command: string | null,
];

interface ReplayFixture {
  readonly cpuCount: number;
  readonly totalMemoryBytes: number;
  readonly persi: {
    readonly serverPid: number;
    readonly electronMainPid: number;
    readonly sidecarPid: number;
  };
  readonly processes: ReadonlyArray<ReplayRow>;
}

/** Both replay tests run against exactly the same unabridged process table. */
export const fixture = await Effect.runPromise(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const read = (name: string) =>
      fs.readFileString(NodeURL.fileURLToPath(new URL(name, import.meta.url)));
    const meta = JSON.parse(yield* read("./2026-12-17-snapshot.json")) as Omit<
      ReplayFixture,
      "processes"
    > & { processCount: number };
    const lines = yield* read("./2026-12-17-processes.jsonl");
    const processes = lines
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as ReplayRow);
    if (processes.length !== meta.processCount)
      return yield* Effect.die("Incomplete resource monitor replay");
    return { ...meta, processes };
  }).pipe(Effect.provide(NodeFileSystem.layer)),
);
