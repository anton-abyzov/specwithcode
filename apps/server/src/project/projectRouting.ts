// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";
import {
  projectAssistantAccess,
  projectCoordinatorIsFenced,
  type Project,
} from "@specweave-studio/contracts";

import { workerFollowUpText } from "./workerFollowUp.ts";
/**
 * Which projects a personal assistant may hand work to. The evidence is the
 * approval it already has: its own folder and the additional folders the user
 * approved for it, which every agent in it can already read and write. A
 * project whose folder lies inside one of those may receive its requests;
 * nothing here adds a folder, a grant or a credential.
 */
export type RouteRefusal =
  | "self"
  | "not_found"
  | "deleted"
  | "archived"
  | "paused"
  | "transferred"
  | "assistant_off"
  | "outside_folders";

type RoutingProject = Pick<Project, "id" | "title" | "workspaceRoot" | "deletedAt"> & {
  readonly workspaceSettings?: Project["workspaceSettings"] | undefined;
};

/** True when `path` is `root` or inside it. Both must already be real, absolute paths. */
export function isWithinFolder(root: string, path: string): boolean {
  const relative = NodePath.relative(root, path);
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${NodePath.sep}`) &&
      !NodePath.isAbsolute(relative))
  );
}

/** The assistant's folders that count as access evidence: its own and its approved ones. */
export function assistantFolders(assistant: RoutingProject): ReadonlyArray<string> {
  return [
    ...(assistant.workspaceRoot === null ? [] : [assistant.workspaceRoot]),
    ...(assistant.workspaceSettings?.environment.additionalFolders ?? []),
  ];
}

/** The approved folder that covers `targetRoot`, comparing real paths; null when none does. */
export function grantingFolder(
  folders: ReadonlyArray<{ readonly folder: string; readonly real: string }>,
  targetReal: string,
): string | null {
  // The narrowest folder is the most specific evidence.
  let best: { readonly folder: string; readonly real: string } | null = null;
  for (const entry of folders)
    if (isWithinFolder(entry.real, targetReal) && (!best || entry.real.length > best.real.length))
      best = entry;
  return best?.folder ?? null;
}

/** Why `target` cannot take a routed request, ignoring folders; null when its state allows it. */
export function routeStateRefusal(
  assistant: RoutingProject,
  target: RoutingProject | undefined,
): RouteRefusal | null {
  if (target === undefined) return "not_found";
  if (target.id === assistant.id) return "self";
  if (target.deletedAt !== null) return "deleted";
  const settings = target.workspaceSettings;
  if (projectCoordinatorIsFenced(settings)) return "transferred";
  if (settings?.archived) return "archived";
  if (settings?.paused) return "paused";
  if (!projectAssistantAccess(settings)) return "assistant_off";
  return null;
}

/** The words alone, lowercased and space-separated, so punctuation and quote styles never matter. */
export function comparable(text: string): string {
  return ` ${(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `;
}

/**
 * True when `quote` is words the user actually wrote in one of `texts`: the
 * provenance of the quoted request. This does not classify intent: the assistant
 * must still distinguish a request for action from discussion or a report.
 */
export function userAskedIn(quote: string, texts: ReadonlyArray<string>): boolean {
  const wanted = comparable(quote);
  if (wanted.trim() === "") return false;
  return texts.some((text) => comparable(text).includes(wanted));
}

export const ROUTE_NOT_ASKED_MESSAGE =
  "The personal assistant's chat stays separate from project chats. Route only when the user's own words ask for work in that project (to investigate, fix, change, ship, merge, stop or steer something in it), and pass those words, copied exactly, as userAsked. Answer anything else here. When the user asks how a project is doing, read it with studio_thread_list and studio_thread_read and report here, without posting into the project.";

export function routeRefusalMessage(
  refusal: RouteRefusal,
  names: { readonly assistant: string; readonly target: string },
): string {
  switch (refusal) {
    case "self":
      return `${names.target} is this assistant's own project; start the work here with delegate_task.`;
    case "not_found":
    case "deleted":
      return "That project does not exist here. studio_route_targets lists the projects you can route to.";
    case "archived":
      return `${names.target} is archived. Only the user can restore it; tell them and do not start its work elsewhere.`;
    case "paused":
      return `${names.target} is paused. Only the user can resume it; tell them and do not start its work elsewhere.`;
    case "transferred":
      return `${names.target}'s coordinator moved to another machine; route the work there.`;
    case "assistant_off":
      return `${names.target} is switched off for ${names.assistant}: the user turned off "Persi can read and send work here" in that project's settings, or marked it a shared or work project. Only they can turn it on; tell them, and do not start its work elsewhere.`;
    case "outside_folders":
      return `${names.target}'s folder is outside ${names.assistant}'s approved folders, so ${names.assistant} cannot hand it work. The user can add that folder under ${names.assistant}'s project settings > Environment, or you can offer to reach all their projects with studio_route_reach_propose, which shows them a card to decide on. Do not ask for or add a folder yourself, and do not start its work here or in another project.`;
  }
}

const COMMAND_LINE = /^\s*[/$]/u;

/**
 * The stored message's fields the check reads. Spelled out here, so this
 * module imports nothing from the provider adapter.
 */
export interface TypedMessage {
  readonly messageId: string;
  readonly text: string;
  readonly createdBy?: string | undefined;
  readonly creationSource?: string | undefined;
  readonly senderThreadId?: string | undefined;
  readonly scheduledTaskId?: string | undefined;
  readonly peerMessage?: unknown;
  readonly notification?: unknown;
  readonly delegatedCompletion?: unknown;
}

/** Sent from the person's phone through the project's Telegram bot: relayed by the server, written by them. */
const sentFromPersonsPhone = (messageId: string): boolean =>
  messageId.startsWith("telegram-message:");

/**
 * The words the person typed in this stored message, or null when the message
 * is not theirs to check: an agent's or a schedule's message, a card answer the
 * server wrote, or a command line. Called on the message as stored, never on
 * the provider text, which carries notes, handoff history and child results in
 * front of it.
 */
export function ownerCheckWords(message: TypedMessage): string | null {
  if (message.createdBy !== "user") return null;
  if (message.scheduledTaskId !== undefined) return null;
  if (
    message.peerMessage !== undefined ||
    message.notification !== undefined ||
    message.delegatedCompletion !== undefined
  )
    return null;
  // A reply the person typed in one of the assistant's topics arrives wrapped,
  // with that topic as sender; any other relayed message is not theirs.
  const followUp = workerFollowUpText({
    id: message.messageId,
    text: message.text,
    senderThreadId: message.senderThreadId,
  });
  if (message.senderThreadId !== undefined && followUp === null) return null;
  const typed =
    message.creationSource === "web" ||
    message.creationSource === "mobile" ||
    sentFromPersonsPhone(message.messageId);
  if (!typed) return null;
  // A mention or attachment is stored as a link; its label is the person's word, its address is not.
  const words = (followUp ?? message.text).replace(/\]\(studio-context:\/\/[^)\s]*\)/gu, "]");
  return COMMAND_LINE.test(words) ? null : words;
}
