/**
 * Persists Board scroll positions per open column, horizontal columns track,
 * and stacked list container across 30s refreshes, card moves, detail view
 * open/close, and tab switches for the same project. Resets only when the
 * search query or project changes.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, type UIEvent } from "react";

import type { BoardGroupId } from "../../../studio/projectBoardModel";

const STORAGE_PREFIX = "studio:board-scroll:v1:";

export interface BoardScrollSnapshot {
  columns: Record<string, number>;
  columnsLeft: number;
  stackTop: number;
}

function emptySnapshot(): BoardScrollSnapshot {
  return { columns: {}, columnsLeft: 0, stackTop: 0 };
}

function storageKey(environmentId: string, projectId: string): string {
  return `${STORAGE_PREFIX}${environmentId}:${projectId}`;
}

function readPersistedScroll(key: string): BoardScrollSnapshot {
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return emptySnapshot();
    const parsed = JSON.parse(raw) as Partial<BoardScrollSnapshot>;
    const columns: Record<string, number> = {};
    if (parsed.columns && typeof parsed.columns === "object") {
      for (const [group, value] of Object.entries(parsed.columns)) {
        if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
          columns[group] = value;
        }
      }
    }
    return {
      columns,
      columnsLeft:
        typeof parsed.columnsLeft === "number" &&
        Number.isFinite(parsed.columnsLeft) &&
        parsed.columnsLeft >= 0
          ? parsed.columnsLeft
          : 0,
      stackTop:
        typeof parsed.stackTop === "number" &&
        Number.isFinite(parsed.stackTop) &&
        parsed.stackTop >= 0
          ? parsed.stackTop
          : 0,
    };
  } catch {
    return emptySnapshot();
  }
}

function writePersistedScroll(key: string, snapshot: BoardScrollSnapshot): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(snapshot));
  } catch {
    // Storage may be unavailable or full; in-memory ref still preserves scroll.
  }
}

export function clearBoardScrollStorage(environmentId: string, projectId: string): void {
  try {
    window.sessionStorage.removeItem(storageKey(environmentId, projectId));
  } catch {
    // Ignore unavailable storage.
  }
}

export interface UseBoardScrollInput {
  readonly environmentId: string;
  readonly projectId: string;
  /** Applied search query; changing it resets scroll positions to top. */
  readonly searchKey: string;
  /** Changes on refresh / card moves so scroll is re-applied after DOM reconciliation. */
  readonly revision: number;
  /** Layout mode toggle (wide columns vs stacked / detail split). */
  readonly sideBySide: boolean;
  readonly viewOpen: boolean;
}

interface BoardScrollState {
  initialized: boolean;
  key: string;
  searchKey: string;
  sideBySide: boolean;
  lastRevision: number;
  lastViewOpen: boolean;
  restoring: boolean;
  snapshot: BoardScrollSnapshot;
  columnNodes: Map<BoardGroupId, HTMLDivElement>;
  columnsTrack: HTMLDivElement | null;
  stackNode: HTMLElement | null;
}

function applyBoardScroll(state: BoardScrollState): void {
  const snap = state.snapshot;
  state.restoring = true;
  try {
    if (state.sideBySide) {
      for (const [group, node] of state.columnNodes) {
        const target = snap.columns[group] ?? 0;
        if (node.scrollTop !== target) {
          node.scrollTop = target;
        }
      }
      if (state.columnsTrack && state.columnsTrack.scrollLeft !== snap.columnsLeft) {
        state.columnsTrack.scrollLeft = snap.columnsLeft;
      }
    } else if (state.stackNode && state.stackNode.scrollTop !== snap.stackTop) {
      state.stackNode.scrollTop = snap.stackTop;
    }
  } finally {
    state.restoring = false;
  }
}

function registerColumnNode(
  state: BoardScrollState,
  group: BoardGroupId,
  el: HTMLDivElement | null,
): void {
  if (el === null) {
    state.columnNodes.delete(group);
    return;
  }
  state.columnNodes.set(group, el);
  if (!state.initialized || !state.sideBySide) return;
  const target = state.snapshot.columns[group] ?? 0;
  if (target > 0 && el.scrollTop !== target) {
    state.restoring = true;
    try {
      el.scrollTop = target;
    } finally {
      state.restoring = false;
    }
  }
}

