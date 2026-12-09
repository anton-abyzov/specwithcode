#!/usr/bin/env node
// Finds what still names a test file that a ledger deletes, and packages that would be left
// with no test file.
//
//   node scripts/studio-verify/test-audit/check-refs.mjs <ledger.tsv>... [--git]
//
// The ledger's whole-file rows (title `*`, verdict `delete`) are the deleted files. --git adds
// the test files already deleted in the working tree, which covers files apply.mjs removed
// because their last case went. Searched: .github/, every package.json,
// scripts/studio-verify/pr-gate.sh, apps/server/src/testUtils/shardWeights.json, knip.jsonc
// and docs/. Exit code 1 when a path reference or an emptied package is found; a bare file
// name match is listed as "possible" and does not fail.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { TEST_FILE_RE, listTestFiles, readLedgers, repoRoot, toPosix } from "./lib.mjs";

const SKIP_DIRS = new Set(["node_modules", ".git", ".repos", "dist", "dist-electron", "build"]);

function walk(root, dir, accept, out = []) {
  const abs = NodePath.join(root, dir);
  if (!NodeFS.existsSync(abs)) return out;
  for (const entry of NodeFS.readdirSync(abs, { withFileTypes: true })) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(root, rel, accept, out);
    } else if (entry.isFile() && accept(rel)) {
      out.push(rel);
    }
  }
  return out;
}

export function referenceFiles(root) {
  const files = new Set([
    ...walk(root, ".github", () => true),
    ...walk(root, "docs", (rel) => /\.(?:md|mdx|json|ya?ml|sh|mjs|ts)$/.test(rel)),
    ...walk(root, "", (rel) => NodePath.basename(rel) === "package.json"),
  ]);
  for (const single of [
    "scripts/studio-verify/pr-gate.sh",
    "apps/server/src/testUtils/shardWeights.json",
    "knip.jsonc",
  ]) {
    if (NodeFS.existsSync(NodePath.join(root, single))) files.add(single);
  }
  return [...files].sort();
}

/** Workspace package directories, from the globs in pnpm-workspace.yaml. */
export function workspacePackages(root) {
  const yaml = NodeFS.readFileSync(NodePath.join(root, "pnpm-workspace.yaml"), "utf8");
  const block = /^packages:\n((?:[ \t]+-.*\n)+)/m.exec(yaml)?.[1] ?? "";
  const dirs = [];
  for (const line of block.split("\n")) {
    const glob = line
      .replace(/^\s*-\s*/, "")
      .replace(/["']/g, "")
      .trim();
    if (!glob) continue;
    if (glob.endsWith("/*")) {
      const parent = glob.slice(0, -2);
      if (!NodeFS.existsSync(NodePath.join(root, parent))) continue;
      for (const entry of NodeFS.readdirSync(NodePath.join(root, parent), {
        withFileTypes: true,
      })) {
        if (entry.isDirectory()) dirs.push(`${parent}/${entry.name}`);
      }
    } else {
      dirs.push(glob);
    }
  }
  return dirs.filter((dir) => NodeFS.existsSync(NodePath.join(root, dir, "package.json")));
}

function gitDeleted(root) {
  const status = NodeChildProcess.spawnSync("git", ["status", "--porcelain", "--no-renames"], {
    cwd: root,
    encoding: "utf8",
  });
  if (status.status !== 0) throw new Error(`git status failed: ${status.stderr.trim()}`);
  return status.stdout
    .split("\n")
    .filter((line) => line.slice(0, 2).includes("D"))
    .map((line) => toPosix(line.slice(3).trim()))
    .filter((file) => TEST_FILE_RE.test(file));
}

export function check(root, deleted) {
  const packages = workspacePackages(root).sort((a, b) => b.length - a.length);
  const packageOf = (file) => packages.find((dir) => file.startsWith(`${dir}/`));
  const hits = [];
  const possible = [];
  const sources = referenceFiles(root).map((file) => ({
    file,
    lines: NodeFS.readFileSync(NodePath.join(root, file), "utf8").split("\n"),
  }));
  for (const file of deleted) {
    const pkg = packageOf(file);
    const inPackage = pkg ? file.slice(pkg.length + 1) : null;
    const base = NodePath.posix.basename(file);
    for (const source of sources) {
      // A package-relative path only means this file inside its own package.
      const sameScope = pkg && source.file.startsWith(`${pkg}/`);
      source.lines.forEach((line, index) => {
        const where = `${source.file}:${index + 1}`;
        if (line.includes(file) || (sameScope && inPackage && line.includes(inPackage))) {
          hits.push(`${file} <- ${where}: ${line.trim().slice(0, 160)}`);
        } else if (line.includes(base)) {
          possible.push(`${file} <- ${where}: ${line.trim().slice(0, 160)}`);
        }
      });
    }
  }
  const gone = new Set(deleted);
  const emptied = [];
  for (const pkg of new Set(deleted.map(packageOf).filter(Boolean))) {
    const remaining = listTestFiles(root, [pkg]).filter((file) => !gone.has(file));
    if (remaining.length === 0) emptied.push(pkg);
  }
  return { hits, possible, emptied };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const ledgers = argv.filter((a) => !a.startsWith("--"));
  if ((ledgers.length === 0 && !argv.includes("--git")) || argv.includes("--help")) {
    console.error("usage: check-refs.mjs <ledger.tsv>... [--git]");
    process.exitCode = 2;
  } else {
    try {
      const root = repoRoot();
      const deleted = new Set(
        readLedgers(ledgers)
          .filter((r) => r.verdict === "delete" && r.title.trim() === "*")
          .map((r) => r.file),
      );
      if (argv.includes("--git")) for (const file of gitDeleted(root)) deleted.add(file);
      const { hits, possible, emptied } = check(root, [...deleted].sort());
      console.log(`deleted test files checked: ${deleted.size}`);
      console.log(`references by path: ${hits.length}`);
      for (const line of hits) console.log(`  ${line}`);
      console.log(`possible references by file name only: ${possible.length}`);
      for (const line of possible) console.log(`  ${line}`);
      console.log(`packages left with no test file: ${emptied.length}`);
      for (const pkg of emptied) {
        console.log(
          `  ${pkg}: the PR gate's coverage guard needs its test script removed or a test kept`,
        );
      }
      process.exitCode = hits.length > 0 || emptied.length > 0 ? 1 : 0;
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
