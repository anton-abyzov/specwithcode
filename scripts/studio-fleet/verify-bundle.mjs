#!/usr/bin/env node
// Verifies a server bundle: every file against studio-manifest.json, nothing unindexed, legal
// notices, runtime roots loading from inside it, `bin.mjs --version/--help` under a bare env,
// and the resource monitor helper: present where the server looks, executable, built for the
// bundle's target, and giving a real reading when this machine can run it.
//
//   node scripts/studio-fleet/verify-bundle.mjs <runtime dir | studio-<v>-<sha>.tar.gz>
//
// Given the .tar.gz bundle.mjs wrote, it extracts the archive into a new temporary directory
// and verifies that, so the archive that ships is checked before signing, in a tree with no
// node_modules around it; a <archive>.receipt.json beside it must match the archive's digest.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { validateArtifactIdentity } from "../studio-projects/version.mjs";
import { verifyRuntimeBins } from "./runtime-package.mjs";
import {
  assertHelperFor,
  canRunHelper,
  probeResourceMonitor,
  resourceMonitorBundlePath,
} from "./resource-monitor-helper.mjs";

assert.equal(process.versions.node, "22.20.0", "Verify with the pinned production Node22 runtime");
assert.ok(process.argv[2], "Usage: verify-bundle.mjs <runtime dir | bundle .tar.gz>");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const target = resolve(process.argv[2]);
let archive = null;
let root;
if (/\.(tar\.gz|tgz)$/.test(target) && statSync(target).isFile()) {
  archive = { path: target, sha256: hash(readFileSync(target)) };
  const receipt = target + ".receipt.json";
  if (existsSync(receipt))
    assert.equal(
      JSON.parse(readFileSync(receipt, "utf8")).sha256,
      archive.sha256,
      "Archive digest differs from its bundle receipt",
    );
  const tarEnv = { PATH: "/usr/bin:/bin", HOME: process.env.HOME, LANG: "C" };
  const entries = execFileSync("/usr/bin/tar", ["-tzf", target], {
    env: tarEnv,
    encoding: "utf8",
    maxBuffer: 256 << 20,
  })
    .split("\n")
    .filter(Boolean);
  for (const entry of entries)
    assert.ok(
      !entry.startsWith("/") && !entry.split("/").includes(".."),
      `Unsafe archive entry: ${entry}`,
    );
  const extracted = mkdtempSync(join(tmpdir(), "studio-verify-bundle-"));
  process.on("exit", () => rmSync(extracted, { recursive: true, force: true }));
  execFileSync("/usr/bin/tar", ["-xzf", target, "-C", extracted], { env: tarEnv, stdio: "ignore" });
  root = realpathSync(extracted);
} else {
  root = realpathSync(target);
}
const manifest = JSON.parse(readFileSync(join(root, "studio-manifest.json")));
const runtimePackageJson = JSON.parse(readFileSync(join(root, "package.json")));
const artifactVersion = validateArtifactIdentity(manifest, runtimePackageJson);
verifyRuntimeBins(runtimePackageJson);
const indexed = new Set();
for (const entry of manifest.files) {
  assert.ok(!indexed.has(entry.path), "Duplicate manifest path");
  assert.ok(["file", "symlink"].includes(entry.type), "Unknown manifest entry type");
  indexed.add(entry.path);
  const path = resolve(root, entry.path);
  assert.ok(path.startsWith(root + sep), "Unsafe manifest path");
  const stat = lstatSync(path);
  if (entry.type === "symlink") {
    assert.ok(stat.isSymbolicLink());
    assert.equal(readlinkSync(path), entry.target);
    assert.ok(realpathSync(path).startsWith(root + sep), "Dependency escapes the artifact");
  } else {
    assert.ok(stat.isFile());
    assert.equal(hash(readFileSync(path)), entry.sha256, `File digest differs: ${entry.path}`);
  }
}
function verifyIndex(directory) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name),
      stat = lstatSync(path);
    if (stat.isDirectory()) verifyIndex(path);
    else if (name === ".DS_Store" && stat.isFile()) continue; // Finder metadata in a runtime dir
    else
      assert.ok(
        path === join(root, "studio-manifest.json") || indexed.has(path.slice(root.length + 1)),
        "Unindexed artifact file",
      );
  }
}
verifyIndex(root);
assert.ok(
  indexed.has("bin.mjs") && indexed.has("package.json"),
  "Entrypoint/package must be indexed",
);
for (const path of [
  "LICENSE",
  "UPSTREAM.md",
  "third-party-licenses.json",
  "client/third-party-licenses.json",
]) {
  assert.ok(existsSync(join(root, path)), `Required legal notice missing: ${path}`);
}
const req = createRequire(join(root, "bin.mjs"));
const loaded = [];
for (const name of manifest.runtimeRoots) {
  assert.ok(
    realpathSync(req.resolve(name)).startsWith(root + sep),
    "Module resolved outside artifact",
  );
  req(name);
  loaded.push(name);
}
const env = {
  HOME: process.env.HOME,
  USER: process.env.USER,
  LOGNAME: process.env.USER,
  PATH: "/usr/bin:/bin",
  LANG: "en_US.UTF-8",
  NODE_PATH: "",
};
const version = execFileSync(process.execPath, [join(root, "bin.mjs"), "--version"], {
  cwd: root,
  env,
  encoding: "utf8",
  timeout: 30_000,
}).trim();
assert.equal(version, `specweave-studio v${artifactVersion}`);
const help = execFileSync(process.execPath, [join(root, "bin.mjs"), "--help"], {
  cwd: root,
  env,
  encoding: "utf8",
  timeout: 30_000,
});
assert.ok(help.includes("specweave-studio") && help.includes("start"));
// The helper as it sits in the extracted tree: tar must have kept its place and its mode. A
// bundle always has one (see bundle.mjs): every archive, and every directory whose manifest names
// a platform.
assert.ok(
  (!archive && manifest.platform === undefined) || manifest.resourceMonitor,
  "The bundle names no resource monitor",
);
let resourceMonitor = { bundled: false };
if (manifest.resourceMonitor) {
  const helperPath = resourceMonitorBundlePath(manifest.platform, manifest.arch);
  assert.equal(manifest.resourceMonitor.path, helperPath, "Resource monitor is out of place");
  const helperEntry = manifest.files.find((entry) => entry.path === helperPath);
  assert.ok(
    helperEntry?.type === "file",
    `Resource monitor missing from the bundle: ${helperPath}`,
  );
  assert.equal(
    helperEntry.sha256,
    manifest.resourceMonitor.sha256,
    "Resource monitor digest differs",
  );
  const helperFile = join(root, helperPath);
  // The manifest holds the mode the archive was built with; the extracted file may have lost
  // group and other bits to this process's umask, never the owner's.
  assert.ok(
    (helperEntry.mode & 0o111) === 0o111 && (statSync(helperFile).mode & 0o100) === 0o100,
    "The resource monitor is not executable in the extracted bundle",
  );
  assertHelperFor(readFileSync(helperFile), manifest.platform, manifest.arch);
  // A Mac takes a reading from its own archive and checks the Linux ones it builds by their
  // headers only; the Linux reading is taken where Linux runs (the Linux worker rollout gate in checks.yml builds and probes the target).
  resourceMonitor = {
    bundled: true,
    path: helperPath,
    ...(canRunHelper(manifest.platform, manifest.arch)
      ? { ran: true, ...(await probeResourceMonitor(helperFile)) }
      : { ran: false, reason: `built for ${manifest.platform}-${manifest.arch}` }),
  };
}
console.log(
  JSON.stringify({
    sourceCommit: manifest.sourceCommit,
    node: process.version,
    standalone: true,
    version,
    filesVerified: manifest.files.length,
    runtimeRootsLoaded: loaded,
    legalNoticesVerified: true,
    resourceMonitor,
    inferenceExecuted: false,
    ...(archive ? { archive: archive.path, archiveSha256: archive.sha256 } : {}),
  }),
);
