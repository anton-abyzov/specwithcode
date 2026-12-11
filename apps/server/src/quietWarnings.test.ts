// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import { describe, expect, it } from "@effect/vitest";

describe("quietSqliteExperimentalWarning", () => {
  // The photo from a MacBook Air: bare `specwithcode` printed the notice before anything else.
  it("keeps the notice off stderr when node:sqlite loads, and lets other warnings through", () => {
    // A file URL, not a path: Windows ESM rejects a drive-letter path ("d:") as a URL scheme.
    const module = new URL("./quietWarnings.ts", import.meta.url).href;
    const script = [
      `const { quietSqliteExperimentalWarning } = await import(${JSON.stringify(module)});`,
      "quietSqliteExperimentalWarning();",
      'await import("node:sqlite");',
      'process.emitWarning("still visible", "UnrelatedWarning");',
    ].join("\n");
    const result = NodeChildProcess.spawnSync(
      process.execPath,
      ["--experimental-strip-types", "--input-type=module", "--eval", script],
      { encoding: "utf8" },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).not.toContain("SQLite is an experimental feature");
    expect(result.stderr).toContain("UnrelatedWarning: still visible");
  });
});
