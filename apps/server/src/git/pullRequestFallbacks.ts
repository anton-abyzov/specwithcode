/**
 * What opening a pull request falls back on (1926): the user's fallback models
 * when the model that writes its text is refused or fails, then a plain title
 * and body from the branch and its commits. A pull request that already exists
 * counts as opened, not as a failure.
 *
 * @module pullRequestFallbacks
 */
import * as Effect from "effect/Effect";
import type { ModelSelection } from "@specweave-studio/contracts";
import { fallbackSelectionKey } from "@specweave-studio/shared/modelTiers";

/** Fallback models tried after the chosen one, at most. */
export const MAX_TEXT_FALLBACKS = 3;

/** The chosen model, then the fallback order without repeats, capped. */
export function textModelChain(
  chosen: ModelSelection,
  fallbacks: ReadonlyArray<ModelSelection> | undefined,
): ReadonlyArray<ModelSelection> {
  const chain: ModelSelection[] = [chosen];
  const seen = new Set([fallbackSelectionKey(chosen)]);
  for (const selection of fallbacks ?? []) {
    if (chain.length > MAX_TEXT_FALLBACKS) break;
    const key = fallbackSelectionKey(selection);
    if (seen.has(key)) continue;
    seen.add(key);
    chain.push(selection);
  }
  return chain;
}

/**
 * `generate` on each model of the chain in turn until one succeeds. When all
 * fail, fails with the chosen model's own error: it names the real cause.
 */
export function firstGenerated<A, E, R>(
  chain: ReadonlyArray<ModelSelection>,
  generate: (selection: ModelSelection) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> {
  const [chosen, ...rest] = chain;
  if (chosen === undefined) return Effect.die(new Error("An empty model chain."));
  let attempt = generate(chosen);
  for (const selection of rest) {
    attempt = attempt.pipe(
      Effect.catch((first: E) =>
        Effect.logWarning("Text generation failed; trying the next fallback model", {
          instanceId: selection.instanceId,
          model: selection.model,
        }).pipe(
          Effect.andThen(generate(selection)),
          Effect.mapError(() => first),
        ),
      ),
    );
  }
  return attempt;
}

/** `git log --oneline` lines as subjects, oldest first. */
export function commitSubjects(oneline: string): ReadonlyArray<string> {
  return oneline
    .split(/\r?\n/u)
    .map((line) =>
      line
        .trim()
        .replace(/^[0-9a-f]{7,40}\s+/iu, "")
        .trim(),
    )
    .filter((line) => line.length > 0)
    .toReversed();
}

const INCREMENT_PREFIX = /^(\d{3,5}):\s*/u;
const TITLE_LIMIT = 120;

function cap(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}

/** `feat/1926-open-every-pr` as increment `1926` and words `Open every pr`; no letters, no words. */
function branchInWords(branch: string): {
  readonly increment: string | null;
  readonly words: string;
} {
  const leaf = branch.split("/").findLast((part) => part.trim() !== "") ?? branch;
  const numbered = /^(\d{3,5})[-_](.+)$/u.exec(leaf);
  const words = (numbered?.[2] ?? leaf)
    .replace(/[-_.]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  return {
    increment: numbered?.[1] ?? null,
    words: /[\p{L}\p{N}]/u.test(words) ? `${words[0]!.toUpperCase()}${words.slice(1)}` : "",
  };
}

/**
 * A pull request's title and body without a model. The title is the single commit's
 * subject, else the branch in words, led by the increment number every commit (or the
 * branch) carries. The body lists the commits and changed files. It says only that no
 * model wrote it: a public repository must not show the provider's own refusal.
 */
export function plainPullRequestContent(input: {
  readonly headBranch: string;
  readonly baseBranch: string;
  readonly commitSummary: string;
  readonly diffSummary: string;
}): { readonly title: string; readonly body: string } {
  const subjects = commitSubjects(input.commitSummary);
  const branch = branchInWords(input.headBranch);
  const shared = subjects.map((subject) => INCREMENT_PREFIX.exec(subject)?.[1] ?? null);
  const increment =
    shared.length > 0 && shared.every((value) => value !== null && value === shared[0])
      ? shared[0]!
      : branch.increment;
  const base =
    subjects.length === 1
      ? subjects[0]!.replace(INCREMENT_PREFIX, "")
      : branch.words || `Changes from ${input.headBranch}`;
  const title = cap(increment === null ? base : `${increment}: ${base}`, TITLE_LIMIT);
  const listed = subjects.slice(0, 50).map((subject) => `- ${subject}`);
  if (subjects.length > listed.length)
    listed.push(`- …and ${subjects.length - listed.length} more`);
  const files = input.diffSummary.trim();
  const body = [
    `Changes from \`${input.headBranch}\` into \`${input.baseBranch}\`.`,
    ...(listed.length > 0 ? ["", "## Commits", "", ...listed] : []),
    ...(files.length > 0 ? ["", "## Files", "", "```", cap(files, 4_000), "```"] : []),
    "",
    "_Written from the commits: the model that writes pull request text was not available._",
  ].join("\n");
  return { title, body };
}

/**
 * A commit message without a model, from `git diff --cached --name-status`:
 * "Update <file>" for one file, else "Update N files", listing them below.
 */
export function plainCommitMessage(nameStatus: string): {
  readonly subject: string;
  readonly body: string;
} {
  const paths = nameStatus
    .split(/\r?\n/u)
    .map((line) => line.trim().split(/\t/u).at(-1)?.trim() ?? "")
    .filter((path) => path.length > 0);
  const subject =
    paths.length === 1
      ? cap(`Update ${paths[0]!.split("/").at(-1)}`, 72)
      : `Update ${paths.length} files`;
  const listed = paths.slice(0, 30).map((path) => `- ${path}`);
  if (paths.length > listed.length) listed.push(`- …and ${paths.length - listed.length} more`);
  return { subject, body: paths.length > 1 ? listed.join("\n") : "" };
}

/** GitHub's refusal to open a second pull request for the same head and base. */
export function isPullRequestAlreadyExists(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (typeof current === "object" && current !== null && !seen.has(current)) {
    seen.add(current);
    const fields = current as Record<string, unknown>;
    for (const key of ["message", "detail", "body"] as const) {
      const value = fields[key];
      if (typeof value === "string" && /a pull request already exists/iu.test(value)) return true;
    }
    current = fields.cause;
  }
  return typeof error === "string" && /a pull request already exists/iu.test(error);
}
