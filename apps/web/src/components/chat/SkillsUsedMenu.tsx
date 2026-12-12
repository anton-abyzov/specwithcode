/**
 * The thread header's Skills control (1781 AC-05): the count of distinct
 * skills the thread and its subagents and workers certainly used, opening a
 * list of each skill with its version at use, its short hash, who used it and
 * how often. Reads of a skill file list apart, under "Read".
 *
 * Keep the lightweight count on the header. Only request model history
 * and linked reviews when the menu opens. No polling.
 */
import { scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import {
  AuthOrchestrationReadScope,
  type ScopedThreadRef,
  type ThreadActivity,
  type ThreadSkillUse,
} from "@specweave-studio/contracts";
import { SparklesIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ProviderInstanceEntry } from "../../providerInstances";
import { cn } from "~/lib/utils";
import { useThreadShell } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { projectWorkspace } from "../../studio/projectWorkspace";
import { providerShortLabel } from "../../studio/shellModel";
import { useProviderEntries } from "../studio/shell/ModelBadge";
import { ThreadActivityModels } from "./ThreadActivityModels";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  certainSkillCount,
  groupSkillsUsed,
  isKnownVersionLabel,
  skillLastUsedLabel,
  skillsUsedButtonLabel,
  SKILLS_USED_EMPTY_NOTE,
  SKILLS_USED_EMPTY_TITLE,
  SKILLS_USED_PARTIAL_NOTE,
  SKILLS_USED_READ_NOTE,
  type ProviderNamer,
  type SkillsUsedRow,
} from "./SkillsUsedMenu.logic";

/** What the menu has to show. */
export type SkillsUsedState =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | {
      readonly status: "ready";
      readonly activity?: ThreadActivity | undefined;
      readonly providers?: ReadonlyMap<string, ProviderInstanceEntry>;
      readonly uses: ReadonlyArray<ThreadSkillUse>;
      /** False when the read stopped at its cap. */
      readonly complete: boolean;
    };

/** Data older than this is read again when the menu opens. */
const REOPEN_STALE_MS = 5_000;

