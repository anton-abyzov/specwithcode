// @effect-diagnostics nodeBuiltinImport:off -- independent archives and synthetic signing keys.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  ProjectId,
  type ShareBundleError,
  ShareBundleId,
  type ShareBundleManifest,
  type ShareBundleEntry,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../config.ts";
import { canonicalJson, signedBytes } from "./BundleSigning.ts";
import { make, shareBundleRootHash } from "./BundleStore.ts";
import * as NodeStream from "node:stream";
import { consumeZipEntry, importZip } from "./ZipImport.ts";

interface Member {
  name: string;
  bytes?: Buffer;
  mode?: number;
  flags?: number;
  deflate?: boolean;
  size?: number;
  wide?: boolean;
  rawName?: Buffer;
  utf8?: boolean;
  method?: number;
  crc?: number;
  localFlags?: number;
  localExtra?: Buffer;
  localSize?: number;
  localCompressed?: number;
  localCrc?: number;
}
// Independent local and central headers. ZIP64 sizes are forced even for a tiny member.
function archive(members: Member[]) {
  const body: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const {
    name,
    bytes = Buffer.alloc(0),
    mode = 0,
    flags = 0,
    deflate,
    size = bytes.length,
    wide,
    rawName,
    utf8 = true,
    method,
    crc,
    localFlags,
    localExtra,
    localSize,
    localCompressed,
    localCrc,
  } of members) {
    const data = deflate ? NodeZlib.deflateRawSync(bytes) : bytes;
    const path = rawName ?? Buffer.from(name);
    const extra = Buffer.alloc(wide ? 20 : 0);
    if (wide) {
      extra.writeUInt16LE(1);
      extra.writeUInt16LE(16, 2);
      extra.writeBigUInt64LE(BigInt(size), 4);
      extra.writeBigUInt64LE(BigInt(data.length), 12);
    }
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(wide ? 45 : 20, 4);
    local.writeUInt16LE((utf8 ? 2048 : 0) | flags, 6);
    local.writeUInt16LE(method ?? (deflate ? 8 : 0), 8);
    local.writeUInt32LE(crc ?? NodeZlib.crc32(bytes), 14);
    local.writeUInt32LE(wide ? 0xffffffff : data.length, 18);
    local.writeUInt32LE(wide ? 0xffffffff : size, 22);
    local.writeUInt16LE(path.length, 26);
    local.writeUInt16LE(extra.length, 28);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50);
    local.copy(record, 6, 4);
    record.writeUInt32LE((mode << 16) >>> 0, 38);
    record.writeUInt32LE(offset, 42);
    const fields = localExtra ?? extra;
    local.writeUInt16LE(fields.length, 28);
    if (localFlags !== undefined) local.writeUInt16LE(localFlags, 6);
    if (localCrc !== undefined) local.writeUInt32LE(localCrc, 14);
    if (localCompressed !== undefined) local.writeUInt32LE(localCompressed, 18);
    if (localSize !== undefined) local.writeUInt32LE(localSize, 22);
    body.push(local, path, fields, data);
    directory.push(record, path, extra);
    offset += 30 + path.length + fields.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(members.length, 8);
  end.writeUInt16LE(members.length, 10);
  const central = Buffer.concat(directory);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, central, end]);
}
const keys = NodeCrypto.generateKeyPairSync("ed25519");
const other = NodeCrypto.generateKeyPairSync("ed25519");
const data = { name: "Book/café.txt", bytes: Buffer.from("hello") };
const file: ShareBundleEntry = {
  path: "café.txt",
  size: 5,
  role: "original",
  type: "text",
  sha256: NodeCrypto.createHash("sha256").update(data.bytes).digest("hex"),
  crc32: NodeZlib.crc32(data.bytes).toString(16).padStart(8, "0"),
};
const manifest: ShareBundleManifest = {
  version: 1,
  id: ShareBundleId.make("a".repeat(32)),
  title: "Book",
  createdAt: "2026-12-18T00:00:00.000Z",
  entries: [file],
  rootHash: shareBundleRootHash([file]),
};
function header(record = manifest, key = keys, signer = key) {
  return {
    name: "Book/persi-share.json",
    bytes: Buffer.from(
      canonicalJson({
        ...record,
        publicKey: key.publicKey.export({ type: "spki", format: "der" }).toString("base64"),
        signature: NodeCrypto.sign(null, signedBytes(record), signer.privateKey).toString("base64"),
      }),
    ),
  };
}
const signed = header();
const text = signed.bytes.toString();
const noncanonical = [
  ["duplicate title", text.replace("{", '{"title":"PAYLOAD",')],
  ["leading whitespace", " " + text],
  ["trailing whitespace", text + "\n"],
  ["BOM", "\ufeff" + text],
  [
    "reordered keys",
    JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(text)).toReversed())),
  ],
] as const;
const config = ServerConfig.layerTest(process.cwd(), { prefix: "import-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);
const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const home = yield* fs.makeTempDirectoryScoped().pipe(Effect.flatMap(fs.realPath));
  const { stateDir, shareBundlesDir } = yield* ServerConfig.ServerConfig;
  const path = NodePath.join(home, "book.zip");
  const guard = {
    isDenied: () => false,
    isProtectedFileIdentity: async () => false,
    matchesProtectedIdentity: async () => false,
  };
  const policy = { home, stateDir, guard };
  const store = yield* make({ maxStoreBytes: 100, maxBundles: 5 });
  const load = (members: Member[]) =>
    fs
      .writeFile(path, archive(members))
      .pipe(Effect.orDie, Effect.andThen(importZip(path, policy, store)));
  const empty = Effect.gen(function* () {
    expect(yield* fs.readDirectory(NodePath.join(shareBundlesDir, "bundles"))).toEqual([]);
    const blobs = NodePath.join(shareBundlesDir, "blobs");
    expect(yield* fs.readDirectory(blobs)).toEqual([]);
  });
  return { load, fs, home, path, policy, store, empty, shareBundlesDir };
});
const withEntry = (entry: ShareBundleEntry) =>
  header({ ...manifest, entries: [entry], rootHash: shareBundleRootHash([entry]) });
