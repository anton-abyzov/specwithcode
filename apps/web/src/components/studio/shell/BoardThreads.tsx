/**
 * The threads working on each board card. A card and a thread are not one to
 * one: an increment can have several threads (a builder, a reviewer, a
 * hand-off to another machine) or none, so every thread is its own line that
 * opens that thread, with its state and the machine it runs on in that
 * machine's color. A thread that moved shows the arrow the thread list shows.
 */
import {
  THREAD_INCREMENT_PROGRESS_MAX_THREADS,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
  type ThreadIncrementProgress,
} from "@specweave-studio/contracts";
import {
  attentionLeadThreadId,
  type ProjectAttention,
} from "@specweave-studio/client-runtime/state/projectAttention";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import {
  buildThreadDependencyGraph,
  classifyCanonicalThreadStatus,
  type CanonicalThreadState,
} from "@specweave-studio/client-runtime/state/thread-status-engine";
import { LaptopIcon, WifiOffIcon } from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useLifecycleNow } from "../../../hooks/useLifecycleNow";
import { useEnvironments } from "../../../state/environments";
import { useMachineIdentities } from "../../../studio/machineIdentity";
import { useMachineNicknames } from "../../../studio/machineNickname";
import { boardThreadWait, type BoardWait } from "../../../studio/boardNeedsYou";
import { BOARD_CARD_THREADS, boardThreadOrder } from "../../../studio/projectBoardModel";
import { threadAttentionNote } from "../../../studio/projectWorkspaceModel";
import {
  THREAD_TONE_LABELS,
  threadStatusWord,
  threadTone,
  type ThreadTone,
} from "../../../studio/shellModel";
import type { ListedDelegation } from "../../../studio/threadSubagents";
import { threadLocation, type ThreadLocation } from "../../../studio/threadLocation";
import {
  useHostDownNotes,
  useHostReachStates,
  useUnreachableHosts,
} from "../../../studio/unreachableHosts";
import {
  useThreadIncrementState,
  type ThreadIncrementState,
} from "../../../studio/useThreadIncrementProgress";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";

export interface BoardThread {
  readonly thread: EnvironmentThreadShell;
  readonly tone: ThreadTone;
  /** Canonical status from the shared engine. */
  readonly canonicalState?: CanonicalThreadState | undefined;
  /** Optional recorded open-reason or failure detail for hover tooltips. */
  readonly detail?: string | null | undefined;
  /** True when the Threads pane groups this thread in "Needs you". */
  readonly needsYou?: boolean;
  /** What it waits on the person for and how to resolve it; null when it waits for nothing. */
  readonly wait?: BoardWait | null;
  /** "Working", "Needs you"…; null once resolved. */
  readonly status: string | null;
  readonly updatedAt: string;
  readonly machine: ThreadLocation;
  /** The machine it runs on now, as that machine's color id. */
  readonly color: string;
  /** How it is bound to the increment; only a `claim` names the task it wrote to. */
  readonly binding: string | null;
  readonly boundTaskId: string | null;
  /** When it last wrote to that task in the ledger. */
  readonly boundAt: string | null;
}

/**
 * One read answers for 100 threads, and a long-lived project has more, so the
 * board reads in pages. A thread's page comes from its id, not its place in
 * the list, so a thread that starts, settles or moves up changes one page's
 * read and leaves the others alone.
 */
export const BOARD_THREAD_PAGES = 8;
/** How full a page is planned, so ordinary growth does not overflow it. */
const PAGE_FILL = 60;

interface BoardThreadPage {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadIds: ReadonlyArray<ThreadId>;
  /** The ids joined: what the read is for. */
  readonly idsKey: string;
  readonly activityKey: string;
}

function idHash(id: string): number {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1)
    hash = (Math.imul(hash, 31) + id.charCodeAt(index)) >>> 0;
  return hash;
}

/** 1 page up to 100 threads, then 2, 4 or 8: the count changes rarely, so pages hold still. */
function pageCount(threads: number): number {
  if (threads <= THREAD_INCREMENT_PROGRESS_MAX_THREADS) return 1;
  let pages = 2;
  while (pages < BOARD_THREAD_PAGES && threads / pages > PAGE_FILL) pages *= 2;
  return pages;
}

