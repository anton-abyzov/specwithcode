/**
 * Model lanes: the user's two ordered model lists, one for complex or
 * creative work and one for routine work, and what each project learned
 * from its user about which model suits which task.
 *
 * A worker whose model nobody named starts on the first entry of its lane
 * that can run now. The lane comes from the caller's judgement (the
 * coordinator passes `taskLane`), else a learned preference, else the
 * decision model's sure answer when the server asked one, else the rules
 * below. Pure and deterministic: the server makes any model call.
 *
 * Lane entries are the user's explicit choices, so an instance billed per
 * token may be picked from a lane (the decision records `billing: "api"`).
 * A learned "prefer" rule is not: the coordinator can record one, so it moves
 * a worker onto a paid or unknown-billing model only within Auto's paid-API
 * setting, or when the model is in one of the user's lanes too.
 * Gemini and Vertex spend is never picked automatically, as everywhere else.
 *
 * @module modelLanes
 */
import { fitCodexSpeed, withTrackEntryCodexSpeed } from "./codexSpeed.ts";
import {
  isComplexTrackEmpty,
  type LearnedModelPreference,
  type ModelLane,
  type ModelLanes,
  type ModelSelection,
  type ModelTier,
  type ServerProvider,
  MAX_LEARNED_MODEL_PREFERENCES,
  taskRoutingBilling,
  type TaskRoutingDecision,
  type TaskRoutingSettings,
} from "@specweave-studio/contracts";
import * as DateTime from "effect/DateTime";

import { formatProbability } from "./decisionModel.ts";
import { describeExpiringQuota, type ExpiringQuota, expiringQuota } from "./expiringQuota.ts";
import { canTakeTurn, isGeminiSpendProvider, providerUsedPercent } from "./providerFallback.ts";
import {
  billingOf,
  modelTier,
  providerLabel,
  tierRank,
  TIER_LABELS,
  type TaskClassification,
} from "./taskRouting.ts";
import { followNewestReleases, MODEL_TIER_LABELS } from "./modelTiers.ts";
import { movedTrackUltracode, withTrackEntryUltracode } from "./modelTracks.ts";
import { isOpenModelRoute } from "./openModelPresets.ts";

/** The lanes as the person ranks them: model tiers (see `modelTiers`). */
export const LANE_LABELS: Record<ModelLane, string> = MODEL_TIER_LABELS;

// ── Lane classification ──────────────────────────────────────────────

