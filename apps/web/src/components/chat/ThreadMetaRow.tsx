import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
/**
 * One compact line above the plan card: the machine the thread runs on, where
 * the thread came from when that is not the default, the worktree it works in, how long its current turn has
 * run and the pull requests it opened or linked, as small chips.
 *
 * In a project only the coordinator starts threads, so a worker needs no
 * origin chip; only a thread another thread started reads "Subagent of". The
 * folder shows only for a worktree: the project's own folder says nothing new.
 * Every tooltip opens below its chip, so none covers its neighbours; three
 * pull requests show, the rest wait behind "+N", newest first.
 */
import type { ThreadPullRequestLink } from "@specweave-studio/contracts";
import type {
  RunAwaitingPerson,
  RunHealth,
} from "@specweave-studio/shared/orchestrationV2PendingBackgroundWork";
import { BotIcon, ChevronDownIcon, FolderOpenIcon, TimerIcon } from "lucide-react";
import { memo, useState, type ComponentType, type ReactNode } from "react";

import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { environmentMachineIcon } from "../EnvironmentMachineIcon";
import { PULL_REQUEST_STATE_PRESENTATION } from "../pullRequest/pullRequestIcons";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import type { ThreadMachine } from "./threadMachine";

import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import {
  deriveThreadTiming,
  formatRunDuration,
  type ThreadTimingRun,
  type ThreadTimingInput,
} from "./threadTiming";
export { formatRunDuration } from "./threadTiming";

const VISIBLE_PULL_REQUESTS = 3;

export function pullRequestPillState(link: ThreadPullRequestLink) {
  const snapshot = link.snapshot;
  if (snapshot === null) return PULL_REQUEST_STATE_PRESENTATION.open;
  return snapshot.state === "open" && snapshot.isDraft
    ? PULL_REQUEST_STATE_PRESENTATION.draft
    : PULL_REQUEST_STATE_PRESENTATION[snapshot.state];
}

/** Newest link first; a link without a timestamp keeps its place. */
export function orderPullRequestPills(
  links: ReadonlyArray<ThreadPullRequestLink>,
): ThreadPullRequestLink[] {
  return [...links].toSorted((left, right) => right.linkedAt.localeCompare(left.linkedAt));
}

/** The folder's own name; the chip's tooltip keeps the whole path. */
export function folderBasename(path: string): string {
  return (
    path
      .replace(/[/\\]+$/, "")
      .split(/[/\\]/)
      .pop() || path
  );
}

/** Provenance worth a chip: a subagent's parent. A coordinator's worker has none. */
export type ThreadOrigin = {
  readonly kind: "subagent";
  readonly parentTitle: string;
  readonly onOpen: () => void;
};

export type ThreadMetaRun = ThreadTimingRun;

const CHIP =
  "inline-flex h-6 min-w-0 max-w-full items-center gap-1.5 rounded-md border border-border/60 lane-surface px-2 text-xs text-muted-foreground shadow-xs";
// lane-surface paints its fill as layers, so hover tints the layer rather than bg-*.
const CHIP_ACTION = "cursor-pointer hover:text-foreground hover:[--lane-tint:var(--accent)]";

function MetaChip(props: {
  readonly tip: string;
  readonly icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  readonly iconClassName?: string;
  readonly children: ReactNode;
  readonly onClick?: (() => void) | undefined;
  readonly href?: string;
  readonly meta: string;
  /** A machine's palette id: the chip wears its color. */
  readonly machineColor?: string | undefined;
}) {
  const Icon = props.icon;
  const content = (
    <>
      <Icon aria-hidden className={cn("size-3.5 shrink-0", props.iconClassName)} />
      {props.children}
    </>
  );
  const trigger = props.href ? (
    <a
      href={props.href}
      role="listitem"
      data-thread-meta={props.meta}
      className={cn(CHIP, CHIP_ACTION)}
      onClick={(event) => {
        event.preventDefault();
        props.onClick?.();
      }}
    >
      {content}
    </a>
  ) : props.onClick ? (
    <button
      type="button"
      role="listitem"
      data-thread-meta={props.meta}
      className={cn(CHIP, CHIP_ACTION)}
      onClick={props.onClick}
    >
      {content}
    </button>
  ) : (
    <span
      role="listitem"
      data-thread-meta={props.meta}
      {...(props.machineColor ? { "data-machine-color": props.machineColor } : {})}
      className={cn(CHIP, props.machineColor && "machine-chip")}
    >
      {content}
    </span>
  );
  return (
    <Tooltip>
      <TooltipTrigger render={trigger} />
      <TooltipPopup side="bottom" className="max-w-96 break-words">
        {props.tip}
      </TooltipPopup>
    </Tooltip>
  );
}

