/**
 * An opened thread's header, as in the Claude desktop app: one title row with
 * a "Threads ›" breadcrumb back, the title with model, pull request and
 * subagent chips, then a Resolve button, the thread's action menu, expand and
 * close. It takes the place of the panel's tab bar, in the same title row.
 *
 * The title outranks the controls: as the panel narrows, the chips give way
 * first, then the chat's panel toggles fold into the action menu and Resolve
 * drops its label, so the title stays readable; hovering it shows it whole.
 * Double-clicking the title renames the thread, a coordinator's worker or one on
 * another machine too; the coordinator still finds it by id. When the thread's own
 * machine cannot take the change, the double-click says why.
 */
import type { ResolveNotice } from "../../../studio/projectThreadResolution";
import { ThreadArtifactsMenu } from "../../chat/ThreadArtifacts";
import { SkillsUsedMenu } from "../../chat/SkillsUsedMenu";
import { TimelineDetailMenu } from "../../chat/TimelineDetailMenu";
import { scopedThreadKey, scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import { resolveThreadCurrentPullRequestLink } from "@specweave-studio/shared/threadPullRequests";
import type { ThreadId } from "@specweave-studio/contracts";
import {
  ArrowLeftIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  EllipsisIcon,
  Maximize2Icon,
  Minimize2Icon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { useCallback, useMemo, useRef, useState } from "react";

import { isElectron } from "../../../env";

import {
  useThreadActionMenu,
  type ThreadMenuOverflowItem,
} from "../../../hooks/useThreadActionMenu";
import { cn } from "../../../lib/utils";
import { useThreadProjection } from "../../../state/entities";
import { threadEnvironment } from "../../../state/threads";
import { useOrchestrationCommand } from "../../../state/use-orchestration-command";
import { PULL_REQUEST_STATE_PRESENTATION } from "../../pullRequest/pullRequestIcons";
import { toastManager } from "../../ui/toast";
import type { SubagentEntry } from "../../../studio/threadSubagents";
import { ModelBadge, ThreadModelBadge, useProviderEntries } from "./ModelBadge";
import { RoutingDecisionChip } from "./RoutingDecisionChip";
import { ThreadOriginBadge } from "../../chat/ThreadOriginBadge";
import { SubagentsChip } from "./SubagentsChip";
import { Tip } from "./Tip";
import { HandoffThreadHeaderBadge } from "../../handoff/HandoffBadge";
import { paneWords } from "../../../studio/assistantTerms";
import { useOpenThread } from "../../../hooks/useOpenThread";
import { usePrimaryEnvironmentId } from "../../../state/environments";

const FOLDED_CONTROL_ICONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/thread details/i, "square-menu"],
  [/terminal/i, "panel-bottom"],
  [/right panel/i, "panel-right"],
  [/maximize|restore|expand panel/i, "maximize"],
];

/**
 * The chat's panel toggles, or the Expand button itself, as action-menu items
 * while the narrow header hides them. Each item clicks the hidden toggle, so its state and
 * shortcut handling stay in the chat that owns it.
 */
export function foldedHeaderControls(slot: HTMLElement | null): ThreadMenuOverflowItem[] {
  if (!slot || slot.childElementCount === 0 || getComputedStyle(slot).display !== "none") {
    return [];
  }
  const buttons = slot.matches("button[aria-label]")
    ? [slot as HTMLButtonElement]
    : [...slot.querySelectorAll<HTMLButtonElement>("button[aria-label]")];
  return buttons.map((button) => {
    const ariaLabel = button.getAttribute("aria-label") ?? "";
    const pressed = button.getAttribute("aria-pressed");
    // "Toggle terminal drawer" reads as "Show terminal drawer" or "Hide …" in a menu.
    const label =
      ariaLabel.startsWith("Toggle ") && pressed !== null
        ? `${pressed === "true" ? "Hide" : "Show"} ${ariaLabel.slice("Toggle ".length)}`
        : ariaLabel.charAt(0).toUpperCase() + ariaLabel.slice(1);
    const icon = FOLDED_CONTROL_ICONS.find(([pattern]) => pattern.test(ariaLabel))?.[1];
    return {
      label,
      ...(icon ? { icon } : {}),
      disabled: button.disabled || button.getAttribute("aria-disabled") === "true",
      onSelect: () => button.click(),
    };
  });
}

