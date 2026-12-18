// @effect-diagnostics nodeBuiltinImport:off -- the signed manifest is the only member without a stored CRC.
import * as NodeZlib from "node:zlib";
import * as DateTime from "effect/DateTime";
import type { ShareBundleManifest } from "@specweave-studio/contracts";
import {
  shareBundlePath,
  isShareSettingsFolder,
  sharePathPolicy,
  SHARE_BUNDLE_MANIFEST_NAME,
} from "@specweave-studio/shared/shareBundlePath";

const MAX32 = 0xffffffff;
const MAX16 = 0xffff;
const VERSION64 = 45;
const UNIX_HOST = 3 << 8;
const REGULAR_FILE = (0o100644 << 16) >>> 0;

export function topFolder(title: string) {
  let name = "";
  for (const char of title.normalize("NFC").trim()) {
    const next = name + (char === "/" || !shareBundlePath("x" + char + "x").ok ? "-" : char);
    if (Buffer.byteLength(next) > 80) break;
    name = next;
  }
  name = name.replace(/[. ]+$/u, "");
  if (!name) return "bundle";
  const safe = (candidate: string) => {
    const policy = sharePathPolicy(candidate);
    return (
      shareBundlePath(candidate).ok &&
      !policy.git &&
      !policy.imitates &&
      !policy.settings &&
      !isShareSettingsFolder(candidate)
    );
  };
  if (safe(name)) return name;
  const fallback = "-" + Array.from(name).slice(1).join("");
  return safe(fallback) ? fallback : "bundle";
}

function extra(values: number[]) {
  if (!values.length) return Buffer.alloc(0);
  const field = Buffer.alloc(4 + 8 * values.length);
  field.writeUInt16LE(1);
  field.writeUInt16LE(field.length - 4, 2);
  values.forEach((value, i) => field.writeBigUInt64LE(BigInt(value), 4 + i * 8));
  return field;
}

function endRecords(count: number, offset: number, size: number, wide: boolean) {
  const zip64 = wide || count >= MAX16 || offset >= MAX32 || size >= MAX32;
  const records = Buffer.alloc(zip64 ? 98 : 22);
  if (zip64) {
    records.writeUInt32LE(0x06064b50);
    records.writeBigUInt64LE(44n, 4);
    records.writeUInt16LE(UNIX_HOST | VERSION64, 12);
    records.writeUInt16LE(VERSION64, 14);
    records.writeBigUInt64LE(BigInt(count), 24);
    records.writeBigUInt64LE(BigInt(count), 32);
    records.writeBigUInt64LE(BigInt(size), 40);
    records.writeBigUInt64LE(BigInt(offset), 48);
    records.writeUInt32LE(0x07064b50, 56);
    records.writeBigUInt64LE(BigInt(offset + size), 64);
    records.writeUInt32LE(1, 72);
  }
  const end = records.subarray(-22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(Math.min(count, MAX16), 8);
  end.writeUInt16LE(Math.min(count, MAX16), 10);
  end.writeUInt32LE(Math.min(size, MAX32), 12);
  end.writeUInt32LE(Math.min(offset, MAX32), 16);
  return records;
}

/** All offsets are absolute. STORE needs neither data descriptors nor a first pass over blobs. */
export function zipLayout(manifest: ShareBundleManifest, signed: Uint8Array) {
  const folder = topFolder(manifest.title);
  const date = DateTime.toDateUtc(DateTime.makeUnsafe(manifest.createdAt));
  // DOS dates have two-second resolution and no zone. Use UTC on every machine.
  const time =
    (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >> 1);
  const day =
    ((Math.max(1980, Math.min(2107, date.getUTCFullYear())) - 1980) << 9) |
    ((date.getUTCMonth() + 1) << 5) |
    date.getUTCDate();
  let offset = 0;
  let wide = false;
  const central: Buffer[] = [];
  const members = [
    ...manifest.entries,
    {
      path: SHARE_BUNDLE_MANIFEST_NAME,
      size: signed.byteLength,
      sha256: null,
      crc32: NodeZlib.crc32(signed).toString(16),
    },
  ].map((entry) => {
    const name = folder + "/" + entry.path;
    const bytes = Buffer.from(name);
    const size = entry.size;
    const sizes = size >= MAX32 ? [size, size] : [];
    const localExtra = extra(sizes);
    // Info-ZIP misreads offset-only records after a sentinel-sized member.
    // Use all three sentinels and supply all three values in APPNOTE order.
    const directoryExtra = extra(offset >= MAX32 || size >= MAX32 ? [size, size, offset] : []);
    const version = directoryExtra.length ? VERSION64 : 20;
    wide ||= version === VERSION64;
    const local = Buffer.alloc(30 + bytes.length + localExtra.length);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(version, 4);
    local.writeUInt16LE(1 << 11, 6);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(Number.parseInt(entry.crc32, 16), 14);
    local.writeUInt32LE(Math.min(size, MAX32), 18);
    local.writeUInt32LE(Math.min(size, MAX32), 22);
    local.writeUInt16LE(bytes.length, 26);
    local.writeUInt16LE(localExtra.length, 28);
    bytes.copy(local, 30);
    localExtra.copy(local, 30 + bytes.length);
    const record = Buffer.alloc(46 + bytes.length + directoryExtra.length);
    record.writeUInt32LE(0x02014b50);
    record.writeUInt16LE(UNIX_HOST | version, 4);
    record.writeUInt32LE(REGULAR_FILE, 38);
    local.copy(record, 6, 4, 28);
    if (directoryExtra.length) {
      record.writeUInt32LE(MAX32, 20);
      record.writeUInt32LE(MAX32, 24);
    }
    record.writeUInt16LE(directoryExtra.length, 30);
    record.writeUInt32LE(directoryExtra.length ? MAX32 : offset, 42);
    bytes.copy(record, 46);
    directoryExtra.copy(record, 46 + bytes.length);
    central.push(record);
    const dataOffset = offset + local.length;
    const member = { name, local, offset, dataOffset, size, sha256: entry.sha256 };
    offset = dataOffset + size;
    return member;
  });
  const directory = Buffer.concat(central);
  const end = endRecords(members.length, offset, directory.length, wide);
  return {
    members,
    signed,
    directoryOffset: offset,
    directory,
    end,
    length: offset + directory.length + end.length,
  };
}
export type ZipLayout = ReturnType<typeof zipLayout>;
