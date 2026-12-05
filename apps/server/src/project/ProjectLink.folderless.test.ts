import { type Project, ProjectId } from "@specweave-studio/contracts";
import { afterEach, describe, expect, it } from "@effect/vitest";

import { orchestratorFeatures } from "../mcp/orchestratorFeatures.ts";
import { EMPTY_LINK_FINGERPRINT, folderlessLinkRoot } from "./folderlessLink.ts";
import { checkout, machine, operationId, removeCheckouts } from "./ProjectLink.testkit.ts";

afterEach(removeCheckouts);

/** Two copies of a project with no folder: "Research" on the M4 and its new copy on the M3. */
const folderlessPair = (options: { readonly joiningFolder?: boolean } = {}) => {
  const m4 = machine("m4");
  const m3 = machine("m3");
  const kept = m4.add("research-m4", "/unused", {
    goal: "Compare vector stores",
    instructions: "Cite every benchmark.",
  });
  m4.projects.set(kept.id, { ...kept, workspaceRoot: null } as Project);
  const joining = m3.add(
    "research-m3",
    options.joiningFolder === true ? checkout("git@github.com:anton/research.git") : "/unused",
  );
  if (options.joiningFolder !== true)
    m3.projects.set(joining.id, { ...joining, workspaceRoot: null } as Project);
  m4.notes(kept.id).set("decisions.md", { content: "Use pgvector first.", revision: 1 });
  return { m4, m3, kept: m4.member("research-m4"), joining: m3.member("research-m3") };
};

/** Prepare here, accept there, commit here, as a caller that checked optionalProjectFolder. */
const linkFolderless = async (pair: ReturnType<typeof folderlessPair>) => {
  const prepared = await pair.m4.run((service) =>
    service.prepare({
      operationId,
      projectId: pair.kept.projectId,
      joining: pair.joining,
      optionalProjectFolder: true,
    }),
  );
  const accepted = await pair.m3.run((service) =>
    service.accept({
      operationId,
      projectId: pair.joining.projectId,
      kept: prepared.kept,
      logicalProject: prepared.logicalProject,
      coordinatorBinding: prepared.coordinatorBinding,
      keptFingerprint: prepared.fingerprint,
      ...(prepared.folderless ? { keptFolderless: true as const } : {}),
      ...(prepared.keptContent ? { keptContent: prepared.keptContent } : {}),
    }),
  );
  const committed = await pair.m4.run((service) =>
    service.commit({
      operationId,
      projectId: pair.kept.projectId,
      joining: accepted.member,
      notes: [],
    }),
  );
  return { prepared, accepted, committed };
};

