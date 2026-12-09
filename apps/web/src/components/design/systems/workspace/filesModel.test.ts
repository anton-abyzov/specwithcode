import { describe, expect, it } from "vite-plus/test";

import { buildTree, folderCaption, isHiddenPath, type BrowserFile } from "./filesModel";

const stored = (path: string, bytes = 100): BrowserFile => ({
  path,
  origin: "stored",
  bytes,
  mimeType: "application/octet-stream",
});

const FILES: BrowserFile[] = [
  stored("README.md", 2_400),
  stored("docs/voice.md"),
  stored("docs/.draft.md"),
  stored("fonts/Inter.woff2", 98_000),
  stored("assets/Logos/mark.svg", 3_100),
  stored("assets/Logos/wordmark.png", 91_000),
  stored("assets/Logos/print/mark.pdf"),
  stored("assets/hero.jpg", 1_400_000),
  stored(".secret/notes.txt"),
  { path: "src/styles/tokens.css", origin: "source", bytes: 4_000, mimeType: "text/css" },
  { path: "tokens.css", origin: "generated", bytes: 900, mimeType: "text/css", text: "" },
  { path: "tokens.json", origin: "generated", bytes: 1_900, mimeType: "application/json" },
];

describe("tree", () => {
  it("hides dot paths", () => {
    expect(isHiddenPath(".env")).toBe(true);
    expect(isHiddenPath("docs/.draft.md")).toBe(true);
    expect(isHiddenPath(".secret/notes.txt")).toBe(true);
    expect(isHiddenPath("docs/voice.md")).toBe(false);
  });

  it("nests folders with counts of every file inside, folders before files", () => {
    const root = buildTree(FILES);
    expect(root.children.map((node) => node.name)).toEqual([
      "assets",
      "docs",
      "fonts",
      "README.md",
      "tokens.css",
      "tokens.json",
    ]);
    const assets = root.children[0]!;
    expect(assets.kind).toBe("folder");
    if (assets.kind !== "folder") return;
    expect(folderCaption(assets)).toBe("Folder · 4 files");
    const logos = assets.children[0]!;
    expect(logos.kind === "folder" && folderCaption(logos)).toBe("Folder · 3 files");
    const docs = root.children[1]!;
    expect(docs.kind === "folder" && folderCaption(docs)).toBe("Folder · 1 file");
  });
});
