/**
 * studio_project_add_to_machine for a project with no folder (1647): there is no
 * repository to clone and no folder to copy, so the copy there is made with no
 * folder and linked. Its identity, goal and instructions come with the link; its
 * memory follows through linked memory sync. Nothing scans or copies a folder.
 *
 * A machine that does not say `optionalProjectFolder` is refused before anything
 * is created there or written here, with the update it needs.
 */
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import {
  OrchestratorMcpFailure,
  type OrchestratorMcpMachineRef,
  Project,
  ProjectLinkAcceptResult,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as RemoteWorkers from "../../../fleet/RemoteWorkers.ts";
import { randomUuidV4 } from "../../../orchestration-v2/RandomUuid.ts";
import { folderlessLinkUpdateMessage } from "../../../project/folderlessLink.ts";
import * as ProjectLink from "../../../project/ProjectLink.ts";

const CREATE_TIMEOUT_MS = 60 * 1_000;
const LINK_TIMEOUT_MS = 60 * 1_000;

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

/** A machine that links copies with no folder, and keeps its own coordinator when one joins. */
const SaysFolderlessLinks = Schema.Struct({
  features: Schema.Struct({
    optionalProjectFolder: Schema.Literal(true),
    equalCoordinators: Schema.Literal(true),
  }),
});

/** Whether `machine` links copies with no folder. One that does not answer is treated as older. */
export const peerLinksFolderless = (
  remote: Pick<RemoteWorkers.RemoteWorkersShape, "proxy">,
  machine: OrchestratorMcpMachineRef,
): Effect.Effect<boolean> =>
  remote.proxy({ machine, tool: "orchestrator_capabilities", arguments: {} }).pipe(
    Effect.map((answer) => Option.isSome(Schema.decodeUnknownOption(SaysFolderlessLinks)(answer))),
    Effect.orElseSucceed(() => false),
  );

export interface AddFolderlessResult {
  readonly machine: OrchestratorMcpMachineRef;
  readonly projectId: Project["id"];
  readonly title: string;
  readonly workspaceRoot: null;
  readonly linked: true;
  readonly next: string;
}

export interface AddFolderlessInput {
  readonly remote: Pick<RemoteWorkers.RemoteWorkersShape, "proxy">;
  readonly project: Project;
  readonly machine: OrchestratorMcpMachineRef;
  readonly title?: string | undefined;
}

/**
 * Typed in full and given `remote` by its caller: with its requirements inferred, the
 * server layer's grew past what the checker resolves and it lost a provided service.
 */
export const addFolderlessProjectToMachine: (
  input: AddFolderlessInput,
) => Effect.Effect<AddFolderlessResult, OrchestratorMcpFailure> = Effect.fn(
  "mcp.addFolderlessProjectToMachine",
)(function* (input: AddFolderlessInput) {
  const { project, machine } = input;
  if (isPersonalAssistantProject(project))
    return yield* invalid("A personal assistant is not added to other machines.");
  const listedThere = project.workspaceSettings?.logicalProject?.members.find(
    (member) => member.environmentId === machine.environmentId,
  )?.projectId;
  if (listedThere != null)
    return yield* invalid(
      `This project is already on ${machine.label} as ${listedThere}. Launch there with machineProjectId:"${listedThere}".`,
    );
  const { remote } = input;
  // Checked before anything is created there or written here (AC-02).
  if (!(yield* peerLinksFolderless(remote, machine)))
    return yield* invalid(folderlessLinkUpdateMessage(machine.label));
  const link = Option.getOrUndefined(yield* Effect.serviceOption(ProjectLink.ProjectLink));
  if (link === undefined) return yield* invalid("This machine cannot link projects.");

  const created = yield* remote
    .proxy({
      machine,
      tool: "studio_project_create",
      arguments: {
        title: input.title ?? project.title,
        noFolder: true,
        ...(project.workspaceSettings?.origin === "automated" ? { origin: "automated" } : {}),
      },
      timeoutMs: CREATE_TIMEOUT_MS,
    })
    .pipe(
      Effect.flatMap((answer) =>
        Schema.decodeUnknownEffect(Project)(answer).pipe(
          Effect.mapError(() =>
            invalid(
              `${machine.label} made the project but sent an answer this machine could not read. studio_machine_list shows its projects there.`,
            ),
          ),
        ),
      ),
    );

  const operationId = yield* randomUuidV4;
  const linked = Effect.gen(function* () {
    const prepared = yield* link.prepare({
      operationId,
      projectId: project.id,
      equalCoordinators: true,
      optionalProjectFolder: true,
      joining: {
        environmentId: machine.environmentId,
        projectId: created.id,
        coordinatorThreadId: ThreadId.make(`project-coordinator:${created.id}`),
      },
    });
    const answer = yield* remote.proxy({
      machine,
      tool: "studio_project_link_accept",
      arguments: {
        operationId,
        projectId: created.id,
        kept: prepared.kept,
        logicalProject: prepared.logicalProject,
        coordinatorBinding: prepared.coordinatorBinding,
        keptFingerprint: prepared.fingerprint,
        ...(prepared.sharedIcon ? { sharedIcon: prepared.sharedIcon } : {}),
        ...(prepared.folderless ? { keptFolderless: true } : {}),
        ...(prepared.keptContent ? { keptContent: prepared.keptContent } : {}),
        equalCoordinators: true,
      },
      timeoutMs: LINK_TIMEOUT_MS,
    });
    const accepted = yield* Schema.decodeUnknownEffect(ProjectLinkAcceptResult)(answer);
    yield* link.commit({
      operationId,
      projectId: project.id,
      joining: accepted.member,
      notes: [],
    });
  });
  yield* linked.pipe(
    Effect.mapError((error) =>
      invalid(
        `${machine.label} has the project as ${created.id}, but it was not linked: ${error.message} It is listed as a separate project until you link it: open its menu in the sidebar and choose Link….`,
      ),
    ),
  );
  return {
    machine,
    projectId: created.id,
    title: created.title,
    workspaceRoot: null,
    linked: true,
    next: `Launch there with studio_thread_launch {machine:"${machine.label}", machineProjectId:"${created.id}"}. Its memory notes arrive with the next linked sync, within a minute.`,
  } satisfies AddFolderlessResult;
});
