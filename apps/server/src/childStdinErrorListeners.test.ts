// @effect-diagnostics nodeBuiltinImport:off - reads the server source tree.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

/**
 * A write to a child's stdin after the child stopped reading emits EPIPE on
 * the stream. With no `error` listener Node rethrows it and the server exits,
 * ending every running turn (ten such exits on M5 between December 6 and 9,
 * 2026). Every server file that writes to a child's stdin must listen.
 */
const SOURCE_ROOT = NodePath.dirname(new URL(import.meta.url).pathname);
const WRITES = /\bstdin\??\.(?:write|end)\(/u;
const LISTENS = /\bstdin\??\.on\(\s*["']error["']/u;

function sourceFiles(dir: string): string[] {
  return NodeFS.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sourceFiles(path);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") ? [path] : [];
  });
}

describe("child stdin writers", () => {
  it("listen for stream errors so an early child exit cannot crash the server", () => {
    const missing = sourceFiles(SOURCE_ROOT)
      .filter((file) => {
        const text = NodeFS.readFileSync(file, "utf8");
        return WRITES.test(text) && !LISTENS.test(text);
      })
      .map((file) => NodePath.relative(SOURCE_ROOT, file));
    expect(missing).toEqual([]);
  });
});
