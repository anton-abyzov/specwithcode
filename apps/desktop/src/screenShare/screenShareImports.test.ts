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
  it("allows only the local grant switch over IPC and no agent-facing Unlock", () => {
    const read = (path: string) => NodeFS.readFileSync(NodePath.resolve(HERE, path), "utf8");
    const channels = read("../ipc/channels.ts")
      .split("\n")
      .filter((line) => /SCREEN_SHARE_.*UNLOCK.*CHANNEL/.test(line));
    expect(channels).toEqual([
      'export const SCREEN_SHARE_SET_UNLOCK_CHANNEL = "desktop:screen-share-set-unlock";',
    ]);
    const ipc = read("../ipc/methods/screenShare.ts");
    expect(ipc).toMatch(
      /channel: SCREEN_SHARE_SET_UNLOCK_CHANNEL,\s*payload: Schema.Struct\(\{ thumbprint: Schema.String, on: Schema.Boolean \}\)/u,
    );
    expect(ipc).not.toMatch(/\.unlock\s*\(|SCREEN_SHARE_RECORD\.unlock/u);
    const calls = files
      .filter((path) => /\.unlock\s*\(/u.test(read(path)))
      .map((path) => NodePath.basename(path))
      .toSorted();
    expect(calls).toEqual(["screenShareLock.logic.ts", "screenShareSession.logic.ts"]);
    for (const path of [
      "ScreenControlHelper.ts",
      "screenShareLock.logic.ts",
      "screenShareSession.logic.ts",
    ]) {
      expect(read(path)).not.toMatch(
        /(?:\bconsole\.|Effect\.log|\.trackEvent\(|\btelemetry\.|\.logInfo\(|\breportException\()/u,
      );
    }
  });

  it("imports nothing from computerUse", () => {
    expect(files.length).toBeGreaterThan(10);
    const importing = files.filter((file) =>
      COMPUTER_USE_IMPORT.test(NodeFS.readFileSync(file, "utf8")),
    );
    expect(importing.map((file) => NodePath.relative(HERE, file))).toEqual([]);
  });
});
