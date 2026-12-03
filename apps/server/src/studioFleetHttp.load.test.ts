import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthAccessWriteScope,
  AuthOrchestrationReadScope,
  AuthSessionId,
  EnvironmentHttpApi,
  EnvironmentId,
  type OrchestratorMcpMachineHardware,
  type OrchestratorMcpMachineLoad,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Etag from "effect/http/Etag";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpPlatform from "effect/http/HttpPlatform";
import * as HttpRouter from "effect/http/HttpRouter";
import { ChildProcessSpawner } from "effect/process";
import * as PlatformError from "effect/PlatformError";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Native fixture writes verify persisted fleet profile cleanup.
import * as NodeFSP from "node:fs/promises";
import { describe, expect, it, vi } from "vite-plus/test";
import * as Auth from "./auth/EnvironmentAuth.ts";
import * as AuthHttp from "./auth/http.ts";
import * as ServerSecretStore from "./auth/ServerSecretStore.ts";
import * as Config from "./config.ts";
import * as ServerEnvironment from "./environment/ServerEnvironment.ts";
import {
  readFleetMachineProfiles,
  writeFleetMachineProfile,
} from "./fleet/fleetMachineProfiles.ts";
import * as FleetTargets from "./fleet/FleetTargets.ts";
import * as FleetWorkerGrants from "./fleet/FleetWorkerGrants.ts";
import * as RemoteWorkers from "./fleet/RemoteWorkers.ts";
import * as ThreadManagement from "./orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "./project/ProjectService.ts";
import * as ProviderRegistry from "./provider/ProviderRegistry.ts";
import * as ReleaseRuns from "./releases/ReleaseRunService.ts";
import * as FleetHttp from "./studioFleetHttp.ts";
import { join } from "./nodePath.ts";

class TestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.studioFleet) {}

const LOCAL_HARDWARE: OrchestratorMcpMachineHardware = {
  cpuCores: 16,
  memoryGiB: 64,
  arch: "arm64",
  cpuModel: "Apple M5 Max",
  machineKind: "laptop",
  observedAt: "2026-12-03T12:00:00.000Z",
};

const LOCAL_LOAD: OrchestratorMcpMachineLoad = {
  observedAt: "2026-12-03T12:00:00.000Z",
  cpuUtilization: 0.22,
  load5mPerCore: 0.25,
  memoryAvailableGiB: 42,
  memoryUsedRatio: 0.34,
  diskFreeGiB: 210,
  activeRuns: 1,
  busy: false,
  busyReasons: [],
};

const PEER_HARDWARE: OrchestratorMcpMachineHardware = {
  cpuCores: 12,
  memoryGiB: 32,
  arch: "x64",
  cpuModel: "Intel Core Ultra 7",
  machineKind: "server",
  observedAt: "2026-12-03T12:00:00.000Z",
};

const PEER_LOAD: OrchestratorMcpMachineLoad = {
  observedAt: "2026-12-03T12:00:00.000Z",
  cpuUtilization: 0.72,
  load5mPerCore: 0.9,
  memoryAvailableGiB: 2.5,
  memoryUsedRatio: 0.92,
  diskFreeGiB: 120,
  activeRuns: 3,
  busy: true,
  busyReasons: ["low memory (2.5 GiB free)"],
};

