#!/usr/bin/env node
// The resource monitor helper a server bundle carries: where it sits, how it is built for the
// bundle's target, what its file must look like, and one real reading from it.
//
//   node scripts/studio-fleet/resource-monitor-helper.mjs build --platform linux --arch x64 --out <file>
//   node scripts/studio-fleet/resource-monitor-helper.mjs probe <file>
//
// The server looks for the helper beside bin.mjs at resource-monitor/<platform>-<arch>/
// (apps/server/src/resourceTelemetry/ResourceMonitorBinary.ts). A bundle without it starts, and
// every machine-resource reading says "The resource monitor is not running on this machine."
//
// Linux helpers are static (musl), so one file runs on any glibc version and a Mac can build
// them with the linker Rust ships: no cross toolchain to install.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const RESOURCE_MONITOR_NAME = "studio-resource-monitor";
/** The sidecar protocol this checkout's server speaks (native/resource-monitor/src/main.rs). */
export const RESOURCE_MONITOR_PROTOCOL = 4;

/** Where the helper sits in a bundle, with forward slashes as in the manifest. */
export function resourceMonitorBundlePath(platform, arch) {
  assert.ok(
    ["darwin", "linux"].includes(platform) && ["arm64", "x64"].includes(arch),
    `No resource monitor path for ${platform}-${arch}`,
  );
  return `resource-monitor/${platform}-${arch}/${RESOURCE_MONITOR_NAME}`;
}

export function resourceMonitorRustTarget(platform, arch) {
  const cpu = { arm64: "aarch64", x64: "x86_64" }[arch];
  assert.ok(cpu, `Unsupported helper architecture: ${arch}`);
  if (platform === "darwin") return `${cpu}-apple-darwin`;
  if (platform === "linux") return `${cpu}-unknown-linux-musl`;
  throw new Error(`Unsupported helper platform: ${platform}`);
}

const ELF_MACHINES = new Map([
  [0x3e, "x64"],
  [0xb7, "arm64"],
]);
const MACH_O_CPUS = new Map([
  [0x01000007, "x64"],
  [0x0100000c, "arm64"],
]);

/**
 * What an executable file is, from its header: its platform and architecture, and for Linux
 * whether it needs a dynamic loader or a shared library (a static file runs on every
 * distribution).
 */
export function inspectExecutable(bytes) {
  if (bytes.length >= 64 && bytes.readUInt32BE(0) === 0x7f454c46) {
    assert.equal(bytes[4], 2, "The helper must be a 64-bit ELF file");
    assert.equal(bytes[5], 1, "The helper must be a little-endian ELF file");
    // ET_EXEC or ET_DYN (a position-independent executable): never an object file or a core.
    assert.ok([2, 3].includes(bytes.readUInt16LE(16)), "The helper is not an ELF executable");
    const arch = ELF_MACHINES.get(bytes.readUInt16LE(18));
    assert.ok(arch, "Unknown ELF machine");
    const headers = Number(bytes.readBigUInt64LE(32));
    const entrySize = bytes.readUInt16LE(54);
    const count = bytes.readUInt16LE(56);
    assert.ok(count > 0 && entrySize >= 56, "The ELF helper has no program headers");
    let dynamicLoader = false;
    let loadable = false;
    for (let index = 0; index < count; index++) {
      const offset = headers + index * entrySize;
      assert.ok(offset + entrySize <= bytes.length, "Truncated ELF program headers");
      const type = bytes.readUInt32LE(offset);
      const start = Number(bytes.readBigUInt64LE(offset + 8));
      const size = Number(bytes.readBigUInt64LE(offset + 32));
      if (type === 3) dynamicLoader = true; // PT_INTERP
      if (type === 1) {
        loadable = true; // PT_LOAD
        assert.ok(start + size <= bytes.length, "The ELF helper is cut short");
      }
      if (type === 2) {
        // PT_DYNAMIC: a static position-independent file has one too, with no DT_NEEDED in
        // it. A library it needs would have to be found by a loader on the host.
        assert.ok(start + size <= bytes.length, "The ELF helper is cut short");
        for (let entry = start; entry + 16 <= start + size; entry += 16) {
          const tag = bytes.readBigInt64LE(entry);
          if (tag === 0n) break; // DT_NULL
          if (tag === 1n) dynamicLoader = true; // DT_NEEDED
        }
      }
    }
    assert.ok(loadable, "The ELF helper has nothing to load");
    return { platform: "linux", arch, dynamicLoader };
  }
  if (bytes.length >= 32 && bytes.readUInt32LE(0) === 0xfeedfacf) {
    assert.equal(bytes.readUInt32LE(12), 2, "The helper is not a Mach-O executable"); // MH_EXECUTE
    const arch = MACH_O_CPUS.get(bytes.readUInt32LE(4));
    assert.ok(arch, "Unknown Mach-O CPU type");
    return { platform: "darwin", arch, dynamicLoader: true };
  }
  throw new Error("The helper is neither a 64-bit ELF nor a thin 64-bit Mach-O executable");
}

