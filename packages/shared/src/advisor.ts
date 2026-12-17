/**
 * The advisor: which model reviews a running thread's work, and by which
 * route. A Claude thread advised by a Claude model at least as capable uses
 * Claude's own advisor (Anthropic reads the whole conversation inside the
 * same request); every other pair goes through the studio-code `advisor`
 * tool, which sends a budgeted brief to a child session. The order is the
 * saved advisor model, then the project's Complex track, walked by the
 * fallback system, so sign-in, usage, per-token billing and exclusions follow
 * the same rules as a limited thread's fallback.
 *
 * @module advisor
 */
import type {
  AdvisorSettings,
  ModelLane,
  ModelLanes,
  ModelSelection,
  ProviderInstanceId,
  ServerProvider,
  ThreadAdvisorMode,
} from "@specweave-studio/contracts";

import { isAdversarialReviewThreadTitle, usageNeverRead } from "./adversarialReview.ts";
import { describeModel, isSameModel, sameModelOn } from "./modelIdentity.ts";
import { fallbackSelectionKey } from "./modelTiers.ts";
import { modelFamily } from "./modelVendor.ts";
import { launchTrackLanes } from "./modelTracks.ts";
import {
  describeFallbackOrder,
  type ExcludedFallbackModel,
  type FallbackOrderUnavailable,
  isExcludedFallbackModel,
  isGeminiSpendProvider,
  isPaidModelOn,
  isPerTokenProvider,
  isUnknownBillingAgent,
  usageResetAt,
} from "./providerFallback.ts";

// ── Is the advisor on for this thread ────────────────────────────────

export interface ThreadAdvisorState {
  readonly enabled: boolean;
  /** Whose choice it is: the thread's own, or the project and machine setting. */
  readonly source: "thread" | "settings";
}

/**
 * Whether a thread may consult: its own choice when it made one, else the
 * project's setting (already merged over the machine's).
 */
export function threadAdvisorState(
  mode: ThreadAdvisorMode | null | undefined,
  settings: Pick<AdvisorSettings, "enabled">,
): ThreadAdvisorState {
  if (mode === "on" || mode === "off") return { enabled: mode === "on", source: "thread" };
  return { enabled: settings.enabled, source: "settings" };
}

/** What marks a thread as review work: its routing or its review title. */
export interface AdvisorThreadKind {
  readonly title?: string | undefined;
  readonly routing?:
    | {
        readonly taskClass?: string | undefined;
        readonly lane?: ModelLane | undefined;
        readonly reviewFamily?: string | undefined;
        readonly reviewAuthorFamily?: string | undefined;
        readonly reviewModel?: string | undefined;
      }
    | null
    | undefined;
}

/**
 * Whether a thread is a review: launched as one (`taskClass` "review") or an
 * automatic adversarial review by its title. A review is already the second
 * opinion, so it does not also consult the advisor.
 */
export function isReviewThreadForAdvisor(thread: AdvisorThreadKind): boolean {
  return (
    thread.routing?.taskClass === "review" ||
    (thread.title !== undefined && isAdversarialReviewThreadTitle(thread.title))
  );
}

/**
 * The thread's advisor choice as every gate reads it: its own choice when it
 * made one, else "off" for a review thread, else none (follow the project).
 * A review's "off" counts as the thread's own, so Claude's own advisor is
 * switched off too rather than left to the person's Claude setting.
 */
export function effectiveThreadAdvisorMode(
  thread: AdvisorThreadKind & { readonly advisorMode?: ThreadAdvisorMode | null | undefined },
): ThreadAdvisorMode | null {
  if (thread.advisorMode === "on" || thread.advisorMode === "off") return thread.advisorMode;
  return isReviewThreadForAdvisor(thread) ? "off" : null;
}

// ── The advisor order ────────────────────────────────────────────────

