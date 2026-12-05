import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { OrchestrationProjectShell } from "./orchestrationProject.ts";
import { Project } from "./project.ts";
import { FOLDERLESS_WIRE_ROOT_PREFIX } from "./projectFolderWire.ts";

const base = {
  id: "project-1",
  title: "Research",
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-12-04T00:00:00.000Z",
  updatedAt: "2026-12-04T00:00:00.000Z",
};

describe("a project with no folder on the wire", () => {
  const encodeShell = Schema.encodeUnknownSync(OrchestrationProjectShell);
  const decodeShell = Schema.decodeUnknownSync(OrchestrationProjectShell);

  it("sends older clients a string folder marked folderless", () => {
    const encoded = encodeShell({
      ...base,
      workspaceRoot: null,
      managedWorkspaceRoot: "/data/project-workspaces/project-1",
    }) as Record<string, unknown>;
    expect(encoded.workspaceRoot).toBe("/data/project-workspaces/project-1");
    expect(encoded.folderless).toBe(true);
    expect("managedWorkspaceRoot" in encoded).toBe(false);
  });

  it("decodes that form back to no folder", () => {
    const decoded = decodeShell({
      ...base,
      workspaceRoot: "/data/project-workspaces/project-1",
      folderless: true,
    });
    expect(decoded.workspaceRoot).toBeNull();
    expect(decoded.managedWorkspaceRoot).toBe("/data/project-workspaces/project-1");
  });

  it("never encodes null, even when the managed folder is unknown", () => {
    const encoded = encodeShell({ ...base, workspaceRoot: null }) as Record<string, unknown>;
    expect(encoded.workspaceRoot).toBe(`${FOLDERLESS_WIRE_ROOT_PREFIX}project-1`);
    const decoded = decodeShell(encoded);
    expect(decoded.workspaceRoot).toBeNull();
    expect(decoded.managedWorkspaceRoot).toBeUndefined();
  });

  it("accepts a plain null", () => {
    expect(decodeShell({ ...base, workspaceRoot: null }).workspaceRoot).toBeNull();
  });

  it("leaves a project with a folder as it is", () => {
    const wire = { ...base, workspaceRoot: "/repo", deletedAt: null };
    const decoded = Schema.decodeUnknownSync(Project)(wire);
    expect(decoded.workspaceRoot).toBe("/repo");
    expect(Schema.encodeUnknownSync(Project)(decoded)).toEqual(wire);
  });

  it("round-trips a list of full projects", () => {
    const projects = Schema.Array(Project);
    const encoded = Schema.encodeUnknownSync(projects)([
      { ...base, workspaceRoot: null, managedWorkspaceRoot: "/m/project-1", deletedAt: null },
    ]) as ReadonlyArray<Record<string, unknown>>;
    expect(encoded[0]?.workspaceRoot).toBe("/m/project-1");
    expect(Schema.decodeUnknownSync(projects)(encoded)[0]?.workspaceRoot).toBeNull();
  });
});