/** The pages to read, and whether some thread that is not resolved fits in none of them. */
export function boardThreadPages(threads: ReadonlyArray<EnvironmentThreadShell>): {
  readonly pages: ReadonlyArray<BoardThreadPage>;
  readonly cut: boolean;
} {
  const byMachine = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of threads) {
    if (thread.archivedAt !== null) continue;
    const key = `${thread.environmentId}\u0000${thread.projectId}`;
    const held = byMachine.get(key);
    if (held) held.push(thread);
    else byMachine.set(key, [thread]);
  }
  const pages: BoardThreadPage[] = [];
  let cut = false;
  for (const [key, held] of byMachine) {
    const count = pageCount(held.length);
    const buckets: EnvironmentThreadShell[][] = Array.from({ length: count }, () => []);
    for (const thread of held) buckets[count === 1 ? 0 : idHash(thread.id) % count]!.push(thread);
    buckets.forEach((bucket, index) => {
      if (bucket.length === 0) return;
      let page = bucket;
      if (bucket.length > THREAD_INCREMENT_PROGRESS_MAX_THREADS) {
        // Too many for one read: the threads still at work stay, then the newest.
        const ranked = bucket
          .map((thread) => ({ thread, resolved: threadTone(thread) === "resolved" }))
          .toSorted(
            (left, right) =>
              Number(left.resolved) - Number(right.resolved) ||
              right.thread.updatedAt.localeCompare(left.thread.updatedAt),
          );
        // Leaving out resolved threads loses no decision: they hold no work,
        // color no edge and never make a card busy. It does lose their lines on
        // the cards and in the view's finished list. Only a thread that is not
        // resolved and goes unread leaves the board not knowing.
        if (ranked.slice(THREAD_INCREMENT_PROGRESS_MAX_THREADS).some((entry) => !entry.resolved))
          cut = true;
        page = ranked.slice(0, THREAD_INCREMENT_PROGRESS_MAX_THREADS).map((entry) => entry.thread);
      }
      const threadIds = page.map((thread) => thread.id).toSorted();
      pages.push({
        key: `${key}\u0000${count}\u0000${index}`,
        environmentId: page[0]!.environmentId,
        projectId: page[0]!.projectId,
        threadIds,
        idsKey: threadIds.join(","),
        activityKey: page.reduce(
          (latest, thread) => (thread.updatedAt > latest ? thread.updatedAt : latest),
          "",
        ),
      });
    });
  }
  return { pages, cut };
}

/** What a thread's progress read says about its increment; a fixture may know only the id. */
type BoardThreadLink = Pick<ThreadIncrementProgress, "incrementId"> &
  Partial<Pick<ThreadIncrementProgress, "binding" | "boundTaskId" | "boundAt">>;

interface BoardPageState {
  /** The ids the state answers for; a page whose ids changed is not answered yet. */
  readonly idsKey: string;
  readonly state: ThreadIncrementState;
}

const BoardThreadPageLoader = memo(function BoardThreadPageLoader(props: {
  page: BoardThreadPage;
  onChange: (key: string, idsKey: string, state: ThreadIncrementState) => void;
}) {
  const { page, onChange } = props;
  const state = useThreadIncrementState(page);
  useEffect(() => onChange(page.key, page.idsKey, state), [onChange, page.key, page.idsKey, state]);
  return null;
});

/**
 * Each increment's threads, by increment id, on this machine and on the
 * others that serve the project. `loaders` must be rendered: they do the reads.
 */
