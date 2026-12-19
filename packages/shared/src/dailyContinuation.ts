/**
 * Complex work that runs out continues on Daily (1579). On a Tracks project a
 * thread falls back along its own track only, so a thread on Fable 5.2 whose
 * Fable weekly limit was spent had nowhere to go once GPT-6.2 Astra had no
 * fresh usage read: it waited days for the reset while Opus 5.5 on the same
 * Claude account had room. The owner's rule (November 30, 2026): one model's
 * limit never blocks a thread while another model can take it.
 *
 * So, after every Complex entry (and before the thread waits), the resolver
 * tries the Daily track in its order. Only Complex crosses: Daily work never
 * moves up to Fable, and review work keeps the Review track. An open-model
 * route and a held source (billed per use, unknown billing, Gemini spend) are
 * left out so billing constraints hold; free models on Daily stay in Daily's
 * configured order (owner decision, December 19, 2026). The thread's track
 * state is untouched, so a machine that still has the Complex track takes the
 * thread first when the project hands off on limits.
 *
 * The "Use Daily when Complex has no model" switch (1934, on unless set to
 * false) gates the crossing. It also lets a launch of complex work start on
 * the Daily entries that may take it when no Complex entry can run. With
 * the switch off, complex work never moves to Daily by itself.
 *
 * @module dailyContinuation
 */
import {
  complexFallsBackToDaily,
  type ModelLane,
  type ModelLanes,
  type ModelSelection,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { ADVERSARIAL_REVIEW_TITLE_PREFIX } from "./adversarialReview.ts";
import { tierOfModel } from "./modelTiers.ts";
import { isHeldSource } from "./modelTracks.ts";
import { isOpenModelRoute } from "./openModelPresets.ts";

/**
 * The track a Tracks thread falls back along first: the lane it was routed
 * on, else the track that lists its model, else Daily. Mirrors the first
 * lane of the tier chain (`tierFallbackChain`).
 */
export function ownTrackLane(input: {
  readonly lane?: ModelLane | undefined;
  readonly modelLanes?: ModelLanes | null | undefined;
  readonly currentModel?: string | undefined;
}): ModelLane {
  return input.lane ?? tierOfModel(input.modelLanes, input.currentModel) ?? "routine";
}

/**
 * Whether a stopped Tracks thread may continue on the Daily track once its own
 * is out: Complex work, not a review, with the Daily fallback switch on.
 */
export function crossesToDaily(input: {
  readonly threadModelMode?: "tracks" | "model" | undefined;
  readonly review?: boolean | undefined;
  readonly lane?: ModelLane | undefined;
  readonly modelLanes?: ModelLanes | null | undefined;
  readonly currentModel?: string | undefined;
}): boolean {
  return (
    input.threadModelMode === "tracks" &&
    input.review !== true &&
    ownTrackLane(input) === "complex" &&
    complexFallsBackToDaily(input.modelLanes)
  );
}

/**
 * Whether a Daily entry may take Complex work by itself: never an open-model
 * route, never a held source (billed per use, unknown billing, Gemini spend),
 * even one the person saved on Daily. Free models in Daily's order are
 * included. Launch and limit crossing read the same rule.
 */
export function dailyEntryTakesComplexWork(
  selection: ModelSelection,
  providers: ReadonlyArray<ServerProvider>,
): boolean {
  const provider = providers.find((entry) => entry.instanceId === selection.instanceId);
  if (isOpenModelRoute(provider)) return false;
  return provider === undefined || !isHeldSource(provider, selection.model);
}

const entryKey = (selection: Pick<ModelSelection, "instanceId" | "model">) =>
  `${selection.instanceId}\u0000${selection.model}`;

/**
 * The Daily entries, in Daily's order, that a launch may start complex work on
 * when no Complex entry can run: never an open-model route or a held source
 * (billed per use, unknown billing, Gemini spend), even one the person saved
 * on Daily. Free models in Daily's order are included. An entry Complex
 * already lists is left out: it was tried there. An entry on a source this
 * machine does not list stays, so routing can say why it cannot run.
 */
export function dailyForComplexWork(
  lanes: Pick<ModelLanes, "complex" | "routine">,
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<ModelSelection> {
  const complex = new Set(lanes.complex.map(entryKey));
  return lanes.routine.filter(
    (selection) =>
      !complex.has(entryKey(selection)) && dailyEntryTakesComplexWork(selection, providers),
  );
}

/**
 * Every entry complex work may run on, in order: the Complex entries, then,
 * with the Daily fallback switch on, the Daily entries that may take complex
 * work (`dailyForComplexWork`). With the switch off, the Complex entries only.
 */
export function complexWorkEntries(
  lanes: ModelLanes,
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<ModelSelection> {
  if (!complexFallsBackToDaily(lanes)) return lanes.complex;
  return [...lanes.complex, ...dailyForComplexWork(lanes, providers)];
}

/**
 * The entries a thread on `lane` can run on here, judged for a limit hand off:
 * the track's own. A Complex track with no entries here (emptied by choice,
 * or no Complex model installed) adds the Daily entries that may take complex
 * work when the switch is on (`complexWorkEntries`), so a Complex thread
 * running on Daily is not "out here" while Daily has room (1934 AC-06). A
 * Complex track with entries stays its own: when those are spent, a machine
 * that still has Complex takes the thread first (1579).
 */
export function trackEntriesHere(
  lane: ModelLane,
  lanes: ModelLanes,
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<ModelSelection> {
  if (lane === "routine" || lanes.complex.length > 0) return lanes[lane];
  return complexWorkEntries(lanes, providers);
}

/**
 * A review thread may fall back along the Review track; any other work never
 * does, and review work never crosses to Daily. Review threads started before
 * the routing marker existed carry only the title the review launcher gives
 * them (`Adversarial review: ...`). The server's sweep and the usage-limit
 * card read the same rule, so the card never promises a move the server
 * declines.
 */
export function isReviewWork(thread: {
  readonly routing?:
    | { readonly taskClass?: string | null | undefined; readonly reviewFamily?: unknown }
    | null
    | undefined;
  readonly title?: string | null | undefined;
}): boolean {
  return (
    thread.routing?.taskClass === "review" ||
    thread.routing?.reviewFamily !== undefined ||
    (thread.routing == null && thread.title?.startsWith(ADVERSARIAL_REVIEW_TITLE_PREFIX) === true)
  );
}
