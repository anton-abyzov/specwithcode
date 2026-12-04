import {
  MOD_APPROVE_DECLINE,
  MOD_APPROVE_LABEL,
  MOD_APPROVE_QUESTION_ID,
  type ModEntry,
  type OrchestrationV2TurnItem,
  parseModApproveRequestId,
} from "@specweave-studio/contracts";

export type QuestionItem = Extract<OrchestrationV2TurnItem, { type: "user_input_request" }>;

/** A mod approval card's turn item (`mod_propose`), waiting or answered. */
export function isModApprovalItem(item: OrchestrationV2TurnItem): item is QuestionItem {
  return item.type === "user_input_request" && parseModApproveRequestId(item.requestId) !== null;
}

/**
 * Where a mod approval card stands.
 *
 * - `waiting`: nobody answered yet.
 * - `approved`: the person approved this card's exact contents.
 * - `stale`: Approve was chosen, but the files had changed, so nothing was approved.
 * - `declined`: the mod stays pending.
 * - `closed`: dismissed or ended without an answer.
 */
export type ModApprovalOutcome = "waiting" | "approved" | "stale" | "declined" | "closed";

const firstAnswer = (value: unknown): string | null => {
  const answer = Array.isArray(value) ? value[0] : value;
  return typeof answer === "string" ? answer : null;
};

/** The card's outcome, read from the answer the server resolved it with. */
export function modApprovalOutcome(
  item: Pick<QuestionItem, "status" | "questionAnswer">,
): ModApprovalOutcome {
  const answer = firstAnswer(item.questionAnswer?.answers?.[MOD_APPROVE_QUESTION_ID]);
  if (answer === null) {
    return item.status === "completed" ||
      item.status === "cancelled" ||
      item.status === "failed" ||
      item.status === "interrupted"
      ? "closed"
      : "waiting";
  }
  if (answer.startsWith(MOD_APPROVE_DECLINE)) return "declined";
  // "Approve." approved; "Approve, but nothing was approved: …" did not.
  if (answer.startsWith(`${MOD_APPROVE_LABEL}.`) || answer === MOD_APPROVE_LABEL) return "approved";
  return answer.startsWith(MOD_APPROVE_LABEL) ? "stale" : "closed";
}

/**
 * What the mod is doing now, for a card whose contents were approved: the
 * card approved one hash, and the mod may have been edited, turned off or
 * removed since.
 */
export type ModLiveState = "running" | "changed" | "off" | "gone" | "unknown";

export function modLiveState(
  mods: ReadonlyArray<Pick<ModEntry, "name" | "status" | "sha256">> | null,
  card: { readonly name: string; readonly sha256: string },
): ModLiveState {
  if (mods === null) return "unknown";
  const mod = mods.find((entry) => entry.name === card.name);
  if (mod === undefined) return "gone";
  if (mod.status === "disabled") return "off";
  if (mod.status === "approved" && mod.sha256 === card.sha256) return "running";
  return "changed";
}

/**
 * The one thing to offer after an approval: show the pane the mod opened, or
 * run its only command. Null when the mod has several commands (the palette
 * lists them) or none.
 */
export function modFirstAction(
  mod: string,
  panes: ReadonlyArray<{ readonly mod: string; readonly id: string; readonly title: string }>,
  commands: ReadonlyArray<{
    readonly mod: string;
    readonly name: string;
    readonly description: string;
  }>,
):
  | { readonly kind: "pane"; readonly paneId: string; readonly label: string }
  | { readonly kind: "command"; readonly name: string; readonly label: string }
  | null {
  const pane = panes.find((entry) => entry.mod === mod);
  if (pane !== undefined) return { kind: "pane", paneId: pane.id, label: pane.title };
  const own = commands.filter((command) => command.mod === mod);
  const only = own.length === 1 ? own[0] : undefined;
  return only === undefined
    ? null
    : { kind: "command", name: only.name, label: only.description || only.name };
}