export interface AdvisorOrderInput {
  /** Only brief callers with a known thread can opt into the quota exception. */
  readonly origin?: AdvisorThreadKind;
  readonly longWaitFallback?: boolean | undefined;
  readonly confirmedResets?: ReadonlyMap<string, number> | undefined;
  readonly providers: ReadonlyArray<ServerProvider>;
  /** The saved advisor model, tried first; null starts with the Complex track. */
  readonly model: ModelSelection | null;
  /** The project's saved tracks (`modelLanes`); an empty Complex track uses the built-in one. */
  readonly lanes: ModelLanes | null | undefined;
  /** The saved Sources order (`defaultModelProviders`): which source of a model is tried first. */
  readonly sourceOrder?: ReadonlyArray<ProviderInstanceId> | undefined;
}

/**
 * The advisor order: the saved model, then the project's Complex track with
 * each model on every account that runs it, in the saved Sources order (see
 * `launchTrackLanes`). The Review track is never in it: the reviewer of a
 * finished feature does not also steer the work. Built-in entries and added
 * accounts are never billed per token or with unknown billing. Duplicates
 * keep their first place.
 */
export function advisorOrder(input: AdvisorOrderInput): ReadonlyArray<ModelSelection> {
  const complex = launchTrackLanes(input.lanes, input.providers, input.sourceOrder).complex;
  const seen = new Set<string>();
  return [...(input.model === null ? [] : [input.model]), ...complex].filter((entry) => {
    const key = fallbackSelectionKey(entry);
    return seen.has(key) ? false : (seen.add(key), true);
  });
}

/** The entries the person chose: the saved advisor model and a saved Complex track. */
function chosenAdvisorEntries(input: AdvisorOrderInput): ReadonlySet<string> {
  return new Set(
    [...(input.model === null ? [] : [input.model]), ...(input.lanes?.complex ?? [])].map(
      fallbackSelectionKey,
    ),
  );
}

/** Why an entry of the advisor order was passed over. */
export type AdvisorSkipReason = FallbackOrderUnavailable | "same-model" | "unknown-billing";

export interface AdvisorSkip {
  readonly selection: ModelSelection;
  readonly reason: AdvisorSkipReason;
}

export interface AdvisorResolution {
  /** The model that advises, or null when no entry can. */
  readonly advisor: ModelSelection | null;
  /** Entries passed over before the advisor, in order, with why. */
  readonly skipped: ReadonlyArray<AdvisorSkip>;
}

/**
 * The first entry of the advisor order that can run now and is not the
 * thread's own model, except during a confirmed long quota wait. Only the saved advisor model and a saved Complex track count
 * as consent to Gemini spend or unknown billing; the built-in order never
 * picks either. As for reviewers, an entry whose usage was never read keeps
 * its place, and a stale reading yields to an entry with known room.
 */