export function useBoardScroll(input: UseBoardScrollInput) {
  const { environmentId, projectId, searchKey, revision, sideBySide, viewOpen } = input;
  const key = storageKey(environmentId, projectId);
  const stateRef = useRef<BoardScrollState>({
    initialized: false,
    key,
    searchKey,
    sideBySide,
    lastRevision: revision,
    lastViewOpen: viewOpen,
    restoring: false,
    snapshot: emptySnapshot(),
    columnNodes: new Map(),
    columnsTrack: null,
    stackNode: null,
  });

  // Synchronize layout mode, project switch, search reset, and DOM scroll restoration.
  useLayoutEffect(() => {
    const state = stateRef.current;
    state.sideBySide = sideBySide;
    state.lastRevision = revision;
    state.lastViewOpen = viewOpen;
    if (!state.initialized) {
      state.initialized = true;
      state.key = key;
      state.searchKey = searchKey;
      state.snapshot = readPersistedScroll(key);
    } else if (state.key !== key) {
      state.key = key;
      state.searchKey = searchKey;
      state.snapshot = readPersistedScroll(key);
    } else if (state.searchKey !== searchKey) {
      state.searchKey = searchKey;
      state.snapshot = emptySnapshot();
      writePersistedScroll(key, state.snapshot);
    }

    applyBoardScroll(state);
    if (typeof window.requestAnimationFrame !== "function") return;
    const raf = window.requestAnimationFrame(() => applyBoardScroll(state));
    return () => window.cancelAnimationFrame(raf);
  }, [key, revision, searchKey, sideBySide, viewOpen]);

  const columnBinders = useMemo<Record<BoardGroupId, (el: HTMLDivElement | null) => void>>(
    () => ({
      needsYou: (el) => registerColumnNode(stateRef.current, "needsYou", el),
      active: (el) => registerColumnNode(stateRef.current, "active", el),
      readyToPost: (el) => registerColumnNode(stateRef.current, "readyToPost", el),
      review: (el) => registerColumnNode(stateRef.current, "review", el),
      needsFix: (el) => registerColumnNode(stateRef.current, "needsFix", el),
      planned: (el) => registerColumnNode(stateRef.current, "planned", el),
      scheduled: (el) => registerColumnNode(stateRef.current, "scheduled", el),
      parked: (el) => registerColumnNode(stateRef.current, "parked", el),
      done: (el) => registerColumnNode(stateRef.current, "done", el),
    }),
    [],
  );

  const bindColumnBody = useCallback(
    (group: BoardGroupId): ((el: HTMLDivElement | null) => void) => columnBinders[group],
    [columnBinders],
  );

  const onColumnScroll = useCallback((group: BoardGroupId, event: UIEvent<HTMLDivElement>) => {
    const state = stateRef.current;
    if (!state.initialized || state.restoring || !state.sideBySide) return;
    const el = event.currentTarget;
    // Ignore browser-clamped 0 scroll events fired when an element temporarily
    // becomes non-scrollable (e.g. hidden or transitioning out of columns mode).
    if (
      el.scrollTop === 0 &&
      el.scrollHeight <= el.clientHeight &&
      (state.snapshot.columns[group] ?? 0) > 0
    ) {
      return;
    }
    state.snapshot.columns[group] = el.scrollTop;
    writePersistedScroll(state.key, state.snapshot);
  }, []);

  const bindColumnsTrack = useCallback((el: HTMLDivElement | null) => {
    const state = stateRef.current;
    state.columnsTrack = el;
    if (el && state.initialized && state.sideBySide && state.snapshot.columnsLeft > 0) {
      state.restoring = true;
      try {
        el.scrollLeft = state.snapshot.columnsLeft;
      } finally {
        state.restoring = false;
      }
    }
  }, []);

  const onColumnsTrackScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const state = stateRef.current;
    if (!state.initialized || state.restoring || !state.sideBySide) return;
    const el = event.currentTarget;
    if (el.scrollLeft === 0 && el.scrollWidth <= el.clientWidth && state.snapshot.columnsLeft > 0) {
      return;
    }
    state.snapshot.columnsLeft = el.scrollLeft;
    writePersistedScroll(state.key, state.snapshot);
  }, []);

  const bindStackContainer = useCallback((el: HTMLElement | null) => {
    const state = stateRef.current;
    state.stackNode = el;
    if (el && state.initialized && !state.sideBySide && state.snapshot.stackTop > 0) {
      state.restoring = true;
      try {
        el.scrollTop = state.snapshot.stackTop;
      } finally {
        state.restoring = false;
      }
    }
  }, []);

  const onStackScroll = useCallback((event: UIEvent<HTMLElement>) => {
    const state = stateRef.current;
    if (!state.initialized || state.restoring || state.sideBySide) return;
    const el = event.currentTarget;
    if (el.scrollTop === 0 && el.scrollHeight <= el.clientHeight && state.snapshot.stackTop > 0) {
      return;
    }
    state.snapshot.stackTop = el.scrollTop;
    writePersistedScroll(state.key, state.snapshot);
  }, []);

  return useMemo(
    () => ({
      bindColumnBody,
      onColumnScroll,
      bindColumnsTrack,
      onColumnsTrackScroll,
      bindStackContainer,
      onStackScroll,
    }),
    [
      bindColumnBody,
      onColumnScroll,
      bindColumnsTrack,
      onColumnsTrackScroll,
      bindStackContainer,
      onStackScroll,
    ],
  );
}