const extraField = (id: number, payload: Buffer) => {
  const bytes = Buffer.alloc(4 + payload.length);
  bytes.writeUInt16LE(id);
  bytes.writeUInt16LE(payload.length, 2);
  payload.copy(bytes, 4);
  return bytes;
};
const alias = Buffer.concat([Buffer.alloc(5), Buffer.from("Book/../evil.txt")]);
alias[0] = 1;
alias.writeUInt32LE(NodeZlib.crc32(Buffer.from(data.name)), 1);
const bad: Array<[string, Member[], string, string?]> = [
  [
    "local Unicode path",
    [{ ...data, localExtra: extraField(0x7075, alias) }, signed],
    "alternate Unicode",
  ],
  [
    "local Unicode comment",
    [{ ...data, localExtra: extraField(0x6375, alias) }, signed],
    "alternate Unicode",
  ],
  ["truncated local field", [{ ...data, localExtra: Buffer.from([1, 2, 3]) }, signed], "malformed"],
  [
    "short local payload",
    [{ ...data, localExtra: Buffer.from([2, 0, 9, 0]) }, signed],
    "malformed",
  ],
  ["wrong flags", [{ ...data, localFlags: 2056 }, signed], "flags"],
  ["missing UTF-8 flag", [{ ...data, utf8: false }, signed], "UTF-8 flag"],
  ["invalid UTF-8", [{ ...data, rawName: Buffer.from([0xff]) }, signed], "valid UTF-8"],
  ["wrong local CRC", [{ ...data, localCrc: 0 }, signed], "local CRC-32"],
  ["wrong local size", [{ ...data, localSize: 6 }, signed], "local zip sizes"],
  ["wrong local compressed size", [{ ...data, localCompressed: 4 }, signed], "local zip sizes"],
  [
    "wrong local ZIP64 size",
    [{ ...data, wide: true, localExtra: extraField(1, Buffer.alloc(16)) }, signed],
    "local zip sizes",
  ],
  [
    "missing local ZIP64 field",
    [{ ...data, wide: true, localExtra: Buffer.alloc(0) }, signed],
    "malformed",
  ],
  ["AES method 99", [{ ...data, method: 99 }, signed], "Encrypted"],
  ["strong encryption", [{ ...data, flags: 64 }, signed], "Encrypted"],
  [
    "short deflated stream",
    [{ ...data, bytes: Buffer.from("hi"), deflate: true, size: 5 }, signed],
    "declared size",
  ],
  ["stored size mismatch", [{ ...data, size: 6 }, signed], "inconsistent sizes"],
  [
    "oversized manifest",
    [data, { ...signed, deflate: true, size: 64 * 1024 ** 2 + 1 }],
    "manifest exceeds",
    "too_large",
  ],
  ["zip slip", [{ name: "Book/../escape" }, signed], "unsafe", "path_conflict"],
  ["absolute path", [{ name: "/etc/file" }, signed], "unsafe", "path_conflict"],
  ["backslash", [{ name: "Book/a\\b" }, signed], "unsafe", "path_conflict"],
  ["another top folder", [data, { name: "Other/file" }, signed], "leaves"],
  [".git segment", [{ name: "Book/a/.GIT/test" }, signed], ".git"],
  [
    "folded duplicate",
    [data, { name: "Book/CAFE\u0301.TXT" }, signed],
    "repeated",
    "path_conflict",
  ],
  ["file as folder", [data, { name: "Book/CAFÉ.txt/a" }, signed], "also a folder", "path_conflict"],
  ["encryption", [{ ...data, flags: 1 }, signed], "Encrypted"],
  ["missing manifest", [data], "manifest is missing"],
  ["second manifest", [data, signed, signed], "more than one manifest"],
  ["nested manifest", [data, { ...signed, name: "Book/x/persi-share.json" }], "directly"],
  ["outside manifest", [data, { ...signed, name: "persi-share.json" }], "directly"],
  ["malformed manifest", [data, { ...signed, bytes: Buffer.from("{") }], "malformed"],
  [
    "unknown signed key",
    [data, header(Object.assign({}, manifest, { unknown: true }))],
    "malformed",
  ],
  ["another signing key", [data, header(manifest, keys, other)], "signature"],
  ["wrong root", [data, header({ ...manifest, rootHash: "0".repeat(64) })], "root hash"],
  ["extra file", [data, { name: "Book/extra" }, signed], "outside the manifest"],
  ["missing file", [signed], "missing from the archive"],
  [
    "tampered file",
    [{ ...data, bytes: Buffer.from("HELLO"), crc: NodeZlib.crc32(data.bytes) }, signed],
    "SHA-256",
  ],
  ["wrong CRC", [{ ...data, crc: 0 }, withEntry({ ...file, crc32: "00000000" })], "CRC-32"],
  [
    "oversized total",
    [data, withEntry({ ...file, size: 2 ** 32 + 1 })],
    "total exceeds",
    "too_large",
  ],
  [
    "lying deflated size",
    [{ ...data, deflate: true, bytes: Buffer.from("longer"), size: 5 }, signed],
    "allowed size",
    "too_large",
  ],
  [
    "lying zip bomb",
    [{ ...data, deflate: true, bytes: Buffer.alloc(16384), size: 5 }, signed],
    "200 times",
    "too_large",
  ],
];
for (const [label, value] of noncanonical)
  bad.push([label, [data, { ...signed, bytes: Buffer.from(value) }], "canonical form"]);
