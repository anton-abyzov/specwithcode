// @effect-diagnostics nodeBuiltinImport:off - atomic owner-only progress files.
import * as Fs from "node:fs/promises";
import * as Path from "node:path";
import * as Crypto from "node:crypto";
import { OrchestratorMcpFailure } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import { CHUNK_BYTES, FileTransferRefusal, expandHome } from "./files.ts";
import {
  hashText,
  type BulkAnswer,
  type BulkRequest,
  type Entry,
  type SmallItem,
} from "./bulkFiles.ts";

export type TransferArgs = {
  threadId: string;
  machine: string;
  environment: string;
  direction: "get" | "send";
  path: string;
  destinationPath?: string | undefined;
};
export type Progress = {
  filesDone: number;
  filesTotal: number;
  bytesDone: number;
  bytesTotal: number;
  bytesPerSecond: number;
  currentFile: string;
  copied: number;
  alreadyThere: number;
  skipped: number;
  failed: number;
  issues: string[];
};
export const progress = (): Progress => ({
  filesDone: 0,
  filesTotal: 0,
  bytesDone: 0,
  bytesTotal: 0,
  bytesPerSecond: 0,
  currentFile: "",
  copied: 0,
  alreadyThere: 0,
  skipped: 0,
  failed: 0,
  issues: [],
});
export const transferKey = (args: TransferArgs) =>
  hashText(
    JSON.stringify([
      args.threadId,
      args.environment,
      args.direction,
      args.path,
      args.destinationPath ?? null,
    ]),
  );
export const jobId = (args: TransferArgs) => "bulk-" + transferKey(args);
export async function needsBulk(path: string) {
  const expanded = expandHome(path);
  if (!Path.isAbsolute(expanded)) return false;
  const stat = await Fs.lstat(expanded).catch(() => null);
  if (!stat) return false;
  if (stat.isDirectory()) return true;
  return stat.isFile() && stat.size > 64 * 1024 * 1024;
}

