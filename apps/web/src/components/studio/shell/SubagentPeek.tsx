/**
 * A subagent's transcript, read-only, sliding over its parent thread. It is not
 * a thread: there is no composer, no resolve and no list entry. Esc or the close
 * button returns to the parent.
 */
import { scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import type { EnvironmentId, ProjectId, ThreadId } from "@specweave-studio/contracts";
import { ArrowLeftIcon, XIcon } from "lucide-react";
import { useEffect, useMemo } from "react";

import { useThreadProjection } from "../../../state/entities";
import { SelectedThreadShell } from "../../../state/selectedThreadShell";
import {
  subagentEntryLabel,
  subagentStatusTone,
  threadSubagentEntries,
  threadWorkflowEntries,
  type SubagentEntry,
} from "../../../studio/threadSubagents";
import { AgentElapsed } from "../../chat/AgentElapsed";
import ChatView from "../../ChatView";
import { ModelBadge, useProviderEntriesByEnvironment } from "./ModelBadge";
import { RoutingDecisionChip } from "./RoutingDecisionChip";
import { SubagentsChip } from "./SubagentsChip";
import { Tip } from "./Tip";

const EMPTY_IDS: ReadonlySet<string> = new Set();
const NO_CHILD_SUBAGENTS: SubagentEntry[] = [];
import { isAppSheetOpen } from "../../ui/appSheetState";

export function SubagentPeek(props: {
  readonly thread: EnvironmentThreadShell | null;
  readonly environmentId?: EnvironmentId;
  readonly threadId?: ThreadId;
  readonly projectId?: ProjectId;
  readonly entry: SubagentEntry | null;
  readonly shells?: readonly EnvironmentThreadShell[] | undefined;
  readonly coordinatorIds?: ReadonlySet<string> | undefined;
  readonly unreachable?: ReadonlySet<string> | undefined;
  readonly onPeekSubagent?: ((subagentThreadId: ThreadId) => void) | undefined;
  readonly parentTitle: string;
  readonly onClose: () => void;
}) {
  const { thread, entry, onClose } = props;
  const environmentId = thread?.environmentId ?? props.environmentId;
  const threadId = thread?.id ?? props.threadId;
  const peekRef = useMemo(
    () => (environmentId && threadId ? scopeThreadRef(environmentId, threadId) : null),
    [environmentId, threadId],
  );
  const projection = useThreadProjection(peekRef)?.projection ?? null;
  const providerEntries = useProviderEntriesByEnvironment().get(environmentId ?? "");
  const title = entry?.title ?? thread?.title ?? projection?.thread.title ?? "Subagent";
  const instanceId =
    entry?.providerInstanceId ??
    thread?.modelSelection.instanceId ??
    projection?.thread.modelSelection.instanceId ??
    "";
  const model =
    entry?.model ?? thread?.modelSelection.model ?? projection?.thread.modelSelection.model ?? "";
  const routing = projection?.thread.routing ?? thread?.routing ?? null;
  const projectId = thread?.projectId ?? projection?.thread.projectId ?? props.projectId;
  const status = entry?.status ?? null;
  const tone = status ? subagentStatusTone(status) : "idle";
  const childSubagents = useMemo(() => {
    if (!environmentId || !threadId || !props.onPeekSubagent) return NO_CHILD_SUBAGENTS;
    const subagents = threadSubagentEntries({
      parent: { environmentId, id: threadId },
      projected: projection?.subagents ?? [],
      shells: props.shells ?? [],
      coordinatorIds: props.coordinatorIds ?? EMPTY_IDS,
      unreachable: props.unreachable,
    });
    const workflows = threadWorkflowEntries({
      parentThreadId: threadId,
      turnItems: projection?.turnItems ?? [],
      pendingBackgroundTasks: (projection?.providerThreads ?? [])
        .filter(
          (providerThread) =>
            providerThread.appThreadId == null || providerThread.appThreadId === threadId,
        )
        .flatMap((providerThread) => providerThread.pendingBackgroundTasks ?? []),
    });
    return workflows.length === 0
      ? subagents.length === 0
        ? NO_CHILD_SUBAGENTS
        : subagents
      : [...workflows, ...subagents];
  }, [
    environmentId,
    threadId,
    projection?.subagents,
    projection?.turnItems,
    projection?.providerThreads,
    props.shells,
    props.coordinatorIds,
    props.unreachable,
    props.onPeekSubagent,
  ]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // A sheet over the app (Usage) and its menus close first; the peek behind it stays.
      if (isAppSheetOpen()) return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  if (!environmentId || !threadId) return null;

  return (
    <section
      className="sws-subagent-peek"
      role="dialog"
      aria-modal="false"
      aria-label={`Subagent ${title}`}
      data-subagent-peek={threadId}
    >
      <header className="sws-subagent-peek-head">
        <Tip label={`Back to ${props.parentTitle}`}>
          <button
            type="button"
            className="sws-icon-button"
            aria-label={`Back to ${props.parentTitle}`}
            onClick={onClose}
          >
            <ArrowLeftIcon aria-hidden />
          </button>
        </Tip>
        <div className="sws-subagent-peek-text">
          <h3>{title}</h3>
          <span className="sws-subagent-meta">
            <span className="sws-subagent-kind">
              {entry?.origin === "app_owned" ? "Delegated task" : "Subagent"} of {props.parentTitle}
            </span>
            {entry && status ? (
              <span className="sws-subagent-status" data-tone={tone}>
                <span className="sws-dot" data-tone={tone} aria-hidden />
                {subagentEntryLabel(entry)}
              </span>
            ) : null}
            {model ? (
              <ModelBadge
                entry={providerEntries?.get(instanceId) ?? null}
                instanceId={instanceId}
                model={model}
              />
            ) : null}
            <RoutingDecisionChip
              routing={routing}
              entries={providerEntries}
              projectId={projectId}
              environmentId={environmentId}
            />
            {entry?.startedAt && status && status !== "unknown" ? (
              <AgentElapsed
                agent={{ status, startedAt: entry.startedAt, completedAt: entry.completedAt }}
              />
            ) : null}
          </span>
        </div>
        {childSubagents.length > 0 && props.onPeekSubagent ? (
          <SubagentsChip
            environmentId={environmentId}
            entries={childSubagents}
            onPeek={props.onPeekSubagent}
          />
        ) : null}
        <Tip label="Close">
          <button
            type="button"
            className="sws-icon-button"
            aria-label="Close subagent"
            onClick={onClose}
          >
            <XIcon aria-hidden />
          </button>
        </Tip>
      </header>
      <div className="sws-subagent-peek-body project-native-thread">
        <SelectedThreadShell value={thread}>
          <ChatView
            key={`${environmentId}:${threadId}`}
            environmentId={environmentId}
            threadId={threadId}
            routeKind="server"
            layoutMode="embedded"
            transcriptOnly
            suspendShortcuts
            embeddedHeaderToolsTarget={null}
            reserveTitleBarControlInset={false}
          />
        </SelectedThreadShell>
      </div>
      {/* Subagents answer to the thread that started them; people talk only to threads. */}
      <footer className="sws-subagent-peek-note" role="note">
        Read-only. To change this work, reply in{" "}
        <button type="button" onClick={onClose}>
          {props.parentTitle}
        </button>
        .
      </footer>
    </section>
  );
}