describe("ProjectLink with no folder (1647)", () => {
  it("advertises optionalProjectFolder to other machines", () => {
    expect(orchestratorFeatures({ maxLiveChildTasks: 1, maxDepth: 1 })).toMatchObject({
      optionalProjectFolder: true,
    });
  });

  it("previews a copy with no folder by a placeholder and an empty fingerprint", async () => {
    const pair = folderlessPair();
    const preview = await pair.m4.run((service) =>
      service.preview({ projectId: pair.kept.projectId }),
    );
    expect(preview.folderless).toBe(true);
    expect(preview.workspaceRoot).toBe(folderlessLinkRoot("research-m4"));
    expect(preview.fingerprint).toEqual(EMPTY_LINK_FINGERPRINT);
    expect(preview.goal).toBe("Compare vector stores");
    expect(preview.notes.map((note) => note.name)).toEqual(["decisions.md"]);
  });

  it("links two copies with no folder: one identity, no folders listed, goal and instructions taken", async () => {
    const pair = folderlessPair();
    const { prepared, accepted, committed } = await linkFolderless(pair);
    expect(prepared.folderless).toBe(true);
    expect(prepared.fingerprint).toEqual(EMPTY_LINK_FINGERPRINT);
    expect(prepared.keptContent).toEqual({
      goal: "Compare vector stores",
      instructions: "Cite every benchmark.",
    });
    expect(accepted.logicalProject.id).toBe(prepared.logicalProject.id);
    expect(committed.logicalProject.members.map((member) => member.projectId)).toEqual([
      ProjectId.make("research-m4"),
      ProjectId.make("research-m3"),
    ]);
    // No member names a folder: neither copy has one.
    expect(committed.logicalProject.members.every((member) => !member.workspaceRoot)).toBe(true);
    const joined = pair.m3.projects.get(pair.joining.projectId)!;
    expect(joined.workspaceRoot).toBeNull();
    expect(joined.workspaceSettings?.logicalProject?.id).toBe(prepared.logicalProject.id);
    expect(joined.workspaceSettings?.goal).toBe("Compare vector stores");
    expect(joined.workspaceSettings?.instructions).toBe("Cite every benchmark.");
    expect(pair.m3.ownershipModes).toEqual(["join-as-member"]);
  });

  it("keeps the joining copy's own goal and instructions", async () => {
    const pair = folderlessPair();
    const joining = pair.m3.projects.get(pair.joining.projectId)!;
    pair.m3.projects.set(pair.joining.projectId, {
      ...joining,
      workspaceSettings: { ...joining.workspaceSettings!, goal: "Its own goal" },
    });
    await linkFolderless(pair);
    const joined = pair.m3.projects.get(pair.joining.projectId)!;
    expect(joined.workspaceSettings?.goal).toBe("Its own goal");
    expect(joined.workspaceSettings?.instructions).toBe("");
  });

  it("refuses a caller that did not check the other machine, before writing anything", async () => {
    const pair = folderlessPair();
    const error = await pair.m4.fails(
      pair.m4.run((service) =>
        service.prepare({
          operationId,
          projectId: pair.kept.projectId,
          joining: pair.joining,
        }),
      ),
    );
    expect(error.code).toBe("needs_update");
    expect(error.message).toContain("Update SpecWithCode there");
    // The kept copy did not adopt an identity it could not finish.
    expect(pair.m4.ownershipModes).toEqual([]);
    expect(
      pair.m4.projects.get(pair.kept.projectId)!.workspaceSettings?.logicalProject,
    ).toBeUndefined();
  });

  it("refuses to link a copy with no folder and a folder-backed copy, both ways", async () => {
    const pair = folderlessPair({ joiningFolder: true });
    const prepared = await pair.m4.run((service) =>
      service.prepare({
        operationId,
        projectId: pair.kept.projectId,
        joining: pair.joining,
        optionalProjectFolder: true,
      }),
    );
    const accept = (keptFolderless: boolean) =>
      pair.m3.fails(
        pair.m3.run((service) =>
          service.accept({
            operationId,
            projectId: pair.joining.projectId,
            kept: prepared.kept,
            logicalProject: prepared.logicalProject,
            coordinatorBinding: prepared.coordinatorBinding,
            keptFingerprint: prepared.fingerprint,
            ...(keptFolderless ? { keptFolderless: true as const } : {}),
          }),
        ),
      );
    const fromFolderless = await accept(true);
    expect(fromFolderless.code).toBe("repository_mismatch");
    expect(fromFolderless.message).toContain("The other copy has no folder");
    expect(pair.m3.ownershipModes).toEqual([]);

    // A folderless joining copy refuses a kept copy that has a folder.
    const other = folderlessPair();
    const error = await other.m3.fails(
      other.m3.run((service) =>
        service.accept({
          operationId,
          projectId: other.joining.projectId,
          kept: prepared.kept,
          logicalProject: prepared.logicalProject,
          coordinatorBinding: prepared.coordinatorBinding,
          keptFingerprint: prepared.fingerprint,
        }),
      ),
    );
    expect(error.code).toBe("repository_mismatch");
    expect(error.message).toContain("This copy has no folder");
  });

  it("still refuses to fingerprint a project with no folder", async () => {
    const pair = folderlessPair();
    const error = await pair.m4.fails(
      pair.m4.run((service) => service.fingerprint({ projectId: pair.kept.projectId })),
    );
    expect(error.code).toBe("invalid");
  });
});
