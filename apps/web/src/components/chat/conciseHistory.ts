import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  toolGroupAction,
  workEntryComputerUsePermission,
  workEntryFailureKind,
  workEntryReportsChromeDisconnected,
  workEntryReportsWorktreesOff,
} from "@specweave-studio/client-runtime/work-log/presentation";
import type { WorkLogEntry } from "../../session-logic";
import type { MessagesTimelineRow as Row } from "./MessagesTimeline.logic";
import { firstUnreadRowId } from "./newMessagesDivider.logic";
import {
  isClientCancellation,
  routineCoordinatorMessage,
} from "../../studio/projectCoordinatorMessageDisplay";

const actions = new WeakMap<WorkLogEntry, boolean>();

/** Keep cards with an action outside every work group, including a running turn. */
function workerAction(entry: WorkLogEntry): boolean {
  if (
    entry.itemType === "approval_request" ||
    entry.itemType === "user_input_request" ||
    entry.requestKind !== undefined
  )
    return true;
  if (entry.itemType !== "command_execution" && entry.itemType !== "dynamic_tool") return false;
  const cached = actions.get(entry);
  if (cached !== undefined) return cached;
  const action =
    workEntryReportsChromeDisconnected(entry) ||
    workEntryReportsWorktreesOff(entry) ||
    workEntryComputerUsePermission(entry) !== undefined;
  actions.set(entry, action);
  return action;
}

/** Keep actionable steps out of collapsed groups even before the run settles. */
export function visibleConciseStep(entry: WorkLogEntry): boolean {
  const failure = workEntryFailureKind(entry);
  return (
    (failure !== null && failure !== "stopped") ||
    entry.itemType === "error" ||
    entry.itemType === "system_notice" ||
    entry.sourceActivityKind === "runtime.error" ||
    toolGroupAction(entry) === "edit" ||
    Boolean(entry.changedFiles?.length) ||
    workerAction(entry)
  );
}

function visibleWork(entry: WorkLogEntry): boolean {
  const item = entry.projectedItem?.item ?? entry.structuredPayload;
  if (workerAction(entry)) return true;
  if (item?.type === "error") {
    return (
      !isClientCancellation(item.failure.message.trim()) &&
      (!item.retry || item.status === "failed")
    );
  }
  if (entry.itemType === "notification" || entry.itemType === "system_notice") {
    const text = (item?.type === "system_notice" ? item.message : entry.label).trim();
    return (
      Boolean(text) &&
      !routineCoordinatorMessage({
        id: entry.id,
        role: "system",
        createdBy: "system",
        text,
        notification: item?.type === "notification" ? item : undefined,
      })
    );
  }
  if (
    entry.itemType === "error" ||
    entry.sourceActivityKind === "runtime.error" ||
    entry.tone === "error"
  ) {
    return !isClientCancellation((entry.detail || entry.label).trim());
  }
  const failure = workEntryFailureKind(entry);
  return (
    failure === "failed" ||
    failure === "declined" ||
    toolGroupAction(entry) === "edit" ||
    Boolean(entry.changedFiles?.length)
  );
}

/** The full projection stays available in the other detail modes. Filter before
 * windowing, measuring unread content or choosing a pagination anchor. */
export function visibleWorkerRows(rows: Row[]): Row[] {
  const shown: Row[] = [];
  for (const row of rows) {
    switch (row.kind) {
      case "message": {
        const { message } = row;
        const text = message.text.trim();
        if (!message.attachments?.length && !row.assistantTurnDiffSummary?.files.length) {
          // Legacy snapshots can lack author metadata. Only server-owned wake IDs
          // can override the default user attribution.
          const legacy =
            /^(?:remote-worker-(?:wake|waiting|lost)|launched-worker-wake|coordinator-message(?:-digest)?|message:pr-watch):/.test(
              message.id,
            );
          if (
            routineCoordinatorMessage({
              id: message.id,
              text,
              role: message.role,
              createdBy: legacy ? "system" : (message.createdBy ?? "user"),
            })
          )
            continue;
          if (legacy && message.role === "user") {
            const title = text
              .replace(
                /^Remote worker (.+?) is waiting on the user: its run asked for [\s\S]+$/,
                "$1 needs you.",
              )
              .replace(
                /^(Lost contact with remote worker .+?\.) Check it with studio_thread_read [\s\S]+$/,
                "$1",
              )
              .replace(
                /^((?:Remote )?[Ww]orker .+? finished: [^.]+\.) Read it with studio_thread_read [\s\S]+$/,
                "$1",
              );
            if (title !== text) {
              shown.push({ ...row, message: { ...message, text: title, createdBy: "agent" } });
              continue;
            }
          }
        }
        // Legacy system messages have no message bubble. Keep their warnings
        // on the same work row used for modern system notices.
        if (message.role === "system") {
          if (text)
            shown.push({
              kind: "work",
              id: row.id,
              createdAt: row.createdAt,
              isExpandedToolGroup: false,
              groupedEntries: [
                {
                  id: row.id,
                  createdAt: row.createdAt,
                  label: text,
                  itemType: "system_notice",
                  tone: "info",
                },
              ],
            });
          continue;
        }
        shown.push(row.turnFailedCount ? { ...row, turnFailedCount: undefined } : row);
        continue;
      }
      case "event": {
        if (row.projectedItem.item.type === "subagent") {
          const attention = (row.subagents ?? [row.projectedItem]).filter(
            ({ item }) => item.status === "failed" || item.status === "waiting",
          );
          if (!attention[0]) continue;
          shown.push({ ...row, projectedItem: attention[0], subagents: attention });
          continue;
        }
        break;
      }
      case "work": {
        const groupedEntries = row.groupedEntries.filter(visibleWork);
        if (groupedEntries.length === 0) continue;
        if (groupedEntries.length !== row.groupedEntries.length) {
          const { displayLabel: _oldLabel, ...rest } = row;
          shown.push({ ...rest, groupedEntries });
          continue;
        }
        break;
      }
      case "work-live":
      case "work-toggle":
      case "tool-activity":
      case "turn-fold":
      case "turn-fold-end":
      case "attempt-fold":
      case "context-compaction":
        continue;
      case "thinking":
        if (row.groupId) {
          shown.push({ kind: "thinking", id: row.id, createdAt: row.createdAt });
          continue;
        }
    }
    shown.push(row);
  }
  return shown;
}