export function resolveAdvisor(
  input: AdvisorOrderInput & {
    /** The model the consulting thread runs on. */
    readonly thread: ModelSelection;
    readonly excludedModels?: ReadonlyArray<ExcludedFallbackModel> | undefined;
    readonly nowMs: number;
    /** A runtime refusal does not authorize switching to metered billing. */
    readonly automaticRetry?: boolean;
    readonly heldSelections?: ReadonlySet<string> | undefined;
    readonly limitedInstanceIds?: ReadonlySet<string> | undefined;
  },
): AdvisorResolution {
  const providerOf = (selection: Pick<ModelSelection, "instanceId">) =>
    input.providers.find((provider) => provider.instanceId === selection.instanceId);
  const threadNames = describeModel(providerOf(input.thread), input.thread.model);
  const entries = describeFallbackOrder({
    providers: input.providers,
    currentInstanceId: input.thread.instanceId,
    currentModel: input.thread.model,
    rule: {
      providerLimitFallbackModels: advisorOrder(input),
      providerLimitFallbackModelSelection: null,
      providerLimitExcludedModels: input.excludedModels ?? [],
    },
    nowMs: input.nowMs,
  });
  const named = chosenAdvisorEntries(input);
  const longWait = (reset: number | null | undefined) =>
    reset != null && Number.isFinite(reset) && reset - input.nowMs > 30 * 60_000;
  const skipped: AdvisorSkip[] = [];
  const quotaRoute = (prior: readonly AdvisorSkip[]): AdvisorResolution | null => {
    const skipped = [...prior];
    const origin = input.origin;
    if (
      !origin ||
      input.longWaitFallback === false ||
      isReviewThreadForAdvisor(origin) ||
      origin.routing?.reviewFamily !== undefined ||
      origin.routing?.reviewAuthorFamily !== undefined ||
      origin.routing?.reviewModel !== undefined
    )
      return null;
    const lanes = launchTrackLanes(input.lanes, input.providers, input.sourceOrder, input.nowMs);
    const names = (s: ModelSelection) => describeModel(providerOf(s), s.model);
    const matches = (s: ModelSelection) => isSameModel(names(s), threadNames);
    const daily = lanes.routine.some(matches);
    const complex = lanes.complex.some(matches);
    const lane = origin.routing?.lane ?? (daily === complex ? null : daily ? "routine" : "complex");
    const family = modelFamily(threadNames);
    const alternatives =
      lane === null
        ? []
        : lanes[lane].filter((s) => {
            const other = modelFamily(names(s));
            return family !== "other" && other !== "other" && other !== family && !matches(s);
          });
    // Re-evaluate even the working account. "current" would otherwise hide
    // exclusions, billing, a full window or a missing grant.
    const candidates = describeFallbackOrder({
      providers: input.providers,
      currentInstanceId: input.thread.instanceId,
      currentModel: input.thread.model,
      includeCurrent: true,
      rule: {
        providerLimitFallbackModels: [...alternatives, input.thread],
        providerLimitFallbackModelSelection: null,
        providerLimitExcludedModels: input.excludedModels ?? [],
      },
      nowMs: input.nowMs,
      limitedInstanceIds: input.limitedInstanceIds,
    });
    let stale: AdvisorResolution | null = null;
    for (const { selection, provider, unavailable } of candidates) {
      const key = fallbackSelectionKey(selection);
      const reason =
        input.heldSelections?.has(key) || longWait(input.confirmedResets?.get(key))
          ? "limited"
          : isPaidModelOn(provider, selection.model)
            ? "per-token"
            : isUnknownBillingAgent(provider, selection.model)
              ? "unknown-billing"
              : unavailable;
      if (reason === null || (reason === "unverified" && usageNeverRead(provider)))
        return { advisor: selection, skipped };
      if (reason === "unverified") stale ??= { advisor: selection, skipped: [...skipped] };
      skipped.push({ selection, reason });
    }
    return stale;
  };
  const assessed = entries.map((entry) => {
    const { selection, provider, unavailable } = entry;
    const key = fallbackSelectionKey(selection);
    const names = describeModel(provider, selection.model);
    const sameModel = unavailable === "current" || isSameModel(threadNames, names);
    const paid = isPaidModelOn(provider, selection.model);
    const unknown = isUnknownBillingAgent(provider, selection.model);
    // Apply transient holds only after checking the source is still eligible.
    const held =
      input.heldSelections?.has(key) || input.limitedInstanceIds?.has(selection.instanceId);
    const reason: AdvisorSkipReason | null = sameModel
      ? "same-model"
      : (!named.has(key) && isGeminiSpendProvider(provider)) || (input.automaticRetry && paid)
        ? "per-token"
        : unavailable !== null && unavailable !== "unverified"
          ? unavailable
          : !named.has(key) && unknown
            ? "unknown-billing"
            : held
              ? "limited"
              : unavailable;
    const usableReason = reason === "unverified" && usageNeverRead(provider) ? null : reason;
    const waiting =
      (reason === "limited" || reason === "full") &&
      !paid &&
      !unknown &&
      provider?.enabled &&
      provider.installed &&
      provider.status === "ready" &&
      !isExcludedFallbackModel(input.excludedModels, selection.instanceId, selection.model) &&
      (longWait(input.confirmedResets?.get(key)) ||
        (reason === "full" &&
          longWait(entry.resetAt ?? usageResetAt(provider, 100, input.nowMs, selection.model))));
    return { selection, names, reason: usableReason, waiting, paid, unknown };
  });
  let unverified: ModelSelection | null = null;
  let triedQuota = false;
  for (const { selection, names, reason, waiting } of assessed) {
    if (reason === null) return { advisor: selection, skipped };
    if (reason === "unverified") unverified ??= selection;
    skipped.push({ selection, reason });
    if (!waiting || triedQuota || !input.origin || input.longWaitFallback === false) continue;
    // A quota on one account need not displace the chosen advisor model.
    if (
      assessed.some(
        (candidate) =>
          candidate.reason === null &&
          !candidate.paid &&
          !candidate.unknown &&
          isSameModel(names, candidate.names),
      )
    )
      continue;
    triedQuota = true;
    const result = quotaRoute(skipped);
    if (result) return result;
    // An exhausted track must not erase the rest of the normal advisor order.
  }
  if (unverified !== null) {
    const target = fallbackSelectionKey(unverified);
    const index = skipped.findIndex((skip) => fallbackSelectionKey(skip.selection) === target);
    return { advisor: unverified, skipped: skipped.slice(0, index) };
  }
  return { advisor: null, skipped };
}

