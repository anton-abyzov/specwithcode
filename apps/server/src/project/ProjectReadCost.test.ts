// @effect-diagnostics nodeBuiltinImport:off -- Count operations on private test projects.
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, expect, it, vi } from "vite-plus/test";

import { readProjectLibrary } from "./ProjectLibrary.ts";
import { readThreadIncrementProgress } from "./ThreadIncrementProgress.ts";
import { scanKnowledgeFiles } from "./knowledge/knowledgeSources.ts";

vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>();
  return { ...actual, readdir: vi.fn(actual.readdir), readFile: vi.fn(actual.readFile) };
});

const roots: string[] = [];
const dirs = vi.mocked(fs.readdir);
const files = vi.mocked(fs.readFile);

async function project() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "project-reads-")));
  roots.push(root);
  return root;
}

async function put(root: string, name: string, text: string) {
  const file = path.join(root, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
}

afterEach(async () => {
  vi.clearAllMocks();
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});

it("indexes report text once and leaves the output inventory to the Library", async () => {
  const root = await project();
  const reports = ".specweave/increments/0001-notes/reports";
  await put(root, reports + "/result.md", "# Findings");
  await put(root, "src/lib/example.ts", "export {}");
  const scan = await scanKnowledgeFiles(root, {
    isDenied: () => false,
    setProviderHomes: () => undefined,
    setWorktreesDirectories: () => undefined,
    matchesProtectedIdentity: async () => false,
    isProtectedFileIdentity: async () => false,
    isInsideDeniedFolder: () => false,
  });
  expect(scan.complete).toBe(true);
  expect(scan.files.map((file) => file.location)).toEqual([reports + "/result.md"]);
  const paths = dirs.mock.calls.map(([name]) => String(name));
  expect({
    reportVisits: paths.filter((name) => name === path.join(root, reports)).length,
    unrelatedVisits: paths.filter((name) => name.startsWith(path.join(root, "src"))).length,
  }).toEqual({ reportVisits: 1, unrelatedVisits: 0 });
  dirs.mockClear();
  await readProjectLibrary(root);
  expect(dirs.mock.calls.some(([name]) => String(name) === path.join(root, "src"))).toBe(true);
});

it("shares each recent ledger search within a read and sees new claims on the next read", async () => {
  const root = await project();
  const home = await project();
  const prefix = ".specweave/increments";
  for (const id of ["0001-one", "0002-two", "0003-three"]) {
    await put(root, prefix + "/" + id + "/spec.md", "# Plan\n\n## Tasks\n\n### T-01 Read");
    await put(root, prefix + "/" + id + "/ledger.jsonl", '{"by":"elsewhere"}\n');
  }
  const threads = ["alpha", "beta", "gamma", "delta"].map((branch) => ({
    title: "Unrelated",
    threadId: branch,
    worktreePath: null,
    branch,
    home,
  }));
  expect(await readThreadIncrementProgress(root, threads)).toEqual([]);
  const folder = path.join(root, prefix);
  expect({
    ledgerReads: files.mock.calls.filter(([file]) => String(file).endsWith("ledger.jsonl")).length,
    listings: dirs.mock.calls.filter(([name]) => String(name) === folder).length,
  }).toEqual({ ledgerReads: 3, listings: 2 });
  const other = await project();
  await put(other, prefix + "/0001-one/spec.md", "# Different plan");
  await put(other, prefix + "/0001-one/ledger.jsonl", '{"by":"tool@host:alpha"}');
  await put(root, prefix + "/0002-two/ledger.jsonl", '{"by":"alpha"}\n{"by":"beta"}');
  await put(root, prefix + "/0003-three/ledger.jsonl", 'bad line\n{"by":"alpha"}');
  const next = await readThreadIncrementProgress(root, [
    ...threads,
    { ...threads[0]!, threadId: "other", worktreePath: other },
  ]);
  expect(next.map((entry) => [entry.threadId, entry.incrementId])).toEqual([
    ["alpha", "0003-three"],
    ["beta", "0002-two"],
    ["other", "0001-one"],
  ]);
});
