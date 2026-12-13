/**
 * An increment's review policy and its review records, as SpecWeave writes
 * them (`src/core/review/policy.ts` and `record.ts` in the specweave
 * repository; keep the formats in step):
 *
 *   ## Review
 *   - Reviewer: openai (gpt-6.1-sol)   cross-family | a family | a model id
 *   - Depth: deep                      standard | deep
 *   - Required: yes                    specweave complete waits for a matching ship review
 *
 *   <!-- specweave review: reviewer=… model=gpt-6.1-sol family=openai author=claude … head=<sha> at=… -->
 *
 * Read offline: no CLI, no Git.
 *
 * @module reviewPolicy
 */
import { type ModelFamily, modelFamily } from "./fallbackOptions.ts";
import type { ServerProvider } from "@specweave-studio/contracts";

import { type ExcludedFallbackModel, normalizeModelKey } from "./providerFallback.ts";

export type ReviewPolicyFamily = Exclude<ModelFamily, "other"> | "cross-family";
export type ReviewPolicyDepth = "standard" | "deep";

export interface IncrementReviewPolicy {
  readonly family: ReviewPolicyFamily;
  readonly model?: string;
  readonly depth?: ReviewPolicyDepth;
  readonly required?: boolean;
}

const POLICY_FAMILIES: ReadonlyArray<Exclude<ReviewPolicyFamily, "cross-family">> = [
  "openai",
  "claude",
  "google",
  "xai",
  "meta",
];

/** Family of a model id, the way the app names families. */
export function familyOfModelId(id: string): ModelFamily {
  return modelFamily({ slug: id });
}

export type ReviewFamily = Exclude<ReviewPolicyFamily, "cross-family">;

/**
 * A family name, model id or tool name (`openai`, `gpt-6.1-sol`, `codex`,
 * `fable`) as one of the families a policy can name, or null when it names
 * none. An unclassified family is never evidence of a cross-family review.
 */
export function canonicalReviewFamily(value: string | null | undefined): ReviewFamily | null {
  const key = (value ?? "").trim().toLowerCase();
  if (key === "" || key === "unknown") return null;
  const named = POLICY_FAMILIES.find((family) => family === key);
  if (named !== undefined) return named;
  if (/^(anthropic)/u.test(key)) return "claude";
  if (/^(openai|chatgpt)/u.test(key)) return "openai";
  if (/^(google)/u.test(key)) return "google";
  if (/^(xai)/u.test(key)) return "xai";
  const family = familyOfModelId(key);
  return family === "other" ? null : family;
}

/** Model ids every provider spells alike: Copilot's `claude-opus-5.5` is `claude-opus-5-5`. */
export function sameReviewModel(a: string, b: string): boolean {
  return normalizeModelKey(a) === normalizeModelKey(b);
}

/** Markdown emphasis or code marks around a value, never inside it: `gpt_6_1_sol` keeps its underscores. */
function unwrapMarks(value: string): string {
  return value
    .trim()
    .replace(/^[`*_]+|[`*_]+$/gu, "")
    .trim();
}

function parseReviewer(value: string): Pick<IncrementReviewPolicy, "family" | "model"> | null {
  const v = unwrapMarks(value);
  if (v === "") return null;
  const paren = /^([^()]+?)\s*\(([^()]+)\)\s*$/u.exec(v);
  const head = unwrapMarks(paren?.[1] ?? v).toLowerCase();
  const model = paren?.[2] === undefined ? undefined : unwrapMarks(paren[2]);
  const withModel = model === undefined || model === "" ? {} : { model };
  if (/^(cross[- ]?family|cross[- ]?model|any other family|other family|auto)$/u.test(head))
    return { family: "cross-family", ...withModel };
  const named = POLICY_FAMILIES.find((family) => family === head);
  if (named !== undefined) return { family: named, ...withModel };
  const family = familyOfModelId(head);
  return family === "other" ? null : { family, model: paren ? (model ?? head) : v.trim() };
}

function parseDepth(value: string): ReviewPolicyDepth | undefined {
  const v = value.trim().toLowerCase();
  if (/^(deep|xhigh|ultra|high|max|thorough)$/u.test(v)) return "deep";
  if (/^(standard|normal|regular|default|medium)$/u.test(v)) return "standard";
  return undefined;
}

