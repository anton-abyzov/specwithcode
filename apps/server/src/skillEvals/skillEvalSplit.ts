// @effect-diagnostics nodeBuiltinImport:off
/**
 * Dev/holdout split for skill evals (AC-07). Pure functions; randomness is
 * injected as a `() => number` in [0, 1), for example `seededRandom(seed)`.
 *
 * - The split is by group: a seed and its variants share `case.group` (else
 *   the case id is its own group) and always land on the same side.
 * - Groups are stratified by the first tag of the group's first case (by id),
 *   else by its source.
 * - About 40% of groups go to holdout. Below 15 cases there is no split.
 * - `assignNewSkillEvalGroups` sides groups added after a freeze without
 *   moving any case that has a side.
 * - `digestCaseSet` freezes the split: it hashes the normalised prompts,
 *   expected answers, grader settings, groups, tags and split sides.
 */
import * as NodeCrypto from "node:crypto";

import type { SkillEvalCase, SkillEvalSplit } from "@specweave-studio/contracts";

export const SKILL_EVAL_MIN_CASES_FOR_SPLIT = 15;
export const SKILL_EVAL_HOLDOUT_SHARE = 0.4;
export const SKILL_EVAL_NEAR_DUPLICATE_JACCARD = 0.6;
/** Word shingle length for the near-duplicate check. */
export const SKILL_EVAL_SHINGLE_SIZE = 3;

type SplitCase = Pick<SkillEvalCase, "id" | "group" | "tags" | "source" | "split">;

/** Mulberry32: a small, fast, seeded PRNG. Returns numbers in [0, 1). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * Normalisation for duplicate detection: Unicode NFKC, lower case, every run
 * of characters that are not letters or digits becomes one space, trimmed.
 */
export function normaliseCaseText(text: string): string {
  return text
    .normalize("NFKC")
    .toLocaleLowerCase("und")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Normalisation for the digest: NFC, whitespace collapsed, trimmed; case kept. */
const normaliseForDigest = (text: string): string =>
  text.normalize("NFC").replace(/\s+/gu, " ").trim();

export function skillEvalGroupKey(evalCase: Pick<SkillEvalCase, "id" | "group">): string {
  const group = evalCase.group?.trim();
  return group && group.length > 0 ? group : evalCase.id;
}

export function skillEvalStratum(evalCase: Pick<SkillEvalCase, "tags" | "source">): string {
  const tag = evalCase.tags[0]?.trim();
  return tag && tag.length > 0 ? `tag:${tag}` : `source:${evalCase.source}`;
}

const byId = <T extends { readonly id: string }>(a: T, b: T): number =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** Groups in a stable order (by key), each with its cases sorted by id. */
export function groupCases<T extends Pick<SkillEvalCase, "id" | "group">>(
  cases: ReadonlyArray<T>,
): ReadonlyArray<{ readonly key: string; readonly cases: ReadonlyArray<T> }> {
  const groups = new Map<string, T[]>();
  for (const evalCase of cases) {
    const key = skillEvalGroupKey(evalCase);
    const list = groups.get(key);
    if (list) list.push(evalCase);
    else groups.set(key, [evalCase]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, list]) => ({ key, cases: [...list].sort(byId) }));
}

const shuffle = <T>(items: ReadonlyArray<T>, random: () => number): T[] => {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const pick = Math.floor(random() * (index + 1));
    [copy[index], copy[pick]] = [copy[pick] as T, copy[index] as T];
  }
  return copy;
};

/**
 * Picks `target` groups for the holdout, stratified: each stratum (by the
 * group's first case) gets its share by largest remainder, ties broken at
 * random, then its groups are picked at random.
 */