export function useBoardThreads(input: {
  readonly environmentId: EnvironmentId;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly allShells?: ReadonlyArray<EnvironmentThreadShell> | undefined;
  readonly machineLabels?: ReadonlyMap<string, string> | undefined;
  readonly coordinatorIds?: ReadonlySet<string> | undefined;
  readonly delegation?: ListedDelegation | undefined;
  readonly attention?: ProjectAttention | undefined;
}): {
  readonly byIncrement: ReadonlyMap<string, ReadonlyArray<BoardThread>>;
  /**
   * False until every thread that is read has said which increment it works
   * on: an empty card then means "not known yet", not "nobody is on it". In a
   * project past the read limit, resolved threads may be left unread; their
   * lines are then missing from the cards, which is not said anywhere.
   */
  readonly answered: boolean;
  /**
   * The project has more unresolved threads than are read, so `answered` never
   * becomes true. Resolved threads left unread do not count: nothing is decided by them.
   */
  readonly cut: boolean;
  /** Threads run on more than one machine, so each line names its own. */
  readonly multiMachine: boolean;
  readonly loaders: ReactNode;
} {
  const { threads, allShells, machineLabels, coordinatorIds, delegation, attention } = input;
  const now = useLifecycleNow(allShells ?? threads);
  // The thread list is a new array on every update of any thread. A page whose
  // threads and newest change are the same keeps its object, so its loader rests.
  const held = useRef(new Map<string, BoardThreadPage>());
  const { pages, cut } = useMemo(() => {
    const next = boardThreadPages(threads);
    const kept = new Map<string, BoardThreadPage>();
    const pages = next.pages.map((page) => {
      const before = held.current.get(page.key);
      const same =
        before !== undefined &&
        before.idsKey === page.idsKey &&
        before.activityKey === page.activityKey;
      const entry = same ? before : page;
      kept.set(page.key, entry);
      return entry;
    });
    held.current = kept;
    return { pages, cut: next.cut };
  }, [threads]);
  const pagesKey = pages.map((page) => page.key).join("\u0001");
  const [states, setStates] = useState(() => new Map<string, BoardPageState>());
  const onChange = useCallback(
    (key: string, idsKey: string, state: ThreadIncrementState) =>
      setStates((current) => {
        const before = current.get(key);
        return before?.state === state && before.idsKey === idsKey
          ? current
          : new Map(current).set(key, { idsKey, state });
      }),
    [],
  );
  // Pages that no longer exist (the project crossed a page-count step) are forgotten.
  useEffect(() => {
    const live = new Set(pagesKey.split("\u0001"));
    setStates((current) =>
      [...current.keys()].every((key) => live.has(key))
        ? current
        : new Map([...current].filter(([key]) => live.has(key))),
    );
  }, [pagesKey]);
  const loaders = pages.map((page) => (
    <BoardThreadPageLoader key={page.key} page={page} onChange={onChange} />
  ));
  const answered =
    !cut &&
    pages.every((page) => {
      const entry = states.get(page.key);
      return entry?.idsKey === page.idsKey && entry.state.answered;
    });
  // A page being read again keeps its last answer for the threads it still holds.
  const links = useMemo(() => {
    const result = new Map<string, BoardThreadLink>();
    for (const page of pages)
      for (const [threadId, entry] of states.get(page.key)?.state.progress ?? [])
        result.set(`${page.environmentId}\u0000${threadId}`, entry);
    return result;
  }, [pages, states]);
  const unreachable = useUnreachableHosts();
  // Each line says why its machine is out of reach, as the Threads pane does (1417).
  const reachStates = useHostReachStates();
  const notes = useHostDownNotes();
  const { environments } = useEnvironments();
  const nickname = useMachineNicknames();
  const identity = useMachineIdentities();
  const delegationMap = useMemo(() => delegation?.(now), [delegation, now]);
  const dependencies = useMemo(
    () =>
      buildThreadDependencyGraph({
        roots: threads,
        shells: allShells ?? threads,
        coordinatorIds,
        unreachable,
        nowMs: now,
      }),
    [threads, allShells, coordinatorIds, unreachable, now],
  );
  const joined = useMemo(() => {
    const labels = new Map<string, string>();
    for (const environment of environments)
      labels.set(environment.environmentId, environment.label);
    for (const [id, label] of machineLabels ?? [])
      if (label !== id && !labels.has(id)) labels.set(id, label);
    const name = (id: string, fallbackLabel?: string | null) => {
      const label = labels.get(id) ?? fallbackLabel;
      const resolved = nickname(id, label);
      return label || resolved !== id ? resolved : "another machine";
    };
    const fullName = (id: string, fallbackLabel?: string | null) =>
      labels.get(id) ?? fallbackLabel ?? name(id);
    const threadByKey = new Map<string, EnvironmentThreadShell>(
      threads.map((item) => [`${item.environmentId}\u0000${item.id}`, item]),
    );
    const grouped = new Map<string, BoardThread[]>();
    const machines = new Set<string>();
    for (const thread of threads) {
      if (thread.archivedAt !== null) continue;
      const machine = threadLocation({
        summary: thread.source,
        servingEnvironmentId: thread.environmentId,
        name,
        fullName,
        unreachable,
      });
      machines.add(machine.executionMachineId);
      const link = links.get(`${thread.environmentId}\u0000${thread.id}`);
      if (!link) continue;
      const incrementId = link.incrementId;
      const offline = machine.state === "unknown";
      const leadId = attentionLeadThreadId(thread);
      const lead =
        leadId === null ? undefined : threadByKey.get(`${thread.environmentId}\u0000${leadId}`);
      const coordinatorThreadId = leadId !== null && coordinatorIds?.has(leadId) ? leadId : null;
      const key = `${thread.environmentId}:${thread.id}`;
      const attentionRoot = attention?.roots.find(
        (root) =>
          root.thread.id === thread.id && root.thread.environmentId === thread.environmentId,
      );
      const statusContext = {
        lead,
        coordinatorThreadId,
        attentionRoot,
        delegation: delegationMap?.get(key),
        dependencies: dependencies.get(key),
        nowMs: now,
      };
      const canonical = classifyCanonicalThreadStatus({
        thread,
        hostOffline: offline,
        ...statusContext,
      });
      const needsYou = canonical.group === "Needs you";
      const held = grouped.get(incrementId) ?? [];
      held.push({
        thread,
        tone: threadTone(thread, offline, statusContext),
        canonicalState: canonical.state,
        detail: canonical.detail,
        needsYou,
        wait: needsYou ? boardThreadWait(thread, offline, { lead, coordinatorThreadId }) : null,
        status: threadStatusWord(
          thread,
          offline,
          reachStates.get(thread.environmentId),
          false,
          notes.get(thread.environmentId) ?? null,
          statusContext,
        ),
        updatedAt: thread.updatedAt,
        machine,
        color: identity(machine.executionMachineId).color,
        binding: link.binding ?? null,
        boundTaskId: link.boundTaskId ?? null,
        boundAt: link.boundAt ?? null,
      });
      grouped.set(incrementId, held);
    }
    for (const [incrementId, held] of grouped) grouped.set(incrementId, boardThreadOrder(held));
    return {
      byIncrement: grouped,
      multiMachine: machines.size > 1 || (machineLabels?.size ?? 0) > 1,
    };
  }, [
    attention,
    coordinatorIds,
    delegationMap,
    dependencies,
    environments,
    identity,
    links,
    machineLabels,
    nickname,
    notes,
    now,
    reachStates,
    threads,
    unreachable,
  ]);
  return { ...joined, answered, cut, loaders };
}

