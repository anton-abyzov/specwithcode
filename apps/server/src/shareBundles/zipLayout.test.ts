import { expect, it } from "vite-plus/test";
import { ShareBundleId, type ShareBundleManifest } from "@specweave-studio/contracts";
import { shareBundlePath } from "@specweave-studio/shared/shareBundlePath";
import { topFolder, zipLayout } from "./zipLayout.ts";
import { writeZip, type BlobReader } from "./ZipWriter.ts";

const entry = {
  path: "a",
  size: 0,
  sha256: "0".repeat(64),
  crc32: "00000000",
  type: "file",
  role: "original",
} as const;
const manifest: ShareBundleManifest = {
  version: 1,
  id: ShareBundleId.make("a".repeat(32)),
  title: "T",
  createdAt: "2026-01-01T00:00:00.000Z",
  rootHash: "a".repeat(64),
  entries: [entry],
};
const layout = (size: number) =>
  zipLayout({ ...manifest, entries: [{ ...entry, size }] }, Buffer.from("manifest"));
const block = Buffer.alloc(1024 * 1024);
const synthetic: BlobReader = async function* (_hash, start, end) {
  for (let at = start; at < end; at += block.length)
    yield block.subarray(0, Math.min(end - at, block.length));
};
async function count(zip: ReturnType<typeof layout>) {
  let bytes = 0;
  await writeZip(zip, synthetic, async (chunk) => {
    bytes += chunk.length;
  });
  expect(bytes).toBe(zip.length);
}

it("normalizes, cleans and limits a single top folder by UTF-8 bytes", () => {
  expect(topFolder("  Cafe\u0301/a:*  ")).toBe("Café-a--");
  expect(topFolder(" ... ")).toBe("bundle");
  expect(topFolder("😀".repeat(30))).toBe("😀".repeat(20));
  for (const title of [
    "NUL",
    "COM1.txt",
    "../foo",
    "a\\b",
    "a\0x",
    "CON.",
    "?",
    "A".repeat(79) + " .",
  ]) {
    const name = topFolder(title);
    expect(shareBundlePath(name).ok).toBe(true);
    expect(name).not.toContain("/");
    expect(Buffer.byteLength(name)).toBeLessThanOrEqual(80);
  }
});
it.each([0xffffffff, 0x100000000])("writes exact ZIP64 sizes at %i", async (size) => {
  const zip = layout(size);
  const local = zip.members[0]!.local;
  expect(local.readUInt32LE(18)).toBe(0xffffffff);
  expect(local.readUInt16LE(28)).toBe(20);
  expect(local.readBigUInt64LE(local.length - 16)).toBe(BigInt(size));
  expect(local.readBigUInt64LE(local.length - 8)).toBe(BigInt(size));
  expect(zip.directory.readBigUInt64LE(46 + 3 + 4)).toBe(BigInt(size));
  expect(zip.directory.readUInt32LE(42)).toBe(0xffffffff);
  const following = zip.directory.subarray(46 + 3 + 28);
  expect(following.readUInt16LE(30)).toBe(28);
  expect(following.readBigUInt64LE(following.length - 8)).toBe(BigInt(zip.members[1]!.offset));
  expect(zip.end.readBigUInt64LE(48)).toBe(BigInt(zip.directoryOffset));
  expect(zip.end.readBigUInt64LE(64)).toBe(BigInt(zip.length - 98));
  await count(zip);
});
it.each([0xffffffff, 0x100000000])("writes exact ZIP64 offsets at %i", async (offset) => {
  const zip = layout(offset - layout(0).members[0]!.dataOffset);
  expect(zip.members[1]!.offset).toBe(offset);
  const central = zip.directory.subarray(49);
  expect(central.readUInt32LE(42)).toBe(0xffffffff);
  expect(central.readUInt16LE(30)).toBe(28);
  expect(central.readUInt32LE(20)).toBe(0xffffffff);
  expect(central.readUInt32LE(24)).toBe(0xffffffff);
  expect(central.readBigUInt64LE(central.length - 24)).toBe(8n);
  expect(central.readBigUInt64LE(central.length - 16)).toBe(8n);
  expect(central.readBigUInt64LE(central.length - 8)).toBe(BigInt(offset));
  await count(zip);
});
it("counts more than 65535 entries in ZIP64", async () => {
  const zip = zipLayout(
    {
      ...manifest,
      entries: Array.from({ length: 65536 }, (_, i) => ({ ...entry, path: String(i) })),
    },
    Buffer.from("{}"),
  );
  expect(zip.end.readUInt32LE()).toBe(0x06064b50);
  expect(zip.end[13]).toBe(3);
  expect(zip.end.readBigUInt64LE(32)).toBe(65537n);
  expect(zip.end.readUInt16LE(86)).toBe(65535);
  await count(zip);
});

it("keeps the existing T fixture byte-identical", async () => {
  const chunks: Uint8Array[] = [];
  await writeZip(layout(0), synthetic, async (chunk) => {
    chunks.push(chunk);
  });
  const digest = await crypto.subtle.digest("SHA-256", Buffer.concat(chunks));
  expect(Buffer.from(digest).toString("hex")).toBe(
    "a44c67975c098706f3e74d47bb08e283e9a91153b3c101867204a2bd2455ca81",
  );
});
