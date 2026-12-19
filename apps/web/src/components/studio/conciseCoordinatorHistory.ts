import { useCallback, useEffect, useRef, useState } from "react";

// A page can be entirely hidden. Each request advances a distinct server
// cursor and yields back to React before deciding whether another is needed.
export const MAX_COORDINATOR_PAGES = 64;

type Batch = {
  readonly scope: string;
  readonly first: string | undefined;
  readonly wanted: number;
  readonly cursors: ReadonlySet<string>;
};

type Row = { readonly message: { readonly id: string } };

export function needsOlderRows(
  batch: Pick<Batch, "first" | "wanted" | "cursors">,
  rows: readonly Row[],
  cursor: string,
): boolean {
  if (batch.cursors.size >= MAX_COORDINATOR_PAGES || batch.cursors.has(cursor)) return false;
  // A new reply at the end never pays down an explicit request for older rows.
  const gained =
    batch.first === undefined
      ? rows.length
      : rows.findIndex((row) => row.message.id === batch.first);
  return gained >= 0 && gained < batch.wanted;
}

export function useCoordinatorHistory({
  scope,
  ready,
  concise,
  rows,
  windowSize,
  legacyFirst,
  initialSize,
  step,
  history,
  load,
  reveal,
}: {
  scope: string;
  ready: boolean;
  concise: boolean;
  rows: readonly Row[];
  windowSize: number;
  legacyFirst: string | undefined;
  initialSize: number;
  step: number;
  history: {
    readonly hasMoreHistory: boolean;
    readonly historyCursor?: string | null;
    readonly loading: boolean;
    readonly error?: string | null;
  };
  load: () => Promise<boolean>;
  reveal: (size: number) => void;
}) {
  const [batch, setBatch] = useState<Batch | null>(null);
  const inFlight = useRef<Batch | null>(null);
  const opened = useRef<string | null>(null);
  const begin = useCallback(() => {
    const mounted = Math.min(rows.length, windowSize);
    const wanted = concise ? mounted + step - rows.length : 1;
    if (wanted <= 0 || !history.hasMoreHistory || history.loading) return;
    setBatch({ scope, first: rows[0]?.message.id, wanted, cursors: new Set() });
  }, [scope, concise, rows, windowSize, step, history.hasMoreHistory, history.loading]);

  useEffect(() => {
    if (!ready || !concise) {
      opened.current = null;
      return;
    }
    if (opened.current === scope || history.loading || !history.hasMoreHistory || batch !== null)
      return;
    opened.current = scope;
    if (!history.error && rows.length < initialSize) {
      setBatch({ scope, first: undefined, wanted: initialSize, cursors: new Set() });
    }
  }, [ready, concise, scope, history, rows.length, initialSize, batch]);

  useEffect(() => {
    if (!batch) return;
    if (scope !== batch.scope || !ready) {
      setBatch(null);
      return;
    }
    if (inFlight.current === batch || history.loading) return;
    // Keep the old reader's anchor mounted when a server page is larger than
    // the local window. Initial fill stays on the newest visible rows.
    if (batch.first !== undefined && rows[0]?.message.id !== batch.first) {
      reveal(rows.length);
    }
    // Older hosts may only publish hasMoreHistory. The raw head can detect
    // transport progress there, never whether a visible page has been filled.
    const cursor = history.historyCursor ?? legacyFirst ?? "";
    if (
      !history.hasMoreHistory ||
      (history.error && batch.cursors.size > 0) ||
      !needsOlderRows(batch, rows, cursor)
    ) {
      setBatch(null);
      return;
    }
    inFlight.current = batch;
    const cursors = new Set(batch.cursors).add(cursor);
    const finish = (loaded: boolean) => {
      if (inFlight.current !== batch) return;
      inFlight.current = null;
      setBatch((active) => (active !== batch ? active : loaded ? { ...batch, cursors } : null));
    };
    void load().then(finish, () => finish(false));
  }, [scope, ready, history, rows, legacyFirst, batch, load, reveal]);

  return { begin, revealing: batch !== null };
}
