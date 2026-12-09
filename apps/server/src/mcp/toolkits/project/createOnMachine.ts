/**
 * studio_project_create with `machine`: the project is made on that fleet
 * machine by its own studio_project_create, with its own folders and Git, and
 * lives there only. That machine applies its grant checks; this side checks who may ask and that the machine is new enough to
 * honour parentPath, which an older one would silently drop. Publishing to
 * GitHub stays with that machine's user.
 *
 * @module createOnMachine
 */
import {
  OrchestratorMcpFailure,
  type OrchestratorMcpMachineRef,
  Project,
  ProjectStruct,
  ProjectCreateToolResultFields,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as RemoteWorkers from "../../../fleet/RemoteWorkers.ts";
import { readCaller } from "../../threadAccess.ts";
import { workGrantOf } from "../../workGrantAccess.ts";
import { fleetPrincipalOf } from "../orchestrator/remote.ts";
import { ProjectCreateSpecweaveResult } from "./tools.ts";

// Making the folder, the first commit and a GitHub publish there.
const CREATE_TIMEOUT_MS = 3 * 60 * 1_000;

const CreatedThere = Schema.Struct({
  ...ProjectStruct.fields,
  ...ProjectCreateToolResultFields,
  ...ProjectCreateSpecweaveResult,
});
const decodeCreated = Schema.decodeUnknownEffect(CreatedThere);

const SupportsCreateOptions = Schema.Struct({
  features: Schema.Struct({ projectCreateOptions: Schema.Literal(true) }),
});
const decodeSupport = Schema.decodeUnknownOption(SupportsCreateOptions);
const SupportsCreateSpecweave = Schema.Struct({
  features: Schema.Struct({ projectCreateSpecweave: Schema.Literal(true) }),
});
const decodeSpecweaveSupport = Schema.decodeUnknownOption(SupportsCreateSpecweave);
const SupportsCreateNoFolder = Schema.Struct({
  features: Schema.Struct({ projectCreateNoFolder: Schema.Literal(true) }),
});
const decodeNoFolderSupport = Schema.decodeUnknownOption(SupportsCreateNoFolder);

/** A machine on a SpecWithCode from before `noFolder` would make a folder instead. */
export const olderMachineNoFolderMessage = (label: string) =>
  `${label} runs an older SpecWithCode that cannot create a project with no folder; it would make a folder and a Git repository instead. Update SpecWithCode on ${label}, or create the project there with a folder.`;

/** Publishing uses that machine's own GitHub sign-in, which a work grant does not cover. */
export const GRANT_GITHUB_MESSAGE =
  "Publishing to GitHub uses this machine's own GitHub sign-in, so only its user does it. Create the project without github, then ask the user on this machine to publish it.";

/** The words for a machine whose SpecWithCode predates these options. */
export const olderMachineMessage = (label: string) =>
  `${label} runs an older SpecWithCode that cannot create a project with a machine or parent folder. Update SpecWithCode on ${label}, then try again.`;

/** What a press on the Board does, said wherever SpecWeave was left out (1396 AC-17). */
const BOARD_PRESS =
  "The user can set it up any time with Set up SpecWeave on the project's Board tab.";

/** The result's word when SpecWeave was set up. */
export const SPECWEAVE_SET_UP_NOTE = "SpecWeave set up.";

/** A machine on a SpecWithCode from before `specweave`: the project is made without it. */
export const olderMachineSpecweaveNote = (label: string) =>
  `SpecWeave not set up: ${label} runs an older SpecWithCode that cannot set it up when it creates a project. Update SpecWithCode on ${label}; then the user can press Set up SpecWeave on the project's Board tab there.`;

/**
 * What studio_project_create says about SpecWeave: "SpecWeave set up." or why
 * not, with the press that sets it up. Undefined for a personal assistant that
 * was not asked for it.
 */
export function specweaveCreateNote(input: {
  readonly kind?: "code" | "personal" | undefined;
  /** The `specweave` argument as given. */
  readonly asked: boolean | undefined;
  /** Why setup was not run although wanted. */
  readonly skipped?: "registered" | "existing_folder" | undefined;
  /** The folder used as it is already has SpecWeave on (its state is "on"). */
  readonly present?: boolean | undefined;
  readonly workspaceRoot?: string | undefined;
  readonly error?: string | undefined;
  readonly needsNode?: boolean | undefined;
}): string | undefined {
  if (input.kind === "personal")
    return input.asked === true
      ? "SpecWeave not set up: a personal assistant has no repository to plan in."
      : undefined;
  if (input.asked === false) return `SpecWeave not set up: specweave was false. ${BOARD_PRESS}`;
  if (input.skipped !== undefined && input.present === true)
    return `SpecWeave is already set up in ${input.workspaceRoot ?? "the folder"}, which is used as it is.`;
  if (input.skipped === "registered")
    return `SpecWeave not set up: an existing folder is registered as it is, and SpecWeave is never added to one without the user's press. ${BOARD_PRESS}`;
  if (input.skipped === "existing_folder")
    return `SpecWeave not set up: ${input.workspaceRoot ?? "the folder"} already existed, so it is used as it is, and SpecWeave is never added to an existing folder without the user's press. ${BOARD_PRESS}`;
  if (input.needsNode === true)
    return "SpecWeave not set up: this machine has no Node.js. The project's Board tab offers to install it and then sets SpecWeave up.";
  if (input.error !== undefined)
    return `SpecWeave not set up: ${input.error.replace(/[.\s]*$/, "")}. The project was made anyway. ${BOARD_PRESS}`;
  return SPECWEAVE_SET_UP_NOTE;
}

/** Which machine `machine` names: this one ("local", its own id or label) or another. */
export const resolveCreateMachine = Effect.fn("mcp.createOnMachine.resolve")(function* (
  machine: string,
) {
  const remote = yield* RemoteWorkers.RemoteWorkers;
  return yield* remote.resolveMachine(machine);
});

/**
 * Creates the project on `machine` and says how to start work there. The
 * project there has its own coordinator and is not linked to anything here,
 * since there is no copy here; launching with machineProjectId needs no add
 * or link step.
 */
export const createProjectOnMachine = Effect.fn("mcp.createProjectOnMachine")(function* (input: {
  readonly machine: OrchestratorMcpMachineRef;
  readonly arguments: Record<string, unknown>;
}) {
  const { machine } = input;
  const context = yield* readCaller();
  yield* fleetPrincipalOf(context, "act");
  if ((yield* workGrantOf(context)) !== undefined)
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message:
        "Work another machine started here cannot create projects on other machines. Ask the user on the machine the work came from.",
    });
  // The other machine refuses github for work it did not start; say so before asking it.
  const github = input.arguments.github;
  if (github !== undefined && github !== false)
    return yield* new OrchestratorMcpFailure({
      code: "outside_grant_scope",
      message: `${machine.label}: ${GRANT_GITHUB_MESSAGE}`,
    });
  const remote = yield* RemoteWorkers.RemoteWorkers;
  // An older machine ignores parentPath and would put the project in
  // its own storage, so it must say it supports them first.
  const capabilities = yield* remote.proxy({
    machine,
    tool: "orchestrator_capabilities",
    arguments: {},
  });
  if (Option.isNone(decodeSupport(capabilities)))
    return yield* new OrchestratorMcpFailure({
      code: "machine_unsupported",
      message: olderMachineMessage(machine.label),
    });
  if (input.arguments.noFolder === true && Option.isNone(decodeNoFolderSupport(capabilities)))
    return yield* new OrchestratorMcpFailure({
      code: "machine_unsupported",
      message: olderMachineNoFolderMessage(machine.label),
    });
  // One that predates `specweave` makes the project without it, and the result says so.
  const knowsSpecweave = Option.isSome(decodeSpecweaveSupport(capabilities));
  const { specweave: _specweave, ...withoutSpecweave } = input.arguments;
  const answer = yield* remote
    .proxy({
      machine,
      tool: "studio_project_create",
      arguments: knowsSpecweave ? input.arguments : withoutSpecweave,
      timeoutMs: CREATE_TIMEOUT_MS,
    })
    .pipe(
      Effect.mapError((error) =>
        error.code === "machine_unsupported"
          ? new OrchestratorMcpFailure({
              code: error.code,
              message: olderMachineMessage(machine.label),
            })
          : error,
      ),
    );
  const created = yield* decodeCreated(answer).pipe(
    Effect.mapError(
      () =>
        new OrchestratorMcpFailure({
          code: "orchestration_error",
          message: `${machine.label} created the project but sent an answer this machine could not read. studio_machine_list shows its projects there.`,
        }),
    ),
  );
  // Only where that machine would have set it up: a code project from a title, not declined.
  const wantedThere =
    input.arguments.kind !== "personal" &&
    input.arguments.noFolder !== true &&
    input.arguments.specweave !== false &&
    input.arguments.workspaceRoot === undefined;
  // A folder used as it is gets none from a current machine either.
  const olderNote =
    knowsSpecweave || !wantedThere || created.existing === true
      ? {}
      : { specweave: olderMachineSpecweaveNote(machine.label) };
  return {
    ...created,
    ...olderNote,
    machine,
    next: `The project is on ${machine.label} only. Start work there with studio_thread_launch {machine:"${machine.label}", machineProjectId:"${created.id}"}.`,
  };
});