for (const path of [
  "AGENTſ.md",
  ".mcp.jſon",
  ".vſcode/settings.json",
  ".agentſ/x",
  ".gıt/config",
  ".g\u200bit/config",
  "AGENTS.\uFEFFmd",
])
  bad.push([
    "settings imitation " + path,
    [{ name: "Book/" + path }, signed],
    "imitates a settings path",
  ]);
for (const mode of [0o120000, 0o060000, 0o020000, 0o010000, 0o140000])
  bad.push(["special mode " + mode.toString(8), [{ ...data, mode }, signed], "link, device"]);
it.effect.each(
  bad.map(([label, members, reason, code = "integrity"]) => ({ label, members, reason, code })),
)("refuses $label without keeping blobs or staging", ({ members, reason, code }) =>
  Effect.gen(function* () {
    const { load, empty } = yield* fixture;
    expect(yield* load(members).pipe(Effect.flip)).toMatchObject({
      code,
      message: expect.stringContaining(reason),
    });
    yield* empty;
  }).pipe(Effect.provide(config)),
);
it.effect("refuses 20,002 entries and an oversized sparse archive", () =>
  Effect.gen(function* () {
    const { path, load, store, policy } = yield* fixture;
    expect(
      (yield* load(Array.from({ length: 20002 }, (_, i) => ({ name: "Book/" + i }))).pipe(
        Effect.flip,
      )).code,
    ).toBe("too_many_entries");
    yield* Effect.promise(() => NodeFSP.truncate(path, 2 ** 32 + 64 * 1024 ** 2 + 1));
    expect((yield* importZip(path, policy, store).pipe(Effect.flip)).code).toBe("too_large");
  }).pipe(Effect.provide(config)),
);
it.effect("rejects links, secret, protected and state paths and applies store quota", () =>
  Effect.gen(function* () {
    const { path, home, fs, policy, store, empty } = yield* fixture;
    const bytes = archive([data, signed]);
    yield* fs.writeFile(path, bytes);
    const link = NodePath.join(home, "link.zip");
    yield* fs.symlink(path, link);
    const secret = NodePath.join(home, ".ssh");
    yield* fs.makeDirectory(secret);
    for (const name of [
      NodePath.join(secret, "book.zip"),
      NodePath.join(policy.stateDir, "book.zip"),
    ]) {
      yield* fs.writeFile(name, bytes);
      expect((yield* importZip(name, policy, store).pipe(Effect.flip)).code).toBe("invalid");
    }
    expect((yield* importZip(link, policy, store).pipe(Effect.flip)).code).toBe("invalid");
    expect(
      (yield* importZip(
        path,
        { ...policy, guard: { ...policy.guard, isProtectedFileIdentity: async () => true } },
        store,
      ).pipe(Effect.flip)).code,
    ).toBe("invalid");
    const tiny = yield* make({ maxStoreBytes: 4, maxBundles: 1 });
    expect((yield* importZip(path, policy, tiny).pipe(Effect.flip)).code).toBe("quota");
    yield* fs.link(path, NodePath.join(home, "hard.zip"));
    expect((yield* importZip(path, policy, store).pipe(Effect.flip)).code).toBe("invalid");
    yield* empty;
  }).pipe(Effect.provide(config)),
);
it.effect(
  "imports ZIP64 Unicode bytes and keeps a changed key unrelated without rewriting the signature",
  () =>
    Effect.gen(function* () {
      const { load, fs, store, shareBundlesDir } = yield* fixture;
      const first = yield* load([{ ...data, wide: true }, signed]);
      expect(first.manifest).toEqual(manifest);
      expect(first.local).toMatchObject({
        origin: "received",
        signerFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
        importedAt: expect.any(String),
      });
      expect(yield* fs.readFileString(store.blobPath(file.sha256)!)).toBe("hello");
      const dir = NodePath.join(shareBundlesDir, "bundles", manifest.id);
      expect(Buffer.from(yield* fs.readFile(NodePath.join(dir, "persi-share.json")))).toEqual(
        signed.bytes,
      );
      const local = JSON.parse(yield* fs.readFileString(NodePath.join(dir, "local.json")));
      expect(local).toEqual(first.local);
      expect(local.signerFingerprint).toBe(
        NodeCrypto.createHash("sha256")
          .update(keys.publicKey.export({ format: "der", type: "spki" }))
          .digest("hex"),
      );
      expect(JSON.parse(yield* fs.readFileString(NodePath.join(dir, "manifest.json")))).toEqual(
        manifest,
      );
      expect(yield* load([data, signed]).pipe(Effect.flip)).toMatchObject({
        code: "invalid",
        message: expect.stringContaining("already"),
      });
      const next = { ...manifest, id: ShareBundleId.make("b".repeat(32)), replaces: manifest.id };
      const changed = yield* load([{ ...data, deflate: true }, header(next, other)]);
      expect(changed.senderKeyChanged).toBe(true);
      expect((yield* store.get(next.id)).manifest).toEqual(next);
      expect((yield* store.list).find((row) => row.id === next.id)).not.toHaveProperty("replaces");
      const same = { ...next, id: ShareBundleId.make("c".repeat(32)) };
      expect((yield* load([data, header(same)])).senderKeyChanged).toBe(false);
      expect((yield* store.list).find((row) => row.id === same.id)).toMatchObject({
        replaces: manifest.id,
      });
    }).pipe(Effect.provide(config)),
);