/** The header control, reading the thread's rolled-up skill uses. */
export function SkillsUsedMenu(props: { readonly threadRef: ScopedThreadRef | null }) {
  const environmentId = props.threadRef?.environmentId ?? null;
  const threadId = props.threadRef?.threadId ?? null;
  const ref = useMemo(
    () =>
      environmentId === null || threadId === null ? null : scopeThreadRef(environmentId, threadId),
    [environmentId, threadId],
  );
  const shell = useThreadShell(ref);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const [open, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(() => Date.now());
  const atom = useMemo(
    () =>
      canRead && environmentId !== null && threadId !== null
        ? projectWorkspace.threadSkillUses({
            environmentId,
            input: { threadIds: [threadId], ...(open ? { includeActivity: true } : {}) },
          })
        : null,
    [canRead, environmentId, threadId, open],
  );
  const query = useEnvironmentQuery(atom);
  const { refresh, isPending, dataUpdatedAt } = query;

  // Refresh at most once per opening, even when a stale request fails.
  const lastOpen = useRef<number | null>(null);
  useEffect(() => {
    if (!open || lastOpen.current === openedAt) return;
    lastOpen.current = openedAt;
    if (!isPending && dataUpdatedAt && openedAt - dataUpdatedAt > REOPEN_STALE_MS) refresh();
  }, [open, openedAt, isPending, dataUpdatedAt, refresh]);

  // A finished turn may have loaded a skill: read again once it completes.
  const completedAt = shell?.latestRun?.completedAt ?? null;
  const seenCompletedAt = useRef(completedAt);
  useEffect(() => {
    // While a read runs, the completion waits for it to settle rather than being dropped.
    if (seenCompletedAt.current === completedAt || isPending) return;
    seenCompletedAt.current = completedAt;
    if (atom !== null && completedAt !== null) refresh();
  }, [atom, completedAt, isPending, refresh]);

  const entries = useProviderEntries(environmentId ?? "");
  const providerName = useCallback<ProviderNamer>(
    (provider) => providerShortLabel(entries.get(provider) ?? null, provider),
    [entries],
  );

  if (props.threadRef === null || atom === null) return null;
  const answer = query.data?.threads.find((entry) => entry.threadId === threadId) ?? null;
  const failed = query.failure !== null || query.error !== null;
  const state: SkillsUsedState =
    answer !== null && !failed
      ? {
          status: "ready",
          uses: answer.skills,
          complete: answer.complete,
          activity: answer.activity,
          providers: entries,
        }
      : (failed || query.data !== null) && !isPending
        ? { status: "error" }
        : { status: "loading" };
  return (
    <SkillsUsedMenuView
      state={state}
      open={open}
      now={openedAt}
      providerName={providerName}
      onOpenChange={(next) => {
        if (next) {
          setOpenedAt(Date.now());
        }
        setOpen(next);
      }}
      onRetry={refresh}
    />
  );
}

/** The control and its menu, drawn from a state. The headless fixture draws this directly. */
export function SkillsUsedMenuView(props: {
  readonly state: SkillsUsedState;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onRetry: () => void;
  readonly now: number;
  readonly providerName?: ProviderNamer;
}) {
  const uses = props.state.status === "ready" ? props.state.uses : [];
  const count = certainSkillCount(uses);
  return (
    <Popover open={props.open} onOpenChange={props.onOpenChange}>
      <Tooltip disabled={props.open}>
        <TooltipTrigger
          render={
            <PopoverTrigger
              render={
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={`Models and reviews. ${skillsUsedButtonLabel(count)}`}
                  data-skills-used={count}
                />
              }
            />
          }
        >
          <SparklesIcon aria-hidden />
          {count > 0 ? <span className="tabular-nums">{count}</span> : null}
        </TooltipTrigger>
        <TooltipPopup side="bottom">Models, reviews and skills</TooltipPopup>
      </Tooltip>
      <PopoverPopup align="end" padding="none" width="lg">
        <SkillsUsedPanel
          state={props.state}
          now={props.now}
          onRetry={props.onRetry}
          {...(props.providerName ? { providerName: props.providerName } : {})}
        />
      </PopoverPopup>
    </Popover>
  );
}

/** The menu's content: heading, then "Used" and "Read", or the empty, loading or error line. */
export function SkillsUsedPanel(props: {
  readonly state: SkillsUsedState;
  readonly now: number;
  readonly onRetry: () => void;
  readonly providerName?: ProviderNamer;
}) {
  const { state } = props;
  const groups = useMemo(
    () => (state.status === "ready" ? groupSkillsUsed(state.uses, props.providerName) : null),
    [state, props.providerName],
  );
  return (
    <div
      className="flex max-h-[min(34rem,var(--available-height,34rem))] flex-col"
      data-skills-used-panel
    >
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {state.status === "ready" ? (
          <>
            <ThreadActivityModels activity={state.activity} providers={state.providers} />
            <header className="flex items-baseline justify-between gap-2 border-border border-t px-3 pt-2.5 pb-1">
              <h3 className="font-semibold text-foreground text-sm">Skills used</h3>
              {!state.complete ? (
                <span className="text-muted-foreground text-xs">{SKILLS_USED_PARTIAL_NOTE}</span>
              ) : null}
            </header>
          </>
        ) : null}
        {state.status === "loading" ? (
          <p className="px-3 pt-3 text-muted-foreground text-xs" role="status">
            Reading thread activity…
          </p>
        ) : state.status === "error" ? (
          <div className="flex items-center justify-between gap-2 px-3 pt-2" role="alert">
            <span className="text-error-foreground text-xs">Could not read thread activity.</span>
            <Button size="xs" variant="outline" onClick={props.onRetry}>
              Retry
            </Button>
          </div>
        ) : groups === null || (groups.used.length === 0 && groups.read.length === 0) ? (
          <div className="px-3 pb-2">
            <p className="font-medium text-foreground text-sm">{SKILLS_USED_EMPTY_TITLE}</p>
            <p className="text-muted-foreground text-xs">{SKILLS_USED_EMPTY_NOTE}</p>
          </div>
        ) : (
          <>
            {groups.used.length > 0 ? (
              <SkillsUsedGroup
                label="Used"
                showHeading={groups.read.length > 0}
                rows={groups.used}
                now={props.now}
              />
            ) : null}
            {groups.used.length > 0 && groups.read.length > 0 ? (
              <div className="mx-3 my-1.5 border-border border-t" aria-hidden />
            ) : null}
            {groups.read.length > 0 ? (
              <SkillsUsedGroup
                label="Read"
                note={SKILLS_USED_READ_NOTE}
                rows={groups.read}
                now={props.now}
              />
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

function SkillsUsedGroup(props: {
  readonly label: string;
  readonly showHeading?: boolean;
  readonly note?: string;
  readonly rows: ReadonlyArray<SkillsUsedRow>;
  readonly now: number;
}) {
  return (
    <section aria-label={props.label} data-skills-used-group={props.label}>
      {props.showHeading !== false ? (
        <h4 className="px-3 pt-1 font-medium text-muted-foreground text-xs">{props.label}</h4>
      ) : null}
      {props.note ? <p className="px-3 text-muted-foreground text-xs">{props.note}</p> : null}
      <ul className="mt-1">
        {props.rows.map((row) => (
          <SkillsUsedRowView key={row.id} row={row} now={props.now} />
        ))}
      </ul>
    </section>
  );
}

function SkillsUsedRowView(props: { readonly row: SkillsUsedRow; readonly now: number }) {
  const { row } = props;
  const lastUsed = skillLastUsedLabel(row.lastUsedAt, props.now);
  return (
    <li className="flex flex-col gap-0.5 px-3 py-1.5" data-skill-row={row.key}>
      <div className="flex min-w-0 items-baseline gap-2">
        {row.path ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <span className="min-w-0 truncate font-medium text-compact text-foreground" />
              }
            >
              {row.name}
            </TooltipTrigger>
            <TooltipPopup side="top">{row.path}</TooltipPopup>
          </Tooltip>
        ) : (
          <span className="min-w-0 truncate font-medium text-compact text-foreground">
            {row.name}
          </span>
        )}
        {row.versionsFlag ? (
          <span className="shrink-0 rounded-sm bg-gold-fill px-1.5 text-2xs text-gold-fill-foreground">
            {row.versionsFlag}
          </span>
        ) : null}
        <span className="ms-auto shrink-0 text-muted-foreground text-xs tabular-nums">
          {row.countLabel}
        </span>
      </div>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs">
        <span
          className={cn(
            isKnownVersionLabel(row.versionLabel) ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {row.versionLabel}
        </span>
        {row.shortDigest ? (
          <Tooltip>
            <TooltipTrigger render={<span className="font-mono text-2xs text-muted-foreground" />}>
              {row.shortDigest}
            </TooltipTrigger>
            <TooltipPopup side="top">Content hash</TooltipPopup>
          </Tooltip>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-muted-foreground text-xs">
        <span className="min-w-0 truncate">{row.usedByLabel}</span>
        <span aria-hidden>·</span>
        <span>{row.providerLabel}</span>
        <span aria-hidden>·</span>
        <span>{lastUsed}</span>
      </div>
    </li>
  );
}