/** Fails unless the bytes are a helper this bundle's target can run. */
export function assertHelperFor(bytes, platform, arch) {
  const found = inspectExecutable(bytes);
  assert.equal(
    `${found.platform}-${found.arch}`,
    `${platform}-${arch}`,
    "The resource monitor is built for another target",
  );
  if (platform === "linux")
    assert.equal(
      found.dynamicLoader,
      false,
      "The Linux resource monitor must be static, so it runs on any distribution",
    );
  return found;
}

const SIDE_CAR = { darwin: "macos", linux: "linux" };
const SIDE_CAR_ARCH = { arm64: "aarch64", x64: "x86_64" };

/** Whether this machine can execute a helper built for the given target. */
export function canRunHelper(platform, arch) {
  return process.platform === platform && process.arch === arch;
}

/**
 * Starts the helper as the server does, asks for one machine sample and returns what it
 * measured. Rejects on a wrong protocol, a wrong target, an empty reading or no answer in time.
 */
export function probeResourceMonitor(file, { timeoutMs = 15_000 } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(file, [], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { PATH: "/usr/bin:/bin" },
    });
    let buffer = "";
    let stderr = "";
    let hello = null;
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin.end(); // The helper leaves when its input closes; the signal covers a stuck one.
      child.kill("SIGKILL");
      if (error) fail(error);
      else done(value);
    };
    const timer = setTimeout(
      () => finish(new Error(`The resource monitor did not answer in ${timeoutMs} ms. ${stderr}`)),
      timeoutMs,
    );
    child.on("error", (error) => finish(error));
    child.on("exit", (code, signal) =>
      finish(new Error(`The resource monitor exited early (${code ?? signal}). ${stderr}`)),
    );
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        if (!line.trim()) continue;
        let event;
        try {
          event = JSON.parse(line);
        } catch (error) {
          return finish(new Error(`The resource monitor wrote a line that is not JSON: ${error}`));
        }
        if (event.type === "hello") hello = event;
        else if (event.type === "error")
          return finish(new Error(`Resource monitor: ${event.message}`));
        else if (event.type === "machineSnapshot" && event.requestId === "probe") {
          try {
            assert.ok(hello, "No hello before the first reading");
            assert.equal(hello.version, RESOURCE_MONITOR_PROTOCOL, "Sidecar protocol differs");
            assert.equal(hello.platform, SIDE_CAR[process.platform], "Sidecar platform differs");
            assert.equal(hello.arch, SIDE_CAR_ARCH[process.arch], "Sidecar architecture differs");
            const readable = event.processes.filter((entry) => entry.readable);
            const own = event.processes.find((entry) => entry.pid === process.pid);
            assert.ok(event.host.cpuCount > 0, "No CPU count");
            assert.ok(event.host.totalMemoryBytes > 0, "No total memory");
            assert.ok(event.host.availableMemoryBytes > 0, "No available memory");
            assert.ok(readable.length > 0, "No readable process");
            assert.ok(own, "The process that started the helper is not in its reading");
            assert.ok(own.memoryBytes > 0, "No memory reading for the calling process");
            return finish(null, {
              protocol: hello.version,
              platform: hello.platform,
              arch: hello.arch,
              memoryMetric: event.memoryMetric,
              cpuCount: event.host.cpuCount,
              totalMemoryBytes: event.host.totalMemoryBytes,
              processes: event.processes.length,
              readableProcesses: readable.length,
              callerMemoryBytes: own.memoryBytes,
            });
          } catch (error) {
            return finish(error);
          }
        }
      }
    });
    child.stdin.on("error", () => {});
    child.stdin.write(
      JSON.stringify({
        version: RESOURCE_MONITOR_PROTOCOL,
        type: "machineSample",
        requestId: "probe",
      }) + "\n",
    );
  });
}

