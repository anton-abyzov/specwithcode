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
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2Command,
  OrchestrationV2DispatchCommandError,
  type OrchestrationV2ServerCommand,
  OrchestrationV2ThreadLaunchError,
  type OrchestrationV2ThreadLaunchInput,
  ProjectEnvironmentError,
  ProjectFolderCheckError,
  ProjectId,
  ProjectMutationError,
  type ProjectMutation,
  ProjectPlanError,
  ProjectThreadsDeleteError,
  ProjectWorkspaceError,
  type RuntimeMode,
  ScheduledTaskError,
  type ServerSettings,
  type ServerSettingsPatch,
  type StartAdversarialReviewInput,
  WS_METHODS,
  type WsRpcGroup,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcMiddleware from "effect/rpc/RpcMiddleware";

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

/**
 * The one reserved-id check every WebSocket input shares: fails with the error
 * `refusal` builds, which is the RPC's own error type, so the client reads the
 * refusal like any other failure of that call. A missing id passes.
 */
export const refuseReservedId = <E>(
  commandId: string | undefined,
  refusal: (message: string) => E,
): Effect.Effect<void, E> =>
  commandId !== undefined && isReservedCommandId(commandId)
    ? Effect.fail(refusal(RESERVED_COMMAND_ID_MESSAGE))
    : Effect.void;

/** Refuses a client command whose id the server reserves for its own commands. */
export const refuseReservedCommandId = (
  command: Pick<OrchestrationV2Command, "commandId" | "type">,
): Effect.Effect<void, OrchestrationV2DispatchCommandError> =>
  refuseReservedId(
    command.commandId,
    (message) =>
      new OrchestrationV2DispatchCommandError({
        commandId: command.commandId,
        commandType: command.type,
        message,
        detail: message,
      }),
  );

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
    : refuseFullAccessUnlessPerson(
        answeredBy,
        (message) =>
          new OrchestrationV2DispatchCommandError({
            commandId: command.commandId,
            commandType: command.type,
            message,
            detail: message,
          }),
      );

/**
 * The one Full access check (AC-10): every route that raises a thread to Full
 * access calls it once it knows the raise happens. It reads who asked only
 * then, and fails with the route's own error unless a person (or the app
 * itself, in process) asked.
 */
export const refuseFullAccessUnlessPerson = <E>(
  raisedBy: Effect.Effect<CardAnswerProvenance>,
  refusal: (message: string) => E,
): Effect.Effect<void, E> =>
  raisedBy.pipe(
    Effect.flatMap((provenance) =>
      // The app's own in-process callers pass `system`; no session classifies as it.
      provenance.presence === "person" || provenance.presence === "system"
        ? Effect.void
        : Effect.fail(
            refusal(
              // Name this machine; another machine's credential carries that machine's name.
              fullAccessPersonOnlyMessage(
                provenance.route !== undefined && OTHER_MACHINE_ROUTES.has(provenance.route)
                  ? undefined
                  : provenance.machineLabel,
              ),
            ),
          ),
    ),
  );

/**
 * Whether a settings write raises any project's default mode to Full access
 * (AC-10), judged against the settings it would replace:
 *
 * - a new machine default of Full access raises every project without an
 *   override of its own;
 * - a project save that names the mode (set, clear, a whole entry carrying it,
 *   or `null`) also sets every chat in that project to the project's mode
 *   (`ProjectRuntimeAccess`), so it counts whenever the result is Full access,
 *   even if the project already was: it raises chats someone lowered;
 * - a whole entry without the mode drops the project to the machine default,
 *   which raises it only if that default is Full access and it was not.
 */
export const settingsPatchRaisesFullAccess = (
  current: Pick<ServerSettings, "defaultRuntimeMode" | "projectSettingsOverrides">,
  patch: ServerSettingsPatch,
): boolean => {
  const globalAfter: RuntimeMode = patch.defaultRuntimeMode ?? current.defaultRuntimeMode;
  if (globalAfter === "full-access" && current.defaultRuntimeMode !== "full-access") return true;
  const before = (projectId: string): RuntimeMode =>
    current.projectSettingsOverrides[ProjectId.make(projectId)]?.defaultRuntimeMode ??
    current.defaultRuntimeMode;
  const entries = Object.entries(patch.projectSettingsOverrides ?? {}).some(([projectId, entry]) =>
    entry === null || entry.defaultRuntimeMode !== undefined
      ? (entry?.defaultRuntimeMode ?? globalAfter) === "full-access"
      : globalAfter === "full-access" && before(projectId) !== "full-access",
  );
  const changes = Object.values(patch.projectSettingsOverrideChanges ?? {}).some((change) =>
    change.set?.defaultRuntimeMode !== undefined
      ? change.set.defaultRuntimeMode === "full-access"
      : (change.clear ?? []).includes("defaultRuntimeMode") && globalAfter === "full-access",
  );
  return entries || changes;
};

/**
 * `orchestration.launchThread` with a reserved id: the launch builds its
 * events' command ids from it, so it is refused before anything is queued.
 */
export const refuseReservedLaunchCommandId = (
  input: Pick<OrchestrationV2ThreadLaunchInput, "commandId" | "projectId">,
): Effect.Effect<void, OrchestrationV2ThreadLaunchError> =>
  refuseReservedId(
    input.commandId,
    (message) =>
      new OrchestrationV2ThreadLaunchError({
        commandId: input.commandId,
        projectId: input.projectId,
        message,
      }),
  );