function pickHoldoutGroups<T extends SplitCase>(
  groups: ReadonlyArray<{ readonly key: string; readonly cases: ReadonlyArray<T> }>,
  target: number,
  random: () => number,
): Set<string> {
  const strata = new Map<string, string[]>();
  for (const group of groups) {
    const stratum = skillEvalStratum(group.cases[0] as T);
    const list = strata.get(stratum);
    if (list) list.push(group.key);
    else strata.set(stratum, [group.key]);
  }
  const strataKeys = [...strata.keys()].sort();
  const quotas = strataKeys.map((key) => {
    const exact = ((strata.get(key)?.length ?? 0) * target) / groups.length;
    return { key, base: Math.floor(exact), remainder: exact - Math.floor(exact) };
  });
  let left = target - quotas.reduce((sum, q) => sum + q.base, 0);
  // Ties in the remainder are broken at random so no stratum is favoured by name.
  const order = shuffle(quotas, random).sort((a, b) => b.remainder - a.remainder);
  const allocation = new Map(quotas.map((q) => [q.key, q.base]));
  for (const quota of order) {
    if (left <= 0) break;
    allocation.set(quota.key, (allocation.get(quota.key) ?? 0) + 1);
    left -= 1;
  }
  const holdout = new Set<string>();
  for (const key of strataKeys) {
    const picked = shuffle(strata.get(key) ?? [], random).slice(0, allocation.get(key) ?? 0);
    for (const groupKey of picked) holdout.add(groupKey);
  }
  return holdout;
}

export type SkillEvalSplitResult<T> =
  | {
      readonly status: "split";
      readonly cases: ReadonlyArray<T>;
      readonly holdoutGroups: number;
      readonly devGroups: number;
    }
  | { readonly status: "too-few-cases"; readonly cases: ReadonlyArray<T> };

/**
 * Draws a grouped, stratified, random split. The holdout gets
 * `round(0.4 × groups)` groups, shared out across strata by largest
 * remainder; at least one group stays in dev. Below 15 cases every case keeps
 * `split: null`.
 */
export function drawSkillEvalSplit<T extends SplitCase>(
  cases: ReadonlyArray<T>,
  random: () => number,
): SkillEvalSplitResult<T> {
  if (cases.length < SKILL_EVAL_MIN_CASES_FOR_SPLIT) {
    return { status: "too-few-cases", cases: cases.map((c) => ({ ...c, split: null })) };
  }
  const groups = groupCases(cases);
  const target = Math.min(
    groups.length - 1,
    Math.max(1, Math.round(groups.length * SKILL_EVAL_HOLDOUT_SHARE)),
  );
  const holdout = pickHoldoutGroups(groups, target, random);
  const side = (evalCase: T): SkillEvalSplit =>
    holdout.has(skillEvalGroupKey(evalCase)) ? "holdout" : "dev";
  return {
    status: "split",
    cases: cases.map((c) => ({ ...c, split: side(c) })),
    holdoutGroups: holdout.size,
    devGroups: groups.length - holdout.size,
  };
}

/**
 * Gives a side to cases added after a split was frozen. No case that already
 * has a side moves.
 *
 * - A new case in a group that already has a side joins that side (the side
 *   of the group's first sided case by id).
 * - A group with no sided case is new. The new groups together get
 *   `round(0.4 × all groups)` minus the holdout groups already there, kept
 *   between 0 and the number of new groups, so the holdout share stays near
 *   40%. That count is shared out across the new groups' strata as in
 *   `drawSkillEvalSplit`. At least one group stays in dev.
 *
 * Returns the cases unchanged when none has a side yet (draw the split
 * instead) or every case has one.
 */