function parseRequired(value: string): boolean | undefined {
  const v = value.trim().toLowerCase();
  if (/^(yes|true|required|on|y)$/u.test(v)) return true;
  if (/^(no|false|optional|off|n)$/u.test(v)) return false;
  return undefined;
}

interface ReviewSection {
  readonly family?: ReviewPolicyFamily;
  readonly model?: string;
  readonly depth?: ReviewPolicyDepth;
  readonly required?: boolean;
}

/** What the spec's `## Review` section says, field by field, or null without one. */
function readReviewSection(spec: string): ReviewSection | null {
  const lines = spec.replace(/\r\n/gu, "\n").split("\n");
  const start = lines.findIndex((line) => /^##\s+review\s*$/iu.test(line.trim()));
  if (start < 0) return null;
  let reviewer: Pick<IncrementReviewPolicy, "family" | "model"> | null = null;
  let depth: ReviewPolicyDepth | undefined;
  let required: boolean | undefined;
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (/^#{1,2}\s/u.test(line)) break;
    const match = /^\s*[-*]\s*\**([A-Za-z ]+?)\**\s*:\s*(.+?)\s*$/u.exec(line);
    if (match === null) continue;
    const key = (match[1] ?? "").trim().toLowerCase();
    const value = (match[2] ?? "").replace(/\s+#.*$/u, "");
    if (key === "reviewer" || key === "reviewed by") reviewer = parseReviewer(value) ?? reviewer;
    else if (key === "depth" || key === "effort") depth = parseDepth(value) ?? depth;
    else if (key === "required" || key === "required to close")
      required = parseRequired(value) ?? required;
  }
  return {
    ...(reviewer === null ? {} : reviewer),
    ...(depth === undefined ? {} : { depth }),
    ...(required === undefined ? {} : { required }),
  };
}

/** The spec's `## Review` section, or null when it has none or names no reviewer, depth or requirement. */
export function parseIncrementReviewPolicy(spec: string): IncrementReviewPolicy | null {
  const section = readReviewSection(spec);
  if (
    section === null ||
    (section.family === undefined && section.depth === undefined && section.required === undefined)
  )
    return null;
  return { family: "cross-family", ...section };
}

/** `.specweave/config.json` `review`, as far as the policy reads it. */
export interface ReviewConfigLayer {
  readonly policy?: {
    readonly reviewer?: unknown;
    readonly depth?: unknown;
    readonly required?: unknown;
  } | null;
  readonly crossModel?: unknown;
}

/**
 * The effective policy, layered the way `specweave` resolves it: the spec's
 * `## Review`, then `review.policy`, then `review.crossModel: true` (required,
 * cross-family). Null when no layer says anything.
 */
export function resolveIncrementReviewPolicy(input: {
  readonly spec: string | null;
  readonly config: ReviewConfigLayer | null;
}): IncrementReviewPolicy | null {
  const spec = input.spec === null ? null : readReviewSection(input.spec);
  const raw = input.config?.policy;
  const configPolicy = raw !== null && typeof raw === "object" ? raw : null;
  const configReviewer =
    typeof configPolicy?.reviewer === "string" ? parseReviewer(configPolicy.reviewer) : null;
  const configDepth =
    typeof configPolicy?.depth === "string" ? parseDepth(configPolicy.depth) : undefined;
  const configRequired =
    typeof configPolicy?.required === "boolean" ? configPolicy.required : undefined;
  const crossModel = input.config?.crossModel === true;
  const reviewer =
    spec?.family !== undefined
      ? { family: spec.family, ...(spec.model === undefined ? {} : { model: spec.model }) }
      : configReviewer;
  const depth = spec?.depth ?? configDepth;
  const required = spec?.required ?? configRequired ?? (crossModel ? true : undefined);
  if (reviewer === null && depth === undefined && required === undefined) return null;
  return {
    family: reviewer?.family ?? "cross-family",
    ...(reviewer?.model === undefined ? {} : { model: reviewer.model }),
    ...(depth === undefined ? {} : { depth }),
    ...(required === undefined ? {} : { required }),
  };
}

export interface ReviewRecordHeader {
  readonly reviewer: string;
  readonly model: string | null;
  readonly family: string;
  readonly author: string | null;
  readonly depth: string | null;
  readonly repo: string | null;
  readonly head: string | null;
  readonly at: string | null;
}

const HEADER = /^<!--\s*specweave review:([^>]*)-->\s*$/mu;
const SHA = /^[0-9a-f]{7,40}$/iu;

/** Header values are percent-encoded (`repositories/acme/My%20App`); an older plain value reads as is. */
function decodeField(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** The record line of a review report, or null for a report without one. */
export function parseReviewRecordHeader(text: string): ReviewRecordHeader | null {
  const match = HEADER.exec(text);
  if (match === null) return null;
  const fields = new Map<string, string>();
  for (const pair of (match[1] ?? "").trim().split(/\s+/u)) {
    const eq = pair.indexOf("=");
    if (eq > 0) fields.set(pair.slice(0, eq), decodeField(pair.slice(eq + 1)));
  }
  const reviewer = fields.get("reviewer") ?? fields.get("model");
  if (reviewer === undefined || reviewer === "") return null;
  const head = fields.get("head");
  const author = fields.get("author");
  return {
    reviewer,
    model: fields.get("model") ?? null,
    family: fields.get("family") ?? "unknown",
    author: author === undefined || author === "unknown" ? null : author,
    depth: fields.get("depth") ?? null,
    repo: fields.get("repo") ?? null,
    head: head !== undefined && SHA.test(head) ? head : null,
    at: validAt(fields.get("at")),
  };
}

function validAt(value: string | undefined): string | null {
  return value !== undefined && Number.isFinite(Date.parse(value)) ? value : null;
}

/**
 * Whether a reviewer satisfies the policy for work `authorFamily` wrote:
 * family and author compared as canonical families (an unclassified reviewer
 * family never counts), a pinned model compared across provider spellings,
 * and a deep policy met only by a deep review.
 */
export function reviewPolicyAccepts(
  policy: Pick<IncrementReviewPolicy, "family" | "model" | "depth">,
  reviewer: {
    readonly family: string;
    readonly model?: string | null;
    readonly depth?: string | null;
  },
  authorFamily: string | null,
): boolean {
  if (policy.model !== undefined) {
    if (!reviewer.model || !sameReviewModel(reviewer.model, policy.model)) return false;
  }
  if (policy.depth === "deep" && reviewer.depth !== "deep") return false;
  const family = canonicalReviewFamily(reviewer.family);
  if (family === null) return false;
  // A model the record names that belongs to another family contradicts it.
  const modelFamilyOf = reviewer.model ? canonicalReviewFamily(reviewer.model) : null;
  if (modelFamilyOf !== null && modelFamilyOf !== family) return false;
  if (policy.family === "cross-family") {
    const author = canonicalReviewFamily(authorFamily);
    return author === null || family !== author;
  }
  return family === policy.family;
}

export interface ReviewRecordForPolicy {
  readonly family: string;
  readonly model: string | null;
  readonly depth: string | null;
  readonly author: string | null;
  readonly repo: string | null;
  readonly verdict: "ship" | "fix first" | null;
}

/** `repositories/acme/api` and `./repositories/acme/api/` name one repository; absent is the root. */
export function reviewRepoKey(repo: string | null | undefined): string {
  const key = (repo ?? ".")
    .replace(/\\/gu, "/")
    .replace(/^\.\/+/u, "")
    .replace(/\/+$/u, "");
  return key === "" ? "." : key;
}

/**
 * A POSIX path with `.` segments and `x/..` pairs folded away, as
 * `path.posix.normalize` does, without a trailing slash; `.` for empty.
 * Leading `..` segments stay, so a sibling checkout keeps its name.
 */
export function normalizeReviewPath(value: string): string {
  const slashed = value.trim().replace(/\\/gu, "/");
  const absolute = slashed.startsWith("/");
  const out: string[] = [];
  for (const segment of slashed.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === ".." && out.length > 0 && out[out.length - 1] !== "..") out.pop();
    else if (segment !== ".." || !absolute) out.push(segment);
  }
  const joined = out.join("/");
  return absolute ? `/${joined}` : joined === "" ? "." : joined;
}

const isAbsoluteReviewPath = (value: string) => /^([a-z]:)?\//iu.test(value.replace(/\\/gu, "/"));

/** `to` relative to `from`, both absolute, compared segment by segment. */
function relativeReviewPath(from: string, to: string): string {
  const a = normalizeReviewPath(from).split("/").filter(Boolean);
  const b = normalizeReviewPath(to).split("/").filter(Boolean);
  let common = 0;
  while (common < a.length && common < b.length && a[common] === b[common]) common += 1;
  return normalizeReviewPath([...a.slice(common).map(() => ".."), ...b.slice(common)].join("/"));
}

/**
 * Repository paths a project's `.specweave/config.json` registers
 * (`workspace.repos`, `umbrella.childRepos`), relative to the project root
 * as `specweave` reads them: a sibling checkout stays `../name`.
 */
export function registeredReviewRepos(config: unknown, projectRoot: string): ReadonlyArray<string> {
  const lists =
    config !== null && typeof config === "object"
      ? [
          (config as { workspace?: { repos?: unknown } }).workspace?.repos,
          (config as { umbrella?: { childRepos?: unknown } }).umbrella?.childRepos,
        ]
      : [];
  const root = projectRoot.replace(/\\/gu, "/");
  const repos = new Set<string>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      const raw = (entry as { path?: unknown } | null)?.path;
      if (typeof raw !== "string" || raw.trim() === "") continue;
      const rel = isAbsoluteReviewPath(raw)
        ? relativeReviewPath(root, raw.trim())
        : normalizeReviewPath(raw);
      if (rel !== "." && !isAbsoluteReviewPath(rel)) repos.add(rel);
    }
  }
  return [...repos];
}

