/**
 * The approval card of a mod an agent proposed (`mod_propose`).
 *
 * The card is a question in the asking thread, with the mod's name and the
 * hash of its files in the card's id. Only a person's Approve, which reaches
 * the server through the app's own connection, approves the mod, and only at
 * that hash: the server approves and then resolves the card with what
 * happened. An agent, a routine or Full access cannot answer Approve
 * (`CardAnswerGate`). Decline leaves the mod pending.
 */
import {
  type CardAnswerProvenance,
  CommandId,
  MOD_APPROVE_DECLINE,
  MOD_APPROVE_LABEL,
  MOD_APPROVE_QUESTION_ID,
  type ModEntry,
  type ModsApproveInput,
  ModsError,
  modApproveRequestId,
  modPermissionWords,
  NodeId,
  type OrchestrationV2ServerCommand,
  type OrchestrationV2UserInputQuestion,
  parseModApproveRequestId,
  RuntimeRequestId,
  type ThreadId,
  TurnItemId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import { systemAnswerProvenance } from "../auth/answerProvenance.ts";
import * as CardAnswerGate from "../orchestration-v2/CardAnswerGate.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import type * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import type * as StudioMods from "./StudioMods.ts";

type RespondCommand = Extract<
  OrchestrationV2ServerCommand,
  { readonly type: "runtime-request.respond" }
>;

type Threads = Pick<
  ThreadManagement.ThreadManagementService["Service"],
  "dispatch" | "getThreadRecords"
>;

/** What `answerModApproval` needs; passed in, so intake needs no extra service. */
export interface ModApprovalAnswerDeps {
  readonly threads: Threads;
  readonly mods: Pick<StudioMods.StudioMods["Service"], "approve">;
  /** What a refused Approve answers; names this machine. */
  readonly refusalText: Effect.Effect<string>;
}

/** What the card says. It is recorded once, so it always describes the hash in the card's id. */
export function modApprovalQuestion(
  mod: Pick<ModEntry, "name" | "version" | "description" | "permissions"> & {
    readonly sha256: string;
  },
): OrchestrationV2UserInputQuestion {
  const permissions =
    mod.permissions.length === 0
      ? "It asks for no permissions: it can only add its own commands, status, toasts and panes."
      : `It asks to:\n${mod.permissions.map((permission) => `- ${modPermissionWords(permission)}`).join("\n")}`;
  return {
    id: MOD_APPROVE_QUESTION_ID,
    header: `Mod: ${mod.name}`,
    question: [
      `Approve the mod \`${mod.name}\`${mod.version === undefined ? "" : ` (${mod.version})`} on this machine?`,
      ...(mod.description === undefined ? [] : [mod.description]),
      permissions,
      `SHA-256: \`${mod.sha256}\``,
      "It runs in a sandbox only after you approve, and only at exactly these contents. Read its source in the card in the thread or in Settings > Mods.",
    ].join("\n\n"),
    options: [
      {
        label: MOD_APPROVE_LABEL,
        description: "Run this mod, at exactly these contents, in every window of this machine.",
      },
      { label: MOD_APPROVE_DECLINE, description: "Nothing runs. The mod stays pending." },
    ],
    allowCustomAnswer: false,
  };
}

type RecordCommand = Extract<
  OrchestrationV2ServerCommand,
  { readonly type: "user_input_request.record" }
>;

/** Records the card in the asking thread's live run and returns its id. */
export const recordModApprovalCard = (input: {
  readonly threads: Pick<Threads, "dispatch">;
  readonly threadId: ThreadId;
  readonly runId: RecordCommand["runId"];
  readonly nodeId: RecordCommand["nodeId"];
  /** Request ids are unique on a machine; see `modApproveRequestId`. */
  readonly nonce: string;
  readonly mod: Parameters<typeof modApprovalQuestion>[0];
}) => {
  const requestId = RuntimeRequestId.make(
    modApproveRequestId(input.mod.name, input.mod.sha256, input.nonce),
  );
  return input.threads
    .dispatch({
      type: "user_input_request.record",
      commandId: CommandId.make(`${requestId}:record`),
      threadId: input.threadId,
      runId: input.runId,
      nodeId: input.nodeId,
      requestNodeId: NodeId.make(`node:${requestId}`),
      requestId,
      turnItemId: TurnItemId.make(`turn-item:${requestId}`),
      questions: [modApprovalQuestion(input.mod)],
    })
    .pipe(Effect.as(requestId));
};

const choseApprove = (answer: unknown) =>
  answer === MOD_APPROVE_LABEL ||
  (Array.isArray(answer) && answer.length === 1 && answer[0] === MOD_APPROVE_LABEL);

/**
 * A person's answer to a mod approval card: approves the mod at the card's
 * hash when they chose Approve, then resolves the card with what happened.
 * Anything that is not a pending mod card of that thread goes to the
 * orchestrator unchanged, which reports it as usual.
 */
export const answerModApproval: (
  deps: ModApprovalAnswerDeps,
  command: RespondCommand,
) => Effect.Effect<Orchestrator.OrchestratorV2DispatchResult, Orchestrator.OrchestratorV2Error> =
  Effect.fn("ModApprovalRequests.answer")(function* (deps, command) {
    const card = parseModApproveRequestId(command.requestId);
    if (card === null) return yield* deps.threads.dispatch(command);
    const records = yield* deps.threads
      .getThreadRecords(command.threadId, ["runtimeRequests"], {
        turnItemTypes: [],
        messageRoles: [],
      })
      .pipe(Effect.option);
    const pending =
      records._tag === "Some" &&
      records.value.runtimeRequests.some(
        (request) =>
          request.id === command.requestId &&
          request.kind === "user_input" &&
          request.status === "pending",
      );
    if (!pending) return yield* deps.threads.dispatch(command);
    // Only the person approves, judged before anything is approved (1550 AC-03).
    const answeredBy = CardAnswerGate.provenanceOf(command);
    if (
      !CardAnswerGate.cardAnswerAllowed(
        { request: { id: command.requestId, kind: "user_input" } },
        command,
        answeredBy,
      )
    ) {
      return yield* new Orchestrator.OrchestratorDispatchError({
        commandId: command.commandId,
        commandType: command.type,
        cause: yield* deps.refusalText,
      });
    }
    const resolve = (text: string) =>
      deps.threads.dispatch({
        type: "runtime-request.respond",
        commandId: command.commandId,
        threadId: command.threadId,
        requestId: command.requestId,
        answers: { [MOD_APPROVE_QUESTION_ID]: text },
        answeredBy,
      });
    // Stop, dismiss or another message closing the card: closed, never "declined".
    if (command.decision === "cancel" && command.answers === undefined) {
      return yield* deps.threads.dispatch({ ...command, answeredBy });
    }
    if (!choseApprove(command.answers?.[MOD_APPROVE_QUESTION_ID])) {
      return yield* resolve(
        `${MOD_APPROVE_DECLINE}. The ${card.name} mod stays pending; nothing runs.`,
      );
    }
    const outcome = yield* deps.mods
      .approve({ name: card.name, sha256: card.sha256 })
      .pipe(Effect.result);
    if (Result.isFailure(outcome)) {
      return yield* resolve(
        `${MOD_APPROVE_LABEL}, but nothing was approved: ${outcome.failure.detail}`,
      );
    }
    yield* Effect.logInfo("mods.proposal.approved", { name: card.name, sha256: card.sha256 });
    return yield* resolve(
      `${MOD_APPROVE_LABEL}. The ${card.name} mod is approved at these contents and runs in every window of this machine.`,
    );
  });

/** What a session that is not a person reads when it tries to approve a mod. */
export const MOD_APPROVAL_PERSON_ONLY =
  "Only a person using SpecWithCode can approve a mod. Open Settings > Mods, or the approval card in the thread, in the app.";

/**
 * Approves a mod for the session that asked, which must be a person's. The
 * approval card and Settings > Mods both end here, so an agent, a routine,
 * another machine's key or the CLI that learned a mod's name and hash still
 * approves nothing. `answeredBy` comes from the session, never from the request.
 */
export const approveModAsPerson = (
  mods: Pick<StudioMods.StudioMods["Service"], "approve">,
  input: ModsApproveInput,
  answeredBy: CardAnswerProvenance | undefined,
) =>
  answeredBy?.presence === "person"
    ? mods.approve(input)
    : Effect.logWarning("mods.approve.refused", {
        name: input.name,
        presence: answeredBy?.presence ?? "unknown",
      }).pipe(Effect.andThen(Effect.fail(new ModsError({ detail: MOD_APPROVAL_PERSON_ONLY }))));

/**
 * Closes the cards of this mod that wait on other contents, so one card stays
 * open per mod in a thread. Closing is not an answer: nothing is approved.
 */
export const cancelSupersededModCards = (input: {
  readonly threads: Pick<ThreadManagement.ThreadManagementService["Service"], "dispatch">;
  readonly threadId: ThreadId;
  readonly name: string;
  readonly sha256: string;
  readonly pendingRequestIds: ReadonlyArray<string>;
}) =>
  Effect.forEach(
    input.pendingRequestIds.filter((id) => {
      const card = parseModApproveRequestId(id);
      return card !== null && card.name === input.name && card.sha256 !== input.sha256;
    }),
    (id) =>
      input.threads
        .dispatch({
          type: "runtime-request.respond",
          commandId: CommandId.make(`${id}:superseded`),
          threadId: input.threadId,
          requestId: RuntimeRequestId.make(id),
          decision: "cancel",
          answeredBy: systemAnswerProvenance(),
        })
        .pipe(Effect.ignore),
    { discard: true },
  );
