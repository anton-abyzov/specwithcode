import { describe, expect, it } from "vite-plus/test";

import {
  type KnowledgeCandidate,
  knowledgeReadWeight,
  knowledgeRecencyWeight,
  rankKnowledgeCandidates,
} from "./knowledgeRanking.ts";

const NOW = Date.parse("2026-12-06T00:00:00.000Z");
const candidate = (
  documentId: string,
  overrides: Partial<KnowledgeCandidate> = {},
): KnowledgeCandidate => ({
  chunkId: 1,
  documentId,
  heading: "",
  start: 0,
  end: 10,
  score: -2,
  modifiedAt: "2026-12-06T00:00:00.000Z",
  memoryKind: "",
  memoryName: "",
  ...overrides,
});
const order = (candidates: KnowledgeCandidate[], reads = new Map<string, number>()) =>
  rankKnowledgeCandidates(candidates, { now: NOW, reads, perDocument: 2, limit: 10 }).map(
    (picked) => picked.documentId,
  );

describe("knowledge ranking", () => {
  it("puts the more recently changed of two equal matches first", () => {
    expect(
      order([
        candidate("old", { chunkId: 1, modifiedAt: "2026-06-01T00:00:00.000Z" }),
        candidate("new", { chunkId: 2, modifiedAt: "2026-12-05T00:00:00.000Z" }),
      ]),
    ).toEqual(["new", "old"]);
  });

  it("puts the memory file read more often here first", () => {
    const pair = [
      candidate("memory:a.md", { chunkId: 1, memoryKind: "reference", memoryName: "a.md" }),
      candidate("memory:b.md", { chunkId: 2, memoryKind: "reference", memoryName: "b.md" }),
    ];
    expect(order(pair)).toEqual(["memory:a.md", "memory:b.md"]);
    expect(order(pair, new Map([["b.md", 12]]))).toEqual(["memory:b.md", "memory:a.md"]);
  });

  it("puts a standing preference above a decision above a reference", () => {
    expect(
      order([
        candidate("reference", { chunkId: 1, memoryKind: "reference", memoryName: "r.md" }),
        candidate("decision", { chunkId: 2, memoryKind: "decision", memoryName: "d.md" }),
        candidate("feedback", { chunkId: 3, memoryKind: "feedback", memoryName: "f.md" }),
      ]),
    ).toEqual(["feedback", "decision", "reference"]);
  });

  it("never lets age or reads outweigh a much better match", () => {
    // Recency moves a score by at most about a third, so a match twice as good stays first.
    expect(
      order([
        candidate("weak-new", { chunkId: 1, score: -1 }),
        candidate("strong-old", { chunkId: 2, score: -2, modifiedAt: "2020-01-01T00:00:00Z" }),
      ]),
    ).toEqual(["strong-old", "weak-new"]);
    expect(knowledgeRecencyWeight("2020-01-01T00:00:00Z", NOW)).toBeCloseTo(0.65, 2);
    expect(knowledgeRecencyWeight("2026-12-06T00:00:00Z", NOW)).toBe(1);
    expect(knowledgeRecencyWeight("not a date", NOW)).toBe(0.65);
    expect(knowledgeRecencyWeight("2027-01-01T00:00:00Z", NOW)).toBe(1);
    expect(knowledgeReadWeight(0)).toBe(1);
    expect(knowledgeReadWeight(50)).toBeLessThan(1.6);
  });

  it("takes at most two passages of one document and stops at the limit", () => {
    const many = [1, 2, 3, 4].map((chunkId) => candidate("long", { chunkId, score: -5 }));
    const picked = rankKnowledgeCandidates([...many, candidate("short", { chunkId: 9 })], {
      now: NOW,
      reads: new Map(),
      perDocument: 2,
      limit: 3,
    });
    expect(picked.map((entry) => [entry.documentId, entry.chunkId])).toEqual([
      ["long", 1],
      ["long", 2],
      ["short", 9],
    ]);
  });
});