/**
 * Every task Files entry in a spec or legacy tasks.md, read as `specweave`
 * reads them: one-line `Files:` fields (bold or not) and legacy
 * `**Files Affected**:` lists of `- \`path\`` lines.
 */
function taskFileEntries(tasks: string): ReadonlyArray<string> {
  const entries: string[] = [];
  for (const match of tasks.matchAll(/\**Files\**\s*:\s*\**\s*([^|\n]+)/giu))
    entries.push(...(match[1] ?? "").split(","));
  let inList = false;
  for (const line of tasks.split(/\r?\n/u)) {
    if (line.startsWith("**Files Affected**:")) {
      inList = true;
      continue;
    }
    if (line.startsWith("**") || line.startsWith("#")) inList = false;
    const item = inList ? /^- `(.+)`/u.exec(line.trim()) : null;
    if (item?.[1]) entries.push(item[1]);
  }
  return entries;
}

/**
 * The repositories an increment's task Files live in (`.` for the project
 * root), owned the way `specweave` owns them: the longest registered
 * repository path first, then `repositories/<organization>/<repository>`.
 * Pass the text that holds the tasks (a legacy tasks.md when there is one).
 * Increment bookkeeping and `none` do not count; a path `specweave` cannot
 * place (absolute, outside the project and unregistered, or a glob that
 * hides its owner) is left out, as closure refuses it.
 */
