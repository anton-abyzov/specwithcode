/**
 * Device discovery, per-thread device sessions, and the state stream clients
 * render the Device panel from.
 *
 * Discovery and boot go through expo-device-hub's JSON API rather than
 * shelling out to simctl and adb here: the hub already normalizes both
 * platforms into one device shape and is the process that has to know a
 * device is booted before it can stream it. Sessions are the server's own
 * bookkeeping — which thread is looking at which device — so the panel and
 * the `device_*` tools agree, and so a `device_open` from an agent surfaces in
 * every connected client the way `preview_open` does.
 */
import {
  type DeviceOpenSetupTargetInput,
  type DeviceOpenSetupTargetResult,
  type DeviceActionInput,
  DeviceBootError,
  type DeviceCloseInput,
  type DeviceConfigureInput,
  type DeviceDetail,
  type DeviceDetailInput,
  type DeviceError,
  type DeviceHostId,
  type DeviceId,
  DeviceHostUnavailableError,
  DeviceNotFoundError,
  DeviceOperationError,
  type DeviceOpenInput,
  type DevicePlatform,
  DevicePlatformUnavailableError,
  type DeviceServiceState,
  type DeviceSession,
  type DeviceShutdownInput,
  type DeviceSummary,
  type SshDeviceHostConfig,
  type DeviceHostSummary,
  LOCAL_DEVICE_HOST_ID,
  type ThreadId,
} from "@specweave-studio/contracts";
import { SshCommandError } from "@specweave-studio/ssh/errors";
import * as FileSystem from "effect/FileSystem";
import {
  resolveNodeExecutable,
  nodeRuntimeUnavailableMessage,
} from "@specweave-studio/shared/nodeRuntime";
import * as Path from "effect/Path";
import { ensureAgentDevice, ensureDeviceHub } from "./DeviceToolchain.ts";
import * as ServerConfig from "../config.ts";
import {
  agentDeviceConfigPath,
  agentDeviceSession,
  writeAgentDeviceConfig,
} from "./AgentDeviceTarget.ts";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SynchronizedRef from "effect/SynchronizedRef";

import * as ServerSettings from "../serverSettings.ts";
import { isLocalSshDeviceHost, remoteSshDeviceHosts } from "./localSshDeviceHost.ts";

