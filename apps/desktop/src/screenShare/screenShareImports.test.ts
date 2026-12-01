// @effect-diagnostics-next-line nodeBuiltinImport:off -- a test that reads source files.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- a test that reads source files.
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

/** 1490 AC-10: the screen-share host imports nothing from computer use. */
const HERE = import.meta.dirname;
const files = [
  ...NodeFS.readdirSync(HERE)
    .filter((file) => /\.tsx?$/u.test(file) && !file.includes(".test."))
    .map((file) => NodePath.join(HERE, file)),
  NodePath.join(HERE, "..", "ipc", "methods", "screenShare.ts"),
];

describe("the screen-share host (1490 AC-10)", () => {
  it("imports nothing from computerUse", () => {
    expect(files.length).toBeGreaterThan(10);
    const importing = files.filter((file) =>
      /from\s+["'][^"']*computerUse\//u.test(NodeFS.readFileSync(file, "utf8")),
    );
    expect(importing.map((file) => NodePath.relative(HERE, file))).toEqual([]);
  });
});