export function ProjectThreadHeader(props: {
  thread: EnvironmentThreadShell;
  /** The personal assistant says topics where a project says threads. */
  personal?: boolean;
  /** Subagents this thread started, for the chip and popover beside the title. */
  subagents: readonly SubagentEntry[];
  /** Opens a subagent's read-only transcript over this thread. */
  onPeekSubagent: (threadId: ThreadId) => void;
  providerEntry: Parameters<typeof ModelBadge>[0]["entry"];
  projectCwd: string | null;
  /** Whether this thread's handoff can be acted on from here; that runs on this machine. */
  canChange: boolean;
  /** Why this thread cannot be renamed from here, or null when it can. */
  renameBlockedReason: string | null;
  /**
   * Why this thread cannot be resolved or reopened from here, or null when it can. A thread
   * resolves on the machine that runs it, which need not be the viewed project's.
   */
  resolveBlockedReason: string | null;
  resolveNotice?: ResolveNotice | undefined;
  expanded: boolean;
  onBack: () => void;
  onToggleResolved: () => void;
  onToggleExpanded: () => void;
  onClose: () => void;
  onOpenPullRequest: (url: string) => void;
  /** Opens the project's Artifacts tab from the end of this thread's artifact list. */
  onShowProjectArtifacts?: () => void;
  /** Receives the slot where the embedded chat portals its terminal and details toggles. */
  toolsSlotRef?: (node: HTMLSpanElement | null) => void;
}) {
  const { thread } = props;
  const providerEntries = useProviderEntries(thread.environmentId);
  const threadRef = useMemo(
    () => scopeThreadRef(thread.environmentId, thread.id),
    [thread.environmentId, thread.id],
  );
  const threadProjection = useThreadProjection(threadRef);
  const headerProject = useMemo(
    () =>
      thread.projectId
        ? { environmentId: thread.environmentId, projectId: thread.projectId }
        : null,
    [thread.environmentId, thread.projectId],
  );
  const [renaming, setRenaming] = useState<string | null>(null);
  // Set once Enter, Escape or blur ends an edit, so the blur that follows the
  // input's removal neither saves twice nor saves an edit Escape cancelled.
  const renameSettled = useRef(false);
  const say = paneWords(props.personal);
  const startRename = () => {
    if (props.renameBlockedReason !== null) {
      toastManager.add({
        type: "warning",
        title: say("Can't rename this thread"),
        description: say(props.renameBlockedReason),
      });
      return;
    }
    renameSettled.current = false;
    setRenaming(thread.title);
  };
  const cancelRename = () => {
    renameSettled.current = true;
    setRenaming(null);
  };
  const toolsSlot = useRef<HTMLSpanElement | null>(null);
  const expandSlot = useRef<HTMLButtonElement | null>(null);
  const { toolsSlotRef } = props;
  const setToolsSlot = useCallback(
    (node: HTMLSpanElement | null) => {
      toolsSlot.current = node;
      toolsSlotRef?.(node);
    },
    [toolsSlotRef],
  );
  const updateMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const { openMenu } = useThreadActionMenu({
    threadRef,
    projectCwd: props.projectCwd,
    onStartRename: startRename,
  });
  const menuButton = useRef<HTMLButtonElement>(null);
  const localEnvironmentId = usePrimaryEnvironmentId();
  const { openThread } = useOpenThread();
  const settled = thread.settledOverride === "settled";
  const archived = thread.archivedAt !== null;
  const resolveLabel = archived || settled ? "Reopen" : "Resolve";
  const { resolveBlockedReason, onToggleResolved } = props;
  // Blocked stays focusable and says why on hover and on click: a disabled button does neither.
  const [blockedClick, setBlockedClick] = useState<string | null>(null);
  const key = scopedThreadKey(threadRef);
  const notice =
    resolveBlockedReason !== null
      ? blockedClick === key
        ? { pending: false, message: say(resolveBlockedReason) }
        : undefined
      : props.resolveNotice;
  const toggleResolved = () => {
    if (notice?.pending) return;
    setBlockedClick(resolveBlockedReason === null ? null : key);
    if (resolveBlockedReason === null) {
      onToggleResolved();
      return;
    }
    toastManager.add({
      // One notice per thread: a second click replaces it instead of stacking another.
      id: `thread-resolve-blocked:${thread.environmentId}:${thread.id}`,
      type: "warning",
      title: say(`Can't ${resolveLabel.toLowerCase()} this thread`),
      description: say(resolveBlockedReason),
    });
  };
  const link = resolveThreadCurrentPullRequestLink(thread.pullRequests);
  const prState =
    link?.snapshot?.state === "open" && link.snapshot.isDraft
      ? "draft"
      : (link?.snapshot?.state ?? "open");
  const pr = link ? { ...PULL_REQUEST_STATE_PRESENTATION[prState], url: link.url } : null;

  const commitRename = (value: string) => {
    if (renameSettled.current) return;
    renameSettled.current = true;
    setRenaming(null);
    const title = value.trim();
    if (title.length === 0) {
      toastManager.add({ type: "warning", title: say("Thread title cannot be empty") });
      return;
    }
    if (title === thread.title) return;
    void updateMetadata({
      environmentId: thread.environmentId,
      input: { threadId: thread.id, title },
    }).then((result) => {
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: say("Failed to rename thread"),
          description: error instanceof Error ? error.message : "An error occurred.",
        });
      }
    });
  };

  const header = (
    <div className={cn("sws-pane-head sws-thread-head", isElectron && "drag-region")}>
      <Tip label={say("Back to threads (Esc)")}>
        <button
          type="button"
          className="sws-thread-crumb"
          aria-label={props.personal ? "Back to topics" : "Back to project threads"}
          onClick={props.onBack}
        >
          <ArrowLeftIcon aria-hidden className="sws-thread-crumb-back" />
          <span aria-hidden className="sws-thread-crumb-label">
            {say("Threads")}
          </span>
        </button>
      </Tip>
      <ChevronRightIcon aria-hidden className="sws-thread-crumb-sep" />
      <div className="sws-thread-head-text">
        {renaming !== null ? (
          <input
            className="sws-thread-rename"
            aria-label={say("Thread title")}
            autoFocus
            defaultValue={renaming}
            onBlur={(event) => commitRename(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter") commitRename(event.currentTarget.value);
              else if (event.key === "Escape") {
                event.stopPropagation();
                cancelRename();
              }
            }}
          />
        ) : (
          <Tip label={thread.title || say("Untitled thread")}>
            <h2 onDoubleClick={startRename}>{thread.title || say("Untitled thread")}</h2>
          </Tip>
        )}
        <span className="sws-thread-head-chips">
          <ThreadModelBadge
            thread={thread}
            entries={providerEntries}
            variant="chip"
            focusable
            header
          />
          <ThreadOriginBadge origin={thread.source?.origin} variant="chip" />
          <RoutingDecisionChip
            routing={threadProjection?.projection.thread.routing ?? thread.routing}
            entries={providerEntries}
            projectId={thread.projectId}
            environmentId={thread.environmentId}
          />
          {pr && link ? (
            <button
              type="button"
              className="sws-chip"
              data-state={prState}
              onClick={() => props.onOpenPullRequest(pr.url)}
            >
              <pr.Icon aria-hidden className={pr.toneClassName} />
              <span className="sr-only">Pull request </span>#{link.number}
              <span className="sr-only">, {pr.label}</span>
            </button>
          ) : null}
        </span>
        <HandoffThreadHeaderBadge
          environmentId={thread.environmentId}
          threadId={thread.id}
          localEnvironmentId={localEnvironmentId}
          canOperate={props.canChange}
          onOpenThread={(threadId, environmentId) =>
            void openThread(scopeThreadRef(environmentId, threadId))
          }
        />
        {/* Outside the chip row, which clips as the panel narrows: subagents stay reachable. */}
        <SubagentsChip
          key={`${thread.environmentId}:${thread.id}`}
          environmentId={thread.environmentId}
          entries={props.subagents}
          onPeek={props.onPeekSubagent}
        />
      </div>
      {settled || archived ? (
        <span className="sws-chip" role="status">
          Resolved
        </span>
      ) : null}
      <SkillsUsedMenu key={`${thread.environmentId}:${thread.id}`} threadRef={threadRef} />
      <ThreadArtifactsMenu
        threadRef={threadRef}
        cwd={thread.worktreePath ?? props.projectCwd ?? undefined}
        onShowProjectArtifacts={props.onShowProjectArtifacts}
      />
      <TimelineDetailMenu
        appearance="project"
        threadKey={scopedThreadKey(threadRef)}
        project={headerProject}
      />
      <span ref={setToolsSlot} className="sws-thread-head-tools" />
      <Tip
        label={
          resolveBlockedReason === null ? say(`${resolveLabel} thread`) : say(resolveBlockedReason)
        }
      >
        <button
          type="button"
          className="sws-icon-button sws-thread-resolve"
          style={{ width: "auto", paddingInline: 8, gap: 5, flexShrink: 0 }}
          data-state={settled || archived ? "resolved" : "open"}
          aria-label={say(`${resolveLabel} thread`)}
          aria-busy={notice?.pending || undefined}
          aria-disabled={resolveBlockedReason !== null || notice?.pending || undefined}
          onClick={toggleResolved}
        >
          {settled || archived ? <RotateCcwIcon aria-hidden /> : <CheckCircle2Icon aria-hidden />}
          <span className="sws-thread-resolve-label">{resolveLabel}</span>
        </button>
      </Tip>
      <Tip label={say("Thread actions")}>
        <button
          ref={menuButton}
          type="button"
          className="sws-icon-button"
          aria-label={say("Thread actions")}
          aria-haspopup="menu"
          onClick={() => {
            const rect = menuButton.current?.getBoundingClientRect();
            if (rect) {
              openMenu({ x: rect.left, y: rect.bottom + 4 }, [
                ...foldedHeaderControls(toolsSlot.current),
                ...foldedHeaderControls(expandSlot.current),
              ]);
            }
          }}
        >
          <EllipsisIcon aria-hidden />
        </button>
      </Tip>
      <Tip label={props.expanded ? "Restore panel" : "Expand panel"}>
        <button
          ref={expandSlot}
          type="button"
          className="sws-icon-button sws-thread-expand"
          aria-label={props.expanded ? "Restore panel" : "Expand panel"}
          aria-pressed={props.expanded}
          onClick={props.onToggleExpanded}
        >
          {props.expanded ? <Minimize2Icon aria-hidden /> : <Maximize2Icon aria-hidden />}
        </button>
      </Tip>
      <Tip label="Close">
        <button
          type="button"
          className="sws-icon-button"
          aria-label={say("Close thread pane")}
          onClick={props.onClose}
        >
          <XIcon aria-hidden />
        </button>
      </Tip>
    </div>
  );
  return (
    <>
      {header}
      {notice && (
        <p className="sws-resolve-note" role={notice.pending ? "status" : "alert"}>
          {notice.message}
        </p>
      )}
    </>
  );
}
