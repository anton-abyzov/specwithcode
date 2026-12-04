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

/**
 * What a waiting card may show and whether Approve is offered.
 *
 * - `loading`: the files are not read yet, or the machine's list has moved on
 *   from what was read and the files are being read again. Approve is off.
 * - `matches`: the files read are exactly the card's hash, and the list agrees.
 * - `changed`: the files differ from the card's hash, or the mod is gone.
 *   Nothing can be approved from the card.
 */
export type ModApprovalReview = "loading" | "matches" | "changed";

export function modApprovalReview(input: {
  readonly card: { readonly name: string; readonly sha256: string };
  /** The hash of the files as last read for this card; undefined before the read. */
  readonly readSha256: string | null | undefined;
  /** The machine's mods as last listed, which follows every change; null when unknown. */
  readonly listed: ReadonlyArray<Pick<ModEntry, "name" | "sha256">> | null;
}): ModApprovalReview {
  const { card, readSha256, listed } = input;
  if (readSha256 === undefined) return "loading";
  // The list and the read disagree: one of them is older. The card reads again.
  if (listed !== null && listedModSha256(listed, card.name) !== readSha256) return "loading";
  return readSha256 === card.sha256 ? "matches" : "changed";
}

/** The hash the machine lists for a mod now; null when it is gone or unreadable. */
export function listedModSha256(
  listed: ReadonlyArray<Pick<ModEntry, "name" | "sha256">> | null,
  name: string,
): string | null {
  return listed?.find((entry) => entry.name === name)?.sha256 ?? null;
}

/**
 * The mod approval cards of a thread that still wait for the person, oldest
 * first. A page that does not draw the conversation's cards shows these.
 */
export function waitingModApprovalItems(
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
): ReadonlyArray<QuestionItem> {
  return turnItems.filter(
    (item): item is QuestionItem =>
      isModApprovalItem(item) && modApprovalOutcome(item) === "waiting",
  );
}
