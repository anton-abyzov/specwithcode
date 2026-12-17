/**
 * The check Google and Slack tools make before reading the owner's mail,
 * calendar, files or Slack for work another machine started here.
 *
 * @module personalDataGate
 */
import {
  OrchestratorMcpFailure,
  PERSONAL_DATA_SOURCE_SETTINGS,
  type PersonalDataSource,
  personalDataRefusalMessage,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import type { EffectiveWorkGrant } from "../fleet/workGrantPolicy.ts";
import * as PersonalDataAccess from "./PersonalDataAccess.ts";

/** Reads the owner's learned writing style (1903). */
export const WRITING_STYLE_READ_TOOL = "studio_writing_style_read";

/** Gmail drafts and sends are mail too. */
export function personalDataSourceOfTool(tool: string): PersonalDataSource | undefined {
  if (tool.startsWith("studio_google_gmail_")) return "gmail";
  if (tool.startsWith("studio_google_calendar_")) return "calendar";
  if (tool.startsWith("studio_google_drive_")) return "drive";
  // Like `studio_google_status`, Slack's status reads no messages: it reports the
  // missing machine grant itself (`SlackAccountService.projectAccess`).
  if (tool.startsWith("studio_slack_") && tool !== "studio_slack_status") return "slack";
  // The writing style is learned from sent mail (and Slack), so it is never ungated.
  if (tool === WRITING_STYLE_READ_TOOL) return "gmail";
  return undefined;
}

/**
 * Tools that write as the owner (Gmail drafts and sends, Slack messages);
 * restricted to this machine and own machines.
 */
export const PERSONAL_DATA_WRITE_TOOLS: ReadonlySet<string> = new Set([
  "studio_google_gmail_create_draft",
  "studio_google_gmail_compose",
  "studio_google_gmail_propose_send",
  "studio_google_gmail_send_draft",
  "studio_slack_propose_send",
  "studio_slack_send_message",
]);

/**
 * Reads of data derived from the owner's messages that no grant opens to
 * another person's machine: only this machine and the owner's own machines.
 */
export const PERSONAL_DATA_OWNER_ONLY_READ_TOOLS: ReadonlySet<string> = new Set([
  WRITING_STYLE_READ_TOOL,
]);

/**
 * Only the owner's own machines with a non-legacy grant act as the owner
 * (`kind === "own" && !legacy`). Legacy or non-own grants fail closed and
 * require explicit per-source permission.
 */
export const actsAsOwner = (grant: Pick<EffectiveWorkGrant, "kind" | "legacy">) =>
  grant.kind === "own" && !grant.legacy;

export interface PersonalDataCaller {
  readonly grant: Pick<EffectiveWorkGrant, "coordinatorEnvironmentId" | "kind" | "legacy">;
  readonly coordinatorLabel: string;
}

/**
 * Returns the personal-data sources a caller may inspect, or `undefined` when
 * the caller runs locally or on one of the owner's own machines (unrestricted).
 */
export const allowedPersonalDataSources = Effect.fn("personalData.allowedSources")(function* (
  work: PersonalDataCaller | undefined,
) {
  if (work === undefined || actsAsOwner(work.grant)) return undefined;
  const access = yield* PersonalDataAccess.PersonalDataAccess;
  return yield* access.allowedSources(work.grant.coordinatorEnvironmentId);
});

/**
 * Passes for the owner's own threads (no work grant) and the owner's own
 * machines; otherwise the calling machine must hold the source (read-only;
 * draft and send tools and the writing style are never granted to non-own
 * machines). A refusal
 * is left as a request in the owner's Settings.
 */
export const requirePersonalData = Effect.fn("personalData.require")(function* (
  work: PersonalDataCaller | undefined,
  tool: string,
) {
  const source = personalDataSourceOfTool(tool);
  if (work === undefined || source === undefined) return;
  const access = yield* PersonalDataAccess.PersonalDataAccess;
  const machine = {
    environmentId: work.grant.coordinatorEnvironmentId,
    label: work.coordinatorLabel,
    source,
    tool,
  };
  if (actsAsOwner(work.grant)) return yield* access.noteUse(machine);
  if (PERSONAL_DATA_WRITE_TOOLS.has(tool)) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: `Drafts, approved sends and messages written as the owner are only allowed on this machine or the owner's own machines. Other machines can only be granted read-only access, under ${PERSONAL_DATA_SOURCE_SETTINGS[source]}.`,
    });
  }
  if (PERSONAL_DATA_OWNER_ONLY_READ_TOOLS.has(tool)) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message:
        "The owner's writing style is only shared with this machine and the owner's own machines. No grant opens it to another machine.",
    });
  }
  if (yield* access.check(machine)) return;
  return yield* new OrchestratorMcpFailure({
    code: "capability_denied",
    message: personalDataRefusalMessage({ machine: work.coordinatorLabel, source }),
  });
});
