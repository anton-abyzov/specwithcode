import { describe, expect, it } from "@effect/vitest";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- a test that builds host paths.
import * as NodePath from "node:path";
import type * as Path from "effect/Path";

import { isAppPinnedGrokCopy, officialGrokBinaryPath } from "./grokBinaryPreference.ts";

const posix = NodePath.posix as unknown as Path.Path;

describe("Grok binary preference", () => {
  it("recognizes the app-pinned agent copy that ~/.local/bin/grok linked to on m1", () => {
    expect(
      isAppPinnedGrokCopy(
        "/Users/a/.specwithcode/m1/tools/grok-build/1.0.78/npm/.grok-install/bin/grok",
      ),
    ).toBe(true);
    expect(isAppPinnedGrokCopy("/Users/a/.grok/downloads/grok-1.0.100-macos-aarch64")).toBe(false);
    expect(
      isAppPinnedGrokCopy("C:\\Users\\a\\.specwithcode\\tools\\grok-build\\1.0.78\\grok.exe"),
    ).toBe(true);
  });

  it("finds Grok's own install under GROK_HOME, else ~/.grok", () => {
    expect(officialGrokBinaryPath({}, posix, "/Users/a", "darwin")).toBe("/Users/a/.grok/bin/grok");
    expect(officialGrokBinaryPath({ GROK_HOME: "/opt/grok" }, posix, "/Users/a", "linux")).toBe(
      "/opt/grok/bin/grok",
    );
  });
});
