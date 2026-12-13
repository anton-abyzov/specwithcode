/**
 * The board's skills line for one increment (1781 AC-07): the skills its
 * threads and their subagents and workers used, with the versions at use and
 * how many threads used each. Read in one batch per machine, up to 100 thread
 * ids per call, again only when one of the threads moves.
 */
import {
  THREAD_SKILL_USES_MAX_THREADS,
  type EnvironmentId,
  type ThreadId,
  type ThreadSkillUse,
} from "@specweave-studio/contracts";
import { executeAtomQuery } from "@specweave-studio/client-runtime/state/runtime";
import { useEffect, useMemo, useState } from "react";

import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { projectWorkspace } from "../../../studio/projectWorkspace";
import {
  boardSkillSummaries,
  chunkThreadIds,
  isKnownVersionLabel,
  SKILLS_USED_EMPTY_NOTE,
  SKILLS_USED_EMPTY_TITLE,
  SKILLS_USED_ERROR,
} from "../../chat/SkillsUsedMenu.logic";

/** What the board's skills line has to show. */
export type BoardSkillsState =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ready"; readonly uses: ReadonlyArray<ThreadSkillUse> };

interface BoardSkillsThread {
  readonly thread: {
    readonly id: ThreadId;
    readonly environmentId: EnvironmentId;
    readonly latestRun?: { readonly completedAt: string | null } | null;
  };
}

/** A machine that has not answered by then counts as failed for this read. */
const READ_TIMEOUT_MS = 10_000;

/** The skills line for an increment's threads. Shows nothing when it has no threads. */
export function BoardIncrementSkills(props: {
  readonly threads: ReadonlyArray<BoardSkillsThread>;
}) {
  const batches = useMemo(() => {
    const byEnvironment = new Map<EnvironmentId, ThreadId[]>();
    for (const entry of props.threads) {
      const ids = byEnvironment.get(entry.thread.environmentId);
      if (ids) ids.push(entry.thread.id);
      else byEnvironment.set(entry.thread.environmentId, [entry.thread.id]);
    }
    return [...byEnvironment.entries()]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .flatMap(([environmentId, ids]) =>
        chunkThreadIds(ids, THREAD_SKILL_USES_MAX_THREADS).map((threadIds) => ({
          environmentId,
          threadIds,
        })),
      );
  }, [props.threads]);
  const batchKey = batches
    .map((batch) => `${batch.environmentId}:${batch.threadIds.join(",")}`)
    .join("|");
  // A turn that finished may have used a skill: read again then, not on every event.
  const activityKey = props.threads.reduce((newest, entry) => {
    const completedAt = entry.thread.latestRun?.completedAt ?? "";
    return completedAt > newest ? completedAt : newest;
  }, "");
  const [state, setState] = useState<{ readonly key: string; readonly value: BoardSkillsState }>({
    key: "",
    value: { status: "loading" },
  });
  useEffect(() => {
    if (batches.length === 0) return;
    let active = true;
    void Promise.all(
      // Any throw, even before the read starts, fails that batch alone.
      // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `batches` changes through `batchKey`.
      batches
        .map(async (batch) =>
          executeAtomQuery(
            appAtomRegistry,
            projectWorkspace.threadSkillUses({
              environmentId: batch.environmentId,
              input: { threadIds: batch.threadIds },
            }),
            // A machine that is reconnecting never answers; the others still show.
            {
              refresh: true,
              reportFailure: false,
              reportDefect: false,
              signal: AbortSignal.timeout(READ_TIMEOUT_MS),
            },
          ),
        )
        .map((read) => read.catch(() => ({ _tag: "Failure" }) as const)),
    ).then((results) => {
      if (!active) return;
      const answered = results.flatMap((result) =>
        result._tag === "Success" ? [result.value] : [],
      );
      setState({
        key: batchKey,
        value:
          answered.length === 0
            ? { status: "error" }
            : {
                status: "ready",
                uses: answered.flatMap((snapshot) =>
                  snapshot.threads.flatMap((thread) => thread.skills),
                ),
              },
      });
    });
    return () => {
      active = false;
    };
  }, [batchKey, activityKey]);
  if (batches.length === 0) return null;
  // Another increment's answer is not this one's: wait for its own read.
  const shown: BoardSkillsState =
    state.key === batchKey || state.value.status === "loading"
      ? state.value
      : { status: "loading" };
  return <BoardIncrementSkillsView state={shown} />;
}

/** The section, drawn from a state. The headless fixture draws this directly. */
export function BoardIncrementSkillsView(props: { readonly state: BoardSkillsState }) {
  const { state } = props;
  const summaries = useMemo(
    () => (state.status === "ready" ? boardSkillSummaries(state.uses) : []),
    [state],
  );
  const certain = summaries.filter((summary) => summary.certain).length;
  return (
    <section className="sws-board-view-section" aria-label="Skills" data-board-skills>
      <h4 className="sws-board-view-heading">
        <span>Skills</span>
        {state.status === "ready" && summaries.length > 0 ? (
          <span className="sws-board-view-heading-note">{certain || summaries.length}</span>
        ) : null}
      </h4>
      {state.status === "loading" ? (
        <p className="text-compact text-muted-foreground" role="status">
          Reading skill use…
        </p>
      ) : state.status === "error" ? (
        <p className="text-compact text-error-foreground" role="alert">
          {SKILLS_USED_ERROR}
        </p>
      ) : summaries.length === 0 ? (
        <div className="sws-board-view-note">
          <strong>{SKILLS_USED_EMPTY_TITLE}</strong>
          <span>{SKILLS_USED_EMPTY_NOTE}</span>
        </div>
      ) : (
        <ul className="flex flex-col gap-1">
          {summaries.map((summary) => (
            <li
              key={summary.key}
              className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-compact"
              data-board-skill={summary.key}
            >
              <span className="min-w-0 truncate font-medium text-foreground">{summary.name}</span>
              {summary.certain ? null : <span className="text-muted-foreground text-xs">read</span>}
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-xs">
                {summary.versions.map((version) => (
                  <span
                    key={`${version.label}|${version.shortDigest ?? ""}`}
                    className="inline-flex items-baseline gap-1 rounded-sm border border-border px-1"
                  >
                    <span
                      className={
                        isKnownVersionLabel(version.label)
                          ? "text-foreground"
                          : "text-muted-foreground"
                      }
                    >
                      {version.label}
                    </span>
                    {version.shortDigest ? (
                      <span className="font-mono text-2xs text-muted-foreground">
                        {version.shortDigest}
                      </span>
                    ) : null}
                  </span>
                ))}
              </span>
              <span className="ms-auto shrink-0 text-muted-foreground text-xs tabular-nums">
                {summary.threadCountLabel}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
