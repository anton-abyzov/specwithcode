import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { OrchestrationDispatchCommandError } from "./orchestrationDispatch.ts";
import {
  FilesystemBrowseError,
  FilesystemBrowseInput,
  FilesystemBrowseResult,
  FilesystemCreateDirectoryInput,
  FilesystemCreateDirectoryResult,
  folderNameProblem,
} from "./filesystem.ts";
import { ProjectCreateFailure, ProjectCreateNewInput, ProjectCreateNewResult } from "./project.ts";

describe("folderNameProblem", () => {
  it("accepts one ordinary folder name", () => {
    for (const name of ["clients", " spaced name ", ".config", "a.b", "über"]) {
      expect(folderNameProblem(name)).toBeNull();
    }
  });

  it("refuses names that are empty, a path, or too long", () => {
    for (const name of ["", "   ", ".", "..", "a/b", "a\\b", "../x", "a\u0000b", "x".repeat(256)]) {
      expect(folderNameProblem(name)).not.toBeNull();
    }
    expect(folderNameProblem("x".repeat(255))).toBeNull();
    // Counted in bytes, the way file systems do.
    expect(folderNameProblem("ü".repeat(128))).not.toBeNull();
  });

  it("adds what Windows refuses only for a Windows host", () => {
    for (const name of ["a:b", "what?", "a*b", "con", "NUL", "com1.txt", "trailing."]) {
      expect(folderNameProblem(name, true)).not.toBeNull();
      expect(folderNameProblem(name)).toBeNull();
    }
    expect(folderNameProblem("console", true)).toBeNull();
  });
});

describe("FilesystemBrowseError", () => {
  it("derives a stable message from browse context while retaining the cause", () => {
    const cause = new Error("sensitive filesystem detail");
    const error = new FilesystemBrowseError({
      cwd: "/workspace",
      partialPath: "./src/mai",
      failure: "read_directory_failed",
      parentPath: "/workspace/src",
      cause,
    });

    expect(error.message).toBe("Failed to browse filesystem path './src/mai' from '/workspace'.");
    expect(error.message).not.toContain(cause.message);
    expect(error.cause).toBe(cause);
  });

  it("keeps the server's own words for what went wrong", () => {
    const error = new FilesystemBrowseError({
      partialPath: "/missing/",
      failure: "read_directory_failed",
      parentPath: "/missing",
      message: "The folder '/missing' does not exist on this machine.",
    });
    expect(error.message).toBe("The folder '/missing' does not exist on this machine.");
  });

  it("decodes legacy message-only errors during rolling upgrades", () => {
    const decodeError = Schema.decodeUnknownSync(FilesystemBrowseError);
    const error = decodeError({
      _tag: "FilesystemBrowseError",
      message: "Legacy filesystem browse failure.",
    });

    expect(error.message).toBe("Legacy filesystem browse failure.");
    expect(error.partialPath).toBeUndefined();
    expect(error.failure).toBeUndefined();
  });
});

describe("browse results for New project", () => {
  const decodeResult = Schema.decodeUnknownSync(FilesystemBrowseResult);

  it("carries the server's outcome for the browsed folder and marks folder links", () => {
    const result = decodeResult({
      parentPath: "/home/me/Projects",
      entries: [
        { name: "shared", fullPath: "/home/me/Projects/shared", kind: "folder", link: true },
      ],
      outcome: { kind: "uses", path: "/home/me/Projects/app", because: "specweave" },
    });
    expect(result.outcome).toEqual({
      kind: "uses",
      path: "/home/me/Projects/app",
      because: "specweave",
    });
    expect(result.entries[0]?.link).toBe(true);
  });

  it("decodes an older server's result with no outcome, links or permission flag", () => {
    const result = decodeResult({ parentPath: "/home/me", entries: [] });
    expect(result.outcome).toBeUndefined();
    expect(result.unreadable).toBeUndefined();
  });

  it("types an unreadable folder instead of an empty listing", () => {
    expect(decodeResult({ parentPath: "/root", entries: [], unreadable: true }).unreadable).toBe(
      true,
    );
  });

  it("accepts a project name on browse, and an input without one", () => {
    const decodeInput = Schema.decodeUnknownSync(FilesystemBrowseInput);
    expect(decodeInput({ partialPath: "~/", projectName: "My app" }).projectName).toBe("My app");
    expect(decodeInput({ partialPath: "~/" }).projectName).toBeUndefined();
  });

  it("says a missing folder is missing without reading its message", () => {
    const error = Schema.decodeUnknownSync(FilesystemBrowseError)({
      _tag: "FilesystemBrowseError",
      failure: "read_directory_failed",
      missing: true,
      message: "The folder '/gone' does not exist on this machine.",
    });
    expect(error.missing).toBe(true);
  });
});

