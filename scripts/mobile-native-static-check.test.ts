import * as HostProcess from "@specweave-studio/shared/hostProcess";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";

import { runCommand } from "./mobile-native-static-check.ts";

const processHandle = (
  exitCode: Effect.Effect<ChildProcessSpawner.ExitCode, PlatformError.PlatformError>,
) =>
  ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode,
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    unref: Effect.succeed(Effect.void),
    stdin: Sink.drain,
    stdout: Stream.empty,
    stderr: Stream.empty,
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
  });

const provideSpawner = (spawn: ChildProcessSpawner.ChildProcessSpawner["Service"]["spawn"]) =>
  Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, ChildProcessSpawner.make(spawn));

const runSwiftLint = runCommand("swiftlint", ["lint", "--strict"], "/repo/apps/mobile").pipe(
  Effect.provideService(HostProcess.HostProcessPlatform, "linux"),
);

it.effect("reports non-zero exits without manufacturing a cause", () =>
  Effect.gen(function* () {
    const error = yield* runSwiftLint.pipe(
      Effect.provide(
        provideSpawner(() =>
          Effect.succeed(processHandle(Effect.succeed(ChildProcessSpawner.ExitCode(2)))),
        ),
      ),
      Effect.flip,
    );

    if (error._tag !== "NativeStaticCheckCommandError") {
      return assert.fail(`Unexpected error: ${error._tag}`);
    }
    assert.equal(error.command, "swiftlint");
    assert.equal(error.argumentCount, 2);
    assert.equal(error.cwd, "/repo/apps/mobile");
    assert.equal(error.shell, false);
    assert.equal(error.exitCode, 2);
    assert.notProperty(error, "cause");
    assert.notProperty(error, "args");
  }),
);
