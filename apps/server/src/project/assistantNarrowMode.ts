import { providerEnforcesNoShell } from "@specweave-studio/contracts";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";

/**
 * Narrow mode (1687 AC-05): the personal assistant's conversations run with
 * no shell tool and writes kept inside the assistant's own folder, so the
 * all-projects reach can hang off a conversation that is verifiably narrow.
 * Pure: both sides read stored thread and project values only.
 */

type NarrowModeThread = {
  readonly creationSource: string;
  readonly lineage?: { readonly relationshipToParent: "fork" | "subagent" | null } | undefined;
};

type NarrowModeProject = {
  readonly kind?: string | undefined;
  readonly workspaceSettings?:
    | { readonly kind?: string | undefined; readonly narrowConversations?: boolean | undefined }
    | null
    | undefined;
};

/**
 * A conversation is the assistant's own thread: its coordinator topics and
 * chats, their forks, and the provider's native subagents, which run inside
 * the same session. A worker started by `delegate_task` (creation source
 * "mcp", relationship "subagent") is not one: it keeps shell and files in the
 * approved folders.
 */
export function threadIsConversation(thread: NarrowModeThread): boolean {
  return !(thread.lineage?.relationshipToParent === "subagent" && thread.creationSource === "mcp");
}

/** Whether this is a personal project whose narrow-conversation mode is on. */
export function projectKeepsConversationsNarrow(
  project: NarrowModeProject | null | undefined,
): boolean {
  return (
    project != null &&
    isPersonalAssistantProject(project) &&
    project.workspaceSettings?.narrowConversations === true
  );
}

/**
 * Whether this thread runs as a narrow assistant conversation: a conversation
 * in a personal project whose narrow mode is on, on a provider that can
 * enforce it. On any other provider the conversation is not narrow and keeps
 * today's folder rule and mode ceiling.
 */
export function conversationIsNarrow(input: {
  readonly project: NarrowModeProject | null | undefined;
  readonly thread: NarrowModeThread;
  readonly driver: string | undefined;
}): boolean {
  return (
    threadIsConversation(input.thread) &&
    projectKeepsConversationsNarrow(input.project) &&
    providerEnforcesNoShell(input.driver)
  );
}

/**
 * A `delegate_task` worker of a personal project with narrow mode on is
 * refused the Google and connection tools, whatever provider runs it: the
 * conversation reads mail, calendar and Drive itself and hands the worker
 * file and shell work. Enforced by the server, so no driver check here.
 */
export function narrowWorkerToolsRefused(input: {
  readonly project: NarrowModeProject | null | undefined;
  readonly thread: NarrowModeThread;
}): boolean {
  return !threadIsConversation(input.thread) && projectKeepsConversationsNarrow(input.project);
}