// Keep instructions outside the readable transfer inbox. Recheck the original
// thread, peer identity, roots and grant on every continuation.
const jobPath = (stateDir: string, id: string) => Path.join(stateDir, "bulk-jobs", id + ".json");
export async function readJob(stateDir: string, id: string, threadId: string) {
  if (!/^bulk-[0-9a-f]{64}$/u.test(id)) throw new FileTransferRefusal("Invalid transfer id.");
  const record = JSON.parse(await Fs.readFile(jobPath(stateDir, id), "utf8")) as {
    args: TransferArgs;
    complete: boolean;
    progress: Progress;
    target?: string;
  };
  if (record.args.threadId !== threadId || jobId(record.args) !== id)
    throw new FileTransferRefusal("This thread has no such transfer.");
  return record;
}
export async function saveJob(
  stateDir: string,
  args: TransferArgs,
  p: Progress,
  complete = false,
  target = "",
) {
  const dest = jobPath(stateDir, jobId(args));
  await Fs.mkdir(Path.dirname(dest), { recursive: true, mode: 0o700 });
  const tmp = dest + "." + Crypto.randomUUID();
  await Fs.writeFile(tmp, JSON.stringify({ args, progress: p, complete, target }), {
    flag: "wx",
    mode: 0o600,
  });
  await Fs.rename(tmp, dest);
}
type Channel = (request: BulkRequest) => Effect.Effect<BulkAnswer, OrchestratorMcpFailure>;
const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const connection = (error: OrchestratorMcpFailure) => error.code === "machine_unreachable";
export function runBulk(
  args: TransferArgs,
  stateDir: string,
  p: Progress,
  local: Channel,
  remote: Channel,
) {
  const id = transferKey(args);
  const source = args.direction === "send" ? local : remote;
  const destination = args.direction === "send" ? remote : local;
  const started = performance.now();
  let moved = 0,
    lastSave = 0,
    target = "";
  const update = (n: number) => {
    moved += n;
    p.bytesDone += n;
    p.bytesPerSecond = Math.round((1000 * moved) / Math.max(1, performance.now() - started));
  };
  const save = (complete = false) =>
    Effect.tryPromise({
      try: () => saveJob(stateDir, args, p, complete, target),
      catch: () => invalid("Could not save transfer progress."),
    });
  const ask = (channel: Channel, request: Omit<BulkRequest, "id">) =>
    Effect.gen(function* () {
      const call = (r: BulkRequest) =>
        channel(r).pipe(
          Effect.retry({ times: 60, schedule: Schedule.spaced("10 seconds"), while: connection }),
        );
      let answer = yield* call({ ...request, id, operation: Crypto.randomUUID() });
      let delay = 5;
      while (answer.ticket) {
        yield* Effect.sleep(delay);
        delay = Math.min(1000, delay * 2);
        answer = yield* call({ action: "status", id, ticket: answer.ticket });
      }
      if (answer.expired)
        return yield* new OrchestratorMcpFailure({
          code: "machine_unreachable",
          message: "Transfer expired or grant changed. Resume the job.",
        });
      return answer;
    });
  const issue = (entry: Entry, reason: string, skip = false) => {
    if (skip) p.skipped++;
    else p.failed++;
    if (p.issues.length < 20) p.issues.push(entry.relative + ": " + reason);
  };
  const result = (status: "done" | "interrupted") => ({
    ...p,
    status,
    transferId: jobId(args),
    path: target,
    machine: args.direction === "send" ? args.machine : "this machine",
    sizeBytes: p.bytesDone,
    secret: false,
    message:
      status === "interrupted"
        ? "Transfer interrupted. Pass transferId to resume."
        : `Copied ${p.copied}, already there ${p.alreadyThere}, skipped ${p.skipped}, failed ${p.failed}.`,
  });
  const move = (entry: Entry, offset: number) =>
    Effect.gen(function* () {
      p.currentFile = entry.relative;
      if (entry.kind === "skip") {
        issue(entry, entry.reason ?? "Excluded", true);
        return;
      }
      if (entry.kind === "directory") {
        yield* ask(destination, { action: "receive", entry });
        return;
      }
      const { digest } = yield* ask(source, { action: "hash", entry, offset });
      if (!digest || !/^[0-9a-f]{64}$/u.test(digest))
        return yield* invalid("Missing source digest.");
      const prepared = yield* ask(destination, { action: "receive", entry, digest });
      if (prepared.verified) {
        p.alreadyThere++;
        p.bytesDone += entry.size;
      } else {
        const count = Math.ceil(entry.size / CHUNK_BYTES);
        const next = prepared.next;
        if (next === undefined || !Number.isSafeInteger(next) || next < 0 || next > count)
          return yield* invalid("Invalid resume position.");
        p.bytesDone += Math.min(entry.size, next * CHUNK_BYTES);
        for (let first = next; first < count; first += 4) {
          const indices = Array.from({ length: Math.min(count - first, 4) }, (_, i) => first + i);
          yield* Effect.forEach(
            indices,
            (index) =>
              Effect.gen(function* () {
                const { data } = yield* ask(source, { action: "read", index });
                if (typeof data !== "string") return yield* invalid("Missing transfer piece.");
                yield* ask(destination, { action: "write", index, data, digest });
                update(Math.min(CHUNK_BYTES, entry.size - index * CHUNK_BYTES));
              }),
            { concurrency: 4, discard: true },
          );
          if (performance.now() - lastSave > 5000) {
            yield* save();
            lastSave = performance.now();
          }
        }
        const finished = yield* ask(destination, { action: "finish" });
        if (!finished.verified) return yield* invalid("Missing destination verification.");
        p.copied++;
      }
      p.filesDone++;
      yield* save();
    });
  const small = (items: SmallItem[]) =>
    Effect.gen(function* () {
      p.currentFile = items[0]!.entry.relative;
      let batch = items;
      for (const action of ["hashSmall", "checkSmall", "readSmall", "writeSmall"] as const) {
        if (!batch.length) break;
        const answer = yield* ask(
          action === "hashSmall" || action === "readSmall" ? source : destination,
          { action, batch },
        );
        if (!answer.batch || answer.batch.length !== batch.length)
          return yield* invalid("Invalid batch receipt.");
        const next: SmallItem[] = [];
        for (const [i, original] of batch.entries()) {
          const reply = answer.batch[i]!;
          const { entry, offset } = original;
          if (reply.offset !== offset) return yield* invalid("Unexpected batch order.");
          if (reply.error) {
            issue(entry, reply.error, /secret|credential/iu.test(reply.error));
            continue;
          }
          if (action === "checkSmall" && reply.verified) {
            p.alreadyThere++;
            p.bytesDone += entry.size;
            p.filesDone++;
            continue;
          }
          if (action === "writeSmall") {
            if (!reply.verified) return yield* invalid("Batch was not verified.");
            p.copied++;
            p.filesDone++;
            update(entry.size);
            continue;
          }
          if (action === "hashSmall") {
            if (!reply.digest || !/^[a-f0-9]{64}$/u.test(reply.digest))
              return yield* invalid("Missing batch digest.");
            original.digest = reply.digest;
          }
          if (action === "readSmall") {
            if (typeof reply.data !== "string") return yield* invalid("Missing batch data.");
            original.data = reply.data;
          }
          next.push(original);
        }
        batch = next;
      }
      yield* save();
    });
  const transfer = Effect.gen(function* () {
    yield* save();
    const scan = yield* ask(source, { action: "scan", path: args.path });
    if (
      scan.count === undefined ||
      !Number.isSafeInteger(scan.count) ||
      scan.count < 0 ||
      scan.count > 200000 ||
      typeof scan.directory !== "boolean" ||
      !scan.name
    )
      return yield* invalid("Invalid source inventory.");
    const entries: Entry[] = [];
    while (entries.length < scan.count) {
      const page = yield* ask(source, { action: "list", offset: entries.length });
      if (!page.entries?.length || entries.length + page.entries.length > scan.count)
        return yield* invalid("Incomplete source inventory.");
      for (const entry of page.entries) {
        if (
          !Number.isSafeInteger(entry.size) ||
          entry.size < 0 ||
          typeof entry.relative !== "string"
        )
          return yield* invalid("Invalid file metadata.");
        entries.push(entry);
        if (entry.kind === "file") {
          p.filesTotal++;
          p.bytesTotal += entry.size;
        }
      }
    }
    const dest = yield* ask(destination, {
      action: "destination",
      folder: scan.directory,
      name: scan.name,
      ...(args.destinationPath === undefined ? {} : { path: args.destinationPath }),
    });
    if (!dest.path) return yield* invalid("Missing destination.");
    target = dest.path;
    for (let offset = 0; offset < entries.length; offset++) {
      const entry = entries[offset]!;
      if (scan.directory && entry.kind === "file" && entry.size < 256 * 1024) {
        const batch: SmallItem[] = [];
        let bytes = 0;
        for (let i = offset; i < entries.length && batch.length < 64; i++) {
          const candidate = entries[i]!;
          if (
            candidate.kind !== "file" ||
            candidate.size >= 256 * 1024 ||
            bytes + candidate.size > CHUNK_BYTES
          )
            break;
          bytes += candidate.size;
          batch.push({ entry: candidate, offset: i });
        }
        yield* small(batch);
        offset += batch.length - 1;
        continue;
      }
      const before = p.bytesDone;
      yield* move(entry, offset).pipe(
        Effect.catch((error) => {
          if (error.code !== "invalid_request") return Effect.fail(error);
          p.bytesDone = before;
          issue(entry, error.message, /secret|credential/iu.test(error.message));
          return ask(destination, { action: "discard" }).pipe(Effect.asVoid);
        }),
      );
    }
    p.currentFile = "";
    yield* save(true);
    return result("done");
  });
  const close = (channel: Channel) => channel({ action: "close", id }).pipe(Effect.ignore);
  return transfer.pipe(
    Effect.catch((error) =>
      connection(error) ? save().pipe(Effect.as(result("interrupted"))) : Effect.fail(error),
    ),
    Effect.ensuring(
      Effect.all([close(source), close(destination)], { concurrency: 2, discard: true }),
    ),
  );
}
