import { describe, expect, it, vi } from "vite-plus/test";
import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";

vi.mock("@specweave-studio/client-runtime/state/runtime", () => ({
  createEnvironmentRpcCommand: (_runtime: unknown, options: { tag: string }) => options.tag,
  squashAtomCommandFailure: (result: { cause: unknown }) => result.cause,
}));
vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: null }));

const {
  folderlessAcceptFields,
  folderlessLinkProblem,
  folderlessPrepareFields,
  linkCandidates,
  linkCopyAsWorkers,
  previewMatch,
} = await import("./projectLink");

const EMPTY = { root: "folder" as const, repositories: [], skippedLinks: 0, truncated: false };
const REPO = {
  root: "repository" as const,
  repositories: [{ path: "", originKey: "github.com/team/research", worktrees: 0 }],
  skippedLinks: 0,
  truncated: false,
};
const member = (environmentId: string, projectId: string) => ({
  environmentId,
  projectId,
  coordinatorThreadId: `project-coordinator:${projectId}`,
});
const project = (environmentId: string, id: string, workspaceRoot: string | null) =>
  ({
    environmentId,
    id,
    title: "Research",
    workspaceRoot,
    workspaceSettings: { kind: "code" },
  }) as unknown as EnvironmentProject;

describe("linking a project with no folder in the app (1647)", () => {
  it("offers only copies with no folder for a project with no folder, and the reverse", () => {
    const projects = [
      project("m3", "folderless", null),
      project("m3", "with-folder", "/m3/Research"),
    ];
    const ids = (items: ReadonlyArray<EnvironmentProject>) => items.map((item) => item.id);
    const noScratch = () => null;
    expect(
      ids(linkCandidates(projects, project("m4", "here", null), noScratch as never, null)),
    ).toEqual(["folderless"]);
    expect(
      ids(
        linkCandidates(projects, project("m4", "here", "/m4/Research"), noScratch as never, null),
      ),
    ).toEqual(["with-folder"]);
  });

  it("matches two copies with no folder, never one with a folder", () => {
    expect(
      previewMatch(
        { fingerprint: EMPTY, folderless: true },
        { fingerprint: EMPTY, folderless: true },
      ).rootMatches,
    ).toBe(true);
    const mixed = previewMatch({ fingerprint: REPO }, { fingerprint: EMPTY, folderless: true });
    expect(mixed.rootMatches).toBe(false);
    expect(mixed.summary).toContain("One copy has no folder");
    // Two plain empty folders still do not match: only "no folder" skips the comparison.
    expect(previewMatch({ fingerprint: EMPTY }, { fingerprint: EMPTY }).rootMatches).toBe(false);
  });

  it("names the update a machine needs before it can link a project with no folder", () => {
    expect(
      folderlessLinkProblem({ folderless: true, supportsOptionalProjectFolder: undefined }),
    ).toBe("Update SpecWithCode on {machine} to link a project with no folder.");
    expect(
      folderlessLinkProblem({ folderless: true, supportsOptionalProjectFolder: true }),
    ).toBeNull();
    expect(
      folderlessLinkProblem({ folderless: false, supportsOptionalProjectFolder: undefined }),
    ).toBeNull();
  });

  it("carries the folderless fields through prepare and accept only when the kept copy has no folder", () => {
    expect(folderlessPrepareFields({ folderless: true })).toEqual({ optionalProjectFolder: true });
    expect(folderlessPrepareFields({})).toEqual({});
    expect(
      folderlessAcceptFields({ folderless: true, keptContent: { goal: "G", instructions: "I" } }),
    ).toEqual({ keptFolderless: true, keptContent: { goal: "G", instructions: "I" } });
    expect(folderlessAcceptFields({})).toEqual({});
  });

  it("links two copies with no folder end to end, sending the folderless fields", async () => {
    const preview = (environmentId: string, projectId: string) => ({
      member: member(environmentId, projectId),
      title: "Research",
      workspaceRoot: `/.specwithcode-no-folder/${projectId}`,
      folderless: true,
      logicalProject: null,
      coordinatorBinding: null,
      fingerprint: EMPTY,
      goal: "",
      instructions: "",
      notes: [],
      notesTruncated: false,
      lastCoordinatorActivityAt: null,
      keepRefusal: null,
      joinRefusal: null,
      equalCoordinators: true,
    });
    const ok = <A>(value: A) => Promise.resolve({ _tag: "Success" as const, value });
    const sent: Record<string, unknown> = {};
    const previews: Record<string, ReturnType<typeof preview>> = {
      m4: preview("m4", "source"),
      m3: preview("m3", "copy"),
    };
    const commands = {
      preview: vi.fn(({ environmentId }: { environmentId: string }) =>
        ok(previews[environmentId]!),
      ),
      prepare: vi.fn(({ input }: { input: Record<string, unknown> }) => {
        sent.prepare = input;
        return ok({
          operationId: "op",
          kept: member("m4", "source"),
          logicalProject: {
            id: "logical:1",
            title: "Research",
            coordinatorId: "coordinator:logical:1",
            members: [member("m4", "source")],
          },
          coordinatorBinding: { epoch: 0, state: "active" as const },
          fingerprint: EMPTY,
          adopted: true,
          folderless: true as const,
          keptContent: { goal: "Compare vector stores", instructions: "" },
        });
      }),
      accept: vi.fn(({ input }: { input: Record<string, unknown> }) => {
        sent.accept = input;
        return ok({ member: member("m3", "copy") });
      }),
      commit: vi.fn(() =>
        ok({ operationId: "op", logicalProject: {}, notesWritten: 0, replayed: false }),
      ),
    };
    const outcome = await linkCopyAsWorkers(
      commands as never,
      {
        kept: { environmentId: "m4", projectId: "source" },
        joining: { environmentId: "m3", projectId: "copy" },
        keptLabel: "M4",
        joiningLabel: "M3",
        newOperationId: () => "8d3c6f0e-1a2b-4c3d-8e4f-5a6b7c8d9e0f",
      } as never,
    );
    expect(outcome).toEqual({ status: "linked" });
    expect(sent.prepare).toMatchObject({ optionalProjectFolder: true });
    expect(sent.accept).toMatchObject({
      keptFolderless: true,
      keptContent: { goal: "Compare vector stores", instructions: "" },
    });
  });
});
