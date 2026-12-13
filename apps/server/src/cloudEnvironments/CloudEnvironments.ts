// @effect-diagnostics-next-line nodeBuiltinImport:off - the store is a small private JSON file beside the fleet files.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off - enrolment codes and keys come from node:crypto.
import * as NodeCrypto from "node:crypto";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as CliTokenManager from "../cloud/CliTokenManager.ts";
import { readConnectOrigin } from "../cloud/config.ts";
import { relayUrlConfig } from "../cloud/publicConfig.ts";
import * as ServerConfig from "../config.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import * as FleetTargets from "../fleet/FleetTargets.ts";
import * as FleetWorkerGrants from "../fleet/FleetWorkerGrants.ts";
import * as RemoteStudioMcpClient from "../fleet/RemoteStudioMcpClient.ts";
import type { FleetTarget } from "../studioFleet.ts";
import { addFleetMachine, removeFleetMachineEverywhere } from "../studioFleetJoin.ts";
import { buildCloudInit } from "./cloudInit.ts";
import { makeCloudEnvironmentCore, type CloudEnvironmentCore } from "./cloudEnvironmentCore.ts";
import {
  EMPTY_STORE,
  type CloudEnvironmentPorts,
  type CloudEnvironmentStoreFile,
  type RelayAnswer,
} from "./cloudEnvironmentPorts.ts";
import { makeHetznerProvider } from "./hetzner/HetznerCloudProvider.ts";
import { cloudFleetLineRefusal } from "./fleetLineCheck.ts";
import { makeKeychainToken } from "./keychainToken.ts";
import { registerLaunchWake } from "./launchWake.ts";
import {
  makeSshBootstrap,
  nodeSshRunner,
  type SshBootstrapMethods,
} from "../sshBootstrap/SshBootstrap.ts";

/**
 * Cloud environments on this machine (1648): the service the RPC handlers,
 * the broker route, the launch path and the idle sweep share.
 */
export const HETZNER_TOKEN_SECRET = "cloud-hetzner-token";
export const STORE_FILE = "cloud-environments.json";
/** In the file store: the token was removed while the Keychain copy could not be. */
const CLEARED_TOKEN = "cleared";
const IDLE_SWEEP_EVERY = "1 minute";

/** The cloud environments, plus Connect via SSH for hosts the app did not make (1647). */
export type CloudEnvironmentsService = Omit<CloudEnvironmentCore, keyof SshBootstrapMethods> &
  SshBootstrapMethods;

export class CloudEnvironments extends Context.Service<
  CloudEnvironments,
  CloudEnvironmentsService
>()("specweave-studio/cloudEnvironments/CloudEnvironments") {}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const readStore = (path: string): Effect.Effect<CloudEnvironmentStoreFile> =>
  Effect.tryPromise(() => NodeFSP.readFile(path, "utf8")).pipe(
    Effect.map((text) => {
      const parsed = Option.getOrElse(
        decodeJson(text),
        () => ({}),
      ) as Partial<CloudEnvironmentStoreFile>;
      return parsed.version === 1 && Array.isArray(parsed.environments)
        ? {
            version: 1 as const,
            environments: parsed.environments,
            pendingUnlinks: Array.isArray(parsed.pendingUnlinks) ? parsed.pendingUnlinks : [],
            ...(Array.isArray(parsed.sshHosts) ? { sshHosts: parsed.sshHosts } : {}),
          }
        : EMPTY_STORE;
    }),
    Effect.orElseSucceed(() => EMPTY_STORE),
  );

const writeStore = (path: string, file: CloudEnvironmentStoreFile): Effect.Effect<void> =>
  Effect.promise(async () => {
    const temp = `${path}.${process.pid}.tmp`;
    await NodeFSP.writeFile(temp, `${encodeJson(file)}\n`, { mode: 0o600 });
    await NodeFSP.rename(temp, path);
  });

const answerOf = (response: HttpClientResponse.HttpClientResponse) =>
  response.text.pipe(
    Effect.map((text): RelayAnswer => ({
      status: response.status,
      body: Option.getOrElse(decodeJson(text), () => ({})),
    })),
  );

