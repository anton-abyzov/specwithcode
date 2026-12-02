// @effect-diagnostics nodeBuiltinImport:off - the harness edits PATH and writes a shell script synchronously around a test.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";

/**
 * Counts the git processes the server really starts: a `git` earlier on PATH
 * logs its arguments and then runs the real one. Returns the argument lines
 * logged while `effect` ran.
 */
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
        `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexec '${realGit}' "$@"\n`,
        { mode: 0o755 },
      );
      const previousPath = process.env.PATH;
      process.env.PATH = `${directory}${NodePath.delimiter}${previousPath ?? ""}`;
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
        NodeFS.rmSync(directory, { recursive: true, force: true });
      }),
  );
