import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import type * as ProcessRunner from "../processRunner.ts";
import { ProcessTimeoutError } from "../processRunner.ts";
import {
  BACKUP_PRUNE_TIMEOUT,
  makeBackupRetention,
  pruneIdentityOf,
  resolveBackupPruneHelper,
} from "./backupRetention.ts";

const SCRIPT = "/opt/app/runtime/studio-updater/state_backup_prune.py";

const result = (fields: Record<string, unknown>) => ({
  removed: [],
  kept: [],
  skipped: [],
  error: null,
  busy: false,
  removableBytes: 0,
  keptBytes: 0,
  plan: false,
  ...fields,
});

const output = (stdout: string, code = 0): ProcessRunner.ProcessRunOutput => ({
  stdout,
  stderr: "",
  code: code as ProcessRunner.ProcessRunOutput["code"],
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});

function retention(options: {
  readonly answer?: Effect.Effect<ProcessRunner.ProcessRunOutput, ProcessRunner.ProcessRunError>;
  readonly script?: string | null;
  readonly identity?: string | null;
}) {
  const calls: ProcessRunner.ProcessRunInput[] = [];
  const service = makeBackupRetention({
    identity: options.identity === undefined ? "m4" : options.identity,
    script: Effect.succeed(options.script === undefined ? SCRIPT : options.script),
    run: (input) => {
      calls.push(input);
      return options.answer ?? Effect.succeed(output(JSON.stringify(result({}))));
    },
  });
  return { calls, service };
}

describe("backup retention", () => {
  it.effect("runs this release's script for this identity and returns what it printed", () =>
    Effect.gen(function* () {
      const skipped = [{ name: "pre-a-20261202T230156Z", reason: "folder-is-a-link" }];
      const { calls, service } = retention({
        answer: Effect.succeed(
          output(JSON.stringify(result({ removed: ["pre-b-20261203T000000Z"], skipped }))),
        ),
      });
      const pruned = yield* service.prune;
      expect(pruned?.removed).toEqual(["pre-b-20261203T000000Z"]);
      expect(pruned?.skipped).toEqual(skipped);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.command).toBe("/usr/bin/python3");
      expect(calls[0]?.args).toEqual(["-B", "-E", "-s", SCRIPT, "--prune", "--identity", "m4"]);
      expect(calls[0]?.timeout).toBe(BACKUP_PRUNE_TIMEOUT);
      yield* service.plan;
      expect(calls[1]?.args).toEqual([
        "-B",
        "-E",
        "-s",
        SCRIPT,
        "--prune",
        "--plan",
        "--identity",
        "m4",
      ]);
    }),
  );

  it.effect("does nothing without a shipped script or a usable identity", () =>
    Effect.gen(function* () {
      for (const options of [{ script: null }, { identity: null }, { identity: "../m4" }]) {
        const { calls, service } = retention(options);
        expect(yield* service.prune).toBeNull();
        expect(calls).toEqual([]);
      }
    }),
  );

  it.effect("a script that fails, times out or prints no result never fails the sweep", () =>
    Effect.gen(function* () {
      const timedOut = retention({
        answer: Effect.fail(
          new ProcessTimeoutError({ command: "/usr/bin/python3", timeoutMs: 1, argumentCount: 7 }),
        ),
      });
      expect(yield* timedOut.service.prune).toBeNull();
      expect(
        yield* retention({ answer: Effect.succeed(output("Traceback", 1)) }).service.prune,
      ).toBeNull();
    }),
  );

  it.effect("the sweep's call runs at most once in 55 minutes", () =>
    Effect.gen(function* () {
      const { calls, service } = retention({});
      yield* service.pruneWhenDue;
      yield* service.pruneWhenDue;
      expect(calls).toHaveLength(1);
      yield* TestClock.adjust("54 minutes");
      yield* service.pruneWhenDue;
      expect(calls).toHaveLength(1);
      yield* TestClock.adjust("1 minute");
      yield* service.pruneWhenDue;
      expect(calls).toHaveLength(2);
    }),
  );

  it.effect("only an identity folder directly in the user's app home gets pruned", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const of = (stateDir: string) => pruneIdentityOf({ stateDir, userHome: "/Users/a", path });
      expect(of("/Users/a/.specwithcode/m4/userdata")).toBe("m4");
      expect(of("/Users/a/.specweave-studio/m1/userdata")).toBe("m1");
      // The desktop app, a sandbox base folder, a staging service: none.
      expect(of("/Users/a/.specwithcode/userdata")).toBeNull();
      expect(of("/tmp/sandbox/userdata")).toBeNull();
      expect(of("/Users/a/.specwithcode/stage/userdata")).toBeNull();
      expect(of("/Users/a/.specwithcode/backups/userdata")).toBeNull();
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("only a non-root service resolves a script beside its own entry point", () =>
    Effect.gen(function* () {
      const none = (input: { uid: number; entry: string; platform: string }) =>
        resolveBackupPruneHelper(input).pipe(Effect.orElseSucceed(() => null));
      expect(yield* none({ uid: 0, entry: "/opt/app/bin.mjs", platform: "darwin" })).toBeNull();
      expect(yield* none({ uid: 501, entry: "/opt/app/bin.mjs", platform: "win32" })).toBeNull();
      expect(yield* none({ uid: 501, entry: "bin.mjs", platform: "darwin" })).toBeNull();
      expect(
        yield* none({ uid: 501, entry: "/nonexistent-1767/bin.mjs", platform: "darwin" }),
      ).toBeNull();
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