import { readDeviceDetail, runDeviceAction } from "./DeviceActions.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as DeviceHost from "./DeviceHost.ts";
import * as SshDeviceHost from "./SshDeviceHost.ts";
import * as Exit from "effect/Exit";
import * as LocalDeviceHost from "./LocalDeviceHost.ts";
import { openableSetupTargets, openSetupTarget } from "./deviceSetupTargets.ts";
import { HostProcessEnvironment, HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Option from "effect/Option";

/** An absolute path by the rules of the machine that holds the folder: a drive or share on Windows, a root elsewhere. */
export const isAbsoluteFolder = (value: string, platform: NodeJS.Platform) =>
  platform === "win32"
    ? /^([A-Za-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/.test(value)
    : value.startsWith("/");
/** A folder that holds at least one of these is an Android SDK, whole or not. */
const ANDROID_SDK_FOLDERS = [
  "platform-tools",
  "emulator",
  "cmdline-tools",
  "build-tools",
  "platforms",
];

/** Origin-relative prefix the hub is proxied under. See DeviceHubProxy. */
export const DEVICE_HUB_ROUTE_PREFIX = "/api/device-hub";

const sshProbeFailureMessage = (error: DeviceHost.DeviceHostError): string => {
  const cause = error.cause;
  if (
    !(cause instanceof SshCommandError) ||
    cause.exitCode === null ||
    cause.exitCode < 1 ||
    cause.exitCode > 254
  )
    return "Could not connect to this host over SSH.";

  // Only the known bootstrap diagnostic is safe to expose as Node guidance.
  if (
    cause.exitCode === 1 &&
    cause.stderr
      .split(/\r?\n/u)
      .some((line) => line.trim() === "Node is missing from the non-interactive SSH PATH")
  )
    return "Connected over SSH, but Node is not on this host's PATH for non-interactive SSH commands.";

  return `Connected over SSH, but the device host check failed (exit code ${cause.exitCode}).`;
};

export interface DeviceScreenshot {
  readonly device: DeviceSummary;
  readonly png: Uint8Array;
}

export interface DeviceReadiness extends DeviceHost.DeviceHostReady {
  readonly hostId: DeviceHostId;
}

export interface DeviceAgentReadiness extends DeviceReadiness {
  readonly agentDevice: DeviceHost.AgentDeviceEndpoint;
}

export class DeviceService extends Context.Service<
  DeviceService,
  {
    readonly agentCli: Effect.Effect<string, DeviceError>;
    readonly testHost: (
      config: SshDeviceHostConfig,
    ) => Effect.Effect<DeviceHostSummary, DeviceError>;
    /**
     * `consented`: the user allowed this device on an access request card, so
     * agent tools may start even with Agent device access off.
     */
    readonly agentTarget: (input: {
      threadId: ThreadId;
      hostId: DeviceHostId;
      deviceId: DeviceId;
      consented?: boolean;
    }) => Effect.Effect<ReadonlyArray<string>, DeviceError>;
    readonly state: Effect.Effect<DeviceServiceState>;
    readonly subscribe: Effect.Effect<PubSub.Subscription<DeviceServiceState>, never, Scope.Scope>;
    readonly configure: (
      input: DeviceConfigureInput,
    ) => Effect.Effect<DeviceServiceState, DeviceError>;
    /** Refreshes devices only after device support has been enabled. */
    readonly list: Effect.Effect<DeviceServiceState, DeviceError>;
    readonly updateTool: (tool: "hub" | "agent") => Effect.Effect<DeviceServiceState, DeviceError>;
    readonly inspect: Effect.Effect<DeviceServiceState>;
    /** Opens one named place on this machine; anything off the list is refused. */
    readonly openSetupTarget: (
      input: DeviceOpenSetupTargetInput,
    ) => Effect.Effect<DeviceOpenSetupTargetResult>;
    readonly retryHost: (hostId: DeviceHostId) => Effect.Effect<DeviceServiceState, DeviceError>;
    readonly open: (input: DeviceOpenInput) => Effect.Effect<DeviceSession, DeviceError>;
    readonly close: (input: DeviceCloseInput) => Effect.Effect<void, DeviceError>;
    readonly shutdown: (input: DeviceShutdownInput) => Effect.Effect<void, DeviceError>;
    /** Current settings and foreground app for one device. */
    readonly detail: (input: DeviceDetailInput) => Effect.Effect<DeviceDetail, DeviceError>;
    /** Runs one action, then returns the refreshed detail. */
    readonly action: (input: DeviceActionInput) => Effect.Effect<DeviceDetail, DeviceError>;
    readonly screenshot: (input: {
      readonly hostId?: DeviceHostId | undefined;
      readonly deviceId: DeviceId;
    }) => Effect.Effect<DeviceScreenshot, DeviceError>;
    /** Host endpoints for the proxy and the provider environment. */
    readonly readiness: (hostId?: DeviceHostId) => Effect.Effect<DeviceReadiness, DeviceError>;
    /**
     * `readiness` only when the host can run at least one platform; a machine
     * with no simulator toolchain never installs or starts anything.
     */
    readonly readinessIfSupported: (
      hostId?: DeviceHostId,
    ) => Effect.Effect<DeviceReadiness | null, DeviceError>;
    readonly agentReadinessIfSupported: (
      hostId?: DeviceHostId,
      options?: { readonly consented?: boolean },
    ) => Effect.Effect<DeviceAgentReadiness | null, DeviceError>;
    readonly currentReadiness: (hostId?: DeviceHostId) => Effect.Effect<DeviceReadiness | null>;
    readonly sessionsForThread: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<DeviceSession>>;
  }
>()("specweave-studio/device/DeviceService") {}

interface ServiceState {
  readonly state: DeviceServiceState;
}

export const makeWithHosts = Effect.fn("DeviceService.makeWithHosts")(function* (
  hosts: ReadonlyMap<DeviceHostId, DeviceHost.DeviceHost["Service"]>,
  testHost: DeviceService["Service"]["testHost"] = (host) =>
    Effect.fail(
      new DeviceHostUnavailableError({
        hostId: host.id,
        reason: "SSH probing is unavailable in this device service.",
      }),
    ),
  configureAgent: (
    hostId: DeviceHostId,
    ready: DeviceHost.DeviceHostAgentReady,
  ) => Effect.Effect<string, DeviceError> = (hostId) =>
    Effect.fail(
      new DeviceHostUnavailableError({
        hostId,
        reason: "Agent configuration is unavailable in this device service.",
      }),
    ),
  installTool?: (tool: "hub" | "agent") => Effect.Effect<unknown, DeviceError>,
) {
  const settings = yield* ServerSettings.ServerSettingsService;
  const crypto = yield* Crypto.Crypto;
  const lifecycleLock = yield* Semaphore.make(1);
  const readDeviceSettings = settings.getSettings.pipe(
    Effect.map((value) => ({
      enabled: value.enableDeviceSupport,
      agentAccessEnabled: value.enableAgentDeviceAccess,
      onboardingCompleted: value.deviceOnboardingCompleted,
      maxBootedDevices: value.maxBootedDevices,
      androidSdkPath: value.androidSdkPath ?? "",
    })),
    Effect.mapError(
      (cause) =>
        new DeviceOperationError({ operation: "settings", reason: "settings_failed", cause }),
    ),
  );
  const initialSettings = yield* readDeviceSettings;
  const hostPlatform = yield* HostProcessPlatform;
  const hostEnvironment = yield* HostProcessEnvironment;
  const setupOpener = Option.getOrUndefined(
    yield* Effect.serviceOption(ProcessRunner.ProcessRunner),
  );
  const hostFiles = Option.getOrUndefined(yield* Effect.serviceOption(FileSystem.FileSystem));
  /** True when the folder holds a part of an Android SDK; an empty or unrelated folder is refused. */
  const holdsAndroidSdk = (folder: string) =>
    hostFiles === undefined
      ? Effect.succeed(true)
      : Effect.gen(function* () {
          const names = yield* hostFiles.readDirectory(folder);
          for (const name of names.filter((entry) => ANDROID_SDK_FOLDERS.includes(entry))) {
            // A file that only has an SDK folder's name does not make an SDK.
            const info = yield* Effect.result(
              hostFiles.stat(`${folder.replace(/[\\/]+$/, "")}/${name}`),
            );
            if (info._tag === "Success" && info.success.type === "Directory") return true;
          }
          return false;
        }).pipe(Effect.orElseSucceed(() => false));

  const statePubSub = yield* PubSub.unbounded<DeviceServiceState>();
  const initialHosts = yield* Effect.forEach(hosts.values(), (host) => host.summary);
  let publishedHosts = new Map(hosts);
  const stateRef = yield* SynchronizedRef.make<ServiceState>({
    state: {
      supportsHostRetry: true,
      supportsToolUpdate: installTool !== undefined,
      supportsToolInspection: true,
      hosts: initialHosts,
      hostStatus: initialSettings.enabled ? "idle" : "disabled",
      hostStatuses: {},
      devices: [],
      sessions: [],
      onboardingCompleted: initialSettings.onboardingCompleted,
      agentAccessEnabled: initialSettings.agentAccessEnabled,
      setupTargets: setupOpener ? openableSetupTargets(hostPlatform, hostEnvironment) : [],
      ...(initialSettings.androidSdkPath ? { androidSdkPath: initialSettings.androidSdkPath } : {}),
      hubBasePath: DEVICE_HUB_ROUTE_PREFIX,
      revision: 0,
    },
  });

  const publish = (update: (state: DeviceServiceState) => DeviceServiceState) =>
    SynchronizedRef.updateAndGetEffect(stateRef, ({ state }) => {
      const next = { ...update(state), revision: state.revision + 1 };
      return PubSub.publish(statePubSub, next).pipe(Effect.as({ state: next }));
    }).pipe(Effect.map(({ state }) => state));

  const resolveHost = (hostId: DeviceHostId | undefined) =>
    Effect.gen(function* () {
      const id = hostId ?? LOCAL_DEVICE_HOST_ID;
      const host = hosts.get(id);
      if (!host) {
        return yield* new DeviceHostUnavailableError({ hostId: id, reason: "Unknown host." });
      }
      return host;
    });

  const setHostStatus = (
    hostId: DeviceHostId,
    status: DeviceServiceState["hostStatuses"][string],
  ) =>
    Effect.suspend(() =>
      !hosts.has(hostId)
        ? SynchronizedRef.get(stateRef).pipe(Effect.map(({ state }) => state))
        : publish((state) => ({
            ...state,
            ...(hostId === LOCAL_DEVICE_HOST_ID
              ? { hostStatus: status.status, hostStatusDetail: status.detail }
              : {}),
            hostStatuses: {
              ...state.hostStatuses,
              [hostId]: {
                ...(state.hostStatuses[hostId]?.androidDiscoveryIncomplete
                  ? { androidDiscoveryIncomplete: true }
                  : {}),
                ...status,
              },
            },
          })),
    );

  const readiness: DeviceService["Service"]["readiness"] = Effect.fn("DeviceService.readiness")(
    function* (hostId) {
      const host = yield* resolveHost(hostId);
      if (!(yield* readDeviceSettings).enabled) {
        return yield* new DeviceHostUnavailableError({
          hostId: host.id,
          reason:
            "Device support is off. Enable it in the Device panel before installing or starting device tools.",
        });
      }
      const ready = yield* host
        .ensureReady((status, detail) =>
          setHostStatus(host.id, { status, detail }).pipe(Effect.asVoid),
        )
        .pipe(
          Effect.tapError((error) =>
            setHostStatus(host.id, {
              status: "failed",
              detail:
                error._tag === "DeviceHostError" && error.step === "probe"
                  ? sshProbeFailureMessage(error)
                  : error.message,
            }),
          ),
          Effect.mapError(
            (error) =>
              new DeviceHostUnavailableError({
                hostId: host.id,
                reason:
                  error._tag === "NodeRuntimeUnavailableError"
                    ? nodeRuntimeUnavailableMessage("Local device support")
                    : error.step === "probe"
                      ? sshProbeFailureMessage(error)
                      : `Device support failed during ${error.step}.`,
                cause: error,
              }),
          ),
        );
      if (hosts.get(host.id) !== host)
        return yield* new DeviceHostUnavailableError({
          hostId: host.id,
          reason: "Host configuration changed. Retry the operation.",
        });
      const { state } = yield* SynchronizedRef.get(stateRef);
      if (state.hostStatuses[host.id]?.status !== "ready") {
        yield* setHostStatus(host.id, { status: "ready" });
      }
      return { hostId: host.id, ...ready };
    },
    lifecycleLock.withPermit,
  );

  const readinessIfSupported: DeviceService["Service"]["readinessIfSupported"] = Effect.fn(
    "DeviceService.readinessIfSupported",
  )(function* (hostId) {
    if (!(yield* readDeviceSettings).enabled) return null;
    const host = yield* resolveHost(hostId);
    const summary = yield* host.summary;
    if (summary.kind === "local" && !summary.platforms.some((platform) => platform.available))
      return null;
    return yield* readiness(host.id);
  });

  const agentReadinessIfSupported: DeviceService["Service"]["agentReadinessIfSupported"] =
    Effect.fn("DeviceService.agentReadinessIfSupported")(function* (hostId, options) {
      const deviceSettings = yield* readDeviceSettings;
      if (!deviceSettings.enabled) return null;
      if (!deviceSettings.agentAccessEnabled && options?.consented !== true) return null;
      const host = yield* resolveHost(hostId);
      const summary = yield* host.summary;
      if (summary.kind === "local" && !summary.platforms.some((platform) => platform.available))
        return null;
      const ready = yield* host
        .ensureAgentReady((phase, detail) =>
          setHostStatus(host.id, { status: phase, detail }).pipe(Effect.asVoid),
        )
        .pipe(
          Effect.tapError((error) =>
            setHostStatus(host.id, {
              status: "failed",
              detail:
                error._tag === "DeviceHostError" && error.step === "probe"
                  ? sshProbeFailureMessage(error)
                  : error.message,
            }),
          ),
          Effect.mapError(
            (error) =>
              new DeviceHostUnavailableError({
                hostId: host.id,
                reason:
                  error._tag === "NodeRuntimeUnavailableError"
                    ? nodeRuntimeUnavailableMessage("Local device support")
                    : error._tag === "DeviceHostTimeoutError"
                      ? `Agent tools did not start within ${error.timeoutMs} ms.`
                      : error._tag === "AgentDeviceStartError"
                        ? error.message
                        : error.step === "probe"
                          ? sshProbeFailureMessage(error)
                          : `Device support failed during ${error.step}.`,
                cause: error,
              }),
          ),
        );
      const hostSummaries = yield* Effect.forEach(hosts.values(), (candidate) => candidate.summary);
      yield* publish((state) => ({ ...state, hosts: hostSummaries }));
      yield* setHostStatus(host.id, { status: "ready" });
      return { hostId: host.id, ...ready };
    }, lifecycleLock.withPermit);

  const currentReadiness: DeviceService["Service"]["currentReadiness"] = (hostId) =>
    resolveHost(hostId).pipe(
      Effect.flatMap((host) =>
        host.current.pipe(Effect.map((ready) => (ready ? { hostId: host.id, ...ready } : null))),
      ),
      Effect.orElseSucceed(() => null),
    );

  const fetchDevices = Effect.fn("DeviceService.fetchDevices")(function* (ready: DeviceReadiness) {
    const { devices, detail, androidDiscoveryIncomplete } = yield* ready.devices.list;
    return {
      devices: devices.map((device): DeviceSummary => ({ ...device, hostId: ready.hostId })),
      detail,
      androidDiscoveryIncomplete,
    };
  });

  const refresh = Effect.fn("DeviceService.refresh")(function* (ready: DeviceReadiness) {
    const host = hosts.get(ready.hostId);
    const { devices, detail, androidDiscoveryIncomplete } = yield* fetchDevices(ready);
    const hostSummaries = yield* Effect.forEach(hosts.values(), (host) => host.summary);
    return yield* lifecycleLock.withPermit(
      Effect.gen(function* () {
        if (!(yield* readDeviceSettings).enabled || !host || hosts.get(ready.hostId) !== host)
          return (yield* SynchronizedRef.get(stateRef)).state;
        return yield* publish((state) => ({
          ...state,
          hosts: hostSummaries,
          ...(ready.hostId === LOCAL_DEVICE_HOST_ID ? { hostStatusDetail: detail } : {}),
          devices: [
            ...state.devices.filter((device) => device.hostId !== ready.hostId),
            ...devices,
          ],
          hostStatuses: {
            ...state.hostStatuses,
            [ready.hostId]: {
              status: "ready",
              ...(detail ? { detail } : {}),
              ...(androidDiscoveryIncomplete ? { androidDiscoveryIncomplete } : {}),
            },
          },
        }));
      }),
    );
  });

  const list: DeviceService["Service"]["list"] = Effect.gen(function* () {
    if (!(yield* readDeviceSettings).enabled) return (yield* SynchronizedRef.get(stateRef)).state;
    yield* Effect.forEach(
      hosts.values(),
      (host) =>
        Effect.gen(function* () {
          const ready = yield* readinessIfSupported(host.id);
          if (ready) yield* refresh(ready);
        }).pipe(
          Effect.catch((error) =>
            setHostStatus(host.id, {
              status: "failed",
              detail: error._tag === "DeviceHostUnavailableError" ? error.reason : error.message,
            }),
          ),
        ),
      { concurrency: 4 },
    );
    return (yield* SynchronizedRef.get(stateRef)).state;
  }).pipe(Effect.withSpan("DeviceService.list"));

  const inspect = Effect.gen(function* () {
    yield* Effect.forEach(
      hosts.values(),
      (host) =>
        Effect.gen(function* () {
          const result = yield* (host.inspect ?? host.summary).pipe(Effect.result);
          if (hosts.get(host.id) !== host) return;
          if (result._tag === "Failure") {
            yield* publish((state) => ({
              ...state,
              hosts: state.hosts.map((value) =>
                value.id === host.id
                  ? {
                      ...value,
                      toolInspectionError:
                        "Cannot check versions. Reconnect the host and check again. Installed tools have not been changed.",
                    }
                  : value,
              ),
            }));
            return;
          }
          yield* publish((state) => ({
            ...state,
            hosts: state.hosts.map((value) => (value.id === host.id ? result.success : value)),
          }));
        }),
      { concurrency: 4 },
    );
    return (yield* SynchronizedRef.get(stateRef)).state;
  });

  const retryHost: DeviceService["Service"]["retryHost"] = Effect.fn("DeviceService.retryHost")(
    function* (hostId) {
      yield* resolveHost(hostId);
      if (!(yield* readDeviceSettings).enabled) return (yield* SynchronizedRef.get(stateRef)).state;
      yield* Effect.gen(function* () {
        const ready =
          (yield* agentReadinessIfSupported(hostId)) ?? (yield* readinessIfSupported(hostId));
        if (ready) yield* refresh(ready);
      }).pipe(
        Effect.catch((error) =>
          setHostStatus(hostId, {
            status: "failed",
            detail: error._tag === "DeviceHostUnavailableError" ? error.reason : error.message,
          }),
        ),
      );
      return (yield* SynchronizedRef.get(stateRef)).state;
    },
  );

  /** Opens in flight: counted from before a host is asked to be ready until the session is published or the open fails. */
  const opening = yield* Ref.make(0);
  /** An SDK folder was saved while the local helpers were in use; they start again once idle. */
  const sdkRestartPending = yield* Ref.make(false);
  const localInUse = Effect.gen(function* () {
    const { state } = yield* SynchronizedRef.get(stateRef);
    return (
      (yield* Ref.get(opening)) > 0 ||
      state.sessions.some((session) => session.hostId === LOCAL_DEVICE_HOST_ID) ||
      (state.bootingDevices ?? []).some((device) => device.hostId === LOCAL_DEVICE_HOST_ID)
    );
  });
  /** Stops the local helpers for a pending SDK folder when nothing uses them. Needs the lifecycle lock. */
  const restartForSdkFolder = Effect.gen(function* () {
    if (!(yield* Ref.get(sdkRestartPending)) || (yield* localInUse)) return false;
    const local = hosts.get(LOCAL_DEVICE_HOST_ID);
    // The request stays pending until the stop is done, so an interrupted one is tried again.
    yield* Effect.uninterruptible(
      (local ? local.stop : Effect.void).pipe(Effect.andThen(Ref.set(sdkRestartPending, false))),
    );
    return true;
  });
  /** After a device closes or an open ends: apply a waiting SDK folder if the helpers are now idle. */
  const settleSdkFolder = lifecycleLock
    .withPermit(
      Effect.gen(function* () {
        if (!(yield* restartForSdkFolder)) return;
        // The stopped helpers are no longer ready, and their device list is the old one.
        yield* publish((state) => ({
          ...state,
          hostStatus: "idle",
          hostStatusDetail: undefined,
          hostStatuses: Object.fromEntries(
            Object.entries(state.hostStatuses).filter(([id]) => id !== LOCAL_DEVICE_HOST_ID),
          ),
          devices: state.devices.filter((device) => device.hostId !== LOCAL_DEVICE_HOST_ID),
          androidSdkPending: false,
        }));
      }),
    )
    .pipe(Effect.ignore);

  const configure: DeviceService["Service"]["configure"] = Effect.fn("DeviceService.configure")(
    function* (input) {
      const currentSettings = yield* readDeviceSettings;
      const nextEnabled = input.enabled ?? currentSettings.enabled;
      const nextAgentAccess = input.agentAccessEnabled ?? currentSettings.agentAccessEnabled;
      const nextSdkPath = input.androidSdkPath?.trim();
      if (
        nextSdkPath !== undefined &&
        nextSdkPath !== "" &&
        !(isAbsoluteFolder(nextSdkPath, hostPlatform) && (yield* holdsAndroidSdk(nextSdkPath)))
      )
        return yield* new DeviceOperationError({
          operation: "configure",
          reason: "invalid_payload",
          cause: new Error(
            "The Android SDK folder must be a full path to a folder with SDK parts.",
          ),
        });
      const sdkPathChanged =
        nextSdkPath !== undefined && nextSdkPath !== currentSettings.androidSdkPath;
      yield* lifecycleLock.withPermit(
        Effect.gen(function* () {
          yield* settings
            .updateSettings({
              ...(input.enabled === undefined ? {} : { enableDeviceSupport: input.enabled }),
              ...(input.agentAccessEnabled === undefined
                ? {}
                : { enableAgentDeviceAccess: input.agentAccessEnabled }),
              ...(input.onboardingCompleted === undefined
                ? {}
                : { deviceOnboardingCompleted: input.onboardingCompleted }),
              ...(sdkPathChanged ? { androidSdkPath: nextSdkPath } : {}),
            })
            .pipe(
              Effect.mapError(
                (cause) =>
                  new DeviceOperationError({
                    operation: "configure",
                    reason: "settings_failed",
                    cause,
                  }),
              ),
            );
          if (!nextEnabled) {
            yield* Effect.forEach(hosts.values(), (host) => host.stop, { discard: true });
          } else if (sdkPathChanged) {
            // The local helpers read the SDK folder when they start, so they start again: now,
            // or once the device that is open or opening on them is closed.
            yield* Ref.set(sdkRestartPending, true);
            yield* restartForSdkFolder;
          } else if (input.agentAccessEnabled === false) {
            yield* Effect.forEach(hosts.values(), (host) => host.stopAgent, { discard: true });
          }
          // Turning support off stops every helper, so nothing waits for a restart.
          if (!nextEnabled) yield* Ref.set(sdkRestartPending, false);
          const sdkPending = yield* Ref.get(sdkRestartPending);
          yield* publish((state) => ({
            ...state,
            hostStatus: nextEnabled ? "idle" : "disabled",
            hostStatusDetail: undefined,
            hostStatuses: {},
            devices: nextEnabled ? state.devices : [],
            sessions: nextEnabled ? state.sessions : [],
            bootingDevices: nextEnabled ? state.bootingDevices : [],
            agentAccessEnabled: nextAgentAccess,
            onboardingCompleted: input.onboardingCompleted ?? state.onboardingCompleted,
            ...(sdkPathChanged ? { androidSdkPath: nextSdkPath } : {}),
            androidSdkPending: sdkPending,
          }));
        }),
      );
      if (nextEnabled && nextAgentAccess && input.agentAccessEnabled === true) {
        yield* agentReadinessIfSupported();
      }
      return yield* list;
    },
  );

  const findDevice = (
    state: DeviceServiceState,
    hostId: DeviceHostId,
    deviceId: DeviceId,
  ): DeviceSummary | undefined =>
    state.devices.find((device) => device.hostId === hostId && device.id === deviceId);

  const ensurePlatform = Effect.fn("DeviceService.ensurePlatform")(function* (
    host: DeviceHost.DeviceHost["Service"],
    platform: DevicePlatform,
  ) {
    const availability = yield* host.platformAvailability(platform);
    if (!availability.available) {
      return yield* new DevicePlatformUnavailableError({
        hostId: host.id,
        platform,
        reason: availability.reason ?? "Platform toolchain missing.",
      });
    }
  });

  /** Simulators boot only below the configured per-host limit; physical devices never count. */
  const ensureBootCapacity = Effect.fn("DeviceService.ensureBootCapacity")(function* (
    state: DeviceServiceState,
    device: DeviceSummary,
  ) {
    const { maxBootedDevices } = yield* readDeviceSettings;
    if (maxBootedDevices === null) return;
    const running = new Map<DeviceId, string>();
    for (const entry of [
      ...state.devices.filter((entry) => entry.booted),
      ...(state.bootingDevices ?? []),
    ]) {
      if (entry.hostId === device.hostId && !entry.physical) running.set(entry.id, entry.name);
    }
    if (running.size < maxBootedDevices) return;
    return yield* new DeviceBootError({
      hostId: device.hostId,
      deviceId: device.id,
      reason: "limit_reached",
      diagnostics: `Limit: ${maxBootedDevices}. Running: ${[...running.values()].join(", ")}.`,
      cause: undefined,
    });
  });

  // The count goes up under the lifecycle lock, so a folder change either sees this open and
  // waits, or has already stopped the helpers and this open starts them again.
  const open: DeviceService["Service"]["open"] = (input) =>
    Effect.acquireUseRelease(
      lifecycleLock.withPermit(Ref.update(opening, (count) => count + 1)),
      () => openDevice(input),
      () => Ref.update(opening, (count) => count - 1).pipe(Effect.andThen(settleSdkFolder)),
    );
  const openDevice = Effect.fn("DeviceService.open")(function* (input: DeviceOpenInput) {
    const host = yield* resolveHost(input.hostId);
    yield* ensurePlatform(host, input.platform);
    const ready = yield* readiness(host.id);
    let state = yield* refresh(ready);
    let device = findDevice(state, host.id, input.deviceId);
    if (!device) {
      return yield* new DeviceNotFoundError({ hostId: host.id, deviceId: input.deviceId });
    }
    if (device.platform === "android" && !device.physical) {
      // Resolve the override on the device host the way its hub does.
      const encoders = yield* ready.run(ready.nodePath, [
        "-e",
        `const { spawnSync } = require("node:child_process");
const result = spawnSync(process.env.SERVE_EMU_FFMPEG?.trim() || "ffmpeg", ["-hide_banner", "-encoders"], {
  stdio: "inherit", timeout: 10000, killSignal: "SIGKILL",
});
process.exitCode = result.error ? 1 : (result.status ?? 1);`,
      ]);
      if (encoders.code !== 0) {
        return yield* new DevicePlatformUnavailableError({
          hostId: host.id,
          platform: "android",
          reason:
            "Android emulator video needs working ffmpeg with the libx264 encoder. Install it on the device host's PATH or set SERVE_EMU_FFMPEG there, then retry opening the emulator. After changing PATH or SERVE_EMU_FFMPEG, turn device support off and on for SSH hosts, or restart the local environment server.",
        });
      }
      if (!/^\s*V\S*[ \t]+libx264(?:[ \t]|$)/m.test(`${encoders.stdout}\n${encoders.stderr}`)) {
        return yield* new DevicePlatformUnavailableError({
          hostId: host.id,
          platform: "android",
          reason:
            "Android emulator video needs the libx264 encoder. Install an ffmpeg build that includes libx264 on the device host, then retry opening the emulator. After changing PATH or SERVE_EMU_FFMPEG, turn device support off and on for SSH hosts, or restart the local environment server.",
        });
      }
    }
    if (!device.booted && input.boot !== false) {
      if (!device.physical) yield* ensureBootCapacity(state, device);
      const booting = { ...device, threadId: input.threadId };
      yield* publish((current) => ({
        ...current,
        bootingDevices: [
          ...(current.bootingDevices ?? []).filter(
            (entry) => entry.hostId !== booting.hostId || entry.id !== booting.id,
          ),
          booting,
        ],
      }));
      const bootedId = yield* ready.devices.boot(device).pipe(
        Effect.ensuring(
          publish((current) => ({
            ...current,
            bootingDevices: (current.bootingDevices ?? []).filter(
              (entry) => entry.hostId !== booting.hostId || entry.id !== booting.id,
            ),
          })),
        ),
      );
      state = yield* refresh(ready);
      device = findDevice(state, host.id, bootedId) ?? findDevice(state, host.id, device.id);
      if (!device) {
        return yield* new DeviceNotFoundError({ hostId: host.id, deviceId: bootedId });
      }
    } else if (device.booted) {
      yield* ready.devices.attach(device);
    }
    if (hosts.get(host.id) !== host)
      return yield* new DeviceHostUnavailableError({
        hostId: host.id,
        reason: "Host configuration changed. Retry the operation.",
      });
    const openedAt = DateTime.formatIso(yield* DateTime.now);
    const session: DeviceSession = {
      threadId: input.threadId,
      hostId: host.id,
      deviceId: device.id,
      platform: device.platform,
      openedAt,
    };
    yield* lifecycleLock.withPermit(
      Effect.gen(function* () {
        if (!(yield* readDeviceSettings).enabled)
          return yield* new DeviceHostUnavailableError({
            hostId: host.id,
            reason: "Device support was turned off while the device was opening.",
          });
        yield* publish((current) => ({
          ...current,
          sessions: [
            ...current.sessions.filter(
              (existing) =>
                !(
                  existing.threadId === session.threadId &&
                  existing.hostId === session.hostId &&
                  existing.deviceId === session.deviceId
                ),
            ),
            session,
          ],
        }));
      }),
    );
    return session;
  });

  const shutdownDevice = Effect.fn("DeviceService.shutdownDevice")(function* (
    hostId: DeviceHostId,
    deviceId: DeviceId,
    platform: DevicePlatform,
  ) {
    const ready = yield* readiness(hostId);
    yield* ready.devices.shutdown({ id: deviceId, platform });
    yield* publish((state) => ({
      ...state,
      devices: state.devices.map((device) =>
        device.hostId === ready.hostId && device.id === deviceId
          ? { ...device, booted: false }
          : device,
      ),
      sessions: state.sessions.filter(
        (session) => !(session.hostId === ready.hostId && session.deviceId === deviceId),
      ),
    }));
    // Discovery can stall while an emulator saves its snapshot. A failed
    // refresh must not turn an accepted shutdown into an action failure.
    yield* refresh(ready).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Device discovery unavailable after shutdown", { cause }),
      ),
    );
  });

  const close: DeviceService["Service"]["close"] = Effect.fn("DeviceService.close")(
    function* (input) {
      const { state } = yield* SynchronizedRef.get(stateRef);
      const closing = state.sessions.filter(
        (session) =>
          session.threadId === input.threadId &&
          (input.hostId === undefined || session.hostId === input.hostId) &&
          (input.deviceId === undefined || session.deviceId === input.deviceId),
      );
      if (closing.length === 0) return;
      yield* publish((current) => ({
        ...current,
        sessions: current.sessions.filter((session) => !closing.includes(session)),
      }));
      // The session is gone either way, so a waiting SDK folder is applied even when the
      // power-off fails or is cancelled.
      yield* (
        input.shutdown
          ? Effect.forEach(
              closing,
              (session) => shutdownDevice(session.hostId, session.deviceId, session.platform),
              { discard: true },
            )
          : Effect.void
      ).pipe(Effect.ensuring(settleSdkFolder));
    },
  );

  const shutdown: DeviceService["Service"]["shutdown"] = Effect.fn("DeviceService.shutdown")(
    function* (input) {
      const host = yield* resolveHost(input.hostId);
      yield* shutdownDevice(host.id, input.deviceId, input.platform);
      // Sessions on a powered-off device are stale in every thread.
      yield* publish((current) => ({
        ...current,
        sessions: current.sessions.filter(
          (session) => !(session.hostId === host.id && session.deviceId === input.deviceId),
        ),
      }));
      yield* settleSdkFolder;
    },
  );

  const screenshot: DeviceService["Service"]["screenshot"] = Effect.fn("DeviceService.screenshot")(
    function* (input) {
      const { ready, device } = yield* resolveDevice(input.hostId, input.deviceId);
      return { device, png: yield* ready.devices.screenshot(device) };
    },
  );

  const resolveDevice = Effect.fn("DeviceService.resolveDevice")(function* (
    hostId: DeviceHostId | undefined,
    deviceId: DeviceId,
  ) {
    const host = yield* resolveHost(hostId);
    const ready = yield* readiness(host.id);
    const { state } = yield* SynchronizedRef.get(stateRef);
    const device =
      findDevice(state, host.id, deviceId) ?? findDevice(yield* refresh(ready), host.id, deviceId);
    if (!device) return yield* new DeviceNotFoundError({ hostId: host.id, deviceId });
    return { ready, device };
  });

  const detail: DeviceService["Service"]["detail"] = Effect.fn("DeviceService.detail")(
    function* (input) {
      const { ready, device } = yield* resolveDevice(input.hostId, input.deviceId);
      const read = yield* readDeviceDetail(ready, device.platform, device.id);
      return {
        hostId: ready.hostId,
        deviceId: device.id,
        settings: read.settings,
        foregroundApp: read.foregroundApp,
        readAt: DateTime.formatIso(yield* DateTime.now),
      };
    },
  );

  const action: DeviceService["Service"]["action"] = Effect.fn("DeviceService.action")(
    function* (input) {
      const { ready, device } = yield* resolveDevice(input.hostId, input.deviceId);
      yield* runDeviceAction(ready, device.platform, input);
      return yield* detail({ hostId: ready.hostId, deviceId: device.id });
    },
  );

  const sessionsForThread: DeviceService["Service"]["sessionsForThread"] = (threadId) =>
    SynchronizedRef.get(stateRef).pipe(
      Effect.map(({ state }) => state.sessions.filter((session) => session.threadId === threadId)),
    );

  return {
    ...DeviceService.of({
      testHost,
      updateTool: (tool) =>
        lifecycleLock.withPermit(
          Effect.gen(function* () {
            if (!installTool)
              return yield* new DeviceOperationError({
                operation: "update device tool",
                reason: "request_failed",
                cause: new Error("Tool installation is unavailable in this device service."),
              });
            yield* installTool(tool);
            return yield* inspect;
          }),
        ),
      retryHost,
      inspect,
      openSetupTarget: (input) =>
        setupOpener
          ? openSetupTarget(input.target).pipe(
              Effect.provideService(ProcessRunner.ProcessRunner, setupOpener),
              Effect.provideService(HostProcessPlatform, hostPlatform),
              Effect.provideService(HostProcessEnvironment, hostEnvironment),
            )
          : Effect.succeed({ opened: false, refused: "cannot_open" as const }),
      agentCli: Effect.fail(
        new DeviceHostUnavailableError({
          hostId: LOCAL_DEVICE_HOST_ID,
          reason: "Agent CLI installation is unavailable in this device service.",
        }),
      ),
      agentTarget: (input) =>
        Effect.gen(function* () {
          const host = yield* resolveHost(input.hostId);
          const ready = yield* agentReadinessIfSupported(input.hostId, {
            consented: input.consented === true,
          });
          if (!ready)
            return yield* new DeviceHostUnavailableError({
              hostId: input.hostId,
              reason:
                "Agent device access requires enabled device support, agent access, and an available simulator platform on this host.",
            });
          const configPath = yield* lifecycleLock.withPermit(
            Effect.gen(function* () {
              if (hosts.get(host.id) !== host)
                return yield* new DeviceHostUnavailableError({
                  hostId: host.id,
                  reason: "Host configuration changed. Retry the operation.",
                });
              return yield* configureAgent(input.hostId, ready);
            }),
          );
          const session = yield* agentDeviceSession(
            input.threadId,
            input.hostId,
            input.deviceId,
          ).pipe(Effect.provideService(Crypto.Crypto, crypto));
          return ["--config", configPath, "--session", session];
        }),
      state: SynchronizedRef.get(stateRef).pipe(Effect.map(({ state }) => state)),
      subscribe: PubSub.subscribe(statePubSub),
      configure,
      list,
      open,
      close,
      shutdown,
      detail,
      action,
      screenshot,
      readiness,
      readinessIfSupported,
      agentReadinessIfSupported,
      currentReadiness,
      sessionsForThread,
    }),
    setHostStatus,
    withLifecycleLock: lifecycleLock.withPermit,
    refreshHosts: Effect.gen(function* () {
      const summaries = yield* Effect.forEach(hosts.values(), (host) => host.summary);
      const unchanged = (id: DeviceHostId) =>
        hosts.has(id) && hosts.get(id) === publishedHosts.get(id);
      yield* publish((state) => ({
        ...state,
        hosts: summaries,
        hostStatuses: Object.fromEntries(
          Object.entries(state.hostStatuses).filter(([id]) => unchanged(id)),
        ),
        devices: state.devices.filter((device) => unchanged(device.hostId)),
        sessions: state.sessions.filter((session) => unchanged(session.hostId)),
      }));
      publishedHosts = new Map(hosts);
    }),
  };
});

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const localHost = yield* DeviceHost.DeviceHost;
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const settings = yield* ServerSettings.ServerSettingsService;
  const scope = yield* Scope.Scope;
  const hosts = new Map<DeviceHostId, DeviceHost.DeviceHost["Service"]>([
    [localHost.id, localHost],
  ]);
  const crypto = yield* Crypto.Crypto;
  const configPath = (hostId: DeviceHostId) =>
    agentDeviceConfigPath(config.stateDir, hostId, path).pipe(
      Effect.provideService(Crypto.Crypto, crypto),
    );
  const configureAgent = (hostId: DeviceHostId, ready: DeviceHost.DeviceHostAgentReady) =>
    Effect.gen(function* () {
      const file = yield* configPath(hostId);
      yield* writeAgentDeviceConfig(file, ready.agentDevice);
      return file;
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.mapError(
        (cause) =>
          new DeviceOperationError({
            operation: "configure agent",
            reason: "settings_failed",
            cause,
          }),
      ),
    );
  const probeContext =
    yield* Effect.context<Effect.Services<ReturnType<typeof SshDeviceHost.probe>>>();
  const localTargetContext =
    yield* Effect.context<Effect.Services<ReturnType<typeof isLocalSshDeviceHost>>>();
  const service = yield* makeWithHosts(
    hosts,
    (host) =>
      Effect.gen(function* () {
        if (yield* isLocalSshDeviceHost(host).pipe(Effect.provide(localTargetContext))) {
          return yield* localHost.summary;
        }
        return yield* SshDeviceHost.probe(host).pipe(Effect.provide(probeContext));
      }).pipe(
        Effect.mapError(
          (error) =>
            new DeviceOperationError({
              operation: "probe host",
              reason: "request_failed",
              cause: error,
            }),
        ),
      ),
    configureAgent,
    (tool) =>
      (tool === "hub" ? ensureDeviceHub(config.baseDir) : ensureAgentDevice(config.baseDir)).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(ProcessRunner.ProcessRunner, runner),
        Effect.mapError(
          (cause) =>
            new DeviceOperationError({
              operation: "update device tool",
              reason: "command_failed",
              // Only the exit code goes into the shown message; npm's stderr can carry registry credentials.
              ...(cause.exitCode !== undefined ? { exitCode: cause.exitCode } : {}),
              cause,
            }),
        ),
      ),
  );
  const hostContext =
    yield* Effect.context<Effect.Services<ReturnType<typeof SshDeviceHost.make>>>();
  const configured = new Map<string, { config: SshDeviceHostConfig; scope: Scope.Closeable }>();
  const reconcile = (configuredHosts: ReadonlyArray<SshDeviceHostConfig>) =>
    Effect.gen(function* () {
      const next = yield* remoteSshDeviceHosts(configuredHosts).pipe(
        Effect.provide(localTargetContext),
      );
      const removed = yield* service.withLifecycleLock(
        Effect.gen(function* () {
          const removed: Array<{ id: string; scope: Scope.Closeable }> = [];
          for (const [id, previous] of configured) {
            if (
              next.some(
                (host) =>
                  host.id === id &&
                  host.label === previous.config.label &&
                  host.target === previous.config.target &&
                  host.port === previous.config.port &&
                  host.identityFile === previous.config.identityFile,
              )
            )
              continue;
            hosts.delete(id);
            configured.delete(id);
            removed.push({ id, scope: previous.scope });
          }
          if (removed.length > 0) yield* service.refreshHosts;
          return removed;
        }),
      );
      // Stop old writers before deleting config files or publishing replacements, without blocking healthy hosts.
      yield* Effect.forEach(
        removed,
        ({ id, scope }) =>
          Effect.gen(function* () {
            yield* Scope.close(scope, Exit.void);
            yield* fs.remove(yield* configPath(id), { force: true }).pipe(Effect.ignore);
          }),
        { concurrency: 4, discard: true },
      );
      yield* service.withLifecycleLock(
        Effect.gen(function* () {
          let added = false;
          for (const host of next) {
            if (configured.has(host.id)) continue;
            added = true;
            const hostScope = yield* Scope.fork(scope);
            const instance = yield* SshDeviceHost.make(
              host,
              (ready) =>
                configureAgent(host.id, ready).pipe(
                  Effect.asVoid,
                  Effect.mapError(
                    (error) =>
                      new DeviceHost.DeviceHostError({
                        hostId: host.id,
                        step: "configuring agent access",
                        cause: error,
                      }),
                  ),
                ),
              (status, detail) =>
                service
                  .setHostStatus(host.id, { status, ...(detail ? { detail } : {}) })
                  .pipe(Effect.asVoid),
            ).pipe(Effect.provideService(Scope.Scope, hostScope), Effect.provide(hostContext));
            hosts.set(host.id, instance);
            configured.set(host.id, { config: host, scope: hostScope });
          }
          // Refresh again after removed scopes closed so a late status write from an old host cannot linger.
          if (added || removed.length > 0) yield* service.refreshHosts;
        }),
      );
    });
  const changes = yield* settings.subscribeChanges;
  yield* reconcile((yield* settings.getSettings).deviceHosts);
  yield* changes.pipe(
    Stream.runForEach((value) => reconcile(value.deviceHosts)),
    Effect.forkIn(scope),
  );
  yield* Effect.addFinalizer(() =>
    Effect.forEach(configured.values(), (value) => Scope.close(value.scope, Exit.void), {
      discard: true,
      concurrency: 4,
    }),
  );
  return {
    ...service,
    agentCli: resolveNodeExecutable("Device automation").pipe(
      Effect.andThen(ensureAgentDevice(config.baseDir)),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.provideService(ProcessRunner.ProcessRunner, runner),
      Effect.map((tool) => tool.entryPath),
      Effect.mapError((error) =>
        error._tag === "NodeRuntimeUnavailableError"
          ? new DeviceHostUnavailableError({
              hostId: LOCAL_DEVICE_HOST_ID,
              reason: nodeRuntimeUnavailableMessage("Device automation"),
              cause: error,
            })
          : new DeviceOperationError({
              operation: "install agent CLI",
              reason: "command_failed",
              cause: error,
            }),
      ),
    ),
  };
});

/** The local host reads the chosen Android SDK folder from this machine's settings. */
const androidSdkFolderLayer = Layer.effect(
  LocalDeviceHost.AndroidSdkFolder,
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    return settings.getSettings.pipe(
      Effect.map((value) => value.androidSdkPath),
      Effect.orElseSucceed(() => ""),
    );
  }),
);

export const layer = Layer.effect(DeviceService, make).pipe(
  Layer.provide(LocalDeviceHost.layer.pipe(Layer.provide(androidSdkFolderLayer))),
);

/** State stream for WS subscribers: current snapshot first, then every change. */
export const stateStream = (service: DeviceService["Service"]): Stream.Stream<DeviceServiceState> =>
  Stream.unwrap(
    Effect.gen(function* () {
      // Subscribe before reading the snapshot so no change between the two
      // is lost; the scope lives as long as the stream does.
      const subscription = yield* service.subscribe;
      const initial = yield* service.state;
      return Stream.concat(Stream.make(initial), Stream.fromSubscription(subscription));
    }),
  ).pipe(Stream.scoped);
