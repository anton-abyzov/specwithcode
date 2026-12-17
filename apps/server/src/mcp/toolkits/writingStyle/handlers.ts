import { OrchestratorMcpFailure, type WritingStyleRegister } from "@specweave-studio/contracts";
import { teamRulesToolRefusal } from "@specweave-studio/shared/teamRules";
import * as Effect from "effect/Effect";
import {
  requirePersonalData,
  WRITING_STYLE_READ_TOOL,
} from "../../../personalData/personalDataGate.ts";
import { refuseNarrowWorkerTools } from "../../../project/assistantAccess.ts";
import { currentTeamRules } from "../../../teamRules/TeamRules.ts";
import * as WritingStyle from "../../../writingStyle/WritingStyleService.ts";
import * as Access from "../../McpToolAccess.ts";
import { readCaller } from "../../threadAccess.ts";
import { refuseRevoked, workGrantOf } from "../../workGrantAccess.ts";
import { WritingStyleToolkit } from "./tools.ts";

/** The team-rules tool each register was learned through. */
const TEAM_TOOL_OF = { email: "google", chat: "slack" } as const satisfies Record<
  WritingStyleRegister,
  "google" | "slack"
>;

/**
 * Checks in the same order as the Google and Slack tools. The style is
 * derived from the owner's mail and Slack, so team rules that turn both off
 * refuse it, and only this machine and the owner's own machines read it
 * (`PERSONAL_DATA_OWNER_ONLY_READ_TOOLS`). Returns the caller's project, whose
 * Gmail and Slack access decide which registers it gets, and the registers
 * team rules leave on.
 */
const callerContext = Effect.fn("mcp.writingStyle.callerContext")(function* () {
  const rules = yield* currentTeamRules;
  const google = teamRulesToolRefusal(rules, "google");
  const slack = teamRulesToolRefusal(rules, "slack");
  if (google !== null && slack !== null) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message:
        google.message === slack.message ? google.message : `${google.message} ${slack.message}`,
    });
  }
  const context = yield* readCaller();
  if (!context.caller) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "The writing style is only available to threads of a project.",
    });
  }
  const work = yield* workGrantOf({ scope: context.scope, caller: context.caller });
  // A stopped or ended grant reads nothing, even while its threads wind down.
  if (work !== undefined) yield* refuseRevoked(work);
  // A Percy worker holds no personal data while narrow mode is on (1687 AC-05).
  yield* refuseNarrowWorkerTools(context.caller);
  yield* requirePersonalData(work, WRITING_STYLE_READ_TOOL);
  return {
    projectId: context.caller.projectId,
    allowed: (register: WritingStyleRegister) =>
      (TEAM_TOOL_OF[register] === "google" ? google : slack) === null,
  };
});

export const layer = Access.toLayer(WritingStyleToolkit, {
  studio_writing_style_read: Access.reads((input) =>
    Effect.gen(function* () {
      const { projectId, allowed } = yield* callerContext();
      const service = yield* WritingStyle.WritingStyleService;
      // Only the registers whose source this project already reads or sends through.
      const result = yield* service.read({ projectId, register: input.register });
      // The service hides these too; checked here as well so a rule change between reads holds.
      const registers = result.registers.filter((entry) => allowed(entry.register));
      return { ...result, enabled: result.enabled && registers.length > 0, registers };
    }),
  ),
});