const COMPLEX_SIGNALS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /\b(?:architect(?:ure|ural)?|system design|data model|design (?:a|an|the) (?:new )?(?:system|api|schema|protocol|architecture))\b/i,
    "architecture",
  ],
  [
    /\b(?:from scratch|greenfield|novel|invent|rethink|redesign|re-?architect|new approach)\b/i,
    "new design",
  ],
  [
    /\b(?:creative|creativity|brainstorm(?:ing)?|ideas|concepts?|storytelling|narrative|naming|branding|copywriting|campaign)\b/i,
    "creative",
  ],
  [
    /\b(?:root cause|deep(?:ly)? (?:dive|debug(?:ging)?|investigation)|race conditions?|deadlocks?|memory leaks?|heisenbugs?|intermittent|corrupt(?:ion|ed)?|data loss)\b/i,
    "hard debugging",
  ],
  [
    /\b(?:strategy|strategic|trade-?offs?|evaluate (?:options|approaches)|compare approaches|decide between|how to organi[sz]e|best way to|figure out how)\b/i,
    "open design",
  ],
  [
    /\b(?:algorithms?|optimi[sz]ation|proofs?|formal(?:ly)?|concurren(?:t|cy)|distributed|consensus|cryptograph(?:y|ic))\b/i,
    "algorithms",
  ],
  [/\b(?:security audit|threat model(?:ing)?|vulnerabilit(?:y|ies))\b/i, "security"],
  [
    /\b(?:complex|complicated|tricky|hard problem|difficult|ambiguous|open-ended|ultrathink|think hard)\b/i,
    "named as complex",
  ],
  [
    /\b(?:specification|rfc|design doc(?:ument)?|synthesi[sz]e|plan (?:the|a) (?:migration|architecture|rewrite))\b/i,
    "spec or synthesis",
  ],
  [
    /\b(?:multi-?(?:repo|service|step)|across (?:the )?(?:codebase|repos|services)|cross-cutting)\b/i,
    "broad change",
  ],
  [
    /\b(?:motion[\s-]guides?|animatics?|gr[ae]y[\s-]?box (?:animat(?:ion|ic)s?|motion(?:[\s-]guides?)?|guides?|videos?|trailers?|blocking|pre-?viz|cuts?|renders?|scenes?)|3d (?:render(?:ing|er)?|scenes?|models?|model(?:ing|ling)|engines?|pipelines?|blocking|pre-?viz|animat(?:ion|ic)s?)|(?:blender|three\.?js|unity|unreal)\s+(?:3d|scenes?|render(?:er|ing)?|shaders?|pipelines?|mesh(?:es)?|rigs?|models?|cameras?|lighting|materials?|animat(?:ion|ic)s?|physics|simulations?|scripts?|guides?)|(?:render|animate|sculpt|rig|model)\s+(?:in|with|using)\s+(?:blender|three\.?js|unity|unreal))\b/i,
    "3D or motion guide",
  ],
  [
    /\b(?:(?:vertex|fragment|pixel|compute|geometry|surface|custom|metal|wgsl|glsl|hlsl|webgl2?|webgpu|gpu)\s+shaders?|(?:write|build|create|author|compile|debug|optimize)\s+(?:a\s+|an\s+|the\s+)?(?:custom\s+)?shaders?|metal\s+(?:shader|renderer|compute|pipeline|backend|gpu)|hlsl|glsl|wgsl|webgpu|webgl2?|opengl|direct(?:3d|x)|d3d1[12]|vulkan|ray[\s-]?trac(?:er|ing)|physics simulations?|custom (?:3d )?renderers?)\b/i,
    "GPU or shaders",
  ],
];

const ROUTINE_SIGNALS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:typos?|rename|bump|version bump|formatting|lint(?:ing)?|one-?liner)\b/i, "small edit"],
  [
    /\b(?:update (?:the )?(?:docs|readme|changelog|copy|text|dependenc(?:y|ies))|release notes)\b/i,
    "docs or deps",
  ],
  [/\b(?:small fix|quick fix|simple|trivial|routine|straightforward)\b/i, "named as routine"],
  [
    /\b(?:status check|check (?:if|whether|the status)|screenshots?|install|run (?:the )?tests?|rebase|cherry-?pick|clean ?up)\b/i,
    "chore",
  ],
  [/\bdocumented (?:process|steps|release)\b/i, "documented process"],
];

/** Work a cheap class names outright: translation, transcripts and summaries are routine. */
const ROUTINE_CLASSES = new Set(["translation", "transcript", "summary"]);

/** A brief this long, or with this many requirement lines, is a big piece of work. */
const LONG_BRIEF_CHARS = 3_000;
const MANY_REQUIREMENTS = 8;

export interface LaneClassification {
  readonly lane: ModelLane;
  /**
   * `hint`: the caller said; `learned`: a project preference said; `decision`:
   * the decision model said; `rules`: the signals below.
   */
  readonly source: "hint" | "learned" | "decision" | "rules";
  readonly signals: ReadonlyArray<string>;
  /** The learned preference that set the lane, by id. */
  readonly preferenceId?: string | undefined;
}

/** A lane the decision model picked, with the probability it gave. */
export interface LaneDecision {
  readonly lane: ModelLane;
  readonly probability: number;
}

export interface LaneTaskInput {
  readonly text: string;
  readonly title?: string | undefined;
}

function taskText(task: LaneTaskInput): string {
  return [task.title ?? "", task.text].join("\n");
}

/**
 * Complex or routine from the task's words alone. Complex needs a marker of
 * hard, open-ended or creative work, a long brief or a long requirement
 * list; anything else is routine, which is where most work belongs.
 */