/** Elapsed is recorded wall clock, never an estimate of active work. */
function RunDurationChip(props: Omit<ThreadTimingInput, "nowMs">) {
  const tx = useTx();
  useNowMinute(); // One shared minute tick; read the precise current clock on each render.
  const timing = deriveThreadTiming({ ...props, nowMs: Date.now() });
  if (timing === null) return null;
  const waitingOnPerson = timing.live && props.awaitingPerson != null;
  const shown = (value: number | null) =>
    value === null ? "Not recorded" : formatRunDuration(value);
  return (
    <div role="listitem" className="min-w-0">
      <Popover>
        <PopoverTrigger
          render={
            <button
              type="button"
              className={cn(CHIP, CHIP_ACTION)}
              data-thread-meta="duration"
              aria-label={`Timing details: ${timing.label}`}
            />
          }
        >
          <TimerIcon
            aria-hidden
            className={cn("size-3.5 shrink-0", waitingOnPerson && "text-warning-foreground")}
          />
          <span
            className={cn(
              "min-w-0 truncate tabular-nums",
              waitingOnPerson && "font-medium text-warning-foreground",
            )}
            data-run-state={timing.state}
          >
            {timing.label}
          </span>
          <ChevronDownIcon aria-hidden className="size-3 shrink-0" />
        </PopoverTrigger>
        <PopoverPopup width="md" align="start" padding="compact" aria-label={tx("Turn timing")}>
          <div className="space-y-3 text-sm" data-thread-timing-details>
            <h3 className="font-medium">{tx("Turn timing")}</h3>
            {timing.statusDetail ? (
              <p className="text-muted-foreground">{timing.statusDetail}</p>
            ) : null}
            <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5">
              <dt>{timing.live ? tx("Current turn elapsed") : tx("Last turn elapsed")}</dt>
              <dd className="tabular-nums">
                {timing.notStarted ? tx("Not started") : shown(timing.elapsedMs)}
              </dd>
              <dt>{tx("Recorded turn elapsed")}</dt>
              <dd className="tabular-nums">{shown(timing.recordedMs)}</dd>
              <dt>{tx("Turns with timing")}</dt>
              <dd>
                {renderRich(tx("{timedCount} of {recordedCount} recorded"), {
                  timedCount: timing.timedCount,
                  recordedCount: timing.recordedCount,
                })}
              </dd>
            </dl>
            <p className="text-xs text-muted-foreground">
              {tx(
                "Start-to-finish elapsed time includes tool, provider and answer waits. It is not measured active work. Gaps between turns and background watch time outside a turn are excluded; overlapping spans count once.",
              )}
            </p>
            {timing.partial ? (
              <p className="text-xs text-muted-foreground">
                {tx("Only the available history is included. This is not a lifetime total.")}
              </p>
            ) : null}
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}

export const ThreadMetaRow = memo(function ThreadMetaRow({
  machine = null,
  origin,
  folder,
  run,
  awaitingPerson = null,
  recordedRuns,
  historyComplete = false,
  runHealth = null,
  background = null,
  pullRequests,
  onOpenPullRequest,
}: {
  /** Where the thread runs; every turn of it runs there. */
  machine?: ThreadMachine | null;
  origin: ThreadOrigin | null;
  folder: {
    readonly label: string;
    readonly path: string;
    readonly onOpen?: (() => void) | undefined;
  } | null;
  run: ThreadMetaRun | null;
  /** What the running turn waits on from the person, if anything. */
  awaitingPerson?: RunAwaitingPerson | null;
  recordedRuns?: readonly ThreadTimingRun[] | undefined;
  historyComplete?: boolean;
  runHealth?: RunHealth | null;
  background?: ThreadTimingInput["background"];
  pullRequests: ReadonlyArray<ThreadPullRequestLink>;
  onOpenPullRequest: (url: string) => void;
}) {
  const tx = useTx();
  const [showAll, setShowAll] = useState(false);
  const { copyToClipboard } = useCopyToClipboard<{ path: string }>({
    target: "path",
    onCopy: ({ path }) =>
      toastManager.add({ type: "success", title: "Path copied", description: path }),
  });
  const hasTiming = run !== null || (recordedRuns?.length ?? 0) > 0 || background !== null;
  if (
    machine === null &&
    origin === null &&
    folder === null &&
    !hasTiming &&
    pullRequests.length === 0
  ) {
    return null;
  }
  const ordered = orderPullRequestPills(pullRequests);
  const shown = showAll ? ordered : ordered.slice(0, VISIBLE_PULL_REQUESTS);
  const hidden = ordered.length - shown.length;
  return (
    <div
      role="list"
      aria-label={tx("Thread details")}
      className="pointer-events-auto flex min-w-0 flex-wrap items-center gap-1.5"
      data-thread-meta-row
    >
      {machine ? (
        <MetaChip
          meta="machine"
          icon={environmentMachineIcon(machine.kind)}
          {...(machine.warning ? { iconClassName: "text-warning-foreground" } : {})}
          tip={machine.tip}
          machineColor={machine.color}
        >
          <span
            className={cn(
              "min-w-0 max-w-36 truncate sm:max-w-56",
              machine.color ? "font-semibold" : "text-foreground/80",
            )}
          >
            {machine.label}
          </span>
          {machine.warning ? (
            <span className="shrink-0 font-medium text-warning-foreground">{machine.warning}</span>
          ) : null}
        </MetaChip>
      ) : null}
      {origin ? (
        <MetaChip
          meta="subagent"
          icon={BotIcon}
          tip={`Subagent of ${origin.parentTitle}. Open the parent thread.`}
          onClick={origin.onOpen}
        >
          <span className="shrink-0">{tx("Subagent of")}</span>
          <span className="min-w-0 max-w-48 truncate text-foreground/80">{origin.parentTitle}</span>
        </MetaChip>
      ) : null}
      {folder ? (
        <MetaChip
          meta="folder"
          icon={FolderOpenIcon}
          tip={
            folder.onOpen
              ? `${folder.path}. Click to open the folder.`
              : `${folder.path}. Click to copy the path.`
          }
          onClick={folder.onOpen ?? (() => copyToClipboard(folder.path, { path: folder.path }))}
        >
          {/* sm:max-w-80 (320 px) fits a 40-character folder, the short-name
              rule, at text-xs mono (about 7.2 px a character, 288 px); longer
              ones keep their start and end. */}
          <MiddleTruncate
            value={folderBasename(folder.path)}
            showTitle={false}
            className="max-w-28 font-mono sm:max-w-80"
          />
        </MetaChip>
      ) : null}
      {hasTiming ? (
        <RunDurationChip
          run={run}
          awaitingPerson={awaitingPerson}
          recordedRuns={recordedRuns}
          historyComplete={historyComplete}
          health={runHealth}
          background={background}
        />
      ) : null}
      {shown.map((link) => {
        const state = pullRequestPillState(link);
        const branch = link.snapshot?.headBranch ?? link.repository;
        const title = link.snapshot?.title;
        return (
          <MetaChip
            key={`${link.host}/${link.repository}#${link.number}`}
            meta="pull-request"
            href={link.url}
            icon={state.Icon}
            iconClassName={state.toneClassName}
            tip={`${title ? `${title}. ` : ""}#${link.number} ${branch}, ${state.label.toLowerCase()}.`}
            onClick={() => onOpenPullRequest(link.url)}
          >
            <span className="shrink-0 font-mono text-foreground/80">#{link.number}</span>
            <span className={cn("shrink-0 font-medium", state.toneClassName)}>{state.label}</span>
          </MetaChip>
        );
      })}
      {hidden > 0 || showAll ? (
        <Button
          variant="outline"
          size="xs"
          aria-label={
            showAll ? tx("Show fewer pull requests") : `Show ${hidden} more pull requests`
          }
          onClick={() => setShowAll((all) => !all)}
        >
          {showAll ? tx("Fewer") : `+${hidden}`}
        </Button>
      ) : null}
    </div>
  );
});
