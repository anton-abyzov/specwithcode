import { SelectedThreadShell } from "../../state/selectedThreadShell";
import { Suspense, type ComponentProps } from "react";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@specweave-studio/client-runtime/state/shell";
import type {
  ChatAttachment,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@specweave-studio/contracts";
import {
  ProjectMessageRoutingContext,
  type ProjectMessageRouting,
} from "../../studio/projectMessageRouting";
// The project already imports this reader for coordinator details and the
// subagent peek. Importing it lazily here leaves the first thread blank
// while Suspense waits to reveal a module that is already available.
import ChatView from "../ChatView";
import type { SubagentEntry } from "../../studio/threadSubagents";
import { ProjectThreadHeader } from "./shell/ProjectThreadHeader";
import { SubagentNeedsYouNotice } from "./shell/SubagentNeedsYouNotice";
import { SubagentPeek } from "./shell/SubagentPeek";
import { useRoutedThreadMessages } from "./ProjectRoutedReplies";

export function ProjectWorkerPane({
  project,
  thread,
  coordinatorId,
  header,
  openCoordinator,
  openThread,
  send,
  suspendShortcuts,
  toolsSlot,
  peek = null,
}: {
  project: EnvironmentProject;
  thread: EnvironmentThreadShell;
  coordinatorId: ThreadId | null;
  header: ComponentProps<typeof ProjectThreadHeader>;
  openCoordinator: () => void;
  openThread: ProjectMessageRouting["openThread"];
  send: (
    text: string,
    sourceThreadId?: ThreadId,
    attachments?: readonly ChatAttachment[],
  ) => Promise<void>;
  suspendShortcuts: boolean;
  toolsSlot: HTMLSpanElement | null;
  /** A subagent of this thread whose transcript slides over it, read-only. */
  peek?: {
    readonly thread: EnvironmentThreadShell | null;
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly projectId: ProjectId;
    readonly entry: SubagentEntry | null;
    readonly shells?: readonly EnvironmentThreadShell[];
    readonly coordinatorIds?: ReadonlySet<string>;
    readonly unreachable?: ReadonlySet<string>;
    readonly onPeekSubagent?: (subagentThreadId: ThreadId) => void;
    readonly onClose: () => void;
  } | null;
}) {
  const routedMessages = useRoutedThreadMessages(project, coordinatorId, thread);
  return (
    <SelectedThreadShell value={thread}>
      <ProjectThreadHeader {...header} />
      {/* A subagent's card sits in its own transcript: say which others wait, and open them. */}
      <SubagentNeedsYouNotice
        entries={header.subagents}
        onPeek={header.onPeekSubagent}
        openThreadId={peek?.threadId ?? null}
      />
      <ProjectMessageRoutingContext
        value={{
          coordinatorThreadId: coordinatorId,
          // A thread takes the user's message itself on its own machine, over this
          // client's connection there. The coordinator here may not reach it.
          direct: true,
          openCoordinator,
          openThread,
          routedMessages,
          // Nothing typed in a thread on another machine may reach the coordinator here.
          send: (text, attachments) =>
            thread.environmentId === project.environmentId
              ? send(text, thread.id, attachments)
              : Promise.reject(new Error("This thread takes its messages on its own machine.")),
        }}
      >
        <div className="project-native-thread">
          <Suspense fallback={null}>
            <ChatView
              key={`${thread.environmentId}:${thread.id}`}
              environmentId={thread.environmentId}
              threadId={thread.id}
              routeKind="server"
              layoutMode="embedded"
              suspendShortcuts={suspendShortcuts || peek !== null}
              embeddedHeaderToolsTarget={toolsSlot}
              reserveTitleBarControlInset={false}
            />
          </Suspense>
          {peek ? (
            <SubagentPeek
              thread={peek.thread}
              environmentId={peek.environmentId}
              threadId={peek.threadId}
              projectId={peek.projectId}
              entry={peek.entry}
              shells={peek.shells}
              coordinatorIds={peek.coordinatorIds}
              unreachable={peek.unreachable}
              onPeekSubagent={peek.onPeekSubagent}
              parentTitle={thread.title || "this thread"}
              onClose={peek.onClose}
            />
          ) : null}
        </div>
      </ProjectMessageRoutingContext>
    </SelectedThreadShell>
  );
}
