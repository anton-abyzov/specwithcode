// @effect-diagnostics nodeBuiltinImport:off - the harness edits PATH and writes a shell script synchronously around a test.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";

/**
 * Counts the git processes the server really starts: a `git` earlier on PATH
 * logs its arguments and then runs the real one. Returns the argument lines
 * logged while `effect` ran. The shim is a shell script, so tests that use it
 * skip Windows (`canCountGitProcesses`).
 */
export const canCountGitProcesses = process.platform !== "win32";

export const countingGitProcesses = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-git-count-"));
      const log = NodePath.join(directory, "calls.log");
      const realGit = (process.env.PATH ?? "")
        .split(NodePath.delimiter)
        .map((entry) => NodePath.join(entry, "git"))
        .find((candidate) => NodeFS.existsSync(candidate));
      if (realGit === undefined) throw new Error("git is not on PATH");
      NodeFS.writeFileSync(
        NodePath.join(directory, "git"),
        // Paths arrive through the environment, so no quoting of them is needed here.
        '#!/bin/sh\nprintf \'%s\\n\' "$*" >> "$STUDIO_GIT_COUNT_LOG"\nexec "$STUDIO_GIT_COUNT_REAL" "$@"\n',
        { mode: 0o755 },
      );
      const previousPath = process.env.PATH;
      process.env.PATH = `${directory}${NodePath.delimiter}${previousPath ?? ""}`;
      process.env.STUDIO_GIT_COUNT_LOG = log;
      process.env.STUDIO_GIT_COUNT_REAL = realGit;
      return { directory, log, previousPath };
    }),
    ({ log }) =>
      Effect.map(effect, (value) => ({
        value,
        calls: NodeFS.existsSync(log)
          ? NodeFS.readFileSync(log, "utf8").split("\n").filter(Boolean)
          : [],
      })),
    ({ directory, previousPath }) =>
      Effect.sync(() => {
        process.env.PATH = previousPath;
        delete process.env.STUDIO_GIT_COUNT_LOG;
        delete process.env.STUDIO_GIT_COUNT_REAL;
        NodeFS.rmSync(directory, { recursive: true, force: true });
      }),
  );
