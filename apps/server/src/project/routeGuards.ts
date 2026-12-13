// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";
import type { OrchestrationV2ConversationMessage, Project } from "@specweave-studio/contracts";

import { comparable } from "./projectRouting.ts";

/**
 * When a personal assistant's route may skip the confirm card (1687). The
 * assistant reads mail, pages and other agents' reports, so the model's own
 * choice of project, message and note is not evidence of what the user asked.
 * A route goes straight through only for the message the person just typed,
 * when that message names the project and nothing is added to it. Everything
 * else is shown to the person on a card first (`routeApproval.ts`).
 */

type TypedMessage = Pick<
  OrchestrationV2ConversationMessage,
  | "role"
  | "createdBy"
  | "creationSource"
  | "senderThreadId"
  | "scheduledTaskId"
  | "peerMessage"
  | "notification"
  | "delegatedCompletion"
>;

/**
 * True for a message a person typed into this thread from an app. `createdBy:
 * "user"` alone is not enough: a card answer, a routine, a recovery message and
 * a message another thread sent are stored as the user's too, and an agent can
 * write the text of the first two.
 */
export function personTyped(message: TypedMessage): boolean {
  return (
    message.role === "user" &&
    message.createdBy === "user" &&
    (message.creationSource === "web" || message.creationSource === "mobile") &&
    message.senderThreadId === undefined &&
    message.scheduledTaskId === undefined &&
    message.peerMessage === undefined &&
    message.notification === undefined &&
    message.delegatedCompletion === undefined
  );
}

type NamedProject = Pick<Project, "id" | "title" | "workspaceRoot" | "deletedAt">;

/** Shorter names are common words ("app", "web", "api"). */
const NAME_MIN_CHARS = 4;

/** A project's title and folder name, as space-padded lowercase words. */
function projectNames(project: NamedProject): ReadonlyArray<string> {
  const names = [project.title];
  if (project.workspaceRoot !== null) names.push(NodePath.basename(project.workspaceRoot));
  return [...new Set(names.map(comparable))].filter((name) => name.trim() !== "");
}

/**
 * True when `text` names `target` as whole words, by its title or folder name,
 * and that name can mean no other project: it has four characters or more and
 * no other project's title or folder name equals or contains it.
 */
export function projectNamedIn(
  text: string,
  target: NamedProject,
  projects: ReadonlyArray<NamedProject>,
): boolean {
  const haystack = comparable(text);
  const others = projects
    .filter((project) => project.id !== target.id && project.deletedAt === null)
    .flatMap(projectNames);
  return projectNames(target).some(
    (name) =>
      name.replaceAll(" ", "").length >= NAME_MIN_CHARS &&
      haystack.includes(name) &&
      !others.some((other) => other.includes(name)),
  );
}

/** Why a route needs the person's confirmation; null when it may go straight through. */
export type CardReason = "earlier_message" | "not_typed" | "not_named" | "note" | "read_content";

export function straightThroughRefusal(input: {
  readonly forwardsTurnMessage: boolean;
  readonly typed: boolean;
  readonly named: boolean;
  readonly hasNote: boolean;
  /** The turn made no call that could have brought outside text in. */
  readonly turnIsClean: boolean;
}): CardReason | null {
  if (!input.forwardsTurnMessage) return "earlier_message";
  if (!input.typed) return "not_typed";
  if (!input.named) return "not_named";
  if (input.hasNote) return "note";
  if (!input.turnIsClean) return "read_content";
  return null;
}

/** The app's tools a turn may call before a route and still count as clean. */
const CLEAN_STUDIO_TOOLS: ReadonlySet<string> = new Set([
  "studio_route_targets",
  "studio_project_list",
  "studio_project_route",
]);
/** A provider's own tool lookup returns tool schemas, not content. */
const CLEAN_PROVIDER_TOOLS: ReadonlySet<string> = new Set(["ToolSearch"]);
/** Turn items that carry no tool result. Anything not listed counts as outside content. */
const CLEAN_ITEM_TYPES: ReadonlySet<string> = new Set([
  "notification",
  "user_message",
  "assistant_message",
  "reasoning",
  "proposed_plan",
  "todo_list",
  "user_input_request",
  "checkpoint",
  "run_interrupt_request",
  "run_interrupt_result",
  "system_notice",
  "error",
  "compaction",
]);

export const isCleanStudioTool = (name: string): boolean => CLEAN_STUDIO_TOOLS.has(name);

/**
 * True when nothing the run did could have put outside text in front of the
 * model: no tool but the route's own, no shell, file, search or web item, no
 * subagent. `studioName` reads a provider's spelling of one of the app's
 * tools. An unknown item type or an unnamed tool is not clean.
 */
export function turnItemsAreClean(
  items: ReadonlyArray<{ readonly type: string; readonly toolName?: string | null | undefined }>,
  studioName: (title: string | null | undefined) => string | null,
): boolean {
  return items.every((item) => {
    if (CLEAN_ITEM_TYPES.has(item.type)) return true;
    if (item.type !== "dynamic_tool") return false;
    const name = item.toolName ?? null;
    if (name === null) return false;
    if (CLEAN_PROVIDER_TOOLS.has(name)) return true;
    return CLEAN_STUDIO_TOOLS.has(studioName(name) ?? name);
  });
}