it.effect("waits for a pending commit and removes its blob on interruption", () =>
  Effect.gen(function* () {
    const { path, fs, store, policy, empty } = yield* fixture;
    yield* fs.writeFile(path, archive([data, signed]));
    const paused = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const importing = yield* importZip(path, policy, {
      ...store,
      put: (build, received) =>
        store.put(
          (writer) =>
            build({
              ...writer,
              openBlob: async () => {
                const blob = await writer.openBlob();
                return {
                  ...blob,
                  commit: async (expected?: Pick<ShareBundleEntry, "sha256" | "crc32">) => {
                    paused.resolve();
                    await resume.promise;
                    return blob.commit(expected);
                  },
                };
              },
            }),
          received,
        ),
    }).pipe(Effect.forkChild({ startImmediately: true }));
    yield* Effect.promise(() => paused.promise);
    const interrupt = yield* Fiber.interrupt(importing).pipe(
      Effect.forkChild({ startImmediately: true }),
    );
    yield* Effect.yieldNow;
    resume.resolve();
    yield* Fiber.join(interrupt);
    yield* empty;
  }).pipe(Effect.provide(config)),
);

it("aborts a stalled zip stream without waiting for another chunk", async () => {
  const started = Promise.withResolvers<void>();
  const stream = new NodeStream.Readable({
    read() {
      started.resolve();
    },
  });
  const controller = new AbortController();
  const pending = consumeZipEntry(
    { compressedSize: 1, uncompressedSize: 1 },
    stream,
    1,
    async () => {},
    controller.signal,
  );
  await started.promise;
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(stream.destroyed).toBe(true);
});
it("refuses any output for zero compressed bytes before passing it to staging", async () => {
  let written = false;
  await expect(
    consumeZipEntry(
      { compressedSize: 0, uncompressedSize: 1 },
      NodeStream.Readable.from([Buffer.from("x")]),
      1,
      async () => {
        written = true;
      },
      new AbortController().signal,
    ),
  ).rejects.toThrow("200 times");
  expect(written).toBe(false);
});
it.effect("resolves a linked parent without allowing links to state or a secret folder", () =>
  Effect.gen(function* () {
    const { fs, path, policy, store, home } = yield* fixture;
    const bytes = archive([data, signed]);
    yield* fs.writeFile(path, bytes);
    const alias = NodePath.join(home, "alias");
    yield* Effect.promise(() => NodeFSP.symlink(home, alias, "junction"));
    expect((yield* importZip(NodePath.join(alias, "book.zip"), policy, store)).manifest).toEqual(
      manifest,
    );
    const secret = NodePath.join(home, ".ssh");
    yield* fs.makeDirectory(secret);
    for (const [index, target] of [secret, policy.stateDir].entries()) {
      const linked = NodePath.join(home, "alias" + index);
      yield* fs.writeFile(NodePath.join(target, "test.zip"), bytes);
      yield* Effect.promise(() => NodeFSP.symlink(target, linked, "junction"));
      expect(
        (yield* importZip(NodePath.join(linked, "test.zip"), policy, store).pipe(Effect.flip)).code,
      ).toBe("invalid");
    }
  }).pipe(Effect.provide(config)),
);

