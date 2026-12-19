import { it as effectIt } from "@effect/vitest";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { describe, expect, it } from "vite-plus/test";

import * as OpenCodeRuntime from "./opencodeRuntime.ts";
import * as OpenCodeServerLedger from "./OpenCodeServerLedger.ts";

// A fake spawner records the command; no OpenCode process is launched.
function makeRuntime() {
  const spawned: Array<ChildProcess.StandardCommand> = [];
  const spawner = ChildProcessSpawner.make((command) => {
    if (!ChildProcess.isStandardCommand(command)) {
      return Effect.die("Expected a single OpenCode child process");
    }
    spawned.push(command);
    return Effect.succeed(
      ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(23456),
        exitCode: Effect.never,
        isRunning: Effect.succeed(true),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout: Stream.encodeText(
          Stream.make("opencode server listening on http://127.0.0.1:4097\n"),
        ),
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      }),
    );
  });
  return {
    spawned,
    layer: OpenCodeRuntime.layer.pipe(
      Layer.provide([
        Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
        OpenCodeServerLedger.layerTest,
      ]),
    ),
  };
}

const startServer = (
  runtime: ReturnType<typeof makeRuntime>,
  input: { readonly serverPassword?: string; readonly environment: Record<string, string> },
) =>
  Effect.gen(function* () {
    const service = yield* OpenCodeRuntime.OpenCodeRuntime;
    const server = yield* service.startOpenCodeServerProcess({
      binaryPath: "/opt/opencode/bin/opencode",
      directory: "/tmp/project",
      port: 4097,
      verify: () => Effect.succeed("1.14.19"),
      ...input,
    });
    const env = runtime.spawned[0]?.options.env as Record<string, string | undefined>;
    return { server, env };
  }).pipe(
    Effect.scoped,
    Effect.provide(runtime.layer),
    Effect.provideService(HostProcessPlatform, "linux"),
  );

describe("OpenCode 1.x server password", () => {
  effectIt.live("gives a spawned server with no configured password a random one", () =>
    Effect.gen(function* () {
      const first = yield* startServer(makeRuntime(), { environment: { PATH: "/usr/bin" } });
      const password = first.env.OPENCODE_SERVER_PASSWORD;
      expect(password).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(first.server.serverPassword).toBe(password);

      const second = yield* startServer(makeRuntime(), { environment: { PATH: "/usr/bin" } });
      expect(second.env.OPENCODE_SERVER_PASSWORD).not.toBe(password);
    }),
  );

  effectIt.live("keeps a configured password", () =>
    Effect.gen(function* () {
      const { server, env } = yield* startServer(makeRuntime(), {
        serverPassword: "configured-secret",
        environment: { PATH: "/usr/bin" },
      });
      expect(env.OPENCODE_SERVER_PASSWORD).toBe("configured-secret");
      expect(server.serverPassword).toBe("configured-secret");
    }),
  );

  it("adds nothing when a 2.x caller already set its own password", () => {
    expect(
      OpenCodeRuntime.spawnedOpenCodeServerPassword(
        { environment: { OPENCODE_PASSWORD: "two-x-secret" } },
        {},
      ),
    ).toBeUndefined();
    expect(OpenCodeRuntime.spawnedOpenCodeServerPassword({ environment: {} }, {})).toMatch(
      /^[A-Za-z0-9_-]{43}$/,
    );
  });
});