export function workerUnread(rows: ReadonlyArray<Row>, since: string | null, concise: boolean) {
  if (!concise) return firstUnreadRowId(rows, since);
  // A later prompt from the reader proves they have already visited this stretch.
  if (
    !since ||
    rows.some(
      (row) =>
        row.kind === "message" &&
        row.message.role === "user" &&
        row.message.createdBy !== "agent" &&
        row.message.createdBy !== "system" &&
        Date.parse(row.createdAt) > Date.parse(since),
    )
  )
    return null;
  return firstUnreadRowId(
    rows.filter(
      (row) =>
        row.kind === "message" &&
        row.message.role === "assistant" &&
        (row.message.text.trim() || row.message.attachments?.length),
    ),
    since,
  );
}

export function useWorkerUnread(rows: readonly Row[], since: string | null, concise: boolean) {
  return useMemo(() => workerUnread(rows, since, concise), [rows, since, concise]);
}

export interface MessagesTimelineHistoryControls {
  /** The visible-history hook owns initial backfill for a cursor-aware view. */
  readonly managed?: boolean;
  readonly hasMoreHistory: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onLoadEarlier: () => void;
  readonly windowTurnStartKey?: string | null;
  readonly historyCursor?: string | null;
  readonly expanded?: boolean;
  readonly generation?: number;
}

const PAGE = 12;
const MAX_REQUESTS = 64;

// The transport owns the merge. One new, committed cursor permits one request.
// Count only rows before the reader's old boundary, never live appends.
export class VisibleHistoryBatch {
  private readonly seen = new Set<string>();
  constructor(private readonly before: string | null) {}

  next(cursor: string, ids: readonly string[]) {
    const added = this.before === null ? ids.length : ids.indexOf(this.before);
    if (added < 0 || added >= PAGE || this.seen.has(cursor) || this.seen.size >= MAX_REQUESTS)
      return false;
    this.seen.add(cursor);
    return true;
  }
}

export function useWorkerHistory(
  scope: string,
  concise: boolean,
  rows: Row[],
  history: MessagesTimelineHistoryControls | undefined,
) {
  const pin = history?.windowTurnStartKey;
  const ids = useMemo(() => {
    if (!concise || !history?.hasMoreHistory) return [];
    return rows.flatMap((row) => {
      if (row.kind === "message") {
        const item = row.projectedItem;
        if (item && pin === `${item.sourceThreadId}:${item.sourceItemId}`) return [];
        if (
          !row.message.text.trim() &&
          !row.message.attachments?.length &&
          !row.assistantTurnDiffSummary?.files.length
        )
          return [];
        return [row.id];
      }
      return row.kind === "work" ||
        row.kind === "proposed-plan" ||
        row.kind === "html-render" ||
        row.kind === "event"
        ? [row.id]
        : [];
    });
  }, [rows, concise, pin, history?.hasMoreHistory]);
  const state = useRef<{
    scope: string;
    generation: number;
    expanded: boolean;
    last: string | null;
    batch: VisibleHistoryBatch | null;
  } | null>(null);
  const cursor = history?.historyCursor;
  const generation = history?.generation ?? 0;
  useEffect(() => {
    if (!concise || !history?.hasMoreHistory || !cursor) {
      state.current = null;
      return;
    }
    const expanded = history.expanded === true;
    if (
      !state.current ||
      state.current.scope !== scope ||
      state.current.generation !== generation ||
      (state.current.expanded && !expanded)
    ) {
      state.current = {
        scope,
        generation,
        expanded,
        last: null,
        batch: new VisibleHistoryBatch(null),
      };
    }
    const page = state.current;
    page.expanded = expanded;
    if (history.loading || !page.batch) return;
    if (history.error !== null) page.batch = null;
    if (!page.batch || page.last === cursor) return;
    if (!page.batch.next(cursor, ids)) {
      page.batch = null;
      return;
    }
    page.last = cursor;
    history.onLoadEarlier();
  }, [scope, generation, concise, cursor, history, ids]);

  const onLoadEarlier = useCallback(() => {
    if (!history || history.loading) return;
    if (concise && cursor) {
      const batch = new VisibleHistoryBatch(ids[0] ?? null);
      batch.next(cursor, ids);
      state.current = {
        scope,
        generation,
        expanded: history.expanded === true,
        last: cursor,
        batch,
      };
    }
    history.onLoadEarlier();
  }, [scope, generation, concise, cursor, ids, history]);
  return useMemo(
    () => (history && concise && cursor ? { ...history, onLoadEarlier, managed: true } : history),
    [concise, cursor, history, onLoadEarlier],
  );
}

// Older controls do not expose a continuation cursor. Never auto-repeat those
// requests without proof that the server advanced.
export function useEmptyPageFallback(history: MessagesTimelineHistoryControls | undefined) {
  const attempted = useRef(false);
  useEffect(() => {
    if (!history || history.managed || attempted.current) return;
    attempted.current = true;
    if (history.hasMoreHistory && !history.loading && history.error === null)
      history.onLoadEarlier();
  }, [history]);
}
