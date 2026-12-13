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
 * moves up to Fable, and review work keeps the Review track. A free model
 * (GPT-6 Luna) and an open-model route are left out, as the non-Tracks chain
 * leaves them out for hard work; both stay a manual choice on the limit card.
 * The thread's track state is untouched, so a machine that still has the
 * Complex track takes the thread first when the project hands off on limits.
 *
 * @module dailyContinuation
 */
import type {
  ModelLane,
  ModelLanes,
  ModelSelection,
  ServerProvider,
} from "@specweave-studio/contracts";
import { ADVERSARIAL_REVIEW_TITLE_PREFIX } from "./adversarialReview.ts";
import { tierOfModel } from "./modelTiers.ts";
import { isFreeTrackModel } from "./modelTracks.ts";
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

/** Whether a stopped Tracks thread may continue on the Daily track once its own is out. */
export function crossesToDaily(input: {
  readonly threadModelMode?: "tracks" | "model" | undefined;
  readonly review?: boolean | undefined;
  readonly lane?: ModelLane | undefined;
  readonly modelLanes?: ModelLanes | null | undefined;
  readonly currentModel?: string | undefined;
}): boolean {
  return (
    input.threadModelMode === "tracks" && input.review !== true && ownTrackLane(input) === "complex"
  );
}

/** Whether a Daily entry may take Complex work by itself: never free, never an open-model route. */
export function dailyEntryTakesComplexWork(
  selection: ModelSelection,
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "openModelPreset">>,
): boolean {
  if (isFreeTrackModel({ slug: selection.model })) return false;
  return !isOpenModelRoute(providers.find((entry) => entry.instanceId === selection.instanceId));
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
