import {
  EnvironmentId,
  OrchestratorMcpFailure,
  type Project,
  ProjectId,
  type ProjectLinkAcceptInput,
} from "@specweave-studio/contracts";
import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";

import * as RemoteWorkers from "../../../fleet/RemoteWorkers.ts";
import { machine, removeCheckouts } from "../../../project/ProjectLink.testkit.ts";
import { addFolderlessProjectToMachine, peerLinksFolderless } from "./addFolderlessToMachine.ts";

afterEach(removeCheckouts);

const M3 = { id: "m3", label: "M3", environmentId: EnvironmentId.make("m3") };

/**
 * The M4 keeps "Research", a project with no folder; the M3 is reached through a fake
 * fleet whose tools run the M3's real link service. `features` is what the M3 says.
 */
const setup = (features: Record<string, unknown>) => {
  const m4 = machine("m4");
  const m3 = machine("m3");
  const added = m4.add("research", "/unused", { goal: "Compare vector stores" });
  const project = { ...added, title: "Research", workspaceRoot: null } as Project;
  m4.projects.set(project.id, project);
  const tools: string[] = [];
  const remote = {
    ...RemoteWorkers.RemoteWorkers.defaultValue(),
    enabled: true,
    proxy: (input: { readonly tool: string; readonly arguments: Record<string, unknown> }) =>
      Effect.suspend((): Effect.Effect<unknown, OrchestratorMcpFailure> => {
        tools.push(input.tool);
        if (input.tool === "orchestrator_capabilities") return Effect.succeed({ features });
        if (input.tool === "studio_project_create") {
          expect(input.arguments).toMatchObject({ title: "Research", noFolder: true });
          expect(input.arguments).not.toHaveProperty("workspaceRoot");
          const made = m3.add("research-copy", "/unused");
          const copy = { ...made, title: "Research", workspaceRoot: null } as Project;
          m3.projects.set(copy.id, copy);
          // The wire form a folderless project travels in.
          return Effect.succeed({
            ...copy,
            workspaceRoot: "/.specwithcode-no-folder/research-copy",
            folderless: true,
          });
        }
        if (input.tool === "studio_project_link_accept")
          return Effect.promise(() =>
            m3.run((service) => service.accept(input.arguments as ProjectLinkAcceptInput)),
          );
        return Effect.die(`unexpected tool ${input.tool}`);
      }),
  } as unknown as RemoteWorkers.RemoteWorkersShape;
  const run = () =>
    Effect.runPromiseExit(
      addFolderlessProjectToMachine({ project, machine: M3 }).pipe(
        Effect.provide(Layer.merge(m4.layer, Layer.succeed(RemoteWorkers.RemoteWorkers, remote))),
      ),
    );
  return { m4, m3, project, tools, remote, run };
};

describe("studio_project_add_to_machine for a project with no folder (1647)", () => {
  it("makes a copy with no folder there and links it: no clone, no folder copy", async () => {
    const env = setup({ optionalProjectFolder: true, equalCoordinators: true });
    const exit = await env.run();
    if (Exit.isFailure(exit)) throw new Error(String(exit.cause));
    if (!Exit.isSuccess(exit)) return;
    expect(exit.value).toMatchObject({
      projectId: ProjectId.make("research-copy"),
      workspaceRoot: null,
      linked: true,
    });
    // Only these: nothing was cloned, scanned or copied.
    expect(env.tools).toEqual([
      "orchestrator_capabilities",
      "studio_project_create",
      "studio_project_link_accept",
    ]);
    const kept = env.m4.projects.get(env.project.id)!;
    const copy = env.m3.projects.get("research-copy")!;
    expect(copy.workspaceRoot).toBeNull();
    expect(copy.workspaceSettings?.logicalProject?.id).toBe(
      kept.workspaceSettings?.logicalProject?.id,
    );
    expect(copy.workspaceSettings?.goal).toBe("Compare vector stores");
    expect(
      kept.workspaceSettings?.logicalProject?.members.map((member) => member.projectId),
    ).toEqual([ProjectId.make("research"), ProjectId.make("research-copy")]);
  });

  it("refuses an older machine with an upgrade message before creating or writing anything", async () => {
    // 1.1.42: it makes projects with no folder, but its link refuses them.
    const env = setup({ projectCreateNoFolder: true, equalCoordinators: true });
    const exit = await env.run();
    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(Exit.isFailure(exit) ? exit.cause : "")).toContain(
      "M3 runs an older SpecWithCode that cannot link one. Update SpecWithCode on M3",
    );
    expect(env.tools).toEqual(["orchestrator_capabilities"]);
    expect(env.m3.projects.size).toBe(0);
    expect(env.m4.ownershipModes).toEqual([]);
  });

  it("treats a machine that does not answer as older", async () => {
    const remote = {
      proxy: () =>
        Effect.fail(new OrchestratorMcpFailure({ code: "machine_unreachable", message: "off" })),
    } as unknown as RemoteWorkers.RemoteWorkersShape;
    expect(await Effect.runPromise(peerLinksFolderless(remote, M3))).toBe(false);
  });
});