/** Where a thread runs, in its machine's color; "→ name" once it moved there. */
export function BoardMachineMark({
  thread,
  selected = false,
  onPickMachine,
}: {
  thread: BoardThread;
  selected?: boolean | undefined;
  onPickMachine?: ((machineId: string) => void) | undefined;
}) {
  const { machine } = thread;
  const shortLabel = machine.label.split(" → ").at(-1) ?? machine.label;
  const tooltipText = onPickMachine
    ? `${machine.description} — click to ${selected ? "clear filter" : `filter by ${shortLabel}`}`
    : machine.description;
  const trigger = onPickMachine ? (
    <button
      type="button"
      className="sws-board-machine machine-mark"
      data-machine-id={machine.executionMachineId}
      data-machine-color={thread.color}
      data-execution={machine.state}
      data-moved={machine.moved || undefined}
      aria-pressed={selected}
      aria-label={tooltipText}
      onClick={() => onPickMachine(machine.executionMachineId)}
    />
  ) : (
    <span
      className="sws-board-machine machine-mark"
      data-machine-id={machine.executionMachineId}
      data-machine-color={thread.color}
      data-execution={machine.state}
      data-moved={machine.moved || undefined}
    />
  );
  return (
    <Tooltip>
      <TooltipTrigger render={trigger}>
        {machine.state === "unknown" ? <WifiOffIcon aria-hidden /> : <LaptopIcon aria-hidden />}
        <span className="sr-only">{machine.description}</span>
        <span aria-hidden>
          {machine.moved ? <span className="sws-board-machine-arrow">→ </span> : null}
          {shortLabel}
        </span>
      </TooltipTrigger>
      <TooltipPopup side="bottom">{tooltipText}</TooltipPopup>
    </Tooltip>
  );
}

const CANONICAL_BOARD_LABELS: Record<CanonicalThreadState, string> = {
  needs_you: "Needs you",
  working: "Working",
  waiting: "Waiting",
  failed: "Run failed",
  stopped: "Stopped",
  planned: "Planned",
  paused: "Paused",
  unknown: "Unknown",
  finished: "Finished",
  resolved: "Resolved",
};

/**
 * Canonical status label for a board thread line. Uses the specific status word
 * when available, otherwise falls back to the thread's canonical state so
 * planned and unverified finished threads remain distinguishable and never
 * regress to an opaque "Idle" label.
 */
