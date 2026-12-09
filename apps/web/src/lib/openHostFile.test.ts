import {
  EnvironmentAuthorizationError,
  LOOSE_FILE_REFUSAL,
  ProjectLooseFileError,
  type ProjectPathMatch,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  copyDestination,
  hostFileName,
  looseFileFailure,
  planHostFileOpen,
  rememberHostFileOpen,
  takeHostFileOpen,
} from "./openHostFile";

const match = (over: Partial<ProjectPathMatch>): ProjectPathMatch =>
  ({
    projectId: "p1",
    rootKind: "folder",
    rootPath: "/work/app",
    relativePath: "diagrams/plan.excalidraw",
    ...over,
  }) as ProjectPathMatch;

describe("planHostFileOpen", () => {
  it("opens a file under a project's own folder or managed workspace by its path in the project", () => {
    for (const rootKind of ["folder", "managed"] as const)
      expect(planHostFileOpen("/work/app/diagrams/plan.excalidraw", [match({ rootKind })])).toEqual(
        {
          kind: "project",
          projectId: "p1",
          relativePath: "diagrams/plan.excalidraw",
          root: null,
        },
      );
  });

  it("keeps the folder for a file under an extra folder or a worktree", () => {
    for (const rootKind of ["additional", "worktree"] as const)
      expect(
        planHostFileOpen("/wt/a/plan.excalidraw", [
          match({ rootKind, rootPath: "/wt/a", relativePath: "plan.excalidraw" }),
        ]),
      ).toMatchObject({ kind: "project", root: "/wt/a", relativePath: "plan.excalidraw" });
  });

  it("takes the server's first match, which is the deepest folder", () => {
    expect(
      planHostFileOpen("/work/app/x.excalidraw", [
        match({ projectId: "deep" as never }),
        match({}),
      ]),
    ).toMatchObject({ projectId: "deep" });
  });

  it("calls a file no project owns loose, and refuses another type", () => {
    expect(planHostFileOpen("/tmp/a.excalidraw", [])).toEqual({
      kind: "loose",
      path: "/tmp/a.excalidraw",
    });
    expect(planHostFileOpen("/tmp/a.json", []).kind).toBe("unsupported");
  });
});

describe("the open context", () => {
  it("is handed over once", () => {
    rememberHostFileOpen("p1", "a.excalidraw", { root: "/wt/a", origin: "Finder" });
    expect(takeHostFileOpen("p1", "b.excalidraw")).toBeNull();
    expect(takeHostFileOpen("p1", "a.excalidraw")).toEqual({ root: "/wt/a", origin: "Finder" });
    expect(takeHostFileOpen("p1", "a.excalidraw")).toBeNull();
  });
});

describe("copyDestination", () => {
  it("keeps the name, or numbers the copy when the name is taken", () => {
    expect(copyDestination("plan.excalidraw", [])).toBe(".specweave/artifacts/plan.excalidraw");
    expect(
      copyDestination("plan.excalidraw", [
        ".specweave/artifacts/Plan.excalidraw",
        ".specweave/artifacts/plan-2.excalidraw",
      ]),
    ).toBe(".specweave/artifacts/plan-3.excalidraw");
  });
});

describe("hostFileName", () => {
  it("reads the name from a path of either kind", () => {
    expect(hostFileName("/a/b/plan.excalidraw")).toBe("plan.excalidraw");
    expect(hostFileName("C:\\a\\plan.excalidraw")).toBe("plan.excalidraw");
  });

  it("keeps the board type on every name tried for a file named just .excalidraw", () => {
    expect(copyDestination(".excalidraw", [])).toBe(".specweave/artifacts/whiteboard.excalidraw");
    expect(copyDestination(".excalidraw", [".specweave/artifacts/whiteboard.excalidraw"])).toBe(
      ".specweave/artifacts/whiteboard-2.excalidraw",
    );
  });
});

describe("looseFileFailure", () => {
  it("keeps the server's own reason, and reads a refused session as a grant that ended", () => {
    expect(
      looseFileFailure(new ProjectLooseFileError({ failure: "conflict", message: "Changed." })),
    ).toEqual({ failure: "conflict", message: "Changed." });
    expect(
      looseFileFailure(
        new EnvironmentAuthorizationError({
          message: "anything",
          requiredScope: "filesystem:write",
        }),
      ),
    ).toEqual({ failure: "refused", message: LOOSE_FILE_REFUSAL });
    expect(looseFileFailure(new Error("socket closed")).failure).toBe("failed");
  });
});
