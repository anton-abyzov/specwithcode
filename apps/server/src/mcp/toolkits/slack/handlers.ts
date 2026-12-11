import {
  OrchestratorMcpFailure,
  type ProjectId,
  type SlackError,
} from "@specweave-studio/contracts";
import { teamRulesToolRefusal } from "@specweave-studio/shared/teamRules";
import { currentTeamRules } from "../../../teamRules/TeamRules.ts";
import * as Effect from "effect/Effect";
import * as Slack from "../../../integrations/slack/SlackAccountService.ts";
import * as SlackSendApproval from "../../../integrations/slack/SlackSendApproval.ts";
import {
  allowedPersonalDataSources,
  requirePersonalData,
} from "../../../personalData/personalDataGate.ts";
import * as Access from "../../McpToolAccess.ts";
import { readCaller } from "../../threadAccess.ts";
import { refuseNarrowWorkerTools } from "../../../project/assistantAccess.ts";
import { refuseRevoked, workGrantOf } from "../../workGrantAccess.ts";
import { proposeSend, sendApproved } from "./sendApproval.ts";
import { SlackToolkit } from "./tools.ts";

/**
 * The calling thread's project. Slack is never an ambient permission: an
 * outside MCP client, or a thread of a project the person did not switch on,
 * gets nothing. Work another machine started here also needs the owner to
 * have allowed that machine Slack, and never sends.
 */
const callerContext = Effect.fn("mcp.slack.callerContext")(function* (tool: string) {
  const refused = teamRulesToolRefusal(yield* currentTeamRules, "slack");
  if (refused !== null) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: refused.message,
    });
  }
  const context = yield* readCaller();
  if (!context.caller) {
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "Slack tools are only available to threads of a project the user gave access.",
    });
  }
  const work = yield* workGrantOf({ scope: context.scope, caller: context.caller });
  // A stopped or ended grant reads nothing, even while its threads wind down.
  if (work !== undefined) yield* refuseRevoked(work);
  // A Percy worker holds no personal data while narrow mode is on (1687 AC-05).
  yield* refuseNarrowWorkerTools(context.caller);
  yield* requirePersonalData(work, tool);
  return { projectId: context.caller.projectId, work };
});

const callerProject = (tool: string) =>
  callerContext(tool).pipe(Effect.map(({ projectId }) => projectId));

const failure = (error: SlackError) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message: error.detail });

const read = <A>(
  tool: string,
  run: (
    service: Slack.SlackAccountService["Service"],
    projectId: ProjectId,
  ) => Effect.Effect<A, SlackError>,
) =>
  Effect.gen(function* () {
    const projectId = yield* callerProject(tool);
    const service = yield* Slack.SlackAccountService;
    return yield* run(service, projectId).pipe(Effect.mapError(failure));
  });

const approve = <A, E, R>(
  tool: string,
  run: (
    service: Slack.SlackAccountService["Service"],
    approvals: SlackSendApproval.SlackSendApproval["Service"],
    projectId: ProjectId,
  ) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const { projectId, work } = yield* callerContext(tool);
    // Unlike Gmail, Slack never posts for work another machine started, the owner's own
    // included: `SlackAccountService.projectAccess` gives such work `read` at most.
    if (work !== undefined) {
      return yield* new OrchestratorMcpFailure({
        code: "capability_denied",
        message:
          "Slack messages are proposed and sent only by work started on this machine. Other machines may at most read Slack here.",
      });
    }
    const service = yield* Slack.SlackAccountService;
    const approvals = yield* SlackSendApproval.SlackSendApproval;
    return yield* run(service, approvals, projectId);
  });

export const layer = Access.toLayer(SlackToolkit, {
  studio_slack_status: Access.reads(() =>
    Effect.gen(function* () {
      const { projectId, work } = yield* callerContext("studio_slack_status");
      const allowedSources = yield* allowedPersonalDataSources(work);
      const service = yield* Slack.SlackAccountService;
      return yield* service.projectAccess(projectId, allowedSources);
    }),
  ),
  studio_slack_search: Access.reads((input) =>
    read("studio_slack_search", (service, projectId) =>
      service.search(projectId, { query: input.query, count: input.count }),
    ),
  ),
  studio_slack_read_channel: Access.reads((input) =>
    read("studio_slack_read_channel", (service, projectId) =>
      service.readChannel(projectId, input),
    ),
  ),
  studio_slack_read_thread: Access.reads((input) =>
    read("studio_slack_read_thread", (service, projectId) => service.readThread(projectId, input)),
  ),
  // Freezes the message and shows the card in the caller's own thread; posts nothing.
  studio_slack_propose_send: Access.actsAsCaller((input) =>
    approve("studio_slack_propose_send", (service, approvals, projectId) =>
      proposeSend(service, approvals, projectId, input),
    ),
  ),
  // Posts only the frozen copy the person answered Send for on that card, once.
  studio_slack_send_message: Access.actsAsCaller((input) =>
    approve("studio_slack_send_message", (service, approvals, projectId) =>
      sendApproved(service, approvals, projectId, input),
    ),
  ),
});
