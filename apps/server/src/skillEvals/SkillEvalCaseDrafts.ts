/**
 * Drafts skill eval cases with a model (AC-02).
 *
 * The drafter sees only what the skill is for: its frontmatter description and
 * the cases people wrote. It never sees the skill body. A drafter that reads
 * the body writes cases about the skill's own conventions, which the bare
 * model cannot guess, so "helps" would be true by construction.
 *
 * Drafted cases come back as `generated` and unverified; a run is refused
 * until a person edits or approves each expected answer (`runBlockers`).
 *
 * @module skillEvals/SkillEvalCaseDrafts
 */
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { parse as parseYamlDocument } from "yaml";

import {
  type ModelSelection,
  SkillEvalCase,
  type SkillEvalRefusal,
  SkillEvalsError,
} from "@specweave-studio/contracts";
import { modelFamily } from "@specweave-studio/shared/modelVendor";

import * as TextGeneration from "../textGeneration/TextGeneration.ts";

/** At most this many cases per drafting call. */
export const MAX_DRAFT_COUNT = 10;
/** At most this many seeds go into one brief. */
const MAX_SEEDS = 20;
const MAX_DESCRIPTION_CHARS = 2_000;
const MAX_SEED_TEXT_CHARS = 1_500;

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;

/** Sources a person wrote; anything else is synthetic. */
const isHumanSource = (testCase: SkillEvalCase) =>
  testCase.source === "hand-written" || testCase.source === "production-derived";

const clip = (value: string, max: number) =>
  value.length <= max ? value : `${value.slice(0, max)} [truncated]`;

/**
 * The `description` from a SKILL.md frontmatter, or "" when there is none.
 * Only the frontmatter is read; the body is never returned.
 */
