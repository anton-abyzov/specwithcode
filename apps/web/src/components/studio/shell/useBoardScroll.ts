/**
 * Persists Board scroll positions per open column, horizontal columns track,
 * and stacked list container across 30s refreshes, card moves, detail view
 * open/close, and tab switches for the same project. Resets only when the
 * search query or project changes.
 */
import { useCallback, useLayoutEffect, useRef, type UIEvent } from "react";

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

export function useBoardScroll(input: UseBoardScrollInput) {
  const key = storageKey(input.environmentId, input.projectId);
  const keyRef = useRef(key);
  const searchRef = useRef(input.searchKey);
  const sideBySideRef = useRef(input.sideBySide);
  sideBySideRef.current = input.sideBySide;
  const snapshotRef = useRef<BoardScrollSnapshot>(readPersistedScroll(key));

  const columnNodesRef = useRef<Map<BoardGroupId, HTMLDivElement>>(new Map());
  const columnsTrackRef = useRef<HTMLDivElement | null>(null);
  const stackNodeRef = useRef<HTMLElement | null>(null);
  const restoringRef = useRef(false);

  const applyScroll = useCallback(() => {
    const snap = snapshotRef.current;
    restoringRef.current = true;
    try {
      if (sideBySideRef.current) {
        for (const [group, node] of columnNodesRef.current) {
          const target = snap.columns[group] ?? 0;
          if (node.scrollTop !== target) {
            node.scrollTop = target;
          }
        }
        if (columnsTrackRef.current && columnsTrackRef.current.scrollLeft !== snap.columnsLeft) {
          columnsTrackRef.current.scrollLeft = snap.columnsLeft;
        }
      } else if (stackNodeRef.current && stackNodeRef.current.scrollTop !== snap.stackTop) {
        stackNodeRef.current.scrollTop = snap.stackTop;
      }
    } finally {
      restoringRef.current = false;
    }
  }, []);

  // Switch project -> load that project's stored positions.
  // Change search query within same project -> reset to top.
  useLayoutEffect(() => {
    if (keyRef.current !== key) {
      keyRef.current = key;
      searchRef.current = input.searchKey;
      snapshotRef.current = readPersistedScroll(key);
      applyScroll();
      return;
    }
    if (searchRef.current !== input.searchKey) {
      searchRef.current = input.searchKey;
      snapshotRef.current = emptySnapshot();
      writePersistedScroll(key, snapshotRef.current);
      applyScroll();
    }
  }, [applyScroll, input.searchKey, key]);

  // Restore scroll positions after mount, refresh, move, or detail open/close.
  useLayoutEffect(() => {
    applyScroll();
    if (typeof window.requestAnimationFrame !== "function") return;
    const raf = window.requestAnimationFrame(() => applyScroll());
    return () => window.cancelAnimationFrame(raf);
  }, [applyScroll, input.revision, input.sideBySide, input.viewOpen]);

  const bindColumnBody = useCallback(
    (group: BoardGroupId) => (el: HTMLDivElement | null) => {
      if (el === null) {
        columnNodesRef.current.delete(group);
        return;
      }
      columnNodesRef.current.set(group, el);
      if (!sideBySideRef.current) return;
      const target = snapshotRef.current.columns[group] ?? 0;
      if (target > 0 && el.scrollTop !== target) {
        restoringRef.current = true;
        try {
          el.scrollTop = target;
        } finally {
          restoringRef.current = false;
        }
      }
    },
    [],
  );

  const onColumnScroll = useCallback((group: BoardGroupId, event: UIEvent<HTMLDivElement>) => {
    if (restoringRef.current || !sideBySideRef.current) return;
    const el = event.currentTarget;
    // Ignore browser-clamped 0 scroll events fired when an element temporarily
    // becomes non-scrollable (e.g. hidden or transitioning out of columns mode).
    if (
      el.scrollTop === 0 &&
      el.scrollHeight <= el.clientHeight &&
      (snapshotRef.current.columns[group] ?? 0) > 0
    ) {
      return;
    }
    snapshotRef.current.columns[group] = el.scrollTop;
    writePersistedScroll(keyRef.current, snapshotRef.current);
  }, []);

  const bindColumnsTrack = useCallback((el: HTMLDivElement | null) => {
    columnsTrackRef.current = el;
    if (el && sideBySideRef.current && snapshotRef.current.columnsLeft > 0) {
      restoringRef.current = true;
      try {
        el.scrollLeft = snapshotRef.current.columnsLeft;
      } finally {
        restoringRef.current = false;
      }
    }
  }, []);

  const onColumnsTrackScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    if (restoringRef.current || !sideBySideRef.current) return;
    const el = event.currentTarget;
    if (
      el.scrollLeft === 0 &&
      el.scrollWidth <= el.clientWidth &&
      snapshotRef.current.columnsLeft > 0
    ) {
      return;
    }
    snapshotRef.current.columnsLeft = el.scrollLeft;
    writePersistedScroll(keyRef.current, snapshotRef.current);
  }, []);

  const bindStackContainer = useCallback((el: HTMLElement | null) => {
    stackNodeRef.current = el;
    if (el && !sideBySideRef.current && snapshotRef.current.stackTop > 0) {
      restoringRef.current = true;
      try {
        el.scrollTop = snapshotRef.current.stackTop;
      } finally {
        restoringRef.current = false;
      }
    }
  }, []);

  const onStackScroll = useCallback((event: UIEvent<HTMLElement>) => {
    if (restoringRef.current || sideBySideRef.current) return;
    const el = event.currentTarget;
    if (
      el.scrollTop === 0 &&
      el.scrollHeight <= el.clientHeight &&
      snapshotRef.current.stackTop > 0
    ) {
      return;
    }
    snapshotRef.current.stackTop = el.scrollTop;
    writePersistedScroll(keyRef.current, snapshotRef.current);
  }, []);

  return {
    bindColumnBody,
    onColumnScroll,
    bindColumnsTrack,
    onColumnsTrackScroll,
    bindStackContainer,
    onStackScroll,
  };
}