/** `projects.mutate` with a reserved id: project events record their actor by it too. */
export const refuseReservedProjectCommandId = (
  mutation: Pick<ProjectMutation, "commandId">,
): Effect.Effect<void, ProjectMutationError> =>
  refuseReservedId(
    mutation.commandId,
    (message) => new ProjectMutationError({ commandId: mutation.commandId, message }),
  );

/** `orchestration.startAdversarialReview` with a reserved id, refused the same way. */
export const refuseReservedReviewCommandId = (
  input: Pick<StartAdversarialReviewInput, "commandId" | "threadId">,
): Effect.Effect<void, AdversarialReviewError> =>
  refuseReservedId(
    input.commandId,
    (message) => new AdversarialReviewError({ threadId: input.threadId, message }),
  );

type WsRpc = RpcGroup.Rpcs<typeof WsRpcGroup>;
type WsRpcMethod = WsRpc["_tag"];
type WsRpcOf<Tag extends WsRpcMethod> = Rpc.ExtractTag<WsRpc, Tag>;

/** A reserved-id check for one RPC, failing with that RPC's own error type. */
type ReservedIdRefusal<Tag extends WsRpcMethod> = (
  payload: Rpc.Payload<WsRpcOf<Tag>>,
) => Effect.Effect<void, Rpc.Error<WsRpcOf<Tag>>>;

/**
 * Every WebSocket input that takes a client `commandId` (AC-05). The event
 * store reads an event's actor from its command id's `server:` prefix, so a
 * client may never send one. A test walks `WsRpcGroup` and fails when an RPC
 * whose payload carries a `commandId` is missing here.
 */
export const RESERVED_COMMAND_ID_REFUSALS: {
  readonly [Tag in WsRpcMethod]?: ReservedIdRefusal<Tag>;
} = {
  [ORCHESTRATION_V2_WS_METHODS.dispatchCommand]: refuseReservedCommandId,
  [ORCHESTRATION_V2_WS_METHODS.launchThread]: refuseReservedLaunchCommandId,
  [ORCHESTRATION_V2_WS_METHODS.startAdversarialReview]: refuseReservedReviewCommandId,
  [WS_METHODS.projectsMutate]: refuseReservedProjectCommandId,
  [WS_METHODS.scheduledTasksUpsert]: (input) =>
    refuseReservedId(
      input.commandId,
      (message) =>
        new ScheduledTaskError({
          message,
          ...(input.id === undefined ? {} : { taskId: input.id }),
        }),
    ),
  [WS_METHODS.scheduledTasksRunNow]: (input) =>
    refuseReservedId(
      input.commandId,
      (message) => new ScheduledTaskError({ message, taskId: input.id }),
    ),
  [WS_METHODS.projectsEnvironmentImport]: (input) =>
    refuseReservedId(
      input.commandId,
      (detail) =>
        new ProjectEnvironmentError({ projectId: input.projectId, code: "invalid", detail }),
    ),
  [WS_METHODS.projectsEnvironmentPrepare]: (input) =>
    refuseReservedId(
      input.commandId,
      (detail) =>
        new ProjectEnvironmentError({ projectId: input.projectId, code: "invalid", detail }),
    ),
  // The plan error carries a code only; "forbidden" reads "This actor cannot perform this plan operation."
  [WS_METHODS.projectsPlanVerify]: (input) =>
    refuseReservedId(
      input.commandId,
      () => new ProjectPlanError({ projectId: input.projectId, code: "forbidden" }),
    ),
  [WS_METHODS.projectsCoordinatorStart]: (input) =>
    refuseReservedId(
      input.commandId,
      (detail) =>
        new ProjectWorkspaceError({ projectId: input.projectId, code: "invalid", detail }),
    ),
  [WS_METHODS.projectsCoordinatorSend]: (input) =>
    refuseReservedId(
      input.commandId,
      (detail) =>
        new ProjectWorkspaceError({ projectId: input.projectId, code: "invalid", detail }),
    ),
  [WS_METHODS.projectsFolderStop]: (input) =>
    refuseReservedId(input.commandId, (message) => new ProjectFolderCheckError({ message })),
  [WS_METHODS.projectsThreadsDelete]: (input) =>
    refuseReservedId(input.commandId, (message) => new ProjectThreadsDeleteError({ message })),
};

/** Refuses a reserved client `commandId` on every RPC in `RESERVED_COMMAND_ID_REFUSALS`. */
export class ReservedCommandIds extends RpcMiddleware.Service<ReservedCommandIds>()(
  "studio/server/ReservedCommandIds",
) {}

export const reservedCommandIds: RpcMiddleware.RpcMiddleware<never, never, never> = (
  effect,
  { rpc, payload },
) => {
  const refuse = RESERVED_COMMAND_ID_REFUSALS[rpc._tag as WsRpcMethod] as
    | ((payload: unknown) => Effect.Effect<void, unknown>)
    | undefined;
  if (refuse === undefined) return effect;
  // The refusal is typed against this RPC's own error schema in the table; the
  // middleware signature only knows the opaque success marker.
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off anyUnknownInErrorContext:off
  return Effect.andThen(refuse(payload), effect) as Effect.Effect<
    RpcMiddleware.SuccessValue,
    never
  >;
};

export const reservedCommandIdsLayer = Layer.succeed(ReservedCommandIds)(reservedCommandIds);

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