describe("New project create failures", () => {
  const decode = Schema.decodeUnknownSync(OrchestrationDispatchCommandError);

  it("decodes each typed reason with its folder and detail", () => {
    for (const reason of [
      "parent_missing",
      "permission_denied",
      "git_missing",
      "git_init_failed",
      "name_exhausted",
      "refused",
    ] as const) {
      const error = decode({
        _tag: "OrchestrationDispatchCommandError",
        message: "Could not create the project.",
        projectCreateFailure: { reason, folder: "/home/me/Projects", detail: "fatal: nope" },
      });
      expect(error.projectCreateFailure?.reason).toBe(reason);
      expect(error.projectCreateFailure?.folder).toBe("/home/me/Projects");
    }
  });

  it("decodes an older server's message-only failure", () => {
    const error = decode({
      _tag: "OrchestrationDispatchCommandError",
      message: "Failed to create the project folder.",
    });
    expect(error.projectCreateFailure).toBeUndefined();
    expect(error.message).toBe("Failed to create the project folder.");
  });
});

const decodeBrowseInput = Schema.decodeUnknownSync(FilesystemBrowseInput);
const decodeBrowseResult = Schema.decodeUnknownSync(FilesystemBrowseResult);
const decodeCreateDirectoryInput = Schema.decodeUnknownSync(FilesystemCreateDirectoryInput);
const decodeCreateDirectoryResult = Schema.decodeUnknownSync(FilesystemCreateDirectoryResult);
const decodeCreateNewInput = Schema.decodeUnknownSync(ProjectCreateNewInput);
const decodeCreateNewResult = Schema.decodeUnknownSync(ProjectCreateNewResult);
const decodeCreateFailure = Schema.decodeUnknownSync(ProjectCreateFailure);

// A folder named "trip notes " (trailing space) was trimmed on the wire,
// so the create asked for a folder that does not exist (1642).
describe("paths keep their exact spelling", () => {
  const spaced = "/Users/me/Projects/trip notes ";
  const odd = [spaced, "/Users/me/ leading", "/Users/me/café", "/Users/me/кафе 🚀/"];

  it("in a browse request, its result, its entries and its outcome", () => {
    for (const path of odd) {
      expect(decodeBrowseInput({ partialPath: path }).partialPath).toBe(path);
      const result = decodeBrowseResult({
        parentPath: path,
        homePath: path,
        entries: [{ name: "x ", fullPath: `${path}/x ` }],
        outcome: { kind: "creates", path: `${path}/quorum` },
      });
      expect(result.parentPath).toBe(path);
      expect(result.homePath).toBe(path);
      expect(result.entries[0]).toEqual({ name: "x ", fullPath: `${path}/x ` });
      expect(result.outcome?.path).toBe(`${path}/quorum`);
    }
  });

  it("in New folder, whose typed name is still trimmed", () => {
    const input = decodeCreateDirectoryInput({
      parentPath: spaced,
      name: "  clients  ",
    });
    expect(input).toEqual({ parentPath: spaced, name: "clients" });
    expect(decodeCreateDirectoryResult({ path: spaced }).path).toBe(spaced);
  });

  it("in a new project's parent, result and failure", () => {
    const input = decodeCreateNewInput({
      name: "  quorum ",
      parentPath: spaced,
    });
    expect(input.parentPath).toBe(spaced);
    expect(input.name).toBe("quorum");
    expect(
      decodeCreateNewResult({
        projectId: "p1",
        workspaceRoot: `${spaced}/quorum`,
      }).workspaceRoot,
    ).toBe(`${spaced}/quorum`);
    expect(decodeCreateFailure({ reason: "parent_missing", folder: spaced }).folder).toBe(spaced);
  });

  it("still refuses a blank path", () => {
    for (const partialPath of ["", "   "]) {
      expect(() => decodeBrowseInput({ partialPath })).toThrow();
    }
    expect(() => decodeCreateNewInput({ name: "quorum", parentPath: " " })).toThrow();
  });
});
