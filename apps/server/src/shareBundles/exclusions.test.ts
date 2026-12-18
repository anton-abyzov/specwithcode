import { describe, expect, it } from "@effect/vitest";

import { foldPath, isSecretName, nameExclusion, overrideOf } from "./exclusions.ts";

describe("share bundle exclusions (1930 AC-02)", () => {
  it("matches upper-case and decomposed spellings once the name is folded", () => {
    expect(nameExclusion(foldPath(".GIT"), "folder")).toBe("version-control");
    expect(nameExclusion(foldPath(".Claude"), "folder")).toBe("tool-settings");
    expect(nameExclusion(foldPath("Node_Modules"), "folder")).toBe("rebuildable");
    // The shared list spells these two with capitals.
    expect(nameExclusion(foldPath("DerivedData"), "folder")).toBe("rebuildable");
    expect(nameExclusion(foldPath("Pods"), "folder")).toBe("rebuildable");
    // "é" typed as "e" plus a combining accent folds to the composed name.
    expect(foldPath("Café")).toBe("café");
    expect(isSecretName(foldPath(".Env"), "file")).toBe(true);
    expect(isSecretName(foldPath("config/.ENV.Local"), "file")).toBe(true);
  });

  it.each([
    [".git", "folder", "version-control"],
    [".git", "file", "version-control"],
    [".hg", "folder", "version-control"],
    [".specweave", "folder", "tool-settings"],
    [".vscode", "folder", "tool-settings"],
    ["specweave-studio.json", "file", "tool-settings"],
    ["opencode.jsonc", "file", "tool-settings"],
    ["build", "folder", "rebuildable"],
    ["dist", "folder", "rebuildable"],
    [".cache", "folder", "rebuildable"],
    [".ds_store", "file", "system-file"],
    ["thumbs.db", "file", "system-file"],
    [".notes.md.swp", "file", "system-file"],
    ["notes.md~", "file", "system-file"],
    ["test-evidence", "folder", "working-notes"],
    ["scratch", "folder", "working-notes"],
    ["source-notes-2026", "folder", "working-notes"],
    ["quiz-responses.sheet.json", "file", "form-responses"],
  ] as const)("leaves out %s (%s) as %s", (name, kind, reason) => {
    expect(nameExclusion(name, kind)).toBe(reason);
  });

  it("keeps ordinary names, and a file that only shares a folder rule's name", () => {
    for (const [name, kind] of [
      ["index.html", "file"],
      ["build", "file"],
      ["evidence.md", "file"],
      ["lessons", "folder"],
      ["quiz.form.json", "file"],
      ["quiz.sheet.json", "file"],
    ] as const) {
      expect(nameExclusion(name, kind), name).toBeNull();
    }
  });

  it("lets a rebuildable folder travel only when the owner picked that folder itself", () => {
    expect(nameExclusion("dist", "folder", true)).toBeNull();
    expect(nameExclusion(".git", "folder", true)).toBe("version-control");
  });

  it("reads credential names as secrets whatever Git says, including environment templates", () => {
    for (const path of [
      ".env",
      ".env.example",
      "app/.env.production",
      "keys/server.pem",
      "id_ed25519",
      ".npmrc",
      ".mcp.json",
      ".claude/settings.local.json",
      "config/database.yml",
      "terraform.tfstate",
    ]) {
      expect(isSecretName(path, "file"), path).toBe(true);
    }
    for (const path of ["environment.md", "keynote.html", "mcp.md"]) {
      expect(isSecretName(path, "file"), path).toBe(false);
    }
    expect(isSecretName(".ssh", "folder")).toBe(true);
    expect(isSecretName("lessons", "folder")).toBe(false);
  });

  it("never offers a way back for a secret name or a link, and asks for the name on a token", () => {
    expect(overrideOf("secret-name")).toBe("never");
    expect(overrideOf("link")).toBe("never");
    expect(overrideOf("protected")).toBe("never");
    expect(overrideOf("token")).toBe("type-name");
    expect(overrideOf("hard-link")).toBe("never");
    expect(overrideOf("rebuildable")).toBe("add-back");
  });
});