export function incrementReviewRepos(
  tasks: string | null,
  registered: ReadonlyArray<string> = [],
): ReadonlyArray<string> {
  if (tasks === null) return [];
  const byLength = [...registered].sort((a, b) => b.length - a.length);
  const repos = new Set<string>();
  for (const raw of taskFileEntries(tasks)) {
    const written = raw.trim().replace(/`/gu, "");
    if (written === "" || /^(none|n\/a|-)$/iu.test(written)) continue;
    if (isAbsoluteReviewPath(written)) continue;
    const file = normalizeReviewPath(written);
    if (/(^|\/)\.specweave(\/|$)/u.test(file)) continue;
    const owner = byLength.find((repo) => file === repo || file.startsWith(`${repo}/`));
    if (owner !== undefined) {
      repos.add(owner);
      continue;
    }
    const glob = file.search(/[*?[\]{}]/u);
    const literal = glob >= 0 ? file.slice(0, glob).replace(/[^/]*$/u, "") : "";
    if (literal !== "" && byLength.some((repo) => repo.startsWith(literal))) continue;
    if (file === ".." || file.startsWith("../")) continue;
    if (!file.startsWith("repositories/")) {
      repos.add(".");
      continue;
    }
    const parts = file.split("/");
    if (parts.length >= 3 && parts[2] && !/[*?[\]{}]/u.test(`${parts[1]}/${parts[2]}`))
      repos.add(parts.slice(0, 3).join("/"));
  }
  return [...repos].sort();
}

/**
 * Whether the records satisfy the policy the way `specweave complete` judges
 * them: in every repository, the newest record that matches the policy says
 * ship. Records come newest first. Freshness against verify and the reviewed
 * commit are left to closure, which has Git.
 */
export function reviewPolicySatisfied(
  policy: Pick<IncrementReviewPolicy, "family" | "model" | "depth">,
  records: ReadonlyArray<ReviewRecordForPolicy>,
  repos: ReadonlyArray<string>,
  authorFamily: string | null,
): boolean {
  const newestMatch = (inRepo: ReadonlyArray<ReviewRecordForPolicy>) =>
    inRepo.find((record) => reviewPolicyAccepts(policy, record, record.author ?? authorFamily));
  if (repos.length === 0) return newestMatch(records)?.verdict === "ship";
  return repos.every(
    (repo) =>
      newestMatch(records.filter((record) => reviewRepoKey(record.repo) === reviewRepoKey(repo)))
        ?.verdict === "ship",
  );
}

/**
 * A limit rule for this thread: unchanged, or narrowed to its review family
 * (and the policy's pinned model). A review without a family lock skips
 * the author's family instead. Every disallowed model on these providers joins
 * the fallback exclusions, so a quota stop moves the review only to an
 * eligible reviewer, or it waits.
 */
export function reviewConstrainedRule<
  R extends {
    readonly providerLimitExcludedModels?: ReadonlyArray<ExcludedFallbackModel> | undefined;
  },
>(
  rule: R,
  routing:
    | {
        readonly reviewFamily?: ReviewFamily | undefined;
        readonly reviewModel?: string | undefined;
        readonly reviewAuthorFamily?: ReviewFamily | undefined;
      }
    | null
    | undefined,
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "models">>,
): R {
  const family = routing?.reviewFamily;
  const author = routing?.reviewAuthorFamily;
  if (family === undefined && author === undefined) return rule;
  const pinned = routing?.reviewModel;
  const excluded = providers.flatMap((provider) =>
    provider.models
      .filter((model) =>
        family === undefined
          ? modelFamily(model) === author
          : modelFamily(model) !== family ||
            (pinned !== undefined && !sameReviewModel(model.slug, pinned)),
      )
      .map((model) => ({ instanceId: provider.instanceId, model: model.slug })),
  );
  return {
    ...rule,
    providerLimitExcludedModels: [...(rule.providerLimitExcludedModels ?? []), ...excluded],
  };
}

/**
 * A reviewer lock: the families a review may run on and, when its policy pins
 * one, the model. A handoff carries it, so the machine that continues the
 * review picks inside it, first and at every later fallback.
 */
export interface ReviewerLock {
  readonly families: ReadonlyArray<ReviewFamily>;
  readonly model?: string | undefined;
}

/** Whether a model may review under the lock. A model of no known family never may. */
export function reviewerLockPermits(lock: ReviewerLock, model: string): boolean {
  const family = familyOfModelId(model);
  if (family === "other" || !lock.families.includes(family)) return false;
  return lock.model === undefined || sameReviewModel(model, lock.model);
}

/**
 * The reviewer a machine continues a locked review on: the requested model
 * when the lock permits it and the machine offers it, else the first offered
 * model the lock permits, in the order given. Null when it offers none.
 */
export function lockedReviewerPick<I extends string>(
  lock: ReviewerLock,
  requested: { readonly instanceId: I; readonly model: string } | null,
  offered: ReadonlyArray<{ readonly instanceId: I; readonly models: ReadonlyArray<string> }>,
): { readonly instanceId: I; readonly model: string } | null {
  if (
    requested !== null &&
    reviewerLockPermits(lock, requested.model) &&
    offered.some(
      (source) =>
        source.instanceId === requested.instanceId && source.models.includes(requested.model),
    )
  )
    return { instanceId: requested.instanceId, model: requested.model };
  for (const source of offered) {
    const model = source.models.find((slug) => reviewerLockPermits(lock, slug));
    if (model !== undefined) return { instanceId: source.instanceId, model };
  }
  return null;
}

/**
 * A review's effort over other options for the same model: its entries win by
 * id, and options it does not name stay beside them.
 */
export function reviewEffortOver<O extends { readonly id: string }>(
  others: ReadonlyArray<O> | undefined,
  effort: ReadonlyArray<O>,
): ReadonlyArray<O> {
  return [
    ...(others ?? []).filter((option) => !effort.some((kept) => kept.id === option.id)),
    ...effort,
  ];
}
