import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { run } from "./apply.mjs";
import { check } from "./check-refs.mjs";
import { collect } from "./lib.mjs";

const HEADER = "file\tdescribe_path\ttitle\toccurrence\tverdict\tcategory\treason\ttwin_or_target";

function repo(t, files) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-test-audit-"));
  t.after(() => NodeFS.rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(root, file)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, file), text);
  }
  return root;
}

function apply(root, rows, options = {}) {
  const ledger = NodePath.join(root, "ledger.tsv");
  NodeFS.writeFileSync(ledger, [HEADER, ...rows.map((r) => r.join("\t"))].join("\n"));
  const lines = [];
  const result = run(root, [ledger], { format: false, log: (l) => lines.push(l), ...options });
  return { ...result, output: lines.join("\n") };
}

const row = (file, describePath, title, occurrence = "1", category = "trivial") => [
  file,
  describePath,
  title,
  occurrence,
  "delete",
  category,
  "reason",
  "",
];

const keys = (file, text) =>
  collect(file, text).cases.map((c) => `${c.describe_path}|${c.title}|${c.occurrence}|${c.kind}`);

NodeTest.test("finds cases under describe, layer scopes, aliases and each tables", () => {
  const text = `
import { describe, it as effectIt, layer } from "@effect/vitest";
import * as NodeTest from "node:test";
const scoped = effectIt.layer(Live);
describe("outer", () => {
  describe("inner", () => {
    effectIt.effect("same", () => run());
    effectIt.effect("same", () => run());
  });
  effectIt.each([1, 2, 3])("row %s", (n) => check(n));
  effectIt.skipIf(isWindows)("posix only", () => {});
});
effectIt.layer(Live)("with layer", (it) => {
  it.effect("inside layer", () => run());
});
layer(Live)((it) => {
  it.live("unnamed layer", () => run());
});
scoped("alias layer", (it) => {
  it(\`template \${name}\`, () => {});
});
NodeTest.test("node test", () => {});
test.provider("not a test", () => {});
effectIt.each(rows);
`;
  NodeAssert.deepEqual(keys("a.test.ts", text), [
    "outer > inner|same|1|it.effect",
    "outer > inner|same|2|it.effect",
    "outer|row %s|1|it.each",
    "outer|posix only|1|it.skipIf",
    "with layer|inside layer|1|it.effect",
    "|unnamed layer|1|it.live",
    "alias layer|`template ${name}`|1|it",
    "|node test|1|test",
  ]);
  const each = collect("a.test.ts", text).cases[2];
  NodeAssert.equal(each.rows, 3);
  NodeAssert.deepEqual(each.dynamic, ["each"]);
});

NodeTest.test(
  "removes the matched occurrence, its comment, the emptied describe and what only it used",
  (t) => {
    const file = "pkg/src/a.test.ts";
    const root = repo(t, {
      [file]: `// @vitest-environment node
import { describe, expect, it, vi } from "vite-plus/test";
import { used, onlyInRemoved } from "./a.ts";
import fs from "node:fs";

const spy = vi.spyOn(console, "log");
const fixture = { name: "x" };
function helper() {
  return onlyInRemoved(fixture);
}

describe("kept", () => {
  it("same", () => {
    expect(used(1)).toBe(1);
  });

  // explains the second one
  it("same", () => {
    expect(helper()).toBe(2);
  });
});

describe("goes", () => {
  beforeEach(() => {});
  it("reads", () => {
    expect(fs.existsSync("x")).toBe(true);
  });
});
`,
    });
    const result = apply(root, [row(file, "kept", "same", "2"), row(file, "goes", "reads")]);
    NodeAssert.equal(result.exitCode, 0, result.output);
    const after = NodeFS.readFileSync(NodePath.join(root, file), "utf8");
    NodeAssert.equal(
      after,
      `// @vitest-environment node
import { describe, expect, it, vi } from "vite-plus/test";
import { used } from "./a.ts";

const spy = vi.spyOn(console, "log");

describe("kept", () => {
  it("same", () => {
    expect(used(1)).toBe(1);
  });

});

`,
    );
    // `spy` was never read before either, so it is not this run's to remove.
    NodeAssert.match(after, /vi\.spyOn/);
  },
);

