/**
 * Orders knowledge search candidates. FTS5's bm25 says how well a passage
 * matches the words; three smaller factors then decide between passages that
 * match about as well:
 *
 *   score = bm25 × kind × (0.65 + 0.35 · e^(−days / 30)) × (1 + 0.15 · ln(1 + reads))
 *
 * A standing preference outranks a reference note, a note changed this week
 * outranks one untouched for months (though never by more than about a
 * third, so evergreen notes stay findable), and a memory file agents on this
 * machine keep reading outranks one nobody opens. bm25 is negative, better
 * matches being more negative, so the factors multiply it and the lowest
 * score comes first.
 */
import type { ProjectMemoryKind } from "@specweave-studio/shared/projectMemoryMeta";

export type KnowledgeCandidate = {
  readonly chunkId: number;
  readonly documentId: string;
  readonly heading: string;
  readonly start: number;
  readonly end: number;
  /** bm25, already halved for archived increments. */
  readonly score: number;
  readonly modifiedAt: string;
  /** A memory file's kind; empty for Library documents. */
  readonly memoryKind: string;
  /** A memory file's name; empty for Library documents. */
  readonly memoryName: string;
};

const KIND_WEIGHT: Readonly<Record<ProjectMemoryKind, number>> = {
  feedback: 1.25,
  user: 1.25,
  decision: 1.15,
  project: 1.1,
  reference: 1,
  other: 1,
};
/** The share of the score that does not depend on age. */
const RECENCY_FLOOR = 0.65;
const RECENCY_DAYS = 30;
const READ_WEIGHT = 0.15;
const DAY_MS = 86_400_000;

export function knowledgeKindWeight(memoryKind: string): number {
  return (KIND_WEIGHT as Readonly<Record<string, number>>)[memoryKind] ?? 1;
}

export function knowledgeRecencyWeight(modifiedAt: string, now: number): number {
  const changed = Date.parse(modifiedAt);
  // An unreadable date counts as old, never as new.
  if (Number.isNaN(changed)) return RECENCY_FLOOR;
  const days = Math.max(0, (now - changed) / DAY_MS);
  return RECENCY_FLOOR + (1 - RECENCY_FLOOR) * Math.exp(-days / RECENCY_DAYS);
}

export function knowledgeReadWeight(reads: number): number {
  return 1 + READ_WEIGHT * Math.log1p(Math.max(0, reads));
}

/**
 * The best passages first, at most `perDocument` from one document so a long
 * document cannot crowd out the rest, then at most `limit` of them.
 */
export function rankKnowledgeCandidates<Candidate extends KnowledgeCandidate>(
  candidates: readonly Candidate[],
  options: {
    readonly now: number;
    /** Reads of each memory file on this machine, by file name. */
    readonly reads: ReadonlyMap<string, number>;
    readonly perDocument: number;
    readonly limit: number;
  },
): Candidate[] {
  const scored = candidates
    .map((candidate) => ({
      ...candidate,
      score:
        candidate.score *
        knowledgeKindWeight(candidate.memoryKind) *
        knowledgeRecencyWeight(candidate.modifiedAt, options.now) *
        (candidate.memoryName === ""
          ? 1
          : knowledgeReadWeight(options.reads.get(candidate.memoryName) ?? 0)),
    }))
    .sort((left, right) => left.score - right.score || left.chunkId - right.chunkId);
  const taken = new Map<string, number>();
  const picked: Candidate[] = [];
  for (const candidate of scored) {
    const count = taken.get(candidate.documentId) ?? 0;
    if (count >= options.perDocument) continue;
    taken.set(candidate.documentId, count + 1);
    picked.push(candidate);
    if (picked.length >= options.limit) break;
  }
  return picked;
}