export function classifyLaneByRules(
  task: LaneTaskInput,
  classification?: Pick<TaskClassification, "taskClass" | "confidence">,
): LaneClassification {
  const text = taskText(task);
  const complex: string[] = [];
  const routine: string[] = [];
  for (const [pattern, signal] of COMPLEX_SIGNALS) if (pattern.test(text)) complex.push(signal);
  for (const [pattern, signal] of ROUTINE_SIGNALS) if (pattern.test(text)) routine.push(signal);
  if (text.length > LONG_BRIEF_CHARS) complex.push("long brief");
  const requirementLines = text
    .split("\n")
    .filter((line) => /^\s*(?:[-*•]|\d+[.)])\s+\S/.test(line)).length;
  if (requirementLines >= MANY_REQUIREMENTS) complex.push(`${requirementLines} requirements`);
  if (classification?.taskClass === "animation-final") complex.push("final animation");
  if (
    classification !== undefined &&
    classification.confidence !== "uncertain" &&
    ROUTINE_CLASSES.has(classification.taskClass)
  )
    routine.push(classification.taskClass, classification.taskClass);
  const lane: ModelLane =
    complex.length >= 2 || (complex.length === 1 && routine.length === 0) ? "complex" : "routine";
  const signals = lane === "complex" ? complex : routine;
  return { lane, source: "rules", signals: [...new Set(signals)].slice(0, 6) };
}

// ── Learned preferences ──────────────────────────────────────────────