NodeTest.test("keeps a declaration whose initializer may have a side effect and says so", (t) => {
  const file = "a.test.ts";
  const root = repo(t, {
    [file]: `import { expect, it } from "vite-plus/test";
const server = startServer();
it("a", () => {
  expect(server.port).toBe(1);
});
it("b", () => {
  expect(1).toBe(1);
});
`,
  });
  const result = apply(root, [row(file, "", "a")]);
  NodeAssert.equal(result.exitCode, 0);
  NodeAssert.match(
    NodeFS.readFileSync(NodePath.join(root, file), "utf8"),
    /const server = startServer\(\);/,
  );
  NodeAssert.match(
    result.output,
    /left unused, line 2: server \(initializer may have a side effect\)/,
  );
});

NodeTest.test(
  "refuses every row and writes nothing when one row does not match exactly once",
  (t) => {
    const file = "a.test.ts";
    const other = "b.test.ts";
    const text = `it("one", () => {});\nit("one", () => {});\nfor (const n of [1]) it("looped", () => {});\n`;
    const root = repo(t, {
      [file]: text,
      [other]: `it("fine", () => {});\nit("stays", () => {});\n`,
    });
    const result = apply(root, [
      row(other, "", "fine"),
      row(file, "", "one", "3"),
      row(file, "", "missing"),
      row(file, "wrong path", "one"),
      row(file, "", "one", "1"),
      row(file, "", "one", "1"),
      row(file, "", "looped"),
    ]);
    NodeAssert.equal(result.exitCode, 1);
    NodeAssert.equal(result.refused.length, 5);
    NodeAssert.match(result.output, /occurrence 3 not found \(2 with this title\)/);
    NodeAssert.match(result.output, /no case with this describe path and title/);
    NodeAssert.match(result.output, /listed twice/);
    NodeAssert.match(result.output, /not a statement of its own/);
    NodeAssert.equal(NodeFS.readFileSync(NodePath.join(root, file), "utf8"), text);
    NodeAssert.match(NodeFS.readFileSync(NodePath.join(root, other), "utf8"), /fine/);
  },
);

NodeTest.test(
  "never touches a file that is not a test file or lies outside the repository",
  (t) => {
    const root = repo(t, {
      "src/a.ts": `it("x", () => {});\n`,
      "a.test.ts": `it("x", () => {});\n`,
    });
    const result = apply(root, [row("src/a.ts", "", "*"), row("../outside.test.ts", "", "*")]);
    NodeAssert.equal(result.exitCode, 1);
    NodeAssert.match(result.output, /src\/a\.ts: not a test file/);
    NodeAssert.match(result.output, /not a path inside the repository/);
    NodeAssert.ok(NodeFS.existsSync(NodePath.join(root, "src/a.ts")));
  },
);

NodeTest.test(
  "deletes a file on a * row and a file whose last case went, but not one that still runs code",
  (t) => {
    const root = repo(t, {
      "whole.test.ts": `it("a", () => {});\n`,
      "last.test.ts": `import { it } from "vite-plus/test";\nconst x = 1;\nit("a", () => {});\n`,
      "shared.test.ts": `import { it } from "vite-plus/test";\nrunSharedSuite();\nit("a", () => {});\n`,
    });
    const result = apply(root, [
      row("whole.test.ts", "", "*"),
      row("last.test.ts", "", "a"),
      row("shared.test.ts", "", "a"),
    ]);
    NodeAssert.equal(result.exitCode, 0);
    NodeAssert.deepEqual(result.deleted.sort(), ["last.test.ts", "whole.test.ts"]);
    NodeAssert.ok(!NodeFS.existsSync(NodePath.join(root, "whole.test.ts")));
    NodeAssert.ok(!NodeFS.existsSync(NodePath.join(root, "last.test.ts")));
    NodeAssert.match(
      NodeFS.readFileSync(NodePath.join(root, "shared.test.ts"), "utf8"),
      /runSharedSuite\(\);/,
    );
    NodeAssert.match(result.output, /no test case is left but other statements remain/);
  },
);