export const layer = Layer.effect(
  CloudEnvironments,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const environment = yield* ServerEnvironment;
    const httpClient = yield* HttpClient.HttpClient;
    const fleetTargets = yield* FleetTargets.FleetTargets;
    const grants = yield* FleetWorkerGrants.FleetWorkerGrants;
    const remote = yield* RemoteStudioMcpClient.RemoteStudioMcpClient;
    const cliTokens = yield* Effect.serviceOption(CliTokenManager.CloudCliTokenManager);
    const fleetLink = FleetTargets.linkOf(fleetTargets);
    /** Full access for this machine's workers on a VM it created (1724). */
    const allowFullAccess = (fleetMachineId: string) =>
      grants.allow({ machineId: fleetMachineId, access: "full-access" }).pipe(
            Effect.flatMap((workers) =>
              workers.status === "allowed" || workers.status === "expiring"
                ? Effect.succeed("allowed" as const)
                : Effect.fail(
                    workers.problem === null
                      ? "the machine did not grant access yet."
                      : `the machine answered ${workers.problem.replaceAll("_", " ")}.`,
                  ),
            ),
            Effect.catchTag("FleetWorkerGrantError", (error) =>
              error.reason === "rate_limited"
                ? Effect.succeed("later" as const)
                : Effect.fail(error.message),
            ),
          );

    const path = yield* Path.Path;
    const storePath = path.join(config.stateDir, STORE_FILE);
    const descriptor = yield* environment.getDescriptor;

    const relayRequest = (request: HttpClientRequest.HttpClientRequest, bearer: string) =>
      httpClient.execute(HttpClientRequest.bearerToken(request, bearer)).pipe(
        Effect.flatMap(answerOf),
        Effect.timeout("45 seconds"),
        Effect.orElseSucceed((): RelayAnswer => ({
          status: 502,
          body: { error: { code: "relay_unreachable" } },
        })),
      );
    const relayUrl = relayUrlConfig.pipe(Effect.orElseSucceed(() => null));

    const revokeWorkerAccess = (target: FleetTarget) =>
      Effect.runPromise(
        grants.stop(target.id).pipe(
          Effect.map((stopped) =>
            stopped.remoteSessionKept ? ("kept" as const) : ("revoked" as const),
          ),
          Effect.orElseSucceed(() => "kept" as const),
        ),
      );

    const keychain = makeKeychainToken(config.stateDir, yield* HostProcessPlatform);
    const fileToken = {
      get: secrets.get(HETZNER_TOKEN_SECRET).pipe(
        Effect.map(
          Option.match({ onNone: () => null, onSome: (bytes) => new TextDecoder().decode(bytes) }),
        ),
        Effect.orElseSucceed(() => null),
      ),
      set: (token: string) =>
        secrets.set(HETZNER_TOKEN_SECRET, new TextEncoder().encode(token)).pipe(Effect.orDie),
      clear: secrets.remove(HETZNER_TOKEN_SECRET).pipe(Effect.ignore),
    };

    const ports: CloudEnvironmentPorts = {
      store: { read: readStore(storePath), write: (file) => writeStore(storePath, file) },
      // The macOS login Keychain first (the owner's choice); the private secret
      // store on Linux, or when the Keychain refuses (locked, no login session).
      token: {
        // The file holds a token only when the Keychain refused the last save (a
        // Keychain save clears it), so it is read first: a stale Keychain copy that
        // could not be removed while locked never shadows the newer token.
        get: Effect.flatMap(fileToken.get, (fromFile) =>
          fromFile === CLEARED_TOKEN
            ? Effect.succeed(null)
            : fromFile !== null
              ? Effect.succeed(fromFile)
              : keychain.get,
        ),
        set: (token) =>
          Effect.flatMap(keychain.set(token), (inKeychain) =>
            inKeychain
              ? fileToken.clear
              : // An older Keychain copy would shadow the new token on read.
                Effect.andThen(keychain.clear, fileToken.set(token)),
          ),
        // A Keychain copy that could not be removed (locked) is masked by a marker
        // in the file store, so a removed token never comes back on unlock.
        clear: Effect.flatMap(keychain.clear, (cleared) =>
          cleared ? fileToken.clear : fileToken.set(CLEARED_TOKEN),
        ),
      },
      provider: (token) =>
        makeHetznerProvider({ token }).pipe(
          Effect.provideService(HttpClient.HttpClient, httpClient),
        ),
      broker: Effect.gen(function* () {
        const address = yield* readConnectOrigin.pipe(
          Effect.provideService(ServerSecretStore.ServerSecretStore, secrets),
          Effect.provideService(ServerEnvironment, environment),
        );
        return {
          address,
          environmentId: descriptor.environmentId,
          machineLabel: descriptor.label,
        };
      }),
      relay: {
        serverBearer: Option.isNone(cliTokens)
          ? Effect.succeed(null)
          : cliTokens.value.getExisting.pipe(
              Effect.map(
                Option.match({ onNone: () => null, onSome: (token) => token.accessToken }),
              ),
              Effect.orElseSucceed(() => null),
            ),
        challenge: (bearer, payload) =>
          Effect.flatMap(relayUrl, (url) =>
            url === null
              ? Effect.succeed({ status: 503, body: {} })
              : relayRequest(
                  HttpClientRequest.post(`${url}/v1/client/environment-link-challenges`).pipe(
                    HttpClientRequest.bodyJsonUnsafe(payload),
                  ),
                  bearer,
                ),
          ),
        link: (bearer, payload) =>
          Effect.flatMap(relayUrl, (url) =>
            url === null
              ? Effect.succeed({ status: 503, body: {} })
              : relayRequest(
                  HttpClientRequest.post(`${url}/v1/client/environment-links`).pipe(
                    HttpClientRequest.bodyJsonUnsafe(payload),
                  ),
                  bearer,
                ),
          ),
        unlink: (bearer, environmentId) =>
          Effect.flatMap(relayUrl, (url) =>
            url === null
              ? Effect.succeed(false)
              : relayRequest(
                  HttpClientRequest.delete(
                    `${url}/v1/client/environment-links/${encodeURIComponent(environmentId)}`,
                  ),
                  bearer,
                ).pipe(
                  Effect.map(
                    (answer) =>
                      (answer.status >= 200 && answer.status < 300) || answer.status === 404,
                  ),
                ),
          ),
        slots: (bearer) =>
          Effect.flatMap(relayUrl, (url) =>
            url === null
              ? Effect.succeed(null)
              : relayRequest(HttpClientRequest.get(`${url}/v1/environments`), bearer).pipe(
                  Effect.map((answer) => {
                    if (answer.status !== 200) return null;
                    const body = answer.body as {
                      readonly environments?: ReadonlyArray<{
                        readonly endpoint?: { readonly providerKind?: string };
                      }>;
                      readonly managedTunnelPolicy?: {
                        readonly kind: string;
                        readonly maxTunnels?: number;
                      };
                    };
                    const used = (body.environments ?? []).filter(
                      (entry) => entry.endpoint?.providerKind === "cloudflare_tunnel",
                    ).length;
                    const policy = body.managedTunnelPolicy;
                    return {
                      used,
                      max:
                        policy?.kind === "limited" && typeof policy.maxTunnels === "number"
                          ? policy.maxTunnels
                          : null,
                    };
                  }),
                ),
          ),
      },
      fleet: {
        add: (line, label, expectedEnvironmentId) => {
          const refused = cloudFleetLineRefusal(line, expectedEnvironmentId);
          if (refused !== null) return Effect.fail(refused);
          return Effect.tryPromise({
            try: () =>
              addFleetMachine({
                baseDir: config.baseDir,
                code: line,
                label,
                link: fleetLink,
                localEnvironmentId: descriptor.environmentId,
              }),
            catch: (cause) =>
              cause instanceof Error ? cause.message : "the invitation was refused",
          }).pipe(Effect.map((added) => added.id));
        },
        allowWorkers: (fleetMachineId) =>
          // Once a grant exists at any level (or was revoked or expired), the automatic
          // allow steps aside for good. A Stop removes the grant, so a Stop inside the
          // first 10 minutes after the join, before the sweep sees a manual Allow, can be
          // allowed again; the retry window ends there (reviewed as acceptable, 1724).
          grants.status(fleetMachineId).pipe(
            Effect.flatMap((current) =>
              current.status !== "not_allowed"
                ? Effect.succeed("allowed" as const)
                : allowFullAccess(fleetMachineId),
            ),
          ),
        remove: (fleetMachineId) =>
          Effect.tryPromise(() =>
            removeFleetMachineEverywhere({
              baseDir: config.baseDir,
              stateDir: config.stateDir,
              machine: fleetMachineId,
              fetcher: fleetLink,
              revokeWorkerAccess,
            }),
          ).pipe(Effect.ignore),
        activity: (fleetMachineId) =>
          remote
            .call({
              machineId: fleetMachineId,
              tool: "orchestrator_capabilities",
              arguments: {},
              timeoutMs: 15_000,
            })
            .pipe(
              Effect.map((result) => {
                const load = (
                  result as {
                    readonly load?: { readonly activeRuns?: number; readonly quiet?: boolean };
                  }
                ).load;
                if (load === undefined || typeof load.activeRuns !== "number") return null;
                return { activeRuns: load.activeRuns, quiet: load.quiet === true };
              }),
              Effect.orElseSucceed(() => null),
            ),
      },
      userData: (input) =>
        buildCloudInit({ ...input, version: descriptor.serverVersion ?? "0.0.0" }),
      randomCode: Effect.sync(() => NodeCrypto.randomBytes(32).toString("base64url")),
      randomKey: Effect.sync(() => `env-${NodeCrypto.randomBytes(4).toString("hex")}`),
    };
    const core = yield* makeCloudEnvironmentCore(ports);
    yield* registerLaunchWake({
      // A refusal (link limit, no token) is the launch's answer, never a silent go-ahead.
      wake: (id) =>
        core.wakeForLaunch(id).pipe(
          Effect.map((progress) => (progress === null ? null : { progress })),
          Effect.catchTags({
            CloudEnvironmentError: (error) => Effect.succeed({ refused: error.reason }),
          }),
        ),
      isRunning: core.isRunning,
    });
    yield* Effect.addFinalizer(() => registerLaunchWake(null));
    const ssh = makeSshBootstrap({
      core,
      broker: ports.broker,
      version: descriptor.serverVersion ?? "0.0.0",
      runner: nodeSshRunner,
      auditDir: path.join(config.stateDir, "ssh-bootstrap"),
      background: (effect) => Effect.forkDetach(effect.pipe(Effect.ignore)),
    });
    return { ...core, ...ssh } satisfies CloudEnvironmentsService;
  }),
);

/** Puts idle environments to sleep once a minute; only while this machine runs. */
export const layerIdleSweep = Layer.effectDiscard(
  Effect.gen(function* () {
    const environments = yield* CloudEnvironments;
    yield* environments.idleSweep.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Cloud environment idle sweep failed", { cause }),
      ),
      Effect.repeat(Schedule.spaced(IDLE_SWEEP_EVERY)),
      Effect.forkScoped,
    );
  }),
);
