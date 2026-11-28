/**
 * Card answers at WebSocket intake (1550 AC-01, AC-05).
 *
 * - A client command id may not start with `server:`: the event store records
 *   such commands as the server's own (`OrchestrationEventStore`), so intake
 *   refuses them before anything is queued.
 * - Who answered (`answeredBy`) is derived here from this machine's own
 *   session row and the upgrade request the socket arrived on, never from a
 *   field the client sent. The public command schema has no `answeredBy`, so
 *   transport decoding drops a client's copy, and `withAnswerProvenance`
 *   writes the derived one over anything left on the object.
 */
import {
  AdversarialReviewError,
  type CardAnswerProvenance,
  type OrchestrationV2Command,
  OrchestrationV2DispatchCommandError,
  type OrchestrationV2ServerCommand,
  OrchestrationV2ThreadLaunchError,
  type OrchestrationV2ThreadLaunchInput,
  ProjectMutationError,
  type ProjectMutation,
  type StartAdversarialReviewInput,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import { type AnswerSession, classifyAnswerSession } from "../auth/answerProvenance.ts";
import { approvedNameFrom } from "../auth/personDevice.ts";
import { resolveReusableDevAuth } from "../auth/ReusableDevAuth.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";
import { makeLinkedMachineResolver } from "../fleet/linkedMachineNames.ts";

/** Command ids the server mints for itself; the event store records their actor as the server. */
const RESERVED_COMMAND_ID_PREFIX = "server:";

export const RESERVED_COMMAND_ID_MESSAGE = "This command id is reserved.";

export const isReservedCommandId = (commandId: string): boolean =>
  commandId.startsWith(RESERVED_COMMAND_ID_PREFIX);

/** Refuses a client command whose id the server reserves for its own commands. */
export const refuseReservedCommandId = (
  command: Pick<OrchestrationV2Command, "commandId" | "type">,
): Effect.Effect<void, OrchestrationV2DispatchCommandError> =>
  isReservedCommandId(command.commandId)
    ? Effect.fail(
        new OrchestrationV2DispatchCommandError({
          commandId: command.commandId,
          commandType: command.type,
          message: RESERVED_COMMAND_ID_MESSAGE,
          detail: RESERVED_COMMAND_ID_MESSAGE,
        }),
      )
    : Effect.void;

/** Routes only another machine's credential takes; their provenance names that machine. */
const OTHER_MACHINE_ROUTES: ReadonlySet<string> = new Set([
  "fleet-window",
  "management-key",
  "worker-grant",
]);

/** What a code session hears when it tries to turn Full access on. */
export const fullAccessPersonOnlyMessage = (machineLabel?: string | undefined): string =>
  `Only you can turn on Full access here, from ${
    machineLabel === undefined || machineLabel.trim().length === 0
      ? "this machine"
      : machineLabel.trim()
  }'s own app or a device you approved there.`;

/**
 * Turning a thread's Full access on accepts every tool approval and yes-only
 * form already waiting on it, as the app itself (`FullAccessApprovals`). So
 * only a person may raise a thread to it over the socket: otherwise a session
 * refused an accept could switch the mode and have the app accept for it.
 * Lowering the mode, and every other command, stays open.
 */
export const refuseFullAccessFromCode = (
  command: OrchestrationV2Command,
  answeredBy: Effect.Effect<CardAnswerProvenance>,
): Effect.Effect<void, OrchestrationV2DispatchCommandError> =>
  command.type !== "thread.runtime-mode.set" || command.runtimeMode !== "full-access"
    ? Effect.void
    : answeredBy.pipe(
        Effect.flatMap((provenance) => {
          if (provenance.presence === "person") return Effect.void;
          // Name this machine; another machine's credential carries that machine's name.
          const message = fullAccessPersonOnlyMessage(
            provenance.route !== undefined && OTHER_MACHINE_ROUTES.has(provenance.route)
              ? undefined
              : provenance.machineLabel,
          );
          return Effect.fail(
            new OrchestrationV2DispatchCommandError({
              commandId: command.commandId,
              commandType: command.type,
              message,
              detail: message,
            }),
          );
        }),
      );

/**
 * `orchestration.launchThread` with a reserved id: the launch builds its
 * events' command ids from it, so it is refused before anything is queued.
 */
export const refuseReservedLaunchCommandId = (
  input: Pick<OrchestrationV2ThreadLaunchInput, "commandId" | "projectId">,
): Effect.Effect<void, OrchestrationV2ThreadLaunchError> =>
  isReservedCommandId(input.commandId)
    ? Effect.fail(
        new OrchestrationV2ThreadLaunchError({
          commandId: input.commandId,
          projectId: input.projectId,
          message: RESERVED_COMMAND_ID_MESSAGE,
        }),
      )
    : Effect.void;

/** `projects.mutate` with a reserved id: project events record their actor by it too. */
export const refuseReservedProjectCommandId = (
  mutation: Pick<ProjectMutation, "commandId">,
): Effect.Effect<void, ProjectMutationError> =>
  isReservedCommandId(mutation.commandId)
    ? Effect.fail(
        new ProjectMutationError({
          commandId: mutation.commandId,
          message: RESERVED_COMMAND_ID_MESSAGE,
        }),
      )
    : Effect.void;

/** `orchestration.startAdversarialReview` with a reserved id, refused the same way. */
export const refuseReservedReviewCommandId = (
  input: Pick<StartAdversarialReviewInput, "commandId" | "threadId">,
): Effect.Effect<void, AdversarialReviewError> =>
  isReservedCommandId(input.commandId)
    ? Effect.fail(
        new AdversarialReviewError({
          threadId: input.threadId,
          message: RESERVED_COMMAND_ID_MESSAGE,
        }),
      )
    : Effect.void;

type AnswerCommandType = "runtime-request.respond" | "thread.user-input.dismiss";

/** A client command once intake knows who sent it: respond and dismiss carry `answeredBy`. */
export type AnsweredClientCommand =
  | Exclude<OrchestrationV2Command, { readonly type: AnswerCommandType }>
  | Extract<OrchestrationV2ServerCommand, { readonly type: AnswerCommandType }>;

export const isCardAnswerCommand = (
  command: Pick<OrchestrationV2Command, "type">,
): command is Extract<OrchestrationV2Command, { readonly type: AnswerCommandType }> =>
  command.type === "runtime-request.respond" || command.type === "thread.user-input.dismiss";

/**
 * The command with the derived `answeredBy` on respond and dismiss. The
 * derived value is written last, so a copy the client managed to leave on the
 * object never survives.
 */
export function withAnswerProvenance(
  command: Extract<OrchestrationV2Command, { readonly type: "runtime-request.respond" }>,
  answeredBy: CardAnswerProvenance,
): Extract<OrchestrationV2ServerCommand, { readonly type: "runtime-request.respond" }>;
export function withAnswerProvenance(
  command: OrchestrationV2Command,
  answeredBy: CardAnswerProvenance,
): AnsweredClientCommand;
export function withAnswerProvenance(
  command: OrchestrationV2Command,
  answeredBy: CardAnswerProvenance,
): AnsweredClientCommand {
  return isCardAnswerCommand(command) ? { ...command, answeredBy } : command;
}

/**
 * Who a connection's session is when it answers a card. Built once per server
 * where the real device list is in context; each call classifies again, so a
 * device removed from the approved list stops counting as a person at once.
 * `arrivedFromThisMachine` is judged once, on the socket's upgrade request.
 */
export const makeAnswerProvenanceResolver = Effect.gen(function* () {
  const trust = yield* ConnectDeviceTrust.ConnectDeviceTrust;
  const config = yield* ServerConfig.ServerConfig;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const machines = yield* makeLinkedMachineResolver;
  const devMode = resolveReusableDevAuth(config) !== undefined;
  const approvedDevice = approvedNameFrom(trust);

  const thisMachine = Effect.gen(function* () {
    const environmentId = yield* environment.getEnvironmentId;
    const named = yield* machines.resolve(environmentId);
    const label =
      named?.name ??
      (yield* environment.getDescriptor.pipe(
        Effect.map((descriptor): string | undefined => descriptor.label),
        // A name is only for the resolved card's line: never let it fail an answer.
        Effect.catchCause(() => Effect.succeed(undefined)),
      ));
    return { environmentId, label };
  });

  return (
    session: Omit<AnswerSession, "arrivedFromThisMachine">,
    arrivedFromThisMachine: boolean,
  ): Effect.Effect<CardAnswerProvenance> =>
    Effect.gen(function* () {
      return yield* classifyAnswerSession(
        { ...session, arrivedFromThisMachine },
        {
          approvedDevice,
          devMode,
          thisMachine: yield* thisMachine,
          machineLabelOf: (environmentId) =>
            machines.resolve(environmentId).pipe(Effect.map((machine) => machine?.name)),
        },
      );
    });
});

export type AnswerProvenanceResolver = Effect.Success<typeof makeAnswerProvenanceResolver>;