async function setupFleetApi(options: {
  readonly fleetMachines: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly environmentId: string;
    readonly reportedEnvironmentId?: string;
    readonly url: string;
    readonly reachable: boolean;
  }>;
  readonly cachedFacts?: ReadonlyMap<string, RemoteWorkers.CachedMachineFacts>;
  readonly localFacts?: {
    readonly hardware?: OrchestratorMcpMachineHardware;
    readonly load?: OrchestratorMcpMachineLoad;
  };
  readonly onForget?: (environmentId: string) => void;
  readonly onListCalled?: () => void;
}) {
  const byUrl = new Map(options.fleetMachines.map((machine) => [machine.url, machine]));
  const fakeFetch = vi.fn(async (input: string | URL | { readonly url: string }) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const parsed = new URL(raw);
    const machine = byUrl.get(parsed.origin);
    if (!machine || !machine.reachable) {
      throw new TypeError("fetch failed");
    }
    if (parsed.pathname === "/.well-known/studio/environment") {
      return new Response(
        JSON.stringify({
          environmentId: machine.reportedEnvironmentId ?? machine.environmentId,
          label: machine.label,
          platform: { os: "linux", arch: "x64" },
          serverVersion: "1.1.0",
          orchestrationProtocolVersion: 2,
          capabilities: { repositoryIdentity: true },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;

  let baseDir = "";
  let stateDir = "";
  const configLayer = Layer.effect(
    Config.ServerConfig,
    Effect.gen(function* () {
      const config = yield* Config.ServerConfig;
      baseDir = config.baseDir;
      stateDir = config.stateDir;
      yield* Effect.promise(() =>
        NodeFSP.writeFile(
          join(config.baseDir, "studio-fleet.json"),
          JSON.stringify({
            version: 1,
            machines: options.fleetMachines.map((machine) => ({
              id: machine.id,
              label: machine.label,
              environmentId: machine.environmentId,
              url: machine.url,
              managementToken: "synthetic-secret",
            })),
          }),
          { mode: 0o600 },
        ),
      );
      return config;
    }),
  ).pipe(Layer.provide(Config.layerTest(process.cwd(), { prefix: "studio-fleet-load-" })));

  const defaultRemoteWorkers = RemoteWorkers.RemoteWorkers.defaultValue();
  const remoteWorkersLayer = Layer.succeed(RemoteWorkers.RemoteWorkers, {
    ...defaultRemoteWorkers,
    listMachines: (input) => {
      options.onListCalled?.();
      return defaultRemoteWorkers.listMachines(input);
    },
    ...(options.localFacts ? { localMachineFacts: Effect.succeed(options.localFacts) } : {}),
    ...(options.cachedFacts ? { cachedMachineFacts: Effect.succeed(options.cachedFacts) } : {}),
    forgetMachineProfile: (environmentId: string) =>
      Effect.sync(() => {
        options.onForget?.(environmentId);
      }),
  });

  const routes = HttpApiBuilder.layer(TestApi).pipe(
    Layer.provide(
      FleetHttp.layer.pipe(
        Layer.provide(remoteWorkersLayer),
        Layer.provide(
          Layer.mock(ServerEnvironment.ServerEnvironment)({
            getEnvironmentId: Effect.succeed(EnvironmentId.make("env-local")),
            getDescriptor: Effect.succeed({
              environmentId: EnvironmentId.make("env-local"),
              label: "Local M5",
              platform: { os: "darwin", arch: "arm64" },
              serverVersion: "1.1.0",
              orchestrationProtocolVersion: 2,
              capabilities: { repositoryIdentity: true },
            } as never),
          }),
        ),
        Layer.provide(
          Layer.succeed(
            ChildProcessSpawner.ChildProcessSpawner,
            ChildProcessSpawner.make(() =>
              Effect.fail(
                PlatformError.systemError({
                  _tag: "NotFound",
                  module: "ChildProcess",
                  method: "spawn",
                  cause: new Error("not installed"),
                }),
              ),
            ),
          ),
        ),
        Layer.provide(
          FetchHttpClient.layer.pipe(
            Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fakeFetch)),
          ),
        ),
        Layer.provide(
          Layer.mergeAll(
            Layer.mock(ThreadManagement.ThreadManagementService)({}),
            Layer.mock(ProjectService.ProjectService)({}),
            Layer.mock(ProviderRegistry.ProviderRegistry)({}),
            Layer.mock(ReleaseRuns.ReleaseRunService)({
              list: () => Effect.succeed({ runs: [], skipped: 0, truncated: false }),
            }),
            FleetTargets.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fakeFetch))),
          ),
        ),
      ),
    ),
    Layer.provide(
      FleetWorkerGrants.layer.pipe(
        Layer.provide(
          FleetTargets.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fakeFetch))),
        ),
        Layer.provide(ServerSecretStore.layer),
        Layer.provide(
          Layer.mock(ServerEnvironment.ServerEnvironment)({
            getEnvironmentId: Effect.succeed(EnvironmentId.make("env-local")),
          }),
        ),
      ),
    ),
    Layer.provide(AuthHttp.layerAuthenticatedAuth),
    Layer.provide(
      Layer.mock(Auth.EnvironmentAuth)({
        authenticateHttpRequest: () =>
          Effect.succeed({
            sessionId: AuthSessionId.make("synthetic-session"),
            subject: "fixture",
            principal: { kind: "device" as const, id: "synthetic-session" },
            method: "bearer-access-token" as const,
            scopes: [AuthOrchestrationReadScope, AuthAccessWriteScope],
          }),
      }),
    ),
    Layer.provideMerge(configLayer),
    Layer.provideMerge(
      HttpPlatform.layer.pipe(
        Layer.provideMerge(NodeServices.layer),
        Layer.provideMerge(Etag.layerWeak),
      ),
    ),
    Layer.provide(NodeServices.layer),
  );

  const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
  return {
    getBaseDir: () => baseDir,
    getStateDir: () => stateDir,
    getFleet: () =>
      handler(
        new Request("http://localhost:8319/api/studio/fleet", {
          headers: { authorization: "Bearer synthetic-session" },
        }),
      ),
    removeMachine: (id: string) =>
      handler(
        new Request("http://localhost:8319/api/studio/fleet/machines/remove", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "localhost:8319",
            origin: "http://localhost:8319",
            authorization: "Bearer synthetic-session",
          },
          body: JSON.stringify({ id }),
        }),
      ),
    dispose,
  };
}

