// The resource monitor a server bundle carries: its place, its target and its file format.
// A real reading is taken when STUDIO_RESOURCE_MONITOR_HELPER names a helper built for this
// machine (the Rust job in ci.yml builds the static Linux one and sets it).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertHelperFor,
  inspectExecutable,
  probeResourceMonitor,
  resourceMonitorBundlePath,
  resourceMonitorRustTarget,
} from "./resource-monitor-helper.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));

/** A minimal 64-bit ELF header with one program header of the given type. */
/** A minimal 64-bit ELF header with the given program header types. */
function elf(machine, programHeaderTypes, type = 3) {
  const bytes = Buffer.alloc(64 + 56 * programHeaderTypes.length);
  bytes.writeUInt32BE(0x7f454c46, 0);
  bytes[4] = 2;
  bytes[5] = 1;
  bytes.writeUInt16LE(type, 16);
  bytes.writeUInt16LE(machine, 18);
  bytes.writeBigUInt64LE(64n, 32);
  bytes.writeUInt16LE(56, 54);
  bytes.writeUInt16LE(programHeaderTypes.length, 56);
  programHeaderTypes.forEach((value, index) => bytes.writeUInt32LE(value, 64 + 56 * index));
  return bytes;
}
function machO(cpu, fileType = 2) {
  const bytes = Buffer.alloc(32);
  bytes.writeUInt32LE(0xfeedfacf, 0);
  bytes.writeUInt32LE(cpu, 4);
  bytes.writeUInt32LE(fileType, 12);
  return bytes;
}

test("the helper sits where the server looks for it", () => {
  assert.equal(
    resourceMonitorBundlePath("linux", "x64"),
    "resource-monitor/linux-x64/studio-resource-monitor",
  );
  const server = readFileSync(
    join(HERE, "../../apps/server/src/resourceTelemetry/ResourceMonitorBinary.ts"),
    "utf8",
  );
  assert.match(
    server,
    /path\.resolve\(import\.meta\.dirname, "resource-monitor", platformKey, executableName\)/,
  );
  assert.match(server, /return `\$\{platform\}-\$\{architecture\}`;/);
});

test("Linux helpers are static musl builds, macOS ones native", () => {
  assert.equal(resourceMonitorRustTarget("linux", "x64"), "x86_64-unknown-linux-musl");
  assert.equal(resourceMonitorRustTarget("linux", "arm64"), "aarch64-unknown-linux-musl");
  assert.equal(resourceMonitorRustTarget("darwin", "arm64"), "aarch64-apple-darwin");
  assert.throws(() => resourceMonitorRustTarget("win32", "x64"));
});

