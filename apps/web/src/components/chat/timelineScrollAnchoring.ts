import type { MessageId, RunId } from "@specweave-studio/contracts";

export interface TimelineRunObservation {
  readonly threadKey: string | null;
  readonly hydrated: boolean;
  readonly runId: RunId | null;
}

/** Opening a thread establishes a baseline; only later runs get new-turn framing. */
export function observeTimelineRun(
  previous: TimelineRunObservation | null,
  input: TimelineRunObservation & {
    readonly queued: boolean;
    readonly messageId: MessageId | null;
  },
): { observation: TimelineRunObservation; anchorMessageId: MessageId | null } {
  const observation = {
    threadKey: input.threadKey,
    hydrated: input.hydrated,
    runId: input.queued ? null : input.runId,
  };
  if (previous?.threadKey !== input.threadKey || !previous.hydrated) {
    return { observation, anchorMessageId: null };
  }
  if (
    !input.hydrated ||
    input.runId === null ||
    input.queued ||
    previous.runId === input.runId ||
    input.messageId === null
  ) {
    return { observation: previous, anchorMessageId: null };
  }
  return { observation, anchorMessageId: input.messageId };
}
import type { RunAttemptId } from "@specweave-studio/contracts";

// Match the titlebar fade inset so draft promotion preserves the first row's position.
export const CHAT_TIMELINE_ANCHOR_OFFSET = 24;

export type TimelineScrollMode = "following-end" | "anchoring-new-turn" | "free-scrolling";

/**
 * Whether a ready anchor may scroll the list to the turn it frames. The list
 * reports it ready again each time the turn below it grows, so once the reader
 * has scrolled away that report must not pull them back.
 */
export function shouldPositionTimelineAnchor(mode: TimelineScrollMode): boolean {
  return mode !== "free-scrolling";
}

export interface TimelineListMeasurementState {
  readonly data: readonly unknown[];
  readonly scroll: number;
  readonly scrollLength: number;
  readonly positionAtIndex: (index: number) => number | undefined;
  readonly sizeAtIndex: (index: number) => number | undefined;
}

export interface AnchoredTurnMetrics {
  readonly anchorTop: number;
  readonly lastBottom: number;
  readonly turnHeight: number;
  readonly usableViewportHeight: number;
  readonly visibleUsableBottom: number;
  readonly overflowsUsableViewport: boolean;
  readonly targetScrollToRevealEnd: number;
  readonly scrollDeltaToRevealEnd: number;
}

export function getRowBottom(state: TimelineListMeasurementState, index: number): number | null {
  const top = state.positionAtIndex(index);
  const height = state.sizeAtIndex(index);
  if (
    typeof top !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(top) ||
    !Number.isFinite(height)
  ) {
    return null;
  }

  return top + Math.max(1, height);
}

/**
 * Whether the timeline's real rows extend past the viewport left above the
 * composer. The list's own content length includes the composer inset
 * spacer, so this measures from the last row instead. Unknown row geometry
 * or an unmeasured viewport counts as fitting.
 */
export function timelineContentOverflowsViewport(
  state: TimelineListMeasurementState | undefined,
  input: { readonly composerInset: number; readonly anchorOffset: number },
): boolean {
  if (!state || !state.data || state.data.length === 0) {
    return false;
  }
  const scrollLength = state.scrollLength;
  if (typeof scrollLength !== "number" || !Number.isFinite(scrollLength) || scrollLength <= 0) {
    return false;
  }
  const lastBottom = getRowBottom(state, state.data.length - 1);
  if (lastBottom === null) {
    return false;
  }
  const visibleScrollLength = Math.max(0, scrollLength - input.composerInset - input.anchorOffset);
  return lastBottom > visibleScrollLength;
}

export function getAnchoredTurnMetrics({
  state,
  anchorIndex,
  composerOverlayHeight,
  anchorOffset,
}: {
  readonly state: TimelineListMeasurementState;
  readonly anchorIndex: number;
  readonly composerOverlayHeight: number;
  readonly anchorOffset: number;
}): AnchoredTurnMetrics | null {
  if (state.data.length === 0) {
    return null;
  }

  const boundedAnchorIndex = Math.max(0, Math.min(anchorIndex, state.data.length - 1));
  const anchorTop = state.positionAtIndex(boundedAnchorIndex);
  const lastBottom = getRowBottom(state, state.data.length - 1);
  if (typeof anchorTop !== "number" || !Number.isFinite(anchorTop) || lastBottom === null) {
    return null;
  }

  const usableViewportHeight = Math.max(
    0,
    state.scrollLength - composerOverlayHeight - anchorOffset,
  );
  const turnHeight = Math.max(0, lastBottom - anchorTop);
  const visibleUsableBottom = state.scroll + usableViewportHeight;
  const targetScrollToRevealEnd = Math.max(0, lastBottom - usableViewportHeight);
  const scrollDeltaToRevealEnd = Math.max(0, targetScrollToRevealEnd - state.scroll);

  return {
    anchorTop,
    lastBottom,
    turnHeight,
    usableViewportHeight,
    visibleUsableBottom,
    overflowsUsableViewport: turnHeight > usableViewportHeight,
    targetScrollToRevealEnd,
    scrollDeltaToRevealEnd,
  };
}