describe("GET /api/studio/fleet hardware and load enrichment", () => {
  it("enriches localHardware/localLoad and reachable peer hardware/load from cache without triggering probes", async () => {
    let listCalled = 0;
    const api = await setupFleetApi({
      fleetMachines: [
        {
          id: "linux-mini",
          label: "Linux Mini",
          environmentId: "env-linux",
          url: "https://linux.tailnet.ts.net:8443",
          reachable: true,
        },
        {
          id: "offline-box",
          label: "Offline Box",
          environmentId: "env-offline",
          url: "https://offline.tailnet.ts.net:8443",
          reachable: false,
        },
        {
          id: "older-box",
          label: "Older Box",
          environmentId: "env-older",
          url: "https://older.tailnet.ts.net:8443",
          reachable: true,
        },
        {
          id: "mismatch-box",
          label: "Mismatch Box",
          environmentId: "env-mismatch",
          reportedEnvironmentId: "env-different",
          url: "https://mismatch.tailnet.ts.net:8443",
          reachable: true,
        },
      ],
      localFacts: { hardware: LOCAL_HARDWARE, load: LOCAL_LOAD },
      cachedFacts: new Map<string, RemoteWorkers.CachedMachineFacts>([
        ["env-linux", { hardware: PEER_HARDWARE, load: PEER_LOAD }],
        // Offline peer has a persisted hardware profile AND even if load existed in map,
        // GET /api/studio/fleet omits load when unreachable.
        ["env-offline", { hardware: PEER_HARDWARE, load: PEER_LOAD }],
        // Identity-mismatched peer must omit both hardware and load.
        ["env-mismatch", { hardware: PEER_HARDWARE, load: PEER_LOAD }],
      ]),
      onListCalled: () => {
        listCalled += 1;
      },
    });
    try {
      const response = await api.getFleet();
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        localHardware?: OrchestratorMcpMachineHardware;
        localLoad?: OrchestratorMcpMachineLoad;
        machines: Array<{
          id: string;
          status: string;
          hardware?: OrchestratorMcpMachineHardware;
          load?: OrchestratorMcpMachineLoad;
        }>;
      };
      expect(listCalled).toBe(0);
      expect(body.localHardware).toEqual(LOCAL_HARDWARE);
      expect(body.localLoad).toEqual(LOCAL_LOAD);

      const linux = body.machines.find((m) => m.id === "linux-mini");
      expect(linux?.status).toBe("reachable");
      expect(linux?.hardware).toEqual(PEER_HARDWARE);
      expect(linux?.load).toEqual(PEER_LOAD);

      const offline = body.machines.find((m) => m.id === "offline-box");
      expect(offline?.status).toBe("unreachable");
      expect(offline?.hardware).toEqual(PEER_HARDWARE);
      expect(offline?.load).toBeUndefined();

      const older = body.machines.find((m) => m.id === "older-box");
      expect(older?.status).toBe("reachable");
      expect(older?.hardware).toBeUndefined();
      expect(older?.load).toBeUndefined();

      const mismatch = body.machines.find((m) => m.id === "mismatch-box");
      expect(mismatch?.status).toBe("identity-mismatch");
      expect(mismatch?.hardware).toBeUndefined();
      expect(mismatch?.load).toBeUndefined();
    } finally {
      await api.dispose();
    }
  });

  it("forgets persisted and cached hardware profile when a fleet machine is removed", async () => {
    const forgotten: string[] = [];
    const api = await setupFleetApi({
      fleetMachines: [
        {
          id: "linux-mini",
          label: "Linux Mini",
          environmentId: "env-linux",
          url: "https://linux.tailnet.ts.net:8443",
          reachable: false,
        },
      ],
      onForget: (envId) => {
        forgotten.push(envId);
      },
    });
    try {
      // Trigger lazy layer build before reading stateDir.
      await api.getFleet();
      await writeFleetMachineProfile(api.getStateDir(), "env-linux", PEER_HARDWARE);
      const before = await readFleetMachineProfiles(api.getStateDir());
      expect(before.get("env-linux")).toEqual(PEER_HARDWARE);

      const response = await api.removeMachine("linux-mini");
      expect(response.status).toBe(200);
      expect(forgotten).toEqual(["env-linux"]);

      const after = await readFleetMachineProfiles(api.getStateDir());
      expect(after.has("env-linux")).toBe(false);
    } finally {
      await api.dispose();
    }
  });

  it("populates localHardware and localLoad from fallback when RemoteWorkers is disabled", async () => {
    const api = await setupFleetApi({
      fleetMachines: [],
    });
    try {
      const response = await api.getFleet();
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        localHardware?: OrchestratorMcpMachineHardware;
        localLoad?: OrchestratorMcpMachineLoad;
      };
      expect(body.localHardware).toBeDefined();
      expect(body.localHardware?.cpuCores).toBeGreaterThanOrEqual(1);
      expect(body.localLoad).toBeDefined();
      expect(typeof body.localLoad?.busy).toBe("boolean");
    } finally {
      await api.dispose();
    }
  });
});
