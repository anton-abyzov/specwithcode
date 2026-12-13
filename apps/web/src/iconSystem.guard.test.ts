// @effect-diagnostics-next-line nodeBuiltinImport:off -- a test that reads source files.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- a test that reads source files.
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

/**
 * Persi is drawn with PersiGlyph, never the bell, and Skills use the graduation
 * cap, which no other surface borrows (1770). Reads every non-test source file.
 */
const webSrc = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));

const SKILLS_FILES = [
  "components/ChatMarkdown.tsx",
  "components/chat/ComposerSkillsPopover.tsx",
  "components/settings/ProjectSettingsPanel.tsx",
  "components/settings/SettingsSidebarNav.tsx",
];

function sourceFiles(directory: string): string[] {
  return NodeFS.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = NodePath.join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function lucideImports(source: string): string[] {
  return [...source.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["']lucide-react["']/g)]
    .flatMap((match) => match[1]!.split(","))
    .map((name) => name.trim().split(/\s+as\s+/)[0]!)
    .filter(Boolean);
}

describe("icon system", () => {
  const imports = sourceFiles(webSrc).map((path) => ({
    file: NodePath.relative(webSrc, path).split(NodePath.sep).join("/"),
    names: lucideImports(NodeFS.readFileSync(path, "utf8")),
  }));

  it("draws Persi with its mark, not the bell or the wand", () => {
    const offenders = imports
      .filter(({ names }) =>
        names.some((n) => n === "ConciergeBellIcon" || n === "WandSparklesIcon"),
      )
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });

  it("keeps the graduation cap for Skills", () => {
    const users = imports
      .filter(({ names }) => names.includes("GraduationCapIcon"))
      .map(({ file }) => file)
      .toSorted();
    expect(users).toEqual(SKILLS_FILES);
  });
});