NodeTest.test("removes a table row only when a kept row has the same shape", (t) => {
  const file = "a.test.ts";
  const root = repo(t, {
    [file]: `it.each([
  { input: "a", expected: 1 },
  { input: "b", expected: 2 },
  { input: "c", expected: undefined },
])("maps $input", () => {});
it.each(rows)("shared table", () => {});
it.each([["a"], ["b"]] as const)("const table", () => {});
`,
  });
  const result = apply(root, [
    row(file, "", "maps $input", "1/row2", "each-row"),
    row(file, "", "maps $input", "1/row3", "each-row"),
    row(file, "", "shared table", "1/row1", "each-row"),
    row(file, "", "const table", "1/row1", "each-row"),
  ]);
  NodeAssert.equal(result.exitCode, 0, result.output);
  // Rows 2 and 3 were asked for together; row 3 is the only one with `undefined`, so the
  // whole request for that table is skipped rather than half applied.
  NodeAssert.equal(result.skipped.length, 4);
  NodeAssert.match(result.output, /no kept row has the shape of row 3/);
  NodeAssert.match(result.output, /the table is not an inline array literal/);

  const alone = apply(root, [row(file, "", "maps $input", "1/row2", "each-row")]);
  NodeAssert.equal(alone.exitCode, 0);
  const after = NodeFS.readFileSync(NodePath.join(root, file), "utf8");
  NodeAssert.ok(!after.includes(`input: "b"`));
  NodeAssert.ok(after.includes(`input: "a"`) && after.includes(`input: "c"`));
  NodeAssert.equal(collect(file, after).cases[0].rows, 2);
});

NodeTest.test("removes neighbouring last rows together and reads nested arrays as arrays", (t) => {
  const file = "a.test.ts";
  const root = repo(t, {
    [file]: `it.each(["a", "b", "c", ""])("%s is short", () => {});
it.each([
  [1, "a"],
  ["x", 1],
  ["y", 2],
])("pairs %s", () => {});
it.each([
  { env: { A: "1" }, warnings: [ONE] },
  { env: { A: "2" }, warnings: [ONE, ONE] },
  { env: {}, warnings: [] },
])("reads $env", () => {});
it.each([[1, "a"], [2, undefined]])("typed %s", (n: number, s: string | undefined) => {});
`,
  });
  const result = apply(root, [
    row(file, "", "%s is short", "1/row3", "each-row"),
    row(file, "", "%s is short", "1/row4", "each-row"),
    row(file, "", "pairs %s", "1/row3", "each-row"),
    row(file, "", "reads $env", "1/row2", "each-row"),
    row(file, "", "typed %s", "1/row2", "each-row"),
  ]);
  NodeAssert.equal(result.exitCode, 0, result.output);
  NodeAssert.deepEqual(result.skipped, []);
  const rows = collect(file, NodeFS.readFileSync(NodePath.join(root, file), "utf8")).cases.map(
    (c) => c.rows,
  );
  NodeAssert.deepEqual(rows, [2, 2, 2, 1]);
});

NodeTest.test("a dry run reports and writes nothing", (t) => {
  const text = `it("a", () => {});\nit("b", () => {});\n`;
  const root = repo(t, { "a.test.ts": text });
  const result = apply(root, [row("a.test.ts", "", "a")], { dryRun: true });
  NodeAssert.equal(result.exitCode, 0);
  NodeAssert.match(result.output, /DRY RUN/);
  NodeAssert.match(result.output, /cases removed: 1/);
  NodeAssert.equal(NodeFS.readFileSync(NodePath.join(root, "a.test.ts"), "utf8"), text);
});

NodeTest.test("check-refs finds path references and a package left with no test", (t) => {
  const root = repo(t, {
    "pnpm-workspace.yaml": "packages:\n  - packages/*\n  - scripts\n",
    "packages/a/package.json": `{"scripts":{"test":"vp test run src/only.test.ts"}}`,
    "packages/a/src/only.test.ts": "",
    "packages/b/package.json": "{}",
    "packages/b/src/one.test.ts": "",
    "packages/b/src/two.test.ts": "",
    "scripts/package.json": "{}",
    ".github/workflows/checks.yml": "run: vp test run packages/b/src/one.test.ts\n",
    "docs/testing.md": "see two.test.ts\n",
  });
  const result = check(root, ["packages/a/src/only.test.ts", "packages/b/src/one.test.ts"]);
  NodeAssert.deepEqual(result.emptied, ["packages/a"]);
  NodeAssert.equal(result.hits.length, 2);
  NodeAssert.match(result.hits[0], /only\.test\.ts <- packages\/a\/package\.json:1/);
  NodeAssert.match(result.hits[1], /one\.test\.ts <- \.github\/workflows\/checks\.yml:1/);
  NodeAssert.deepEqual(result.possible, []);
});