/** Short words for a skip reason, for refusals and notices. */
export const ADVISOR_SKIP_NOTES: Record<AdvisorSkipReason, string> = {
  "same-model": "the model this thread runs on",
  current: "the model this thread runs on",
  missing: "not offered by that provider",
  limited: "at its usage limit",
  "signed-out": "signed out",
  "per-token": "billed per token",
  full: "usage full",
  "too-small": "context too small",
  unverified: "usage unknown",
  "not-ready": "not ready on this machine",
  excluded: "kept out of automatic use",
  "unknown-billing": "billing unknown; save it as the advisor model to use it",
};

// ── Claude's own advisor ─────────────────────────────────────────────

/**
 * Claude models from least to most capable, as Anthropic's advisor tool
 * documentation lists the supported pairs ("Model compatibility",
 * platform.claude.com/docs/en/agents-and-tools/tool-use/advisor-tool): an
 * advisor must be Claude Sonnet 4.6 or more capable, and at least as capable
 * as the model it advises. Models on one line may advise each other. A model
 * missing here is never paired.
 */
const CLAUDE_CAPABILITY_ORDER: ReadonlyArray<ReadonlyArray<string>> = [
  ["claude-haiku-4-5"],
  ["claude-sonnet-4-6"],
  ["claude-opus-4-6"],
  ["claude-sonnet-5", "claude-haiku-5-5"],
  ["claude-opus-4-7", "claude-opus-4-8"],
  ["claude-sonnet-5-5"],
  ["claude-opus-5", "claude-opus-5-5", "claude-fable-5", "claude-mythos-5"],
  ["claude-fable-5-1", "claude-mythos-5-1"],
  ["claude-fable-5-2", "claude-mythos-5-2"],
];
const CLAUDE_CAPABILITY_BY_SLUG = new Map(
  CLAUDE_CAPABILITY_ORDER.flatMap((slugs, level) => slugs.map((slug) => [slug, level] as const)),
);
/** Claude Sonnet 4.6: the least capable model that may advise. */
const MIN_CLAUDE_ADVISOR_LEVEL = 1;

/** The slug without a context-window tag (`[1m]`) or a dated snapshot suffix. */
function canonicalClaudeSlug(slug: string): string {
  return slug
    .trim()
    .toLowerCase()
    .replace(/\[[^\]]*\]$/u, "")
    .replace(/-\d{8}$/u, "")
    .replace(/(\d)\.(\d)/gu, "$1-$2");
}

/** Where a Claude model stands in the capability order, or null when it is not listed. */
export function claudeCapabilityLevel(slug: string): number | null {
  return CLAUDE_CAPABILITY_BY_SLUG.get(canonicalClaudeSlug(slug)) ?? null;
}

/**
 * Whether Claude's own advisor accepts `advisor` for a thread on `thread`.
 * Models of equal capability may advise each other, and a model may advise
 * itself, as Anthropic allows; `preferredAdvisor` decides when that happens.
 */
export function claudeAdvisorPairAllowed(thread: string, advisor: string): boolean {
  const threadLevel = claudeCapabilityLevel(thread);
  const advisorLevel = claudeCapabilityLevel(advisor);
  if (threadLevel === null || advisorLevel === null) return false;
  return advisorLevel >= MIN_CLAUDE_ADVISOR_LEVEL && advisorLevel >= threadLevel;
}

