import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { type KnowledgeDocument, openKnowledgeIndex } from "./knowledgeIndex.ts";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function open() {
  const folder = mkdtempSync(join(tmpdir(), "knowledge-index-"));
  folders.push(folder);
  return openKnowledgeIndex(join(folder, "index.sqlite"), "project");
}

const memory = (
  name: string,
  body: string,
  status = "active",
  expiresAt = "",
): KnowledgeDocument => ({
  id: `memory:${name}`,
  kind: "memory",
  label: "Memory",
  location: name,
  title: name,
  revision: "1",
  sha256: name,
  characters: body.length,
  modifiedAt: "2026-12-01T00:00:00.000Z",
  content: body,
  memory: { status, memoryKind: "decision", expiresAt, supersedes: "", supersededBy: "" },
});

const write = (index: ReturnType<typeof open>, document: KnowledgeDocument) =>
  index.write([
    { type: "document", document },
    {
      type: "chunks",
      document,
      chunks: [{ heading: "", start: 0, end: document.content.length }],
      ordinal: 0,
    },
  ]);

describe("knowledge index and hidden memory", () => {
  it("drops replaced notes before the candidate limit, so they cannot crowd out a current one", () => {
    const index = open();
    // The replaced notes match better (the word repeats) and would fill a limit of 3.
    for (let at = 0; at < 5; at++)
      write(index, memory(`old_${at}.md`, "pelican pelican pelican pelican", "superseded"));
    write(index, memory("expired.md", "pelican pelican pelican", "active", "2026-01-01"));
    write(index, memory("current.md", "the pelican rule that holds, among many other words"));
    const options = { candidates: 3, today: "2026-12-06" };
    expect(
      index
        .search("pelican", "%", { ...options, includeHidden: false })
        .map((hit) => hit.documentId),
    ).toEqual(["memory:current.md"]);
    expect(index.search("pelican", "%", { ...options, includeHidden: true })).toHaveLength(3);
    index.close();
  });

  it("counts only notes that still hold toward the inline size", () => {
    const index = open();
    write(index, memory("old.md", "x".repeat(900), "superseded"));
    write(index, memory("expired.md", "x".repeat(700), "active", "2026-01-01"));
    expect(index.curatedCharacters("2026-12-06")).toBe(0);
    write(index, memory("current.md", "x".repeat(40)));
    expect(index.curatedCharacters("2026-12-06")).toBe(40);
    expect(index.curatedCharacters("2025-12-06")).toBe(740);
    index.close();
  });
});
