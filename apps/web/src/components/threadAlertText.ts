import { isNoBlockerText, reportWaitReason } from "@specweave-studio/shared/reportDocument";

import { isPeekedSubagent, type OpenSubagentPeek } from "../studio/subagentPeekStore";

/** A question past this length is cut, as a row cuts a card's prompt. */
export const ALERT_QUESTION_MAX_LENGTH = 160;

/**
 * The thread's name in an alert. A coordinator's stored title is its project's
 * name when it started ("Percy coordinator"), so it goes stale on a rename;
 * the alert names it by the project's current display name instead (1772).
 */
export function alertThreadName(input: {
  /** Whether the thread is its project's coordinator (isProjectCoordinatorThread). */
  readonly isCoordinator: boolean;
  readonly title: string;
  readonly projectTitle: string | null;
}): string {
  if (input.isCoordinator && input.projectTitle?.trim()) return input.projectTitle.trim();
  return input.title.trim();
}

/** Markdown links read as their labels; emphasis and code marks go; one line. */
function plainLine(text: string): string {
  return text
    .replace(/\[([^\]\n]*)\]\([^)\s]*\)/g, "$1")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * What the thread asks the person: its open card's prompt, else its report's
 * open Blockers text (never a wait on something else), cut to one short line.
 * Null when it asks nothing an alert can quote.
 */
export function alertQuestion(thread: {
  readonly pendingRuntimeRequest?: { readonly prompt?: string | undefined } | null | undefined;
  readonly reportedBlocker?: string | null | undefined;
}): string | null {
  const prompt = thread.pendingRuntimeRequest?.prompt;
  const blocker = thread.reportedBlocker?.trim();
  const source = prompt?.trim()
    ? prompt
    : thread.pendingRuntimeRequest == null &&
        blocker &&
        !isNoBlockerText(blocker) &&
        reportWaitReason(blocker) === null
      ? blocker
      : null;
  if (source === null) return null;
  const line = plainLine(source);
  if (line.length === 0) return null;
  return line.length > ALERT_QUESTION_MAX_LENGTH
    ? `${line
        .slice(0, ALERT_QUESTION_MAX_LENGTH - 1)
        .replace(/[\uD800-\uDBFF]$/, "")
        .trimEnd()}…`
    : line;
}

/**
 * Which thread an alert is about: its name, with its project in front when
 * the person is looking at another project ("Persi · CPU check"). A
 * coordinator is already named by its project, so that is never repeated.
 */
export function alertThreadLabel(input: {
  readonly threadName: string;
  readonly projectTitle: string | null;
  readonly projectOnScreen: boolean;
}): string {
  const project = input.projectTitle?.trim();
  if (input.projectOnScreen || !project || project === input.threadName) return input.threadName;
  return input.threadName.length === 0 ? project : `${project} · ${input.threadName}`;
}

/** How an alert's thread stands to the thread on screen. */
export type AlertSourceRelation = "none" | "other" | "subagent";

/**
 * "none" with no thread on screen, or for the thread or subagent peek on
 * screen; "subagent" while the alert's host is on screen; else "other".
 */
export function alertSourceRelation(input: {
  readonly environmentId: string;
  readonly threadId: string;
  /** The host whose alert slot the thread shares; the thread itself when it has none. */
  readonly hostThreadId: string;
  readonly active: { readonly environmentId: string; readonly threadId: string } | null | undefined;
  readonly peek: OpenSubagentPeek | null;
}): AlertSourceRelation {
  const { active, peek } = input;
  if (!active) return "none";
  if (active.environmentId !== input.environmentId) return "other";
  if (active.threadId === input.threadId) return "none";
  if (isPeekedSubagent(peek, input.environmentId, input.threadId)) return "none";
  if (input.hostThreadId !== input.threadId && active.threadId === input.hostThreadId)
    return "subagent";
  return "other";
}

/**
 * An in-app alert's label with where it comes from: "Another thread: …" for
 * a thread not on screen, "Subagent of <host>: …" while its host is (1936).
 */
export function alertSourceLabel(input: {
  readonly threadLabel: string;
  readonly relation: AlertSourceRelation;
  readonly hostTitle: string | null;
}): string {
  if (input.relation === "none") return input.threadLabel;
  const host = input.hostTitle?.trim();
  const source =
    input.relation === "other" ? "Another thread" : host ? `Subagent of ${host}` : "Subagent";
  return input.threadLabel.length === 0 ? source : `${source}: ${input.threadLabel}`;
}
