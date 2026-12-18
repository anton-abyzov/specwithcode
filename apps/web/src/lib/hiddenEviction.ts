import { isHeapUnderPressure, readHeap } from "../connection/cacheWriteGuard";

/** How often a hidden window checks whether its memory is tight. */
export const HIDDEN_PRESSURE_CHECK_MS = 2 * 60_000;
/** A window hidden this long releases its warm caches even with room to spare. */
export const HIDDEN_EVICT_MS = 30 * 60_000;

/**
 * Calls `evict` while the document stays hidden, but only when it has to.
 *
 * macOS reports a window as hidden while another window covers it, so a fixed
 * two-minute eviction made every return from another app cold. A hidden window
 * now checks the heap every two minutes and evicts once it nears its limit, and
 * otherwise only after half an hour hidden. Showing the window again cancels.
 */
export function evictWhileHidden(input: {
  readonly evict: () => void;
  readonly document?: Pick<
    Document,
    "visibilityState" | "addEventListener" | "removeEventListener"
  >;
  readonly underPressure?: () => boolean;
  readonly now?: () => number;
}): () => void {
  const doc = input.document ?? (typeof document === "undefined" ? undefined : document);
  if (doc === undefined || typeof doc.addEventListener !== "function") return () => {};
  const underPressure = input.underPressure ?? (() => isHeapUnderPressure(readHeap()));
  const now = input.now ?? (() => Date.now());
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hiddenSince = 0;
  const clear = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const check = () => {
    timer = undefined;
    if (doc.visibilityState !== "hidden") return;
    if (underPressure() || now() - hiddenSince >= HIDDEN_EVICT_MS) {
      input.evict();
      return;
    }
    timer = setTimeout(check, HIDDEN_PRESSURE_CHECK_MS);
  };
  const onVisibilityChange = () => {
    clear();
    if (doc.visibilityState !== "hidden") return;
    hiddenSince = now();
    timer = setTimeout(check, HIDDEN_PRESSURE_CHECK_MS);
  };
  doc.addEventListener("visibilitychange", onVisibilityChange);
  // Registered while already hidden (a covered window loading this lazily):
  // no change event comes until the window shows, so start counting now.
  onVisibilityChange();
  return () => {
    clear();
    doc.removeEventListener("visibilitychange", onVisibilityChange);
  };
}
