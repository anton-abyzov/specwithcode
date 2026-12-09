/**
 * Isolated proof for a Gemini CLI instance (1717 AC-02, AC-05, AC-09): the
 * instance's Vertex AI project and location reach the agent process on the
 * sign-in path and the chat path, and a sign-out in the app still refuses a
 * session after a restart. Everything runs on a new test data folder with a
 * mock ACP agent; no real Gemini CLI, `.gemini`, ADC or keychain is touched.
 * Project ids are placeholders.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  AcpRegistrySettings,
  ProviderSetupError,
  type ServerProvider,
  ProviderInstanceId,
  ProviderSessionId,
  ThreadId,
} from "@specweave-studio/contracts";
import { resolveSelfInvocation } from "@specweave-studio/shared/nodeRuntime";
import * as Crypto from "effect/Crypto";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientResponse } from "effect/http";
import { ChildProcessSpawner } from "effect/process";

import * as ServerConfig from "../../config.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as IdAllocator from "../../orchestration-v2/IdAllocator.ts";
import { ProviderAdapterV2RuntimePolicy } from "../../orchestration-v2/ProviderAdapter.ts";
import {
  AcpRegistryAdapterV2Driver,
  makeAcpRegistryAdapterV2,
} from "../../orchestration-v2/Adapters/AcpRegistryAdapterV2.ts";
import { mergeProviderInstanceEnvironment } from "../ProviderInstanceEnvironment.ts";
import { makeAcpRegistryAuth } from "./AcpRegistryAuth.ts";
import * as AcpRegistrySupport from "./AcpRegistrySupport.ts";
import { clearSignedOut, isSignedOut, markSignedOut } from "./AcpSignedOutRecord.ts";
import { withSignedOutRecord } from "./AcpRegistryCredentialSettings.ts";

const registryUrl = "https://registry.test/registry.json";
const decodeAdapterSettings = Schema.decodeUnknownEffect(AcpRegistryAdapterV2Driver.configSchema);
const decodeAuthSettings = Schema.decodeSync(AcpRegistrySettings);

const binary = { archive: "https://registry.test/unused", cmd: "fixture-agent", args: [] };
const layerTest = Layer.mergeAll(
  NodeServices.layer,
  IdAllocator.layer,
  ServerConfig.layerTest(process.cwd(), { prefix: "studio-gemini-signed-out-" }).pipe(
    Layer.provide(NodeServices.layer),
  ),
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json({
            version: "1.0.0",
            agents: [
              {
                id: "fixture-agent",
                name: "Fixture Agent",
                version: "1.0.0",
                description: "Gemini CLI stand-in",
                distribution: {
                  binary: {
                    "darwin-aarch64": binary,
                    "linux-x86_64": binary,
                    "windows-x86_64": { ...binary, cmd: "fixture-agent.exe" },
                  },
                },
              },
            ],
          }),
        ),
      ),
    ),
  ),
  ServerSettings.layerTest(),
);

const instanceId = ProviderInstanceId.make("acpRegistry_gemini_vertex_test");
/** What the instance saved in Settings > Providers, over what the machine has. */
const instanceVertex = [
  { name: "GOOGLE_CLOUD_PROJECT", value: "placeholder-project-a", sensitive: false },
  { name: "GOOGLE_CLOUD_LOCATION", value: "us-central1", sensitive: false },
];
const machine: NodeJS.ProcessEnv = {
  PATH: process.env.PATH,
  HOME: "/home/test",
  GOOGLE_CLOUD_PROJECT: "placeholder-machine-project",
  GOOGLE_CLOUD_LOCATION: "global",
};
// The driver builds one process environment and gives it to sign-in and chat alike.
const processEnvironment = mergeProviderInstanceEnvironment(instanceVertex, machine);

