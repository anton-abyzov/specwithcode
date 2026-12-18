// @effect-diagnostics nodeBuiltinImport:off -- synthetic archive, process memory and system unzip interoperability.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import { ShareBundleId, type ShareBundleManifest } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import { openZipArchive } from "../zipArchive.ts";
import { zipLayout } from "./zipLayout.ts";
import { canonicalJson } from "./BundleSigning.ts";
import { canonicalBlobStore, readBlobs, writeZip, zipRange, type BlobReader } from "./ZipWriter.ts";

vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof NodeFSP>();
  return { ...fs, lstat: vi.fn(fs.lstat) };
});
const files = [Buffer.from("hello"), Buffer.alloc(127, 42)];
const manifest: ShareBundleManifest = {
  version: 1,
  id: ShareBundleId.make("b".repeat(32)),
  title: "Café Course",
  createdAt: "2026-12-18T03:04:06.000Z",
  rootHash: "a".repeat(64),
  entries: files.map((file, i) => ({
    path: i ? "folder/é.txt" : "a.txt",
    size: file.length,
    crc32: NodeZlib.crc32(file).toString(16).padStart(8, "0"),
    sha256: String(i).repeat(64),
    role: "original",
    type: "text",
  })),
};
const zip = zipLayout(manifest, Buffer.from("{}"));
const read: BlobReader = async function* (hash, start, end) {
  yield files[Number(hash[0])]!.subarray(start, end);
};
async function whole() {
  const chunks: Uint8Array[] = [];
  await writeZip(zip, read, async (chunk) => {
    chunks.push(chunk);
  });
  return Buffer.concat(chunks);
}
async function fixture(check: (path: string) => Promise<void>) {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "ziptest-"));
  try {
    const path = NodePath.join(await NodeFSP.realpath(dir), "out.zip");
    await NodeFSP.writeFile(path, await whole());
    await check(path);
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
}
it.effect("writes identical STORE archives with UTC timestamps, UTF-8 and the manifest last", () =>
  Effect.gen(function* () {
    const output = yield* Effect.promise(whole);
    expect(yield* Effect.promise(whole)).toEqual(output);
    expect(output.length).toBe(zip.length);
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "ziptest-"))),
      (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
    );
    const path = NodePath.join(dir, "out.zip");
    yield* Effect.promise(() => NodeFSP.writeFile(path, output));
    const archive = yield* openZipArchive(path, (message) => ({
      _tag: "ZipReadError" as const,
      message,
    }));
    expect(archive.entryCount).toBe(3);
    for (const name of [
      "Café Course/a.txt",
      "Café Course/folder/é.txt",
      "Café Course/persi-share.json",
    ]) {
      const entry = yield* archive.next;
      expect(entry?.fileName).toBe(name);
      expect(entry?.compressionMethod).toBe(0);
      expect(entry!.versionMadeBy >>> 8).toBe(3);
      expect(entry!.externalFileAttributes >>> 16).toBe(0o100644);
      expect(entry!.generalPurposeBitFlag & 2048).toBe(2048);
      expect(entry!.lastModFileTime).toBe((3 << 11) + (4 << 5) + 3);
      expect(entry!.lastModFileDate).toBe((46 << 9) + (12 << 5) + 18);
    }
  }).pipe(Effect.scoped),
);
it("passes system unzip -t", async (ctx) => {
  if (NodeChildProcess.spawnSync("unzip", ["-v"]).error)
    return ctx.skip("System unzip is not installed.");
  await fixture(async (path) => {
    const result = NodeChildProcess.spawnSync("unzip", ["-t", path]);
    expect(result.status, result.stdout.toString()).toBe(0);
  });
});
it("matches seeded arbitrary slices and opens only the requested blob spans", async () => {
  const output = await whole();
  let seed = 1930;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed % (zip.length + 1);
  };
  const ranges = [
    [0, 0],
    [0, zip.length],
    [zip.directoryOffset - 1, zip.directoryOffset + 5],
    [zip.length - 19, zip.length - 1],
    [4, 16],
  ];
  for (let i = 0; i < 512; i++) {
    const a = random(),
      b = random();
    ranges.push([Math.min(a, b), Math.max(a, b)]);
  }
  for (const [start = 0, end = 0] of ranges) {
    const calls: unknown[] = [];
    const source: BlobReader = (...args) => {
      calls.push(args);
      return read(...args);
    };
    const chunks: Uint8Array[] = [];
    for await (const bytes of zipRange(zip, source, start, end)) chunks.push(bytes);
    expect(Buffer.concat(chunks).equals(output.subarray(start, end))).toBe(true);
    expect(calls).toEqual(
      zip.members.flatMap((m) => {
        const from = Math.max(0, start - m.dataOffset),
          to = Math.min(m.size, end - m.dataOffset);
        return m.sha256 && from < to ? [[m.sha256, from, to, m.size]] : [];
      }),
    );
  }
});
it("keeps peak resident growth under 64 MiB over 300 MiB with backpressure", async () => {
  const size = 300 * 1024 ** 2;
  const layout = zipLayout(
    { ...manifest, entries: [{ ...manifest.entries[0]!, size }] },
    Buffer.from("{}"),
  );
  // Measure retention by the writer and delayed sink, independent of the test
  // pool and V8's timing for reclaiming the synthetic source's 300 fresh buffers.
  // Sample before collection. The real disk export and download in the course
  // verifier have no collections forced during either transfer.
  const probe = `
    import assert from "node:assert/strict";
    import { setImmediate as delay } from "node:timers/promises";
    const {writeZip}=await import(process.argv[2]);
    const {zipLayout}=await import(process.argv[3]);
    const layout=zipLayout(JSON.parse(process.argv[1]), Buffer.from("{}"));
    const baseline=process.memoryUsage.rss();
    let peak=baseline, bytes=0, pending=0, maxPending=0, completed=0;
    const sample=()=>{peak=Math.max(peak, process.memoryUsage.rss())};
    await writeZip(layout,async function*(){
      for(let i=0;i<300;i++){
        assert.equal(pending,0);
        assert.equal(completed,i);
        assert.equal(bytes,layout.members[0].dataOffset+i*1024**2);
        yield Buffer.alloc(1024**2,42);
        assert.equal(completed,i+1);
        sample();
        if((i+1)%8===0)global.gc();
      }
    },async chunk=>{
      maxPending=Math.max(maxPending,++pending);
      sample();
      await delay();
      bytes+=chunk.length;
      if(chunk.length===1024**2)completed++;
      sample();
      pending--;
    });
    console.log(peak,baseline,bytes,maxPending,pending,completed);
  `;
  const [peak = NaN, baseline = NaN, bytes, maxPending, pending, completed] =
    NodeChildProcess.execFileSync(
      process.execPath,
      [
        "--experimental-strip-types",
        "--expose-gc",
        "--input-type=module",
        "-e",
        probe,
        canonicalJson({ ...manifest, entries: [{ ...manifest.entries[0]!, size }] }),
        new URL("./ZipWriter.ts", import.meta.url).href,
        new URL("./zipLayout.ts", import.meta.url).href,
      ],
      { encoding: "utf8", timeout: 20000 },
    )
      .trim()
      .split(" ")
      .map(Number);
  expect({ maxPending, pending, completed }).toEqual({ maxPending: 1, pending: 0, completed: 300 });
  expect(bytes).toBe(layout.length);
  expect(peak - baseline).toBeLessThan(64 * 1024 ** 2);
});
it("does not open a blob for an empty range", async () => {
  const source = readBlobs(() => {
    throw new Error("Unexpected read.");
  });
  expect(await Array.fromAsync(source("empty", 0, 0))).toEqual([]);
});
it.effect("opens a ZIP64 directory with 65,537 members using the existing archive reader", () =>
  Effect.gen(function* () {
    const layout = zipLayout(
      {
        ...manifest,
        entries: Array.from({ length: 65536 }, (_, i) => ({
          ...manifest.entries[0]!,
          path: String(i),
          size: 0,
          crc32: "00000000",
        })),
      },
      Buffer.from("{}"),
    );
    const dir = yield* Effect.acquireRelease(
      Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "zip64-"))),
      (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
    );
    const path = NodePath.join(dir, "count.zip");
    const chunks: Uint8Array[] = [];
    yield* Effect.promise(() =>
      writeZip(layout, read, async (bytes) => {
        chunks.push(bytes);
      }),
    );
    yield* Effect.promise(() => NodeFSP.writeFile(path, Buffer.concat(chunks)));
    const archive = yield* openZipArchive(path, (message) => ({
      _tag: "ZipReadError" as const,
      message,
    }));
    expect(archive.entryCount).toBe(65537);
    expect((yield* archive.next)?.fileName).toBe("Café Course/0");
    const result = NodeChildProcess.spawnSync("unzip", ["-tqq", path]);
    if (!result.error) expect(result.status, result.stdout.toString()).toBe(0);
  }).pipe(Effect.scoped),
);
it("extracts Unicode folder and member names and bytes with system unzip -o", async (ctx) => {
  if (NodeChildProcess.spawnSync("unzip", ["-v"]).error)
    return ctx.skip("System unzip is not installed.");
  await fixture(async (path) => {
    const out = NodePath.join(NodePath.dirname(path), "extracted");
    const result = NodeChildProcess.spawnSync("unzip", ["-o", path, "-d", out], {
      encoding: "utf8",
    });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const names = async (dir: string) =>
      (await NodeFSP.readdir(dir)).map((name) => name.normalize("NFC")).sort();
    expect(await names(out)).toEqual(["Café Course"]);
    const folder = NodePath.join(out, "Café Course");
    expect(await names(folder)).toEqual(["a.txt", "folder", "persi-share.json"]);
    expect(await names(NodePath.join(folder, "folder"))).toEqual(["é.txt"]);
    for (const [index, entry] of manifest.entries.entries())
      expect(await NodeFSP.readFile(NodePath.join(folder, entry.path))).toEqual(files[index]);
    expect(await NodeFSP.readFile(NodePath.join(folder, "persi-share.json"))).toEqual(zip.signed);
  });
});
it("refuses invalid ranges and streams with incorrect lengths", async () => {
  for (const [start, end] of [
    [-1, 0],
    [2, 1],
    [0, zip.length + 1],
    [0, 1.5],
  ] as const)
    await expect(Array.fromAsync(zipRange(zip, read, start, end))).rejects.toThrow(
      "Invalid zip range.",
    );
  for (const difference of [-1, 1]) {
    const wrong: BlobReader = async function* (_hash, start, end) {
      yield Buffer.alloc(end - start + difference);
    };
    await expect(writeZip(zip, wrong, async () => {})).rejects.toThrow(
      difference < 0 ? "Incomplete bundle file." : "Oversized bundle file.",
    );
  }
});
it("checks the full size of a touched disk blob even for a partial range", async () => {
  await fixture(async (file) => {
    const member = zip.members[0]!;
    for (const difference of [-1, 1]) {
      await NodeFSP.writeFile(file, Buffer.alloc(member.size + difference));
      await expect(
        Array.fromAsync(
          zipRange(
            zip,
            readBlobs(() => file),
            member.dataOffset,
            member.dataOffset + 1,
          ),
        ),
      ).rejects.toThrow(difference < 0 ? "Incomplete bundle file." : "Oversized bundle file.");
    }
  });
});