/**
 * The first entry of the advisor order, whatever its usage says. A thread on
 * the model that heads the order is advised by that same model: it reads the
 * whole conversation fresh, and the measured same-model consults changed the
 * thread's course more often than a stronger model's (increment 1420).
 * Claude's own advisor is chosen from this, not from `resolveAdvisor`: a
 * choice that followed live usage would restart the Claude session each time
 * a reading changed.
 */
export function preferredAdvisor(input: AdvisorOrderInput): ModelSelection | null {
  return advisorOrder(input)[0] ?? null;
}

/**
 * The model Claude's own advisor would run for this thread, as the thread's
 * account spells it, or null when the pair must use the studio-code tool:
 * the thread is not on Claude Code signed in to a plan, the advisor is not a
 * Claude model that account lists, or Anthropic does not support the pair.
 */
export function claudeBuiltInAdvisorModel(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly thread: ModelSelection;
  /** From `preferredAdvisor`. */
  readonly advisor: ModelSelection | null;
}): string | null {
  if (input.advisor === null) return null;
  const threadProvider = input.providers.find(
    (provider) => provider.instanceId === input.thread.instanceId,
  );
  if (threadProvider === undefined || threadProvider.driver !== "claudeAgent") return null;
  // An API key, a proxy token or Bedrock bills each advisor read per token.
  if (isPerTokenProvider(threadProvider)) return null;
  const advisorProvider = input.providers.find(
    (provider) => provider.instanceId === input.advisor!.instanceId,
  );
  if (advisorProvider?.driver !== "claudeAgent") return null;
  // The advisor runs on the thread's own account, under that account's name for it.
  const slug = sameModelOn(threadProvider, describeModel(advisorProvider, input.advisor.model));
  if (slug === undefined) return null;
  return claudeAdvisorPairAllowed(input.thread.model, slug) ? slug : null;
}

/** Who answers a thread's consults, for the thread's Advisor row. */
export interface ThreadAdvisorPreview {
  /** The model the next consult goes to, or null when no model can advise now. */
  readonly advisor: ModelSelection | null;
  /** The advisor runs the same model as the thread. */
  readonly sameModel: boolean;
  /**
   * For a thread on Claude's own advisor: the model a consult goes to once the
   * context passes the limit and the brief takes over; null when it is the
   * same advisor or none.
   */
  readonly pastLimit: ModelSelection | null;
}

/**
 * Who answers a thread's consults, read with the same functions the session
 * and the `advisor` tool use, so the row and the run never disagree. It does
 * not read the live context size: a Claude thread gets Claude's own advisor
 * first, and `pastLimit` names who takes over past the limit.
 */
export function threadAdvisorPreview(
  input: AdvisorOrderInput & {
    readonly thread: ModelSelection;
    readonly claudeBuiltIn: boolean;
    readonly excludedModels?: ReadonlyArray<ExcludedFallbackModel> | undefined;
    readonly nowMs: number;
    readonly limitedInstanceIds?: ReadonlySet<string> | undefined;
  },
): ThreadAdvisorPreview {
  const brief = resolveAdvisor(input).advisor;
  const preferred = input.claudeBuiltIn ? preferredAdvisor(input) : null;
  const builtIn = claudeBuiltInAdvisorModel({
    providers: input.providers,
    thread: input.thread,
    advisor: preferred,
  });
  if (preferred === null || builtIn === null) {
    return {
      advisor: brief,
      sameModel:
        brief !== null && fallbackSelectionKey(brief) === fallbackSelectionKey(input.thread),
      pastLimit: null,
    };
  }
  const names = (selection: ModelSelection) =>
    describeModel(
      input.providers.find((provider) => provider.instanceId === selection.instanceId),
      selection.model,
    );
  return {
    advisor: preferred,
    sameModel: isSameModel(names(input.thread), names(preferred)),
    pastLimit: brief !== null && !isSameModel(names(brief), names(preferred)) ? brief : null,
  };
}

export type AdvisorRoute = "built-in" | "studio";

