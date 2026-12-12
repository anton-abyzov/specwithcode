// @effect-diagnostics nodeBuiltinImport:off - isolated resumable job fixtures.
import * as Fs from "node:fs/promises";
import * as Path from "node:path";
import * as OS from "node:os";
import { it, expect, beforeEach, afterEach } from "vite-plus/test";
import * as Effect from "effect/Effect";
import { OrchestratorMcpFailure } from "@specweave-studio/contracts";
import { BulkOffers, type BulkRequest } from "./bulkFiles.ts";
import { CHUNK_BYTES } from "./files.ts";
import { jobId, progress, readJob, runBulk, type TransferArgs } from "./bulkJob.ts";

let root: string;
beforeEach(async () => {
  root = await Fs.realpath(await Fs.mkdtemp(Path.join(OS.tmpdir(), "bulk-job-")));
});
afterEach(async () => {
  await Fs.rm(root, { recursive: true, force: true });
});
const channel = (project: string, seen: BulkRequest[] = []) => {
  const offers = new BulkOffers();
  const stateDir = project + "-state";
  return (r: BulkRequest) => {
    seen.push(r);
    return Effect.tryPromise({
      try: () =>
        offers.call(
          { roots: [project], baseDir: stateDir, stateDir, canChoose: true, owner: "coordinator" },
          r,
        ),
      catch: (error) =>
        new OrchestratorMcpFailure({ code: "invalid_request", message: String(error) }),
    });
  };
};
for (const direction of ["get", "send"] as const)
  it("copies nested entries and verifies repeat " + direction, async () => {
    const path = Path.join(root, "source");
    const dest = Path.join(root, "dest");
    await Fs.mkdir(Path.join(path, "empty"), { recursive: true });
    await Fs.mkdir(dest);
    await Fs.writeFile(Path.join(path, ".env"), "synthetic");
    await Fs.writeFile(Path.join(path, "conflict"), "abc");
    await Fs.writeFile(Path.join(dest, "conflict"), "xyz");
    await Fs.writeFile(Path.join(path, "file"), Buffer.alloc(CHUNK_BYTES + 1, 4));
    const args: TransferArgs = {
      threadId: "a",
      environment: "b",
      machine: "peer",
      direction,
      path,
      destinationPath: dest,
    };
    const state = Path.join(root, "records");
    const copy = () =>
      Effect.runPromise(
        runBulk(
          args,
          state,
          progress(),
          channel(direction === "send" ? path : dest),
          channel(direction === "send" ? dest : path),
        ),
      );
    const first = await copy();
    expect(first).toMatchObject({
      status: "done",
      copied: 1,
      failed: 1,
      skipped: 1,
      filesDone: 1,
      filesTotal: 2,
      bytesDone: CHUNK_BYTES + 1,
    });
    expect((await Fs.stat(Path.join(dest, "empty"))).isDirectory()).toBe(true);
    expect(await Fs.readFile(Path.join(dest, "conflict"), "utf8")).toBe("xyz");
    expect(await copy()).toMatchObject({ copied: 0, alreadyThere: 1, failed: 1, skipped: 1 });
    expect((await readJob(state, jobId(args), "a")).complete).toBe(true);
    await expect(readJob(state, jobId(args), "other")).rejects.toThrow();
  });
it("continues after fresh endpoints reopen a partial and never resends the saved prefix", async () => {
  const path = Path.join(root, "source");
  const dest = Path.join(root, "dest");
  await Fs.mkdir(path);
  await Fs.mkdir(dest);
  await Fs.writeFile(Path.join(path, "file"), Buffer.alloc(4 * CHUNK_BYTES + 99, 5));
  const args: TransferArgs = {
    threadId: "a",
    environment: "b",
    machine: "peer",
    direction: "send",
    path,
    destinationPath: dest,
  };
  const state = Path.join(root, "records");
  const remote = channel(dest);
  const stopped = runBulk(args, state, progress(), channel(path), (r) =>
    r.action === "write" && r.index === 4
      ? Effect.fail(new OrchestratorMcpFailure({ code: "orchestration_error", message: "stopped" }))
      : remote(r),
  );
  await expect(Effect.runPromise(stopped)).rejects.toThrow();
  const job = await readJob(state, jobId(args), "a");
  expect(job.complete).toBe(false);
  const seen: BulkRequest[] = [];
  const finished = await Effect.runPromise(
    runBulk(job.args, state, progress(), channel(path), channel(dest, seen)),
  );
  expect(finished).toMatchObject({ copied: 1, failed: 0 });
  expect(seen.filter((r) => r.action === "write").map((r) => r.index)).toEqual([4]);
});