it("rejects a linked shard swapped in after the zip member header", async () => {
  await fixture(async (file) => {
    const root = await NodeFSP.realpath(NodePath.dirname(file));
    const shard = NodePath.join(root, "00");
    const blob = NodePath.join(shard, manifest.entries[0]!.sha256);
    await NodeFSP.mkdir(shard);
    await NodeFSP.writeFile(blob, files[0]!);
    const iterator = zipRange(
      zip,
      readBlobs(() => blob),
    );
    expect((await iterator.next()).value).toEqual(zip.members[0]!.local);
    await NodeFSP.rename(shard, shard + "-old");
    await NodeFSP.symlink(shard + "-old", shard, "junction");
    await expect(iterator.next()).rejects.toThrow("Bundle file changed.");
  });
});

it("re-roots linked store lookups and refuses paths outside the store", async () => {
  await fixture(async (file) => {
    const parent = NodePath.dirname(file);
    const directory = NodePath.join(parent, "linked");
    const actual = NodePath.join(parent, "store");
    await NodeFSP.mkdir(actual);
    await NodeFSP.symlink(actual, directory, "junction");
    await NodeFSP.writeFile(NodePath.join(actual, "inside"), files[0]!);
    const { root, blobPath } = await canonicalBlobStore(directory, (name) =>
      NodePath.join(directory, name),
    );
    expect(root).toBe(actual);
    expect(blobPath("inside")).toBe(NodePath.join(actual, "inside"));
    expect(blobPath("../out.zip")).toBeNull();
    const chunks = await Array.fromAsync(readBlobs(blobPath)("inside", 0, 5, 5));
    expect(Buffer.concat(chunks)).toEqual(files[0]);
  });
});

