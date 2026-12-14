/**
 * Worker asks in the threads pane header (increment 1863). An approval, question or
 * blocker counts on the thread that holds it, so each worker that needs the person gets
 * a pill that opens that worker, not the coordinator.
 */

/** More pills than this crowd the header; the rest are one press away under "Needs you". */
export const WORKER_ASK_LIMIT = 3;
const WORKER_ASK_TITLE_CHARS = 40;

/** The header has no room for a long title; the full one stays in the pill's tooltip. */
export function shortAskTitle(title: string, max = WORKER_ASK_TITLE_CHARS): string {
  const trimmed = title.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1).trimEnd()}…`;
}

interface AskRoot {
  readonly coordinator: boolean;
  readonly actions: readonly unknown[];
  readonly raised?: boolean | undefined;
}

/**
 * The worker roots that need the person, as the pane's count sees them: an item another
 * machine's app raises is listed there, not counted, so it gets no pill here either. A
 * machine filter keeps the pills to that machine, as it does the rows.
 */
export function workerAsks<Root extends AskRoot>(
  roots: readonly Root[],
  machineOf: (root: Root) => string,
  machineFilter: string | null,
  limit = WORKER_ASK_LIMIT,
): { shown: Root[]; more: number } {
  const asking = roots.filter(
    (root) =>
      !root.coordinator &&
      root.actions.length > 0 &&
      root.raised !== false &&
      (machineFilter === null || machineOf(root) === machineFilter),
  );
  return { shown: asking.slice(0, limit), more: Math.max(0, asking.length - limit) };
}

interface RemoteAskRow {
  /** The machine filter's values are environment ids, as a thread's execution machine is. */
  readonly environmentId: string;
  readonly raised?: boolean | undefined;
}

/**
 * Workers on other machines that wait on the person and have no row here: the ones this
 * window raises, kept to the machine filter as the rows are.
 */
export function remoteAsksShown<Ask extends RemoteAskRow>(
  asks: readonly Ask[] | undefined,
  machineFilter: string | null,
): Ask[] {
  return (asks ?? []).filter(
    (ask) =>
      ask.raised !== false && (machineFilter === null || ask.environmentId === machineFilter),
  );
}

/** What the pane header offers to open: the pills, and the summary's needs-you figure. */
export interface PaneAsks<Root, Coordinator, Remote> {
  /** The coordinator's own asks on the filtered machine. */
  readonly coordinators: Coordinator[];
  /** Every worker root that needs the person; the header shows the first few as pills. */
  readonly workers: Root[];
  readonly remote: Remote[];
}

/**
 * The asks the pane header leads to. A project that alerts for nothing, or a first visit,
 * passes no attention: its workers and remote workers then get neither pill nor button.
 */
export function paneAsks<
  Root extends AskRoot,
  Coordinator extends { readonly machineId: string },
  Remote extends RemoteAskRow,
>(
  attention:
    | { readonly roots: readonly Root[]; readonly remoteAsks?: readonly Remote[] | undefined }
    | null
    | undefined,
  coordinatorAsks: readonly Coordinator[],
  machineOf: (root: Root) => string,
  machineFilter: string | null,
): PaneAsks<Root, Coordinator, Remote> {
  return {
    coordinators: coordinatorAsks.filter(
      (ask) => machineFilter === null || ask.machineId === machineFilter,
    ),
    workers: attention ? workerAsks(attention.roots, machineOf, machineFilter, Infinity).shown : [],
    remote: attention ? remoteAsksShown(attention.remoteAsks, machineFilter) : [],
  };
}
