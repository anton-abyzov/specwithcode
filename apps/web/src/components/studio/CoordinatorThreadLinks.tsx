import { createContext, useContext } from "react";
import type { ThreadId } from "@specweave-studio/contracts";
import type { EnvironmentThreadShell } from "@specweave-studio/client-runtime/state/shell";
import type { ChatMarkdownContextReference } from "../ChatMarkdown";
import { InlineButton } from "../ui/button";
import { ProjectThreadCard, ProjectThreadChip } from "./ProjectThreadCards";
/**
 * The project's threads by ID, for the chips, cards and links inside messages.
 * They follow a thread's status from here, so a status change renders them and
 * leaves every message's Markdown as it was.
 */
export const CoordinatorThreadsContext = createContext<ReadonlyMap<string, EnvironmentThreadShell>>(
  new Map(),
);

/** A thread of this project a message names: a chip with its live status dot. */
export function CoordinatorWorkerChip({
  threadId,
  label,
  announced,
  onOpenThread,
}: {
  threadId: ThreadId;
  label: string;
  /** A card below this message announces the thread too. */
  announced: boolean;
  onOpenThread: (id: ThreadId) => void;
}) {
  const thread = useContext(CoordinatorThreadsContext).get(threadId);
  if (!thread) return <span>{label}</span>;
  return (
    <ProjectThreadChip
      thread={thread}
      label={label}
      className={announced ? "sws-thread-mention" : undefined}
      onOpen={() => onOpenThread(thread.id)}
    />
  );
}

/** A `studio-context://` reference: a chip for one of this project's threads, else its label. */
export function CoordinatorReferenceChip({
  reference,
  announced,
  onOpenThread,
}: {
  reference: ChatMarkdownContextReference;
  announced: readonly ThreadId[];
  onOpenThread: (id: ThreadId) => void;
}) {
  // `workers` holds no coordinator, so a link to it reads as its label.
  const thread = useContext(CoordinatorThreadsContext).get(reference.contextId);
  if (reference.kind !== "thread" || !thread) return <span>{reference.label}</span>;
  return (
    <ProjectThreadChip
      thread={thread}
      label={reference.label}
      className={announced.includes(thread.id) ? "sws-thread-mention" : undefined}
      onOpen={() => onOpenThread(thread.id)}
    />
  );
}

/** The card under the message that started a thread, with that thread's live state. */
export function AnnouncedThreadCard({
  threadId,
  projectRoot,
  canChange,
  onOpenThread,
  onCreatePullRequest,
  onOpenPullRequest,
}: {
  threadId: ThreadId;
  projectRoot: string | null;
  canChange: boolean;
  onOpenThread: (id: ThreadId) => void;
  onCreatePullRequest: (thread: EnvironmentThreadShell) => void;
  onOpenPullRequest: (url: string) => void;
}) {
  const thread = useContext(CoordinatorThreadsContext).get(threadId);
  if (!thread) return null;
  return (
    <li>
      <ProjectThreadCard
        thread={thread}
        projectRoot={projectRoot}
        canChange={canChange}
        onOpen={() => onOpenThread(threadId)}
        onCreatePullRequest={() => onCreatePullRequest(thread)}
        onOpenPullRequest={onOpenPullRequest}
      />
    </li>
  );
}

/**
 * The thread a message came from, above the message: a chip with its status dot
 * when it is one of the project's threads, else the plain link it always was
 * (the coordinator is not one of `workers`, and opens as the main conversation).
 */
export function MessageThreadLink({
  threadId,
  prefix,
  fallbackLabel,
  fallbackAriaLabel,
  onOpen,
}: {
  threadId: ThreadId;
  prefix: string;
  fallbackLabel: string;
  fallbackAriaLabel?: string;
  onOpen: () => void;
}) {
  const thread = useContext(CoordinatorThreadsContext).get(threadId);
  if (thread)
    return (
      <span className="project-message-source">
        <span className="project-message-source-prefix">{prefix}</span>{" "}
        <ProjectThreadChip
          thread={thread}
          label={thread.title.trim() || "Untitled thread"}
          onOpen={onOpen}
        />
      </span>
    );
  return (
    <InlineButton aria-label={fallbackAriaLabel} onClick={onOpen}>
      {fallbackLabel}
    </InlineButton>
  );
}