function keywordMatches(text: string, keyword: string): boolean {
  const escaped = keyword.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (escaped.length === 0) return false;
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])${escaped}(?:$|[^\\p{L}\\p{N}])`, "iu").test(text);
}

/**
 * How specifically a preference matches a task: 3 for keywords and class,
 * 2 for keywords, 1 for class, 0 for a prefer/avoid rule that names only a
 * lane; null when it does not match. `lane` is the task's lane, once known.
 */
export function preferenceMatch(
  preference: LearnedModelPreference,
  task: LaneTaskInput,
  classification: Pick<TaskClassification, "taskClass"> | undefined,
  lane: ModelLane | undefined,
): number | null {
  const text = taskText(task);
  const hasKeywords = preference.keywords.length > 0;
  if (hasKeywords && !preference.keywords.some((keyword) => keywordMatches(text, keyword)))
    return null;
  if (preference.taskClass !== undefined && preference.taskClass !== classification?.taskClass)
    return null;
  if (preference.action.kind !== "lane" && preference.lane !== undefined) {
    if (lane === undefined || preference.lane !== lane) return null;
  }
  const score = (hasKeywords ? 2 : 0) + (preference.taskClass !== undefined ? 1 : 0);
  if (score === 0 && (preference.action.kind === "lane" || preference.lane === undefined))
    return null;
  return score;
}

/** The best-matching preference of one kind: most specific first, then the newest. */
function bestPreference(
  preferences: ReadonlyArray<LearnedModelPreference>,
  kind: LearnedModelPreference["action"]["kind"],
  task: LaneTaskInput,
  classification: Pick<TaskClassification, "taskClass"> | undefined,
  lane: ModelLane | undefined,
): LearnedModelPreference | undefined {
  let best: { preference: LearnedModelPreference; score: number } | undefined;
  for (const preference of preferences) {
    if (preference.action.kind !== kind) continue;
    const score = preferenceMatch(preference, task, classification, lane);
    if (score === null) continue;
    if (
      best === undefined ||
      score > best.score ||
      (score === best.score && preference.createdAt > best.preference.createdAt)
    )
      best = { preference, score };
  }
  return best?.preference;
}

/** The task's lane: the caller's hint, else a learned lane rule, else the rules. */
export function classifyLane(input: {
  readonly task: LaneTaskInput;
  readonly hint?: ModelLane | undefined;
  readonly classification?: Pick<TaskClassification, "taskClass" | "confidence"> | undefined;
  readonly preferences?: ReadonlyArray<LearnedModelPreference> | undefined;
  /** The decision model's sure answer, when one was asked. */
  readonly decision?: LaneDecision | null | undefined;
}): LaneClassification {
  if (input.hint !== undefined)
    return { lane: input.hint, source: "hint", signals: [`hint: ${input.hint}`] };
  const learned = bestPreference(
    input.preferences ?? [],
    "lane",
    input.task,
    input.classification,
    undefined,
  );
  if (learned !== undefined && learned.action.kind === "lane")
    return {
      lane: learned.action.lane,
      source: "learned",
      signals: [`learned: ${learned.note ?? learned.keywords.join(", ")}`.slice(0, 120)],
      preferenceId: learned.id,
    };
  if (input.decision != null)
    return {
      lane: input.decision.lane,
      source: "decision",
      signals: [
        `decision model: ${input.decision.lane} ${formatProbability(input.decision.probability)}`,
      ],
    };
  return classifyLaneByRules(input.task, input.classification);
}

// ── Lane routing ─────────────────────────────────────────────────────

export interface ResolveLaneRoutingInput {
  readonly lanes: ModelLanes;
  readonly preferences: ReadonlyArray<LearnedModelPreference>;
  readonly task: LaneTaskInput;
  readonly classification: TaskClassification;
  readonly laneHint?: ModelLane | undefined;
  /** The decision model's sure lane, used after a hint and a learned lane, before the rules. */
  readonly laneDecision?: LaneDecision | null | undefined;
  /** The model the app would use without lanes. */
  readonly baseline: ModelSelection;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly nowMs: number;
  /**
   * Exclusions and the escalation switch come from the Auto policy, and the
   * paid-API cap a learned preference keeps to. The cap counts only while
   * Auto is on (`mode: "auto"`); otherwise, or when absent, it reads as `never`.
   */
  readonly policy: Pick<TaskRoutingSettings, "excludedProviders" | "escalate"> &
    Partial<Pick<TaskRoutingSettings, "minimumTier" | "paidApi" | "mode" | "spendExpiringQuota">>;
  readonly switchAtPercent?: number | null | undefined;
  readonly heldSelections?: ReadonlySet<string> | undefined;
  readonly limitedInstanceIds?: ReadonlySet<string> | undefined;
  readonly runnableInstanceIds?: ReadonlySet<string> | undefined;
  /**
   * Complex work with no Complex entry to try is a miss, not "nothing to say":
   * the result is `found: false` with `emptyLane`, so the caller learns the
   * lane and can start it on Daily or refuse it (1934). Off by default.
   */
  readonly emptyComplexDecides?: boolean | undefined;
}

const selectionKey = (selection: Pick<ModelSelection, "instanceId" | "model">) =>
  `${selection.instanceId}\u0000${selection.model}`;

function findModel(provider: ServerProvider | undefined, slug: string) {
  return provider?.models.find((model) => model.slug === slug || model.aliases?.includes(slug));
}

/** "Copilot managed · Claude Opus 5.5". */
export function laneEntryLabel(
  providers: ReadonlyArray<ServerProvider>,
  selection: Pick<ModelSelection, "instanceId" | "model">,
): string {
  const provider = providers.find((entry) => entry.instanceId === selection.instanceId);
  return `${providerLabel(provider, selection.instanceId)} · ${findModel(provider, selection.model)?.name ?? selection.model}`;
}

/**
 * Why a configured lane model is absent from `provider.models`: when the local
 * CLI is behind latest, say so instead of blaming account entitlements.
 */
export function unlistedModelReason(
  provider: Pick<ServerProvider, "version" | "versionAdvisory">,
): string {
  if (provider.versionAdvisory?.status === "behind_latest") {
    const current = (provider.version ?? provider.versionAdvisory.currentVersion)
      ?.replace(/^v/i, "")
      .trim();
    const latest = provider.versionAdvisory.latestVersion?.replace(/^v/i, "").trim();
    if (current && latest) {
      return `not listed by installed CLI v${current} (update to v${latest})`;
    }
    return "not listed by installed CLI (update available)";
  }
  return "not offered by this account";
}

/** Why a lane entry cannot take a new worker now, or null when it can. */
export function laneEntryUnavailable(
  selection: ModelSelection,
  input: Pick<
    ResolveLaneRoutingInput,
    | "providers"
    | "nowMs"
    | "policy"
    | "switchAtPercent"
    | "heldSelections"
    | "limitedInstanceIds"
    | "runnableInstanceIds"
  >,
): string | null {
  const provider = input.providers.find((entry) => entry.instanceId === selection.instanceId);
  if (provider === undefined) return "not on this machine";
  const model = findModel(provider, selection.model);
  if (model === undefined) return unlistedModelReason(provider);
  const floor = input.policy.minimumTier;
  const tier = modelTier(model);
  if (floor != null && (tier === null || tierRank(tier) < tierRank(floor)))
    return `below minimum tier ${TIER_LABELS[floor]}`;
  if (input.policy.excludedProviders.includes(provider.instanceId)) return "excluded";
  if (input.runnableInstanceIds && !input.runnableInstanceIds.has(provider.instanceId))
    return "cannot run workers here";
  if (isGeminiSpendProvider(provider)) return "Gemini and Vertex are never picked automatically";
  if (
    input.heldSelections?.has(selectionKey(selection)) ||
    input.heldSelections?.has(selectionKey({ instanceId: provider.instanceId, model: model.slug }))
  )
    return "model at its usage limit";
  if (input.limitedInstanceIds?.has(provider.instanceId)) return "at its usage limit";
  if (!canTakeTurn(provider))
    return provider.auth.status === "unauthenticated" ? "signed out" : "not ready";
  const used = providerUsedPercent(provider, input.nowMs, selection.model);
  const threshold = input.switchAtPercent ?? 100;
  if (used !== null && used >= threshold) return `at ${Math.round(used)}% usage`;
  return null;
}

const PAID_API_TIER: Record<TaskRoutingSettings["paidApi"], ModelTier | null> = {
  never: null,
  economy: "economy",
  standard: "standard",
};

/**
 * Why a learned "prefer" rule the coordinator recorded may not move a worker
 * onto `selection`, or null when it may. Such a rule is not the person's
 * choice, so a model billed per token, by a paid router or with unknown
 * billing needs their consent: the model is in one of their lanes, or Auto is
 * on and its paid-API setting covers its tier, as Auto checks. With Auto off
 * that setting is hidden and has no effect, so it grants nothing. An
 * open-model route (1513) needs a lane whatever it bills, local included.
 * A rule the person made from the routing chip (`recordedBy: "person"`) is
 * never checked here.
 */
export function learnedPreferenceBillingBlock(
  selection: ModelSelection,
  input: Pick<ResolveLaneRoutingInput, "providers" | "lanes" | "policy">,
): string | null {
  const key = selectionKey(selection);
  if ([...input.lanes.complex, ...input.lanes.routine].some((entry) => selectionKey(entry) === key))
    return null;
  const provider = input.providers.find((entry) => entry.instanceId === selection.instanceId);
  if (isOpenModelRoute(provider))
    return "runs only on a track you put it on; a learned preference never picks it";
  const model = findModel(provider, selection.model);
  const billing = billingOf(provider, model);
  if (billing === "subscription" || billing === "local") return null;
  const cap = input.policy.mode === "auto" ? PAID_API_TIER[input.policy.paidApi ?? "never"] : null;
  const tier = model ? modelTier(model) : modelTier({ slug: selection.model });
  if (cap !== null && tier !== null && tierRank(tier) <= tierRank(cap)) return null;
  return billing === "unknown"
    ? "billing unknown; a learned preference never picks it"
    : "billed per token; a learned preference never picks it";
}

/**
 * The lane decision for one worker, or null when lanes have nothing to say
 * (the lane's list is empty and no usable learned preference names a model;
 * a coordinator's rule refused for billing counts as absent). A
 * matching "prefer" preference is tried before the list; an "avoid"
 * preference removes its model. The first entry that can run now wins, and
 * the next one that can is the escalation target. When none can, the
 * baseline stays and the decision says why.
 */
export interface LaneRoutingResult {
  /** First otherwise eligible row passed over for a limit, before any runnable one. */
  readonly capacityFallbackFrom?: ModelSelection;
  readonly decision: TaskRoutingDecision;
  /** Whether a lane entry can take the worker; false keeps the baseline. */
  readonly found: boolean;
  /** A prohibited baseline must never be used as an implicit fallback. */
  readonly baselineUnavailable: string | null;
  /**
   * The lane had no entry to try: without `emptyComplexDecides` the result
   * would have been null. Only set on a miss.
   */
  readonly emptyLane?: true | undefined;
  /** Why no entry could take the worker, in words; only set on a miss. */
  readonly missReason?: string | undefined;
}

/** Why an empty lane has no entry: emptied by choice, or nothing here lists a built-in model. */
export function emptyLaneReason(lane: ModelLane, lanes: ModelLanes): string {
  if (lane === "complex" && isComplexTrackEmpty(lanes)) return "the Complex track has no models";
  return lane === "complex"
    ? "no Complex model is installed here"
    : "no Daily model is installed here";
}

/**
 * Which eligible lane entry after the first spends quota about to reset
 * unused, or null. Off with the setting, for a learned "prefer" pick (it
 * names the model on purpose), and when the first entry is itself about to
 * reset with quota left.
 */
function spendExpiringQuotaFirst(
  eligible: ReadonlyArray<ModelSelection>,
  preferred: LearnedModelPreference | undefined,
  input: ResolveLaneRoutingInput,
): { readonly index: number; readonly quota: ExpiringQuota } | null {
  if (input.policy.spendExpiringQuota === false || eligible.length < 2) return null;
  if (
    preferred?.action.kind === "prefer" &&
    selectionKey(preferred.action.model) === selectionKey(eligible[0]!)
  )
    return null;
  const quotaOf = (selection: ModelSelection) => {
    const provider = input.providers.find((entry) => entry.instanceId === selection.instanceId);
    return provider === undefined ? null : expiringQuota(provider, selection.model, input.nowMs);
  };
  if (quotaOf(eligible[0]!) !== null) return null;
  for (let index = 1; index < eligible.length; index += 1) {
    const quota = quotaOf(eligible[index]!);
    if (quota !== null) return { index, quota };
  }
  return null;
}

export function resolveLaneRouting(input: ResolveLaneRoutingInput): LaneRoutingResult | null {
  const lane = classifyLane({
    task: input.task,
    hint: input.laneHint,
    classification: input.classification,
    preferences: input.preferences,
    decision: input.laneDecision,
  });
  // A coordinator's rule naming a paid model without the person's consent
  // counts as absent, so it never shadows another matching rule; the next
  // best rule, the lane list, or Auto when both are empty, decides.
  const refused: Array<{ readonly model: ModelSelection; readonly reason: string }> = [];
  const candidates = input.preferences.filter((preference) => {
    if (preference.action.kind !== "prefer" || preference.recordedBy === "person") return true;
    const reason = learnedPreferenceBillingBlock(preference.action.model, input);
    if (reason === null) return true;
    if (preferenceMatch(preference, input.task, input.classification, lane.lane) !== null)
      refused.push({ model: preference.action.model, reason });
    return false;
  });
  const preferred = bestPreference(
    candidates,
    "prefer",
    input.task,
    input.classification,
    lane.lane,
  );
  const avoided = new Set(
    input.preferences
      .filter(
        (preference) =>
          preference.action.kind === "avoid" &&
          preferenceMatch(preference, input.task, input.classification, lane.lane) !== null,
      )
      .flatMap((preference) =>
        preference.action.kind === "avoid" ? [selectionKey(preference.action.model)] : [],
      ),
  );
  const preferredModel = preferred?.action.kind === "prefer" ? preferred.action.model : undefined;
  const ordered: ModelSelection[] = [];
  const seen = new Set<string>();
  for (const selection of [
    ...(preferredModel !== undefined ? [preferredModel] : []),
    ...followNewestReleases(input.lanes[lane.lane], input.providers),
  ]) {
    const key = selectionKey(selection);
    if (seen.has(key)) continue;
    seen.add(key);
    ordered.push(selection);
  }
  const emptyLane = ordered.length === 0 && avoided.size === 0;
  if (emptyLane && !(input.emptyComplexDecides === true && lane.lane === "complex")) return null;

  const decidedAt = DateTime.formatIso(DateTime.makeUnsafe(input.nowMs));
  const skipped: string[] = [
    ...new Map(
      refused.map((entry) => [
        selectionKey(entry.model),
        `${laneEntryLabel(input.providers, entry.model)}: ${entry.reason}`,
      ]),
    ).values(),
  ];
  let capacityFallbackFrom: ModelSelection | undefined;
  const eligible: ModelSelection[] = [];
  for (const selection of ordered) {
    const label = laneEntryLabel(input.providers, selection);
    // Past the first two that can run, entries are only looked at for expiring quota.
    const noted = eligible.length < 2;
    if (avoided.has(selectionKey(selection))) {
      if (noted) skipped.push(`${label}: avoided for tasks like this`);
      continue;
    }
    const why = laneEntryUnavailable(selection, input);
    if (why !== null) {
      if (!capacityFallbackFrom && eligible.length === 0) {
        const source = input.providers.find((p) => p.instanceId === selection.instanceId);
        // Re-run the same eligibility checks without quota. Exclusions, missing
        // models, tier floors and sign-in failures are never a way back.
        if (
          source &&
          laneEntryUnavailable(selection, {
            ...input,
            heldSelections: undefined,
            limitedInstanceIds: undefined,
            providers: [{ ...source, usageLimits: undefined }],
          }) === null
        )
          capacityFallbackFrom = selection;
      }
      if (noted) skipped.push(`${label}: ${why}`);
      continue;
    }
    eligible.push(selection);
  }
  // Quota that resets soon unused goes first: the lane's first model keeps its own.
  const expiring = spendExpiringQuotaFirst(eligible, preferred, input);
  if (expiring !== null) {
    const [chosenFirst] = eligible.splice(expiring.index, 1);
    eligible.unshift(chosenFirst!);
  }
  const laneLabel = LANE_LABELS[lane.lane];
  const signals = [`lane: ${lane.lane}`, ...lane.signals, ...input.classification.signals].slice(
    0,
    12,
  );
  const usedPreference =
    preferred !== undefined && eligible[0] !== undefined && preferred.action.kind === "prefer"
      ? selectionKey(preferred.action.model) === selectionKey(eligible[0])
        ? preferred.id
        : undefined
      : undefined;
  const preferenceId = usedPreference ?? lane.preferenceId;
  const common = {
    taskClass: input.classification.taskClass,
    confidence: lane.source === "hint" ? ("hint" as const) : ("high" as const),
    baseline: input.baseline,
    signals,
    lane: lane.lane,
    ...(skipped.length === 0 ? {} : { skipped: skipped.slice(0, 8) }),
    ...(preferenceId === undefined ? {} : { preferenceId }),
    decidedAt,
  };
  const chosen = eligible[0];
  if (chosen === undefined) {
    const baselineProvider = input.providers.find(
      (provider) => provider.instanceId === input.baseline.instanceId,
    );
    const baselineDetail = billingOf(
      baselineProvider,
      findModel(baselineProvider, input.baseline.model),
    );
    const missReason =
      skipped.length > 0
        ? skipped.slice(0, 3).join("; ")
        : ordered.length === 0
          ? emptyLaneReason(lane.lane, input.lanes)
          : "nothing to try";
    const decision: TaskRoutingDecision = {
      ...common,
      moved: false,
      tier: modelTier({ slug: input.baseline.model }),
      selection: input.baseline,
      escalation: null,
      billing: taskRoutingBilling(baselineDetail),
      modelBilling: baselineDetail,
      reason: `No ${laneLabel} model can run now (${missReason}): kept ${laneEntryLabel(input.providers, input.baseline)}.`,
    };
    const baselineUnavailable = avoided.has(selectionKey(input.baseline))
      ? "avoided for tasks like this"
      : laneEntryUnavailable(input.baseline, input);
    return {
      decision,
      found: false,
      ...(capacityFallbackFrom ? { capacityFallbackFrom } : {}),
      baselineUnavailable,
      ...(emptyLane ? { emptyLane: true as const } : {}),
      missReason,
    };
  }
  const provider = input.providers.find((entry) => entry.instanceId === chosen.instanceId);
  const model = findModel(provider, chosen.model);
  const moved = selectionKey(chosen) !== selectionKey(input.baseline);
  const why =
    lane.source === "hint"
      ? "the coordinator judged it"
      : lane.source === "learned"
        ? "a learned preference says so"
        : lane.source === "decision"
          ? `the decision model judged it (${formatProbability(input.laneDecision?.probability ?? 0)})`
          : lane.signals.length > 0
            ? lane.signals.slice(0, 2).join(", ")
            : "no sign of complex work";
  const via = usedPreference !== undefined ? " (learned preference)" : "";
  const passed = skipped.length > 0 ? ` after skipping ${skipped.length}` : "";
  const spending = expiring !== null ? `, because ${describeExpiringQuota(expiring.quota)}` : "";
  const detail = billingOf(provider, model);
  const decision: TaskRoutingDecision = {
    ...common,
    moved,
    tier: model ? modelTier(model) : modelTier({ slug: chosen.model }),
    // A move keeps the launch's Ultracode on a compatible row. An unchanged model keeps its own
    // settings and takes saved speed and Ultracode where neither was selected.
    selection: moved
      ? movedTrackUltracode(
          fitCodexSpeed(
            {
              instanceId: chosen.instanceId,
              model: model?.slug ?? chosen.model,
              ...(chosen.options === undefined ? {} : { options: chosen.options }),
            },
            input.providers,
          ),
          input.baseline,
          input.providers,
        )
      : withTrackEntryCodexSpeed(
          withTrackEntryUltracode(
            fitCodexSpeed(input.baseline, input.providers),
            chosen,
            input.providers,
          ),
          chosen,
          input.providers,
        ),
    escalation: moved && input.policy.escalate ? (eligible[1] ?? null) : null,
    billing: taskRoutingBilling(detail),
    modelBilling: detail,
    reason: `${laneLabel} (${why}): ${laneEntryLabel(input.providers, chosen)}${via}${spending}${passed}.`,
  };
  return {
    decision,
    found: true,
    baselineUnavailable: null,
    ...(capacityFallbackFrom ? { capacityFallbackFrom } : {}),
  };
}

// ── Recording preferences ────────────────────────────────────────────

/**
 * The project's preference list with `next` added: a rule for the same
 * match and kind replaces the older one, and the oldest rules drop off
 * past the limit.
 */
export function withLearnedPreference(
  current: ReadonlyArray<LearnedModelPreference>,
  next: LearnedModelPreference,
  limit = MAX_LEARNED_MODEL_PREFERENCES,
): ReadonlyArray<LearnedModelPreference> {
  const sameMatch = (preference: LearnedModelPreference) =>
    preference.action.kind === next.action.kind &&
    (preference.taskClass ?? null) === (next.taskClass ?? null) &&
    (preference.lane ?? null) === (next.lane ?? null) &&
    [...preference.keywords]
      .map((word) => word.toLowerCase())
      .sort()
      .join("\u0000") ===
      [...next.keywords]
        .map((word) => word.toLowerCase())
        .sort()
        .join("\u0000") &&
    (next.action.kind !== "avoid" ||
      (preference.action.kind === "avoid" &&
        selectionKey(preference.action.model) === selectionKey(next.action.model)));
  const kept = current.filter((preference) => !sameMatch(preference));
  return [...kept, next].slice(-limit);
}

/** "Translations → Copilot managed · Claude Sonnet 5.5". */
export function describePreference(
  preference: LearnedModelPreference,
  providers: ReadonlyArray<ServerProvider>,
): string {
  const scope = [
    preference.keywords.length > 0 ? `"${preference.keywords.join('", "')}"` : null,
    preference.taskClass ?? null,
    preference.action.kind !== "lane" && preference.lane
      ? `${LANE_LABELS[preference.lane]} tasks`
      : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  const action =
    preference.action.kind === "prefer"
      ? `use ${laneEntryLabel(providers, preference.action.model)}`
      : preference.action.kind === "avoid"
        ? `avoid ${laneEntryLabel(providers, preference.action.model)}`
        : `treat as ${LANE_LABELS[preference.action.lane]}`;
  return `${scope || "Any task"}: ${action}`;
}