/**
 * Which route a Claude thread that may use Claude's own advisor takes for its
 * next turn. Claude's advisor reads the whole context again on every call, so
 * a thread past `limit` tokens moves to the budgeted brief, and comes back
 * only under half the limit so it does not flip at the edge. An unknown size
 * keeps the previous route.
 */
export function advisorRouteForContext(input: {
  readonly contextTokens: number | null | undefined;
  readonly limit: number;
  readonly previous: AdvisorRoute | null | undefined;
}): AdvisorRoute {
  const tokens = input.contextTokens;
  if (tokens === null || tokens === undefined) return input.previous ?? "built-in";
  if (input.previous === "studio") return tokens < input.limit / 2 ? "built-in" : "studio";
  return tokens < input.limit ? "built-in" : "studio";
}

/**
 * What a Claude session is told about its own advisor:
 * - `inherit`: nothing, so the person's own Claude setting applies.
 * - `disable`: the built-in advisor is switched off for the session.
 * - `model`: the built-in advisor runs on `model`.
 */
export type ClaudeSessionAdvisor =
  | { readonly kind: "inherit" }
  | { readonly kind: "disable" }
  | { readonly kind: "model"; readonly model: string };

/**
 * A Claude session never gets two advisors, and never one the thread turned
 * off. An advisor child and a thread that chose "off" have theirs switched
 * off whatever the person's Claude settings say. With the advisor off in
 * settings and no thread choice, nothing is passed. With it on, the session
 * gets Claude's own advisor when the pair and the context allow it, and has
 * it switched off otherwise, since the studio-code tool advises instead.
 */
export function claudeSessionAdvisor(input: {
  readonly advisorChild: boolean;
  readonly mode: ThreadAdvisorMode | null | undefined;
  readonly settings: Pick<AdvisorSettings, "enabled" | "claudeBuiltIn" | "builtInContextLimit">;
  /** From `claudeBuiltInAdvisorModel`; null when the pair must use the studio-code tool. */
  readonly builtInModel: string | null;
  readonly contextTokens: number | null | undefined;
  readonly previousRoute: AdvisorRoute | null | undefined;
}): ClaudeSessionAdvisor {
  if (input.advisorChild) return { kind: "disable" };
  const state = threadAdvisorState(input.mode, input.settings);
  if (!state.enabled) return state.source === "thread" ? { kind: "disable" } : { kind: "inherit" };
  if (!input.settings.claudeBuiltIn || input.builtInModel === null) return { kind: "disable" };
  const route = advisorRouteForContext({
    contextTokens: input.contextTokens,
    limit: input.settings.builtInContextLimit,
    previous: input.previousRoute,
  });
  return route === "built-in" ? { kind: "model", model: input.builtInModel } : { kind: "disable" };
}

// ── Guidance ─────────────────────────────────────────────────────────

/**
 * What a thread is told when its advisor is on. Written for any provider:
 * a Claude session with Claude's own advisor has a built-in `advisor` tool,
 * everything else has the studio-code one.
 */
export const ADVISOR_GUIDANCE = [
  "## Advisor",
  "A stronger model can review your work on request. If your tool list has a built-in `advisor` tool, use that; otherwise call the studio-code `advisor` tool. Neither needs arguments.",
  "- Ask once you have looked around and understand the task, before the substantive work begins.",
  "- Ask again before you report the work as done. Save your results first (write the files, commit), so nothing is lost while you wait.",
  "- Ask when you are stuck, or before you change approach.",
  "Treat the answer as a strong second opinion. Where it disagrees with something you checked yourself, name the evidence and settle the conflict, with one more consult if needed, instead of quietly switching. A short task with an obvious next step needs no consult. Consults are limited per run, so spend them where a wrong turn would cost the most.",
].join("\n");

/** The guidance paragraph, or null when the thread's advisor is off. */
export function advisorGuidance(input: {
  readonly mode: ThreadAdvisorMode | null | undefined;
  readonly settings: Pick<AdvisorSettings, "enabled">;
  /** An advisor child is never told to consult. */
  readonly advisorChild?: boolean | undefined;
}): string | null {
  if (input.advisorChild === true) return null;
  return threadAdvisorState(input.mode, input.settings).enabled ? ADVISOR_GUIDANCE : null;
}