export function assignNewSkillEvalGroups<T extends SplitCase>(
  cases: ReadonlyArray<T>,
  random: () => number,
): { readonly cases: ReadonlyArray<T>; readonly assignedGroups: number } {
  const unchanged = { cases, assignedGroups: 0 };
  if (cases.every((c) => c.split === null) || cases.every((c) => c.split !== null)) {
    return unchanged;
  }
  const groups = groupCases(cases);
  const sideOf = new Map<string, SkillEvalSplit>();
  const fresh: Array<(typeof groups)[number]> = [];
  for (const group of groups) {
    const sided = group.cases.find((c) => c.split !== null);
    if (sided?.split) sideOf.set(group.key, sided.split);
    else fresh.push(group);
  }
  const holdoutNow = [...sideOf.values()].filter((side) => side === "holdout").length;
  const devNow = sideOf.size - holdoutNow;
  const wanted = Math.round(groups.length * SKILL_EVAL_HOLDOUT_SHARE) - holdoutNow;
  const target = Math.max(0, Math.min(wanted, fresh.length - (devNow === 0 ? 1 : 0)));
  const holdout = fresh.length > 0 ? pickHoldoutGroups(fresh, target, random) : new Set<string>();
  for (const group of fresh) sideOf.set(group.key, holdout.has(group.key) ? "holdout" : "dev");
  return {
    cases: cases.map((c) =>
      c.split !== null ? c : { ...c, split: sideOf.get(skillEvalGroupKey(c)) ?? "dev" },
    ),
    assignedGroups: fresh.length,
  };
}

// ---------------------------------------------------------------------------
// Digest
// ---------------------------------------------------------------------------

type DigestCase = Pick<
  SkillEvalCase,
  "id" | "prompt" | "expected" | "grader" | "checks" | "split" | "group" | "tags" | "veto"
>;

/**
 * Stable digest of a case set. It covers what decides a score and the split:
 * id, normalised prompt and expected answer, grader, field checks (sorted by
 * path), veto, group key, tags and split side. It leaves out run data, the
 * label, the source, the drafting model and the verified flag, so approving a
 * case does not reopen the holdout. Case order does not matter.
 */
export function digestCaseSet(cases: ReadonlyArray<DigestCase>): string {
  const canonical = [...cases]
    .sort(byId)
    .map((c) => [
      c.id,
      normaliseForDigest(c.prompt),
      normaliseForDigest(c.expected),
      c.grader,
      [...c.checks]
        .map((check) => [check.path, check.equals] as const)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      c.veto === true,
      skillEvalGroupKey(c),
      [...c.tags],
      c.split,
    ]);
  const hash = NodeCrypto.createHash("sha256")
    .update(JSON.stringify(["v1", canonical]))
    .digest("hex");
  return `v1-${hash}`;
}

// ---------------------------------------------------------------------------
// Leak checks
// ---------------------------------------------------------------------------

/** Word shingles of `size` tokens; a text shorter than `size` is one shingle. */
export function tokenShingles(text: string, size = SKILL_EVAL_SHINGLE_SIZE): ReadonlySet<string> {
  const tokens = normaliseCaseText(text)
    .split(" ")
    .filter((token) => token.length > 0);
  const shingles = new Set<string>();
  if (tokens.length === 0) return shingles;
  if (tokens.length < size) {
    shingles.add(tokens.join(" "));
    return shingles;
  }
  for (let index = 0; index + size <= tokens.length; index += 1) {
    shingles.add(tokens.slice(index, index + size).join(" "));
  }
  return shingles;
}

export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared += 1;
  return shared / (a.size + b.size - shared);
}

export interface SkillEvalNearDuplicate {
  readonly devCaseId: string;
  readonly holdoutCaseId: string;
  readonly identical: boolean;
  /** Token-shingle Jaccard of the two prompts, 0 to 1. */
  readonly similarity: number;
}

/**
 * Dev/holdout prompt pairs that are identical after `normaliseCaseText` or
 * have a token-shingle Jaccard of 0.6 or more. Sorted by similarity, highest
 * first.
 */