export function skillDescription(skillMarkdown: string): string {
  const match = FRONTMATTER_PATTERN.exec(skillMarkdown);
  if (!match) return "";
  try {
    const parsed: unknown = parseYamlDocument(match[1] ?? "");
    if (typeof parsed !== "object" || parsed === null) return "";
    const description = (parsed as Record<string, unknown>).description;
    return typeof description === "string" ? description.trim() : "";
  } catch {
    // A plain `description: a: b` line breaks YAML; read that one line as text.
    const line = /^description:[ \t]*(.*)$/m.exec(match[1] ?? "");
    return line?.[1]?.trim().replace(/^["']|["']$/g, "") ?? "";
  }
}

/** A seed as the drafter sees it, with the label it can point back to. */
interface LabelledSeed {
  readonly label: string;
  readonly group: string;
  readonly testCase: SkillEvalCase;
}

const labelSeeds = (cases: ReadonlyArray<SkillEvalCase>): ReadonlyArray<LabelledSeed> =>
  cases
    .filter(isHumanSource)
    .slice(0, MAX_SEEDS)
    .map((testCase, index) => ({
      label: `seed-${index + 1}`,
      group: testCase.group ?? testCase.id,
      testCase,
    }));

/**
 * The brief for the drafter: the skill's name and description and the seeds
 * people wrote. Pure, so tests can check what leaves the app.
 */
export function buildDraftBrief(input: {
  readonly skillName: string;
  readonly description: string;
  readonly seeds: ReadonlyArray<LabelledSeed>;
  readonly count: number;
}): string {
  const lines = [
    `Skill: ${input.skillName}`,
    `What the skill is for: ${clip(input.description, MAX_DESCRIPTION_CHARS) || "(no description)"}`,
    "",
    `Write ${input.count} realistic requests a person would send to an assistant when this skill applies.`,
    "Rules:",
    "- Each request has exactly one correct expected answer. Keep it short, so it can be checked by exact match or by the fields of a small JSON object.",
    "- Do not word a request so that it gives away or hints at the answer. No trick wording.",
    "- The expected answer must follow from the request alone, not from private conventions.",
    "- Vary the requests across tags (topic, difficulty, input shape). Do not repeat one pattern.",
    "- Give each case one to three short lowercase tags.",
  ];
  if (input.seeds.length > 0) {
    lines.push(
      "",
      "Seed cases written by people. A case that varies a seed sets group to that seed's label; any other case sets group to null.",
    );
    for (const seed of input.seeds) {
      lines.push(
        "",
        `[${seed.label}] tags: ${seed.testCase.tags.join(", ") || "none"}`,
        `Request: ${clip(seed.testCase.prompt, MAX_SEED_TEXT_CHARS)}`,
        `Expected: ${clip(seed.testCase.expected, MAX_SEED_TEXT_CHARS)}`,
      );
    }
  }
  return lines.join("\n");
}

export interface DraftEvalCasesInput {
  /** Folder the drafting model runs in. */
  readonly cwd: string;
  readonly skillName: string;
  /** The whole SKILL.md; only its frontmatter description reaches the model. */
  readonly skillMarkdown: string;
  /** The skill's current cases; hand-written and production-derived ones become seeds. */
  readonly existingCases: ReadonlyArray<SkillEvalCase>;
  /** 1 to 10. */
  readonly count: number;
  readonly modelSelection: ModelSelection;
}

const decodeCase = Schema.decodeUnknownOption(SkillEvalCase);

const normaliseTags = (tags: ReadonlyArray<string>) => [
  ...new Set(
    tags
      .map((tag) => tag.trim().toLowerCase().slice(0, 60))
      .filter((tag) => tag.length > 0)
      .slice(0, 20),
  ),
];

/** Drafts `count` cases: `generated`, unverified, drafted by the selected model. */
export const draftEvalCases = Effect.fn("SkillEvalCaseDrafts.draftEvalCases")(function* (
  input: DraftEvalCasesInput,
) {
  if (!Number.isInteger(input.count) || input.count < 1 || input.count > MAX_DRAFT_COUNT) {
    return yield* new SkillEvalsError({
      reason: "invalid",
      detail: `Draft between 1 and ${MAX_DRAFT_COUNT} cases at a time.`,
    });
  }
  const description = skillDescription(input.skillMarkdown);
  const seeds = labelSeeds(input.existingCases);
  if (description === "" && seeds.length === 0) {
    return yield* new SkillEvalsError({
      reason: "invalid",
      detail: "Add a skill description or a hand-written case first.",
    });
  }

  const generation = yield* TextGeneration.TextGeneration;
  if (generation.generateEvalCases === undefined) {
    return yield* new SkillEvalsError({
      reason: "unavailable",
      detail: "This provider cannot draft eval cases.",
    });
  }
  const generated = yield* generation
    .generateEvalCases({
      cwd: input.cwd,
      prompt: buildDraftBrief({
        skillName: input.skillName,
        description,
        seeds,
        count: input.count,
      }),
      count: input.count,
      modelSelection: input.modelSelection,
    })
    .pipe(
      Effect.mapError(
        (cause) =>
          new SkillEvalsError({ reason: "generation_failed", cause, detail: cause.detail }),
      ),
    );

  const crypto = yield* Crypto.Crypto;
  const takenIds = new Set(input.existingCases.map((testCase) => testCase.id));
  const groupOf = (label: string | undefined) =>
    label === undefined
      ? undefined
      : seeds.find((seed) => seed.label === label || seed.testCase.id === label)?.group;

  const drafted: Array<SkillEvalCase> = [];
  for (const item of generated.cases) {
    if (drafted.length >= input.count) break;
    if (item.prompt === "" || item.expected === "") continue;
    let id: string;
    do {
      const uuid = yield* crypto.randomUUIDv4.pipe(
        Effect.mapError((cause) => new SkillEvalsError({ reason: "generation_failed", cause })),
      );
      id = `gen-${uuid.replaceAll("-", "").slice(0, 12)}`;
    } while (takenIds.has(id));
    const group = groupOf(item.group);
    const candidate = decodeCase({
      id,
      prompt: item.prompt,
      expected: item.expected,
      grader: "exact",
      checks: [],
      split: null,
      source: "generated",
      ...(group === undefined ? {} : { group }),
      tags: normaliseTags(item.tags),
      draftedBy: input.modelSelection.model,
      verified: false,
    });
    if (candidate._tag === "None") continue;
    takenIds.add(id);
    drafted.push(candidate.value);
  }
  if (drafted.length === 0) {
    return yield* new SkillEvalsError({
      reason: "generation_failed",
      detail: "The model returned no usable cases.",
    });
  }
  return drafted;
});

/** "synthetic only" when no case was written by a person; otherwise null. */
export function suiteLabel(cases: ReadonlyArray<SkillEvalCase>): "synthetic only" | null {
  return cases.some(isHumanSource) ? null : "synthetic only";
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * Why a run on `cases` must be refused; empty when it may start. `armModel`
 * is the model both arms run on; gold drafted by its family needs a person's
 * approval, since the standards refuse gold made by a model being compared.
 */
export function runBlockers(
  cases: ReadonlyArray<SkillEvalCase>,
  options: { readonly armModel?: string | undefined } = {},
): ReadonlyArray<SkillEvalRefusal> {
  if (cases.length === 0) return [{ reason: "no_cases", detail: "Add at least one case." }];
  const blockers: Array<SkillEvalRefusal> = [];
  const unverified = cases.filter((testCase) => !testCase.verified);
  if (unverified.length > 0) {
    blockers.push({
      reason: "unverified_cases",
      detail: `${plural(unverified.length, "case is", "cases are")} unverified. Edit or approve each expected answer.`,
    });
  }
  if (options.armModel !== undefined) {
    const armFamily = modelFamily({ slug: options.armModel });
    const sameFamily = unverified.filter(
      (testCase) =>
        testCase.draftedBy !== undefined &&
        (testCase.draftedBy === options.armModel ||
          modelFamily({ slug: testCase.draftedBy }) === armFamily),
    );
    if (sameFamily.length > 0) {
      blockers.push({
        reason: "unverified_cases",
        detail: `${plural(sameFamily.length, "expected answer was", "expected answers were")} drafted by the same model family as the tested model. A person must approve them.`,
      });
    }
  }
  return blockers;
}
