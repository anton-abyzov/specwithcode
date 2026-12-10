import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { HostProcessArchitecture, HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { vi } from "vite-plus/test";

const identityAccess = vi.hoisted(() => ({ calls: 0 }));
// Test collection without reading the machine's real native-provider account files.
vi.mock("./Identify.ts", async () => {
  const Effect = await import("effect/Effect");
  return {
    getTelemetryIdentifier: Effect.sync(() => {
      identityAccess.calls += 1;
      return "test-identity";
    }),
  };
});

import * as ServerConfig from "../config.ts";
import * as AnalyticsService from "./AnalyticsService.ts";

const SentBatch = Schema.fromJsonString(
  Schema.Struct({
    batch: Schema.Array(Schema.Struct({ uuid: Schema.String })),
  }),
);

/**
 * HTTP client that reads each batch, then fails as if the connection dropped
 * before the response arrived. PostHog stores these batches, so the server
 * must not send them forever.
 */
const layerAcceptThenFailClient = (batches: Array<ReadonlyArray<{ readonly uuid: string }>>) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.gen(function* () {
        if (request.body._tag === "Uint8Array") {
          const body = yield* Schema.decodeEffect(SentBatch)(
            new TextDecoder().decode(request.body.body),
          ).pipe(Effect.orDie);
          batches.push(body.batch);
        }
        return yield* new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request, cause: "connection reset" }),
        });
      }),
    ),
  );

it.layer(NodeServices.layer)("AnalyticsService test", (it) => {
  it.effect("a batch that keeps failing is retried with backoff, then dropped", () =>
    Effect.gen(function* () {
      const batches: Array<ReadonlyArray<{ readonly uuid: string }>> = [];
      const layerRuntime = AnalyticsService.layer.pipe(
        Layer.provideMerge(
          ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "studio-telemetry-retry-" }),
        ),
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              STUDIO_TELEMETRY_ENABLED: true,
              STUDIO_POSTHOG_KEY: "phc_test_key",
              STUDIO_POSTHOG_HOST: "http://localhost",
            }),
          ),
        ),
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(HostProcessPlatform, "win32"),
            Layer.succeed(HostProcessArchitecture, "x64"),
            layerAcceptThenFailClient(batches),
          ),
        ),
      );

      yield* Effect.gen(function* () {
        const analytics = yield* AnalyticsService.AnalyticsService;
        assert.deepEqual(analytics.configuration, {
          productUsageEnabled: true,
          productUsageDestinationConfigured: true,
        });
        for (let index = 0; index < 20; index += 1) {
          yield* analytics.record("test.retry", { index });
        }
        // Before the fix this loop sent the batch about once a second.
        for (let second = 0; second < 600; second += 1) {
          yield* TestClock.adjust("1 second");
        }
      }).pipe(Effect.provide(layerRuntime));

      assert.equal(batches.length, 5);
      const uuids = batches.map((batch) => batch.map((event) => event.uuid).join(","));
      assert.equal(new Set(uuids).size, 1, "every retry carries the same uuids");
      assert.equal(new Set(batches[0]?.map((event) => event.uuid)).size, 20);
    }),
  );

  it.effect("does not send batch requests when telemetry is disabled", () =>
    Effect.gen(function* () {
      const identityCallsBefore = identityAccess.calls;
      const capturedPaths: Array<string> = [];
      const layerServerConfig = ServerConfig.ServerConfig.layerTest(process.cwd(), {
        prefix: "studio-telemetry-disabled-",
      });
      const layerTelemetry = AnalyticsService.layer.pipe(Layer.provideMerge(layerServerConfig));
      const layerConfig = ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          STUDIO_TELEMETRY_ENABLED: false,
          STUDIO_POSTHOG_KEY: "phc_test_key",
          STUDIO_POSTHOG_HOST: "http://localhost",
        }),
      );
      const layerBatchServer = HttpServer.serve(
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          capturedPaths.push(request.url);
          return HttpServerResponse.jsonUnsafe({});
        }),
      );
      const layerRuntime = layerTelemetry.pipe(
        Layer.provide(layerConfig),
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(HostProcessPlatform, "linux"),
            Layer.succeed(HostProcessArchitecture, "arm64"),
          ),
        ),
        Layer.provideMerge(NodeHttpServer.layerTest),
      );

      yield* Effect.gen(function* () {
        yield* Layer.launch(layerBatchServer).pipe(Effect.forkScoped);
        const analytics = yield* AnalyticsService.AnalyticsService;
        yield* analytics.record("test.disabled", { index: 1 });
        yield* analytics.flush;
        assert.deepEqual(analytics.configuration, {
          productUsageEnabled: false,
          productUsageDestinationConfigured: true,
        });
      }).pipe(Effect.provide(layerRuntime));

      assert.deepEqual(capturedPaths, []);
      assert.equal(
        identityAccess.calls,
        identityCallsBefore,
        "disabled telemetry must not access native provider identity",
      );
    }),
  );
  it.effect("does not access provider identity when collection has no destination", () =>
    Effect.gen(function* () {
      const identityCallsBefore = identityAccess.calls;
      const batches: Array<ReadonlyArray<{ readonly uuid: string }>> = [];
      const runtime = AnalyticsService.layer.pipe(
        Layer.provide(
          ServerConfig.ServerConfig.layerTest(process.cwd(), {
            prefix: "studio-telemetry-unconfigured-",
          }),
        ),
        Layer.provide(
          ConfigProvider.layer(ConfigProvider.fromUnknown({ STUDIO_TELEMETRY_ENABLED: true })),
        ),
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(HostProcessPlatform, "linux"),
            Layer.succeed(HostProcessArchitecture, "arm64"),
            layerAcceptThenFailClient(batches),
          ),
        ),
      );
      yield* Effect.gen(function* () {
        const analytics = yield* AnalyticsService.AnalyticsService;
        yield* analytics.record("test.unconfigured");
        yield* analytics.flush;
        assert.deepEqual(analytics.configuration, {
          productUsageEnabled: false,
          productUsageDestinationConfigured: false,
        });
      }).pipe(Effect.provide(runtime));
      assert.equal(identityAccess.calls, identityCallsBefore);
      assert.deepEqual(batches, []);
    }),
  );
});
