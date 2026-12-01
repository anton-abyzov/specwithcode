// @effect-diagnostics-next-line nodeBuiltinImport:off -- a test that reads source files.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- a test that reads source files.
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

/** 1490 AC-10: the screen-share host imports nothing from computer use. */
const HERE = import.meta.dirname;
const files = [
  ...NodeFS.readdirSync(HERE, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/u.test(file) && !file.includes(".test."))
    .map((file) => NodePath.join(HERE, file)),
  NodePath.join(HERE, "..", "ipc", "methods", "screenShare.ts"),
];

/** A static `from`, a dynamic `import(` or a `require(` of anything under a computerUse folder. */
const COMPUTER_USE_IMPORT =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)["'][^"']*computerUse(?:\/|["'])/u;

describe("the screen-share host (1490 AC-10)", () => {
  it("imports nothing from computerUse", () => {
    expect(files.length).toBeGreaterThan(10);
    const importing = files.filter((file) =>
      COMPUTER_USE_IMPORT.test(NodeFS.readFileSync(file, "utf8")),
    );
    expect(importing.map((file) => NodePath.relative(HERE, file))).toEqual([]);
  });

  it("would catch every form of such an import", () => {
    for (const line of [
      'import { currentPermissions } from "../computerUse/MacComputerUse.ts";',
      'export { x } from "../../computerUse/x.ts";',
      'const m = await import("../computerUse/MacComputerUse.ts");',
      'const m = require("../computerUse");',
      'import "../computerUse/side.ts";',
    ])
      expect(COMPUTER_USE_IMPORT.test(line)).toBe(true);
    expect(
      COMPUTER_USE_IMPORT.test('import { x } from "../permissions/currentPermissions.ts";'),
    ).toBe(false);
  });
});
