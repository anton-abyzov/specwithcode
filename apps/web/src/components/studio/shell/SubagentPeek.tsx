/**
 * A subagent's transcript, read-only by default, sliding over its parent thread.
 * It is not a thread: there is no free-form composer, no resolve and no list
 * entry. When the subagent waits on a genuine person-only approval, access, or
 * confirmation card, that card stays actionable inside the peek while the
 * free-form composer remains hidden. Esc or the close button returns to the
 * parent.
 */
import { scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import { isLeadHandledPendingRequest } from "@specweave-studio/client-runtime/state/projectAttention";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import { derivePendingThreadRequests } from "@specweave-studio/client-runtime/state/thread-requests";
import {
  isPersonOnlyPendingUserInput,
  isUnreadablePagePaymentCard,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@specweave-studio/contracts";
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
import { isPendingPersonCardOnLiveRun } from "../../ChatView.composerOverlay";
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
  // The same live-run check as ChatView's card, so the footer never asks for
  // an answer the card cannot take.
  const pendingAccessCard = useMemo(
    () =>
      (projection?.turnItems ?? []).some(
        (item) =>
          item.type === "access_request" &&
          isPendingPersonCardOnLiveRun(item, projection?.runs ?? []),
      ),
    [projection?.turnItems, projection?.runs],
  );
  const hasActionablePendingRequest = useMemo(() => {
    const pending = thread?.source?.pendingRuntimeRequest ?? null;
    // A loaded projection's card decides an access or secret ask, by its run.
    const personCard = pending?.access !== undefined || pending?.secretRequest === true;
    if (
      pending !== null &&
      !(personCard && projection !== null) &&
      pending.kind !== "dynamic_tool_call" &&
      !isLeadHandledPendingRequest(pending)
    ) {
      return true;
    }
    if (projection === null) return false;
    const turnItems = projection.turnItems ?? [];
    if (turnItems.some((item) => isPendingPersonCardOnLiveRun(item, projection.runs ?? []))) {
      return true;
    }
    const derived = derivePendingThreadRequests(projection);
    if (derived.approvals.length > 0) return true;
    return derived.userInputs.some((request) =>
      isPersonOnlyPendingUserInput({
        id: request.requestId,
        unreadablePage: isUnreadablePagePaymentCard(request.requestId, request.questions),
      }),
    );
  }, [projection, thread?.source?.pendingRuntimeRequest]);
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
  // Without a known origin, a delegate_task child is known by how it was created.
  const delegated =
    entry?.origin != null ? entry.origin === "app_owned" : thread?.source?.creationSource === "mcp";
  const kind = delegated ? "delegated task" : "subagent";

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
              {delegated ? "Delegated task" : "Subagent"} of {props.parentTitle}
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
            allowPendingRequestActions={hasActionablePendingRequest}
            suspendShortcuts
            embeddedHeaderToolsTarget={null}
            reserveTitleBarControlInset={false}
          />
        </SelectedThreadShell>
      </div>
      {/* Subagents answer to the thread that started them; people talk only to threads. */}
      <footer className="sws-subagent-peek-note" role="note">
        {pendingAccessCard
          ? `Answer the access card above. To redirect this ${kind}, reply in `
          : hasActionablePendingRequest
            ? `Approval needed for this ${kind}. To redirect its work, reply in `
            : "Read-only. To change this work, reply in "}
        <button type="button" onClick={onClose}>
          {props.parentTitle}
        </button>
        .
      </footer>
    </section>
  );
}