export function boardThreadStatusLabel(
  entry: Pick<BoardThread, "status" | "canonicalState" | "tone">,
): string {
  return (
    entry.status ??
    (entry.canonicalState
      ? CANONICAL_BOARD_LABELS[entry.canonicalState]
      : THREAD_TONE_LABELS[entry.tone])
  );
}

/** A card's thread lines: each opens its thread. */
export function BoardThreadLines({
  threads,
  showMachine,
  selectedMachine,
  filterableMachines,
  onOpen,
  onPickMachine,
}: {
  threads: ReadonlyArray<BoardThread>;
  showMachine: boolean;
  selectedMachine?: string | undefined;
  filterableMachines?: ReadonlySet<string> | undefined;
  onOpen: (thread: EnvironmentThreadShell) => void;
  onPickMachine?: ((machineId: string) => void) | undefined;
}) {
  const [all, setAll] = useState(false);
  if (threads.length === 0) return null;
  const shown = all ? threads : threads.slice(0, BOARD_CARD_THREADS);
  const hidden = threads.length - shown.length;
  return (
    <ul className="sws-board-threads" aria-label="Threads on this increment">
      {shown.map((entry) => {
        const canonicalLabel = boardThreadStatusLabel(entry);
        const visibleStatus =
          entry.status ??
          (entry.canonicalState && entry.canonicalState !== "resolved"
            ? CANONICAL_BOARD_LABELS[entry.canonicalState]
            : null);
        const statusDetail = (() => {
          const base = visibleStatus ?? canonicalLabel;
          if (base.startsWith("Answer needed")) {
            const prompt = entry.thread.source?.pendingRuntimeRequest?.prompt
              ?.replace(/\s+/gu, " ")
              .trim();
            return prompt ? `Answer needed · ${prompt}` : base;
          }
          if (base.startsWith("Reply needed")) {
            const note = threadAttentionNote(entry.thread)?.trim();
            return note ? `Reply needed · ${note}` : base;
          }
          if (base.startsWith("Queue held")) {
            const note = threadAttentionNote(entry.thread)?.trim();
            return note ? `Queue held · ${note}` : base;
          }
          if (entry.detail && !base.includes(entry.detail)) {
            return `${base} · ${entry.detail}`;
          }
          return base;
        })();
        const tooltipParts = [entry.thread.title, statusDetail];
        if (entry.boundTaskId) tooltipParts.push(`Task ${entry.boundTaskId}`);
        tooltipParts.push(entry.machine.description);
        const tooltipText = tooltipParts.join(" · ");
        const canPickMachine =
          onPickMachine !== undefined &&
          (selectedMachine === entry.machine.executionMachineId ||
            (entry.tone !== "resolved" &&
              (filterableMachines === undefined ||
                filterableMachines.has(entry.machine.executionMachineId))));
        return (
          <li key={`${entry.thread.environmentId}:${entry.thread.id}`}>
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    className="sws-board-thread"
                    data-tone={entry.tone}
                    aria-label={`Open thread ${entry.thread.title}, ${canonicalLabel}`}
                    onClick={() => onOpen(entry.thread)}
                  />
                }
              >
                <span className="sws-board-thread-head">
                  <span className="sws-dot" data-tone={entry.tone} aria-hidden />
                  <span className="sws-board-thread-title">{entry.thread.title}</span>
                </span>
              </TooltipTrigger>
              <TooltipPopup side="bottom">{tooltipText}</TooltipPopup>
            </Tooltip>
            {showMachine || entry.machine.moved ? (
              <BoardMachineMark
                thread={entry}
                selected={selectedMachine === entry.machine.executionMachineId}
                onPickMachine={canPickMachine ? onPickMachine : undefined}
              />
            ) : null}
            {visibleStatus ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      className="sws-board-thread-status"
                      data-tone={entry.tone}
                      aria-label={`Open thread ${entry.thread.title}: ${visibleStatus}`}
                      onClick={() => onOpen(entry.thread)}
                    />
                  }
                >
                  {visibleStatus}
                </TooltipTrigger>
                <TooltipPopup side="bottom">{tooltipText}</TooltipPopup>
              </Tooltip>
            ) : null}
          </li>
        );
      })}
      {hidden > 0 ? (
        <li>
          <button type="button" className="sws-board-thread-more" onClick={() => setAll(true)}>
            {hidden} more {hidden === 1 ? "thread" : "threads"}
          </button>
        </li>
      ) : null}
    </ul>
  );
}