const harness = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const path = yield* Path.Path;
  const serverConfig = yield* ServerConfig.ServerConfig;
  const mockAgentPath = yield* path.fromFileUrl(
    new URL("../../../scripts/acp-mock-agent.ts", import.meta.url),
  );
  const catalog = yield* AcpRegistrySupport.makeAcpRegistryCatalog({
    cacheDir: serverConfig.providerStatusCacheDir,
    toolsDir: serverConfig.baseDir + "/tools",
    registryUrl,
  });
  const spawned: Array<NodeJS.ProcessEnv | undefined> = [];
  const recordingSpawner = ChildProcessSpawner.make((command) => {
    spawned.push(
      (command as unknown as { readonly options: { readonly env?: NodeJS.ProcessEnv } }).options
        .env,
    );
    return spawner.spawn(command);
  });
  const resolver = {
    resolve: (...args: Parameters<typeof catalog.resolve>) =>
      catalog.resolve(...args).pipe(
        Effect.map((resolved) => ({
          ...resolved,
          spawn: { ...resolved.spawn, args: [mockAgentPath] },
        })),
      ),
  };
  // A new adapter is what a server restart builds: nothing is kept in memory.
  const startServer = Effect.gen(function* () {
    return makeAcpRegistryAdapterV2({
      crypto: yield* Crypto.Crypto,
      selfInvocation: yield* resolveSelfInvocation(),
      instanceId,
      settings: yield* decodeAdapterSettings({
        agentId: "fixture-agent",
        commandPath: process.execPath,
        authMethodId: "vertex-ai",
      }),
      environment: processEnvironment,
      childProcessSpawner: recordingSpawner,
      fileSystem: yield* FileSystem.FileSystem,
      idAllocator: yield* IdAllocator.IdAllocatorV2,
      resolver,
      serverConfig,
    });
  });
  let session = 0;
  const openSession = (adapter: Effect.Success<typeof startServer>) => {
    session += 1;
    return adapter
      .openSession({
        threadId: ThreadId.make(`thread-gemini-${session}`),
        providerSessionId: ProviderSessionId.make(`session-gemini-${session}`),
        modelSelection: { instanceId, model: "default" },
        runtimePolicy: ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd: process.cwd(),
        }),
      })
      .pipe(Effect.exit);
  };
  return { serverConfig, catalog, resolver, spawned, startServer, openSession };
});

