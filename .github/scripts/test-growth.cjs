#!/usr/bin/env node
// Advisory pull request note: how much a change grows the test suite.
//
//   node .github/scripts/test-growth.cjs <base> <head>
//
// Reads `git diff <base>...<head>` and counts test cases and test lines added and removed. When the
// change adds 8 or more net cases, 150 or more net test lines, or any new test file, it writes a
// note to the job summary (GITHUB_STEP_SUMMARY) pointing at docs/internals/testing.md. It always
// exits 0: growth is a prompt to check the keep bar, not a failure.
"use strict";

const { execFileSync } = require("node:child_process");
const { appendFileSync } = require("node:fs");

const NET_CASES = 8;
const NET_LINES = 150;
const DOC = "docs/internals/testing.md";

// JavaScript and TypeScript tests, and the fleet's Python tests.
const JS_TEST = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;
const PY_TEST = /(?:^|\/)test[-_][^/]*\.py$/u;
const isTest = (path) => JS_TEST.test(path) || PY_TEST.test(path);

// A line that declares one case: it(…), test.each(…)(…), it.effect<…>(…), or def test_….
const JS_CASE = /^\s*(?:it|test)\b(?:\s*\.\s*\w+)*\s*(?:<[^>]*>\s*)?\(/u;
const PY_CASE = /^\s*(?:async\s+)?def\s+test_\w*\s*\(/u;
const isCase = (path, text) => (path.endsWith(".py") ? PY_CASE : JS_CASE).test(text);

const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 30 });

/** Counts per file from a zero-context diff, keyed by the path the lines belong to. */
const measure = (base, head) => {
  const range = `${base}...${head}`;
  const files = new Map();
  const entry = (path) => {
    if (!files.has(path)) files.set(path, { added: 0, removed: 0, casesAdded: 0, casesRemoved: 0 });
    return files.get(path);
  };

  let oldPath = null;
  let newPath = null;
  for (const line of git("diff", "--no-color", "--no-ext-diff", "-M", "-U0", range).split("\n")) {
    if (line.startsWith("diff --git ")) {
      oldPath = newPath = null;
    } else if (line.startsWith("--- ")) {
      oldPath = line === "--- /dev/null" ? null : line.slice(6);
    } else if (line.startsWith("+++ ")) {
      newPath = line === "+++ /dev/null" ? null : line.slice(6);
    } else if (line.startsWith("+") && newPath && isTest(newPath)) {
      const counts = entry(newPath);
      counts.added++;
      if (isCase(newPath, line.slice(1))) counts.casesAdded++;
    } else if (line.startsWith("-") && oldPath && isTest(oldPath)) {
      const counts = entry(newPath && isTest(newPath) ? newPath : oldPath);
      counts.removed++;
      if (isCase(oldPath, line.slice(1))) counts.casesRemoved++;
    }
  }

  // A test file is new when it was added, or renamed or copied from a file that was not a test.
  const newFiles = [];
  for (const row of git("diff", "--name-status", "-M", "-C", "--diff-filter=ACR", range).split("\n")) {
    const [status, from, to] = row.split("\t");
    if (!status) continue;
    if (status === "A" && isTest(from)) newFiles.push(from);
    else if (/^[CR]/u.test(status) && isTest(to) && (status.startsWith("C") || !isTest(from))) {
      newFiles.push(to);
    }
  }
  return { files, newFiles };
};

const docLink = () => {
  const { GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo } = process.env;
  return server && repo ? `[${DOC}](${server}/${repo}/blob/main/${DOC})` : `\`${DOC}\``;
};

const signed = (n) => (n > 0 ? `+${n}` : String(n));

const report = ({ files, newFiles }) => {
  let netCases = 0;
  let netLines = 0;
  for (const counts of files.values()) {
    netCases += counts.casesAdded - counts.casesRemoved;
    netLines += counts.added - counts.removed;
  }
  const summary = `Test growth: ${signed(netCases)} test cases, ${signed(netLines)} test lines, ${newFiles.length} new test files.`;
  const grows = netCases >= NET_CASES || netLines >= NET_LINES || newFiles.length > 0;
  if (!grows) return { summary, note: null };

  const biggest = [...files.entries()]
    .map(([path, c]) => ({ path, cases: c.casesAdded - c.casesRemoved, lines: c.added - c.removed }))
    .filter((row) => row.cases > 0 || row.lines > 0)
    .sort((a, b) => b.lines - a.lines)
    .slice(0, 10);
  const note = [
    "### This pull request grows the test suite",
    "",
    `${signed(netCases)} test cases and ${signed(netLines)} test lines, net.`,
    "",
  ];
  if (newFiles.length > 0) {
    note.push("New test files:", "", ...newFiles.map((path) => `- \`${path}\``), "");
    note.push("A new file for a single fix is rarely right: extend the test that already covers the area.", "");
  }
  if (biggest.length > 0) {
    note.push("| File | Cases | Lines |", "| --- | ---: | ---: |");
    for (const row of biggest) note.push(`| \`${row.path}\` | ${signed(row.cases)} | ${signed(row.lines)} |`);
    note.push("");
  }
  note.push(
    `Each new test should clear the keep bar in ${docLink()}: it catches a realistic regression nothing else catches, in something a user would hit or a high-consequence area. Proof of a fix belongs in the Verification section; "Tests kept: none" is a normal answer.`,
  );
  return { summary, note: note.join("\n") };
};

const main = () => {
  const [base, head = "HEAD"] = process.argv.slice(2);
  if (!base) {
    console.error("usage: test-growth.cjs <base> <head>");
    process.exit(2);
  }
  const { summary, note } = report(measure(base, head));
  console.log(summary);
  if (note) {
    console.log(`::notice title=Test growth::${summary} See ${DOC}.`);
    console.log(note);
  }
  const out = process.env.GITHUB_STEP_SUMMARY;
  if (out) appendFileSync(out, `${note ?? summary}\n`);
};

main();