function toolEnv() {
  // Non-login shells often miss rustup's directory (see withBuildToolsOnPath).
  const cargoBin = join(process.env.CARGO_HOME || join(homedir(), ".cargo"), "bin");
  const entries = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  if (existsSync(cargoBin) && !entries.includes(cargoBin)) entries.unshift(cargoBin);
  return { ...process.env, PATH: entries.join(delimiter) };
}

/** Builds the helper for a bundle target with Cargo and copies it to `out`, mode 0755. */
export function buildResourceMonitor({ root, platform, arch, out }) {
  const target = resourceMonitorRustTarget(platform, arch);
  const env = toolEnv();
  const run = (command, args, options = {}) =>
    execFileSync(command, args, {
      cwd: root,
      env,
      stdio: ["ignore", "pipe", "inherit"],
      ...options,
    });
  let installed = null;
  try {
    installed = run("rustup", ["target", "list", "--installed"], { encoding: "utf8" }).split("\n");
  } catch {
    // A Rust without rustup (a distribution package) has only the targets it shipped with.
  }
  if (installed && !installed.includes(target)) run("rustup", ["target", "add", target]);
  if (platform === "linux" && !canRunHelper(platform, arch)) {
    // Rust's own linker links a static musl file from any host; the system linker cannot.
    env[`CARGO_TARGET_${target.toUpperCase().replaceAll("-", "_")}_LINKER`] = "rust-lld";
  }
  const manifest = join(root, "native/resource-monitor/Cargo.toml");
  // Named here so a CARGO_TARGET_DIR in the caller's environment cannot move the output.
  const targetDir = join(root, "native/resource-monitor/target");
  run(
    "cargo",
    [
      "build",
      "--locked",
      "--release",
      "--manifest-path",
      manifest,
      "--target",
      target,
      "--target-dir",
      targetDir,
    ],
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  const built = join(targetDir, target, "release", RESOURCE_MONITOR_NAME);
  assertHelperFor(readFileSync(built), platform, arch);
  mkdirSync(dirname(out), { recursive: true });
  copyFileSync(built, out);
  chmodSync(out, 0o755);
  return { target, out };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  const value = (name) => {
    const index = rest.indexOf(name);
    assert.ok(index >= 0 && rest[index + 1], `Required: ${name}`);
    return rest[index + 1];
  };
  if (command === "build") {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
    const result = buildResourceMonitor({
      root,
      platform: value("--platform"),
      arch: value("--arch"),
      out: resolve(value("--out")),
    });
    console.log(JSON.stringify(result));
  } else if (command === "probe") {
    assert.ok(rest[0], "Usage: resource-monitor-helper.mjs probe <file>");
    console.log(JSON.stringify(await probeResourceMonitor(resolve(rest[0]))));
  } else {
    console.error(
      "Usage: resource-monitor-helper.mjs build --platform P --arch A --out FILE | probe FILE",
    );
    process.exit(2);
  }
}