describe("Gemini CLI instance on an isolated server", () => {
  it.effect("starts chat sessions with the instance's Vertex AI project and location", () =>
    Effect.gen(function* () {
      const h = yield* harness;
      const exit = yield* openSession(h, yield* h.startServer);
      assert.isTrue(Exit.isSuccess(exit));
      assert.lengthOf(h.spawned, 1);
      assert.include(h.spawned[0], {
        GOOGLE_CLOUD_PROJECT: "placeholder-project-a",
        GOOGLE_CLOUD_LOCATION: "us-central1",
      });
      // Another Gemini instance on the machine keeps what it has.
      const other = mergeProviderInstanceEnvironment([], machine);
      assert.strictEqual(other.GOOGLE_CLOUD_PROJECT, "placeholder-machine-project");
      assert.strictEqual(other.GOOGLE_CLOUD_LOCATION, "global");
    }).pipe(Effect.provide(layerTest), Effect.scoped),
  );

  it.effect("starts the sign-in agent with the same Vertex AI project and location", () =>
    Effect.gen(function* () {
      const h = yield* harness;
      const signInSpawn = yield* Deferred.make<NodeJS.ProcessEnv | undefined>();
      const controller = yield* makeAcpRegistryAuth({
        instanceId,
        settings: decodeAuthSettings({
          agentId: "fixture-agent",
          commandPath: process.execPath,
        }),
        cwd: process.cwd(),
        environment: processEnvironment,
        onChanged: () => Effect.void,
        makeRuntime: (spawn) =>
          Deferred.succeed(signInSpawn, spawn.env as NodeJS.ProcessEnv | undefined).pipe(
            Effect.andThen(Effect.never),
          ),
      }).pipe(
        Effect.provideService(AcpRegistrySupport.AcpRegistryCatalog, {
          ...h.catalog,
          // The stand-in is not downloaded; how its spawn is built is what is checked.
          inspect: () =>
            Effect.succeed({
              status: "ready",
              agentId: "fixture-agent",
              version: null,
              distribution: "binary",
            }),
        }),
      );
      yield* controller.start("owner", Effect.void).pipe(Effect.forkScoped);
      const environment = yield* Deferred.await(signInSpawn).pipe(Effect.timeout("20 seconds"));
      assert.include(environment, {
        GOOGLE_CLOUD_PROJECT: "placeholder-project-a",
        GOOGLE_CLOUD_LOCATION: "us-central1",
      });
    }).pipe(Effect.provide(layerTest), Effect.scoped),
  );

  it.effect("refuses sessions after a sign-out, across a restart, until a sign-in", () =>
    Effect.gen(function* () {
      const h = yield* harness;
      const record = { cacheDir: h.serverConfig.providerStatusCacheDir, instanceId };
      yield* markSignedOut({ ...record, at: "1" });
      // A restart: a new adapter reading the same data folder.
      const restarted = yield* h.startServer;
      const refused = yield* openSession(h, restarted);
      assert.isTrue(Exit.isFailure(refused));
      assert.include(String(Exit.isFailure(refused) ? refused.cause : ""), "Signed out on");
      assert.lengthOf(h.spawned, 0, "a signed-out instance never starts the agent");
      // A sign-in in the app clears the record, and sessions start again.
      yield* clearSignedOut(record);
      const again = yield* openSession(h, yield* h.startServer);
      assert.isTrue(Exit.isSuccess(again));
    }).pipe(Effect.provide(layerTest), Effect.scoped),
  );
  it.effect("a sign-out through the controller holds after a restart, in status and sessions", () =>
    Effect.gen(function* () {
      const h = yield* harness;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "gemini-home-" });
      const geminiDirectory = path.join(home, ".gemini");
      yield* fs.makeDirectory(geminiDirectory, { recursive: true });
      yield* fs.writeFileString(path.join(geminiDirectory, "oauth_creds.json"), "{}");
      const crypto = yield* Crypto.Crypto;
      const record = { cacheDir: h.serverConfig.providerStatusCacheDir, instanceId };
      let disconnected = 0;
      const controller = yield* makeAcpRegistryAuth({
        instanceId,
        settings: decodeAuthSettings({ agentId: "fixture-agent", commandPath: process.execPath }),
        cwd: process.cwd(),
        environment: processEnvironment,
        gemini: {
          directory: geminiDirectory,
          shared: true,
          backupRoot: path.join(home, "backups"),
          // Removing the saved sign-in rebuilds the instance, so the record is already there.
          disconnect: isSignedOut(record).pipe(
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
            Effect.provideService(Crypto.Crypto, crypto),
            Effect.map((recorded) => {
              if (recorded) disconnected += 1;
            }),
          ),
        },
        // The driver's own wiring: a sign-out records the instance as signed out.
        onChanged: (authenticated) =>
          (authenticated ? clearSignedOut(record) : markSignedOut({ ...record, at: "1" })).pipe(
            Effect.orDie,
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
            Effect.provideService(Crypto.Crypto, crypto),
          ),
        // Gemini CLI has no ACP logout; starting it for one fails and is ignored.
        makeRuntime: () =>
          Effect.fail(
            new ProviderSetupError({ instanceId, operation: "logout", detail: "no logout" }),
          ),
      }).pipe(Effect.provideService(AcpRegistrySupport.AcpRegistryCatalog, h.catalog));
      yield* controller.logout(Effect.void);
      assert.strictEqual(disconnected, 1);
      // The shared Google login stays: clearing it was not confirmed.
      assert.isTrue(yield* fs.exists(path.join(geminiDirectory, "oauth_creds.json")));
      // After a restart the record is read from the data folder again.
      assert.isTrue(yield* isSignedOut(record));
      const stillWorking = {
        instanceId,
        message: undefined,
        status: "ready",
        auth: {
          status: "authenticated",
          label: "Vertex AI",
          type: "vertex-ai",
          refusal: "project_suspended",
          suspendedProject: "123…012",
        },
      } as unknown as ServerProvider;
      const shown = withSignedOutRecord(stillWorking, "this machine");
      assert.strictEqual(shown.status, "warning");
      assert.deepEqual(shown.auth, { status: "unauthenticated" });
      assert.include(shown.message ?? "", "Signed out on this machine");
      const refused = yield* openSession(h, yield* h.startServer);
      assert.isTrue(Exit.isFailure(refused));
      assert.lengthOf(h.spawned, 0);
    }).pipe(Effect.provide(layerTest), Effect.scoped),
  );
});

function openSession(
  h: Effect.Success<typeof harness>,
  adapter: Effect.Success<Effect.Success<typeof harness>["startServer"]>,
) {
  return h.openSession(adapter);
}