it.effect("imports ordinary settings beside compatibility-folded names", () =>
  Effect.gen(function* () {
    const { load } = yield* fixture;
    const entries = ["Straße/AGENTS.md", "❤️ notes/CLAUDE.md", "Ⅻ/AGENTS.md", ".claude/ﬁle.md"].map(
      (path) => ({ ...file, path }),
    );
    const result = yield* load([
      ...entries.map(({ path }) => ({ ...data, name: "Book/" + path })),
      header({ ...manifest, entries, rootHash: shareBundleRootHash(entries) }),
    ]);
    expect(result.manifest.entries).toEqual(entries);
  }).pipe(Effect.provide(config)),
);

it.effect("resolves replacements on each read in either arrival order and after deletion", () =>
  Effect.gen(function* () {
    const { load, store } = yield* fixture;
    const same = { ...manifest, id: ShareBundleId.make("b".repeat(32)), replaces: manifest.id };
    const different = { ...same, id: ShareBundleId.make("c".repeat(32)) };
    for (const item of [same, different]) {
      const received = yield* load([data, header(item, item === same ? keys : other)]);
      expect(received.senderKeyChanged).toBe(false);
      expect(received.local).not.toHaveProperty("senderKeyChanged");
    }
    const check = (id: typeof same.id, changed: boolean | null) =>
      Effect.gen(function* () {
        const row = (yield* store.list).find((row) => row.id === id);
        expect((yield* store.get(id)).senderKeyChanged).toBe(changed ?? false);
        if (changed !== false) {
          expect(row).toMatchObject({ senderKeyChanged: changed ?? false });
          expect(row).not.toHaveProperty("replaces");
        } else expect(row).toMatchObject({ replaces: manifest.id });
      });
    yield* check(same.id, null);
    yield* check(different.id, null);
    yield* load([data, signed]);
    yield* check(same.id, false);
    yield* check(different.id, true);
    yield* store.remove(manifest.id);
    yield* check(same.id, null);
    yield* check(different.id, null);
  }).pipe(Effect.provide(config)),
);

