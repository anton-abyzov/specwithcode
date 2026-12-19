import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpServer } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";
import * as TestConsole from "effect/testing/TestConsole";

import * as EnvironmentAuth from "./auth/EnvironmentAuth.ts";
import * as ServerConfig from "./config.ts";
import * as ExternalLauncher from "./process/externalLauncher.ts";
import { presentStartupAccess } from "./serverRuntimeStartup.ts";

const TOKEN = "SERVICELOGTOKEN";

/** `serve` as the service runs it: headless, on loopback. */
const startupAccessOutput = (managedByServiceLauncher: boolean) =>
  Effect.gen(function* () {
    const issued: Array<string> = [];
    const config = Layer.effect(
      ServerConfig.ServerConfig,
      Effect.gen(function* () {
        const base = yield* ServerConfig.ServerConfig;
        return {
          ...base,
          mode: "web",
          host: "127.0.0.1",
          port: 8319,
          devUrl: undefined,
          startupPresentation: "headless",
          noBrowser: true,
        } satisfies ServerConfig.ServerConfig["Service"];
      }),
    ).pipe(
      Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "studio-service-output-" })),
    );
    yield* presentStartupAccess(managedByServiceLauncher).pipe(
      Effect.provide(
        Layer.mergeAll(
          config,
          Layer.mock(HttpServer.HttpServer)({
            address: NetAddress.inetAddressFromIpStringUnsafe("127.0.0.1", 8319),
          }),
          Layer.mock(EnvironmentAuth.EnvironmentAuth)({
            issueStartupPairingCredential: () =>
              Effect.sync(() => {
                issued.push(TOKEN);
                return {
                  id: "startup",
                  credential: TOKEN,
                  expiresAt: DateTime.toUtc(DateTime.nowUnsafe()),
                };
              }),
          }),
          Layer.mock(ExternalLauncher.ExternalLauncher)({}),
        ),
      ),
    );
    const output = (yield* TestConsole.logLines).map(String).join("\n");
    return { output, issued };
  }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, TestConsole.layer)));

it.effect("writes no startup token or pairing URL to the service's output (AC-10)", () =>
  Effect.gen(function* () {
    const service = yield* startupAccessOutput(true);
    expect(service.output).toContain("Connection string: http://127.0.0.1:8319");
    expect(service.output).toContain("specwithcode pair --owner");
    expect(service.output).not.toContain(TOKEN);
    expect(service.output).not.toMatch(/Token:|Pairing URL:|\/pair#token=/);
    // Nothing is even issued: no startup link waits unused in the database.
    expect(service.issued).toEqual([]);

    // `serve` in a terminal still prints the link there.
    const terminal = yield* startupAccessOutput(false);
    expect(terminal.output).toContain(`Pairing URL: http://127.0.0.1:8319/pair#token=${TOKEN}`);
    expect(terminal.issued).toEqual([TOKEN]);
  }),
);