export interface RememberedTimelinePosition {
  readonly rowId: string;
  readonly offsetWithinRow: number;
  readonly atEnd: boolean;
  readonly disclosures?: {
    /** The timeline detail the toggles were made under; they invert in verbose. */
    readonly detail?: "concise" | "normal" | "verbose";
    readonly runs: ReadonlySet<RunId>;
    readonly workGroups: ReadonlySet<string>;
    readonly attempts: ReadonlySet<RunAttemptId>;
    readonly workGroupState: {
      scrollPositions: Map<string, { readonly entryId: string; readonly offset: number }>;
      expandedEntries: Set<string>;
    };
  };
}

// Scoped thread keys keep separate environments independent. Bound the session cache.
const rememberedTimelinePositions = new Map<string, RememberedTimelinePosition>();
const POSITION_LIMIT = 100;

// The row and offset also go to localStorage, so a reload, a restored window or an
// app restart returns the reader to the same row. Disclosure toggles stay in memory.
const POSITION_STORAGE_KEY = "studio:timeline-positions:v1";
const POSITION_WRITE_DELAY_MS = 400;

interface StoredTimelinePosition {
  readonly rowId: string;
  readonly offsetWithinRow: number;
  readonly atEnd: boolean;
}

let storedPositions: Map<string, StoredTimelinePosition> | null = null;
let writeTimer: ReturnType<typeof setTimeout> | null = null;

function positionStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function isStoredPosition(value: unknown): value is StoredTimelinePosition {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.rowId === "string" &&
    typeof entry.offsetWithinRow === "number" &&
    Number.isFinite(entry.offsetWithinRow) &&
    typeof entry.atEnd === "boolean"
  );
}

function readStoredPositions(): Map<string, StoredTimelinePosition> {
  const positions = new Map<string, StoredTimelinePosition>();
  try {
    const raw = positionStorage()?.getItem(POSITION_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed))
      for (const item of parsed.slice(-POSITION_LIMIT))
        if (Array.isArray(item) && typeof item[0] === "string" && isStoredPosition(item[1]))
          positions.set(item[0], {
            rowId: item[1].rowId,
            offsetWithinRow: item[1].offsetWithinRow,
            atEnd: item[1].atEnd,
          });
  } catch {
    // A corrupt or unreadable entry only costs the saved positions.
  }
  return positions;
}

function loadStoredPositions(): Map<string, StoredTimelinePosition> {
  storedPositions ??= readStoredPositions();
  return storedPositions;
}

function putPosition(
  positions: Map<string, StoredTimelinePosition>,
  threadKey: string,
  position: StoredTimelinePosition,
) {
  positions.delete(threadKey);
  positions.set(threadKey, position);
  while (positions.size > POSITION_LIMIT) {
    const oldest = positions.keys().next().value;
    if (oldest === undefined) break;
    positions.delete(oldest);
  }
}

// Positions changed here since the last write. Each write starts from what is
// stored now, so another window's positions are kept, not overwritten.
const pendingPositions = new Map<string, StoredTimelinePosition>();

function writeStoredPositions() {
  writeTimer = null;
  if (pendingPositions.size === 0) return;
  const merged = readStoredPositions();
  for (const [threadKey, position] of pendingPositions) putPosition(merged, threadKey, position);
  pendingPositions.clear();
  storedPositions = merged;
  try {
    positionStorage()?.setItem(POSITION_STORAGE_KEY, JSON.stringify([...merged]));
  } catch {
    // Quota or a disabled store: positions stay for this session only.
  }
}

/** Writes a pending position now; the page is about to go away. */
export function flushTimelinePositions() {
  if (writeTimer === null) return;
  clearTimeout(writeTimer);
  writeStoredPositions();
}

if (typeof window !== "undefined") window.addEventListener("pagehide", flushTimelinePositions);

export function readTimelinePosition(threadKey: string): RememberedTimelinePosition | undefined {
  return rememberedTimelinePositions.get(threadKey) ?? loadStoredPositions().get(threadKey);
}

export function rememberTimelinePosition(threadKey: string, position: RememberedTimelinePosition) {
  rememberedTimelinePositions.delete(threadKey);
  rememberedTimelinePositions.set(threadKey, position);
  if (rememberedTimelinePositions.size > POSITION_LIMIT) {
    const oldest = rememberedTimelinePositions.keys().next().value;
    if (oldest !== undefined) rememberedTimelinePositions.delete(oldest);
  }
  const stored = loadStoredPositions();
  const previous = stored.get(threadKey);
  if (
    previous?.rowId === position.rowId &&
    previous.atEnd === position.atEnd &&
    Math.abs(previous.offsetWithinRow - position.offsetWithinRow) < 1
  )
    return;
  const next = {
    rowId: position.rowId,
    offsetWithinRow: position.offsetWithinRow,
    atEnd: position.atEnd,
  };
  putPosition(stored, threadKey, next);
  pendingPositions.set(threadKey, next);
  writeTimer ??= setTimeout(writeStoredPositions, POSITION_WRITE_DELAY_MS);
}