it.effect("checks a replacement against the frozen key of an own bundle", () =>
  Effect.gen(function* () {
    const { store, load } = yield* fixture;
    const own = yield* store.put((writer) =>
      Effect.promise(async () => {
        const blob = await writer.openBlob();
        await blob.write(data.bytes);
        await blob.commit();
        return {
          title: "Book",
          entries: [file],
          sign: async (record: ShareBundleManifest) => header(record).bytes,
          local: {
            origin: "own" as const,
            source: {
              projectId: ProjectId.make("fixture"),
              items: [{ kind: "path" as const, relativePath: "a" }],
              choices: { addBack: [], remove: [], includeFlagged: [] },
            },
            exclusions: {},
            findings: {},
            scan: { checked: 1, partlyChecked: 0, notCheckedBinary: 0, notCheckedBudget: 0 },
          },
        };
      }),
    );
    const collision = yield* load([data, header({ ...manifest, id: own.manifest.id }, other)]).pipe(
      Effect.flip,
    );
    expect(collision).toMatchObject({
      code: "invalid",
      message: expect.stringContaining("already"),
    });
    expect(yield* store.get(own.manifest.id)).toEqual(own);
    const next = { ...manifest, replaces: own.manifest.id };
    const changed = yield* load([data, header(next, other)]);
    expect(changed.senderKeyChanged).toBe(true);
    const row = (yield* store.list).find((row) => row.id === next.id);
    expect(row).toMatchObject({ senderKeyChanged: true });
    expect(row).not.toHaveProperty("replaces");
    const same = { ...next, id: ShareBundleId.make("d".repeat(32)) };
    expect((yield* load([data, header(same)])).senderKeyChanged).toBe(false);
    expect((yield* store.list).find((row) => row.id === same.id)).toMatchObject({
      replaces: own.manifest.id,
    });
  }).pipe(Effect.provide(config)),
);