export function findNearDuplicates(
  cases: ReadonlyArray<Pick<SkillEvalCase, "id" | "prompt" | "split">>,
  threshold = SKILL_EVAL_NEAR_DUPLICATE_JACCARD,
): ReadonlyArray<SkillEvalNearDuplicate> {
  const prepare = (c: Pick<SkillEvalCase, "id" | "prompt">) => ({
    id: c.id,
    normalised: normaliseCaseText(c.prompt),
    shingles: tokenShingles(c.prompt),
  });
  const dev = cases.filter((c) => c.split === "dev").map(prepare);
  const holdout = cases.filter((c) => c.split === "holdout").map(prepare);
  const pairs: SkillEvalNearDuplicate[] = [];
  for (const a of dev) {
    for (const b of holdout) {
      const identical = a.normalised === b.normalised;
      const similarity = identical ? 1 : jaccard(a.shingles, b.shingles);
      if (identical || similarity >= threshold) {
        pairs.push({ devCaseId: a.id, holdoutCaseId: b.id, identical, similarity });
      }
    }
  }
  return pairs.sort((x, y) => y.similarity - x.similarity);
}

export interface SkillEvalBrokenGroup {
  readonly group: string;
  readonly devCaseIds: ReadonlyArray<string>;
  readonly holdoutCaseIds: ReadonlyArray<string>;
}

/** Groups whose cases sit on different sides, for example a seed in dev and its variant in holdout. */
export function findBrokenGroups(
  cases: ReadonlyArray<Pick<SkillEvalCase, "id" | "group" | "split">>,
): ReadonlyArray<SkillEvalBrokenGroup> {
  const broken: SkillEvalBrokenGroup[] = [];
  for (const group of groupCases(cases)) {
    const devCaseIds = group.cases.filter((c) => c.split === "dev").map((c) => c.id);
    const holdoutCaseIds = group.cases.filter((c) => c.split === "holdout").map((c) => c.id);
    if (devCaseIds.length > 0 && holdoutCaseIds.length > 0) {
      broken.push({ group: group.key, devCaseIds, holdoutCaseIds });
    }
  }
  return broken;
}

export type SkillEvalSplitCheck =
  | { readonly ok: true; readonly hasSplit: boolean }
  | {
      readonly ok: false;
      readonly reason: "split_not_frozen" | "near_duplicate_split";
      readonly detail: string;
      readonly nearDuplicates: ReadonlyArray<SkillEvalNearDuplicate>;
      readonly brokenGroups: ReadonlyArray<SkillEvalBrokenGroup>;
    };

/**
 * Checks a stored split before a run. Below 15 cases there is no split and
 * the check passes with `hasSplit: false`. From 15 cases every case needs a
 * side, no group may straddle the split and no dev/holdout pair may be a near
 * duplicate.
 */
export function checkSkillEvalSplit(
  cases: ReadonlyArray<Pick<SkillEvalCase, "id" | "group" | "split" | "prompt">>,
): SkillEvalSplitCheck {
  if (cases.length < SKILL_EVAL_MIN_CASES_FOR_SPLIT) return { ok: true, hasSplit: false };
  const unsplit = cases.filter((c) => c.split === null);
  if (unsplit.length > 0) {
    return {
      ok: false,
      reason: "split_not_frozen",
      detail: `${unsplit.length} cases have no split. Draw the split before running.`,
      nearDuplicates: [],
      brokenGroups: [],
    };
  }
  const brokenGroups = findBrokenGroups(cases);
  const nearDuplicates = findNearDuplicates(cases);
  if (brokenGroups.length > 0 || nearDuplicates.length > 0) {
    const parts: string[] = [];
    if (brokenGroups.length > 0) {
      parts.push(`${brokenGroups.length} groups sit on both sides of the split.`);
    }
    if (nearDuplicates.length > 0) {
      const first = nearDuplicates[0] as SkillEvalNearDuplicate;
      parts.push(
        `${nearDuplicates.length} dev and holdout pairs are near duplicates, for example ${first.devCaseId} and ${first.holdoutCaseId}.`,
      );
    }
    return {
      ok: false,
      reason: "near_duplicate_split",
      detail: parts.join(" "),
      nearDuplicates,
      brokenGroups,
    };
  }
  return { ok: true, hasSplit: true };
}
