// @effect-diagnostics nodeBuiltinImport:off -- This guard reads the repository's tracked files from disk with git ls-files.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { findStaleSettingsPaths } from "./settingsMenuLint.ts";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Shipped text that sends a person to a place in the app's Settings. */
const SCANNED = /\.(ts|tsx|js|mjs|cjs|md|mdx|astro|json|yml|yaml|html)$/;
/**
 * Left out: the mobile apps, whose Settings screens differ; release history;
 * vendored sources; dated research and reports; this lint's own examples.
 */
const SKIPPED =
  /^(CHANGELOG\.md|\.repos\/|apps\/(ios|android|mobile)\/|docs\/(reports|research|benchmarks)\/|packages\/shared\/src\/settingsMenu)/;

describe("Settings menu paths in shipped text", () => {
  it("name only places that are in the current Settings menu", () => {
    const files = execFileSync("git", ["-C", REPO_ROOT, "ls-files"], {
      encoding: "utf8",
      maxBuffer: 1 << 28,
    })
      .split("\n")
      .filter((file) => SCANNED.test(file) && !SKIPPED.test(file));
    const problems: string[] = [];
    for (const file of files) {
      let text: string;
      try {
        text = readFileSync(`${REPO_ROOT}${file}`, "utf8");
      } catch {
        continue;
      }
      if (!text.includes("Settings")) continue;
      text.split("\n").forEach((line, index) => {
        for (const issue of findStaleSettingsPaths(line)) {
          problems.push(`${file}:${index + 1}: ${issue.text} — ${issue.reason}`);
        }
      });
    }
    expect(problems).toEqual([]);
  });
});