test("a helper for another target or a dynamically linked Linux one is refused", () => {
  assert.deepEqual(inspectExecutable(elf(0x3e, [1])), {
    platform: "linux",
    arch: "x64",
    dynamicLoader: false,
  });
  assertHelperFor(elf(0xb7, [1]), "linux", "arm64");
  assertHelperFor(elf(0xb7, [1], 2), "linux", "arm64");
  assertHelperFor(machO(0x0100000c), "darwin", "arm64");
  assert.throws(() => assertHelperFor(elf(0x3e, [1]), "linux", "arm64"), /another target/);
  assert.throws(() => assertHelperFor(machO(0x0100000c), "linux", "arm64"), /another target/);
  assert.throws(() => assertHelperFor(elf(0x3e, [3, 1]), "linux", "x64"), /must be static/);
  // An object file, a file with nothing to load, a dylib and a cut-off header are not helpers.
  assert.throws(() => inspectExecutable(elf(0x3e, [1], 1)), /not an ELF executable/);
  assert.throws(() => inspectExecutable(elf(0x3e, [])), /no program headers/);
  assert.throws(() => inspectExecutable(elf(0x3e, [4])), /nothing to load/);
  // A shared object that needs a library has no loader entry of its own, and is not static.
  const needsLibrary = Buffer.concat([elf(0x3e, [1, 2]), Buffer.alloc(32)]);
  needsLibrary.writeBigUInt64LE(176n, 64 + 56 + 8); // PT_DYNAMIC file offset
  needsLibrary.writeBigUInt64LE(32n, 64 + 56 + 32); // and size: two entries
  assert.equal(inspectExecutable(needsLibrary).dynamicLoader, false); // no DT_NEEDED yet
  needsLibrary.writeBigInt64LE(1n, 176); // DT_NEEDED
  assert.throws(() => assertHelperFor(needsLibrary, "linux", "x64"), /must be static/);
  // A file cut off inside its program headers or its load segment cannot start.
  assert.throws(() => inspectExecutable(elf(0x3e, [1]).subarray(0, 68)), /Truncated/);
  const cutShort = elf(0x3e, [1]);
  cutShort.writeBigUInt64LE(4096n, 64 + 32);
  assert.throws(() => inspectExecutable(cutShort), /cut short/);
  assert.throws(() => inspectExecutable(machO(0x0100000c, 6)), /not a Mach-O executable/);
  assert.throws(() => inspectExecutable(machO(0x0100000c).subarray(0, 8)), /neither/);
  assert.throws(() => resourceMonitorBundlePath(undefined, undefined), /No resource monitor path/);
  assert.throws(() => inspectExecutable(Buffer.from("#!/bin/sh\necho no\n".padEnd(80))), /neither/);
});

test("the bundle, its check and the release all carry the helper", () => {
  const bundle = readFileSync(join(HERE, "bundle.mjs"), "utf8");
  const verify = readFileSync(join(HERE, "verify-bundle.mjs"), "utf8");
  const release = readFileSync(join(HERE, "../release/release.sh"), "utf8");
  assert.match(bundle, /option\("--resource-monitor"\)/);
  assert.match(bundle, /Pass --resource-monitor <file>/);
  assert.match(bundle, /chmodSync\(join\(output, resourceMonitorPath\), 0o755\)/);
  // Installers already on machines index this manifest key without a default.
  assert.match(bundle, /resourceTelemetry: "bundled",/);
  assert.match(verify, /The bundle names no resource monitor/);
  assert.match(verify, /Resource monitor missing from the bundle/);
  assert.match(verify, /not executable in the extracted bundle/);
  const linux = release.slice(
    release.indexOf("for target in $LINUX_ARCHS; do", release.indexOf("stage_bundle()")),
  );
  const loop = linux.slice(0, linux.indexOf("\n  done"));
  assert.match(
    loop,
    /resource-monitor-helper\.mjs build \\\n\s+--platform linux --arch "\$target"/,
  );
  assert.match(
    loop,
    /--platform linux --arch "\$target" --resource-monitor "\$helpers\/linux-\$target\//,
  );
  // The macOS archive carries the helper built for the release Mac, and no bundle goes without.
  assert.match(
    release,
    /resource-monitor-helper\.mjs build \\\n\s+--platform darwin --arch arm64 --out "\$helpers\/darwin-arm64\//,
  );
  assert.match(
    release,
    /--platform darwin --arch arm64 --resource-monitor "\$helpers\/darwin-arm64\//,
  );
  assert.doesNotMatch(release + bundle, /--no-resource-monitor/);
});

test(
  "a helper built for this machine gives a real reading",
  { skip: process.env.STUDIO_RESOURCE_MONITOR_HELPER ? false : "no helper built for this machine" },
  async () => {
    const file = process.env.STUDIO_RESOURCE_MONITOR_HELPER;
    assertHelperFor(readFileSync(file), process.platform, process.arch);
    const reading = await probeResourceMonitor(file);
    assert.ok(reading.cpuCount > 0 && reading.totalMemoryBytes > 0);
    assert.ok(reading.readableProcesses > 0 && reading.callerMemoryBytes > 0);
    assert.equal(reading.memoryMetric, process.platform === "darwin" ? "footprint" : "resident");
  },
);