it.effect(
  "rejects bad digests while still staged and removes new shards after a later failure",
  () =>
    Effect.gen(function* () {
      const { fs, store, shareBundlesDir, empty, load } = yield* fixture;
      const blobs = NodePath.join(shareBundlesDir, "blobs");
      for (const bad of [
        { ...file, sha256: "0".repeat(64) },
        { ...file, crc32: "00000000" },
      ]) {
        const attempt = store.put((writer) =>
          Effect.gen(function* () {
            const blob = yield* Effect.promise(() => writer.openBlob());
            yield* Effect.promise(() => blob.write(data.bytes));
            const failure = yield* Effect.tryPromise({
              try: () => blob.commit(bad),
              catch: (cause) => cause as ShareBundleError,
            }).pipe(Effect.flip);
            expect(failure).toMatchObject({ code: "integrity" });
            expect(yield* fs.readDirectory(blobs)).toEqual([expect.stringMatching(/^\.staging-/)]);
            return yield* Effect.fail(failure);
          }),
        );
        expect(yield* attempt.pipe(Effect.flip)).toMatchObject({ code: "integrity" });
        yield* empty;
      }
      const second = { ...file, path: "later.txt", sha256: "0".repeat(64) };
      const entries = [file, second];
      const record = { ...manifest, entries, rootHash: shareBundleRootHash(entries) };
      expect(
        (yield* load([data, { ...data, name: "Book/later.txt" }, header(record)]).pipe(Effect.flip))
          .code,
      ).toBe("integrity");
      yield* empty;
    }).pipe(Effect.provide(config)),
);

it.effect.each([
  ["Docs/a.txt", "docs/b.txt"],
  ["café/a.txt", "cafe\u0301/b.txt"],
  [".CLAUDE/a.json", ".claude/b.json"],
] as const)(
  "refuses inconsistent folder spellings in %s and %s before staging",
  ([first, second]) =>
    Effect.gen(function* () {
      const { load, empty } = yield* fixture;
      const entries = [first, second].map((path) => ({ ...file, path }));
      const record = { ...manifest, entries, rootHash: shareBundleRootHash(entries) };
      const error = yield* load([
        ...entries.map(({ path }) => ({ ...data, name: "Book/" + path })),
        header(record),
      ]).pipe(Effect.flip);
      expect(error.code).toBe("path_conflict");
      for (const name of [first, second]) expect(error.message).toContain(name);
      yield* empty;
    }).pipe(Effect.provide(config)),
);

it.effect("refuses duplicate signed paths even when the archive has the same set of names", () =>
  Effect.gen(function* () {
    const { load, empty } = yield* fixture;
    const entries = [file, file];
    const record = { ...manifest, entries, rootHash: shareBundleRootHash(entries) };
    const error = yield* load([data, header(record)]).pipe(Effect.flip);
    expect(error).toMatchObject({
      code: "path_conflict",
      message: expect.stringContaining("repeated"),
    });
    yield* empty;
  }).pipe(Effect.provide(config)),
);

it.effect("refuses a changed draft instead of reusing the checked manifest paths", () =>
  Effect.gen(function* () {
    const { path, fs, store, policy, empty } = yield* fixture;
    yield* fs.writeFile(path, archive([data, signed]));
    const error = yield* importZip(path, policy, {
      ...store,
      put: (build, received) =>
        store.put(
          (writer) =>
            build(writer).pipe(
              Effect.map((draft) => ({
                ...draft,
                entries: [{ ...file, path: "different.txt" }],
              })),
            ),
          received,
        ),
    }).pipe(Effect.flip);
    expect(error).toMatchObject({
      code: "path_conflict",
      message: expect.stringContaining("changed"),
    });
    yield* empty;
  }).pipe(Effect.provide(config)),
);