it.each([true, false])(
  "accepts a zero handle inode only when the path agrees (%s)",
  async (same) => {
    await fixture(async (file) => {
      await NodeFSP.writeFile(file, files[0]!);
      const handle = await NodeFSP.open(file, "r");
      const prototype: NodeFSP.FileHandle = Object.getPrototypeOf(handle);
      const info = await handle.stat({ bigint: true }).finally(() => handle.close());
      const pathInfo = await NodeFSP.lstat(file, { bigint: true });
      pathInfo.ino = same ? 0n : 1n;
      const lstat = vi.mocked(NodeFSP.lstat);
      const original = lstat.getMockImplementation()!;
      lstat.mockClear().mockResolvedValueOnce(pathInfo);
      info.ino = 0n;
      const stat = vi.spyOn(prototype, "stat").mockResolvedValueOnce(info);
      try {
        const read = Array.fromAsync(readBlobs(() => file)("blob", 0, 5, 5));
        if (!same) {
          await expect(read).rejects.toThrow("Bundle file changed.");
        } else {
          const chunks = await read;
          expect(Buffer.concat(chunks)).toEqual(files[0]);
        }
        expect(lstat).toHaveBeenCalledWith(file, { bigint: true });
        expect(stat).toHaveBeenCalledWith({ bigint: true });
      } finally {
        lstat.mockReset().mockImplementation(original);
        stat.mockRestore();
      }
    });
  },
);
