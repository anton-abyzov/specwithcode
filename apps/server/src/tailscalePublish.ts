/**
 * Publishing a running server on this machine's own Tailscale name.
 *
 * Shared by `specweave-studio pair --tailscale`, `specweave-studio fleet
 * invite` and the in-app invitation (Settings > Machines), so all three
 * decide the same way whether a Serve mapping is safe to (re)configure: only
 * an unreachable port, or a mapping already fronting this exact environment.
 * Any other responder keeps its mapping.
 */
import { ExecutionEnvironmentDescriptor } from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import {
  buildTailscaleHttpsBaseUrl,
  disableTailscaleServe,
  ensureTailscaleServe,
  readTailscaleServeRoutes,
  readTailscaleStatus,
  type TailscaleServeRoute,
} from "@specweave-studio/tailscale";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import type { ChildProcessSpawner } from "effect/process";

import { writeFileStringAtomically } from "./atomicWrite.ts";
import {
  INSTANCE_SETTINGS_FILE,
  type PersistedServerRuntimeState,
  readInstanceSettingsFile,
} from "./serverRuntimeState.ts";
import { formatHostForUrl, isLoopbackHost, isWildcardHost } from "./startupAccess.ts";
import { otherListenerUids, portHeldOnlyByUid } from "./studio/switchListenerOwner.ts";

const WELL_KNOWN_ENVIRONMENT_PATH = "/.well-known/studio/environment";
const PROBE_TIMEOUT = Duration.millis(2_500);
// Tailscale provisions an HTTPS certificate on the first request to a fresh
// serve mapping, which can take a few seconds.
const TAILSCALE_PROBE_ATTEMPTS = 5;
const TAILSCALE_PROBE_RETRY_DELAY = Duration.seconds(1);

// Each tailscale failure gets its own class (same reasoning as
// scripts/lib/dev-share.ts): distinct caller-visible message, distinct remedy.
export class TailscaleUnavailableError extends Schema.TaggedError<TailscaleUnavailableError>()(
  "TailscaleUnavailableError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Could not talk to Tailscale. Is tailscaled running? Try `tailscale status`.";
  }
}

export class MagicDnsNameMissingError extends Schema.TaggedError<MagicDnsNameMissingError>()(
  "MagicDnsNameMissingError",
  {},
) {
  override get message(): string {
    return "This machine has no MagicDNS name. Run `tailscale up` and enable MagicDNS.";
  }
}

export class ServesOtherEnvironmentError extends Schema.TaggedError<ServesOtherEnvironmentError>()(
  "ServesOtherEnvironmentError",
  { servePort: Schema.Number },
) {
  override get message(): string {
    return `Tailscale Serve on HTTPS port ${String(this.servePort)} already fronts a different Persi server. Pass --tailscale-serve-port to publish this one on another port.`;
  }
}

export class TailscaleServeFailedError extends Schema.TaggedError<TailscaleServeFailedError>()(
  "TailscaleServeFailedError",
  { servePort: Schema.Number, cause: Schema.Defect() },
) {
  override get message(): string {
    return `tailscale serve failed for HTTPS port ${String(this.servePort)}. Run \`tailscale serve --https=${String(this.servePort)} --bg <local-url>\` by hand to see why.`;
  }
}

export class ServePortOccupiedError extends Schema.TaggedError<ServePortOccupiedError>()(
  "ServePortOccupiedError",
  { servePort: Schema.Number },
) {
  override get message(): string {
    return `HTTPS port ${String(this.servePort)} on the tailnet already serves something that is not a Persi server. Pass --tailscale-serve-port to publish this one on another port.`;
  }
}

export class DevServerNotProxiableError extends Schema.TaggedError<DevServerNotProxiableError>()(
  "DevServerNotProxiableError",
  { devUrl: Schema.String },
) {
  override get message(): string {
    return `Tailscale Serve can only proxy plain-HTTP local targets, and this dev server runs at ${this.devUrl}. Pair without --tailscale instead.`;
  }
}

export type TailscalePublishError =
  | TailscaleUnavailableError
  | MagicDnsNameMissingError
  | ServesOtherEnvironmentError
  | TailscaleServeFailedError
  | ServePortOccupiedError
  | DevServerNotProxiableError;

const isDevServerNotProxiableError = Schema.is(DevServerNotProxiableError);

/**
 * The local endpoint Tailscale Serve should proxy to. Dev servers are
 * single-origin, so the web dev server's port is the one to publish; the
 * backend rides along behind Vite's proxy. Serve targets are always plain
 * HTTP, so an HTTPS dev URL cannot be proxied and is rejected.
 */
export const resolveTailscaleLocalTarget = (
  state: Pick<PersistedServerRuntimeState, "devUrl" | "host" | "port">,
): { readonly localPort: number; readonly localHost?: string } | DevServerNotProxiableError => {
  if (state.devUrl !== undefined) {
    const devUrl = new URL(state.devUrl);
    if (devUrl.protocol !== "http:") {
      return new DevServerNotProxiableError({ devUrl: state.devUrl });
    }
    const localPort = devUrl.port.length > 0 ? Number.parseInt(devUrl.port, 10) : 80;
    return isLoopbackHost(devUrl.hostname)
      ? { localPort }
      : { localPort, localHost: devUrl.hostname };
  }
  // A server bound to one specific interface does not answer on loopback, so
  // the proxy has to target that interface directly.
  if (state.host !== undefined && !isWildcardHost(state.host) && !isLoopbackHost(state.host)) {
    return { localPort: state.port, localHost: formatHostForUrl(state.host) };
  }
  return { localPort: state.port };
};

/**
 * Three outcomes, because they drive different decisions: a Persi
 * descriptor (pair with it), nothing answering (safe to configure Tailscale
 * Serve), or something answering that is not a Persi server (do NOT
 * overwrite its mapping).
 */
export type EnvironmentProbeResult =
  | { readonly _tag: "descriptor"; readonly descriptor: ExecutionEnvironmentDescriptor }
  | { readonly _tag: "unreachable" }
  | { readonly _tag: "not-a-studio-server" };

export const probeEnvironmentDescriptor = (
  baseUrl: string,
): Effect.Effect<EnvironmentProbeResult, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const request = HttpClientRequest.get(new URL(WELL_KNOWN_ENVIRONMENT_PATH, baseUrl).toString());
    const response = yield* client.execute(request).pipe(
      Effect.timeout(PROBE_TIMEOUT),
      // Transport failure or timeout: nothing (reachable) is listening there.
      Effect.mapError(() => ({ _tag: "unreachable" }) as const),
    );
    // Bad-gateway family means a proxy (Tailscale Serve) answered for a
    // backend that is gone — a stale mapping, not a live occupant. Treating
    // it as unreachable lets a publish repair its own mapping after the
    // server's port changed.
    if (response.status === 502 || response.status === 503 || response.status === 504) {
      return { _tag: "unreachable" } as const;
    }
    // Anything else that answered HTTP but not with a valid descriptor is
    // some other service.
    const descriptor = yield* HttpClientResponse.filterStatusOk(response).pipe(
      Effect.flatMap(HttpClientResponse.schemaBodyJson(ExecutionEnvironmentDescriptor)),
      Effect.mapError(() => ({ _tag: "not-a-studio-server" }) as const),
    );
    return { _tag: "descriptor", descriptor } as const;
  }).pipe(Effect.catch((outcome) => Effect.succeed(outcome)));

const awaitEnvironmentDescriptor = Effect.fn(function* (baseUrl: string) {
  let last: EnvironmentProbeResult = { _tag: "unreachable" };
  for (let attempt = 0; attempt < TAILSCALE_PROBE_ATTEMPTS; attempt += 1) {
    last = yield* probeEnvironmentDescriptor(baseUrl);
    if (last._tag === "descriptor") {
      return last;
    }
    yield* Effect.sleep(TAILSCALE_PROBE_RETRY_DELAY);
  }
  return last;
});

/**
 * Publishes the server described by `state` on this machine's MagicDNS name
 * at `servePort`, and returns its tailnet HTTPS base URL with notes for the
 * person. Never replaces a Serve mapping that fronts another server or
 * something that is not a Persi server.
 */
export const publishOnTailscale = Effect.fn("tailscale.publishOnTailscale")(function* (input: {
  readonly environmentId: string;
  readonly state: Pick<PersistedServerRuntimeState, "devUrl" | "host" | "port">;
  readonly servePort: number;
}) {
  const notes: Array<string> = [];
  const status = yield* readTailscaleStatus.pipe(
    Effect.mapError((cause) => new TailscaleUnavailableError({ cause })),
  );
  if (status.magicDnsName === null) {
    return yield* new MagicDnsNameMissingError();
  }
  const baseUrl = buildTailscaleHttpsBaseUrl({
    magicDnsName: status.magicDnsName,
    servePort: input.servePort,
  });

  // Only an unreachable port, or a mapping already fronting this exact
  // environment, is safe to (re)configure. Any other responder — Persi
  // or not — must not have its mapping silently replaced.
  const existing = yield* probeEnvironmentDescriptor(baseUrl);
  if (existing._tag === "descriptor") {
    if (existing.descriptor.environmentId !== input.environmentId) {
      return yield* new ServesOtherEnvironmentError({ servePort: input.servePort });
    }
    // Matching environment id proves the mapping reaches this server, but
    // not through which port: for a dev server it may front the backend
    // (whose /.well-known also answers) while /pair only renders through
    // the web origin. Reuse as-is for regular servers; fall through and
    // repoint our own mapping at the web port for dev servers.
    if (input.state.devUrl === undefined) {
      return { baseUrl, notes, configured: false };
    }
  }
  if (existing._tag === "not-a-studio-server") {
    return yield* new ServePortOccupiedError({ servePort: input.servePort });
  }

  const localTarget = resolveTailscaleLocalTarget(input.state);
  if (isDevServerNotProxiableError(localTarget)) {
    return yield* localTarget;
  }
  yield* ensureTailscaleServe({
    localPort: localTarget.localPort,
    servePort: input.servePort,
    ...(localTarget.localHost !== undefined ? { localHost: localTarget.localHost } : {}),
  }).pipe(
    Effect.mapError(
      (cause) => new TailscaleServeFailedError({ servePort: input.servePort, cause }),
    ),
  );
  notes.push(
    `Tailscale Serve now maps ${baseUrl} to this server and persists across restarts. Remove it with \`tailscale serve --https=${String(input.servePort)} off\`.`,
  );

  const probed = yield* awaitEnvironmentDescriptor(baseUrl);
  if (probed._tag === "descriptor") {
    if (probed.descriptor.environmentId !== input.environmentId) {
      return yield* new ServesOtherEnvironmentError({ servePort: input.servePort });
    }
  } else {
    notes.push(
      "The HTTPS endpoint has not answered yet. First use can take a moment while Tailscale provisions certificates.",
    );
  }
  return { baseUrl, notes, configured: true };
});

// ---------------------------------------------------------------------------
// Port ownership on a computer shared by several OS users (1736 AC-13).
//
// Any local user may bind a free port. A Tailscale Serve mapping, or the
// Connect tunnel, forwards to a port number, so whoever holds that port gets
// the traffic. A matching environment id proves nothing, because the
// unauthenticated descriptor gives it out. These checks read the kernel's
// socket tables instead: every listener on the port must be this user's.
// ---------------------------------------------------------------------------

/** Written in the base folder at each start, read by `service status`. */
export const PORT_OWNERSHIP_FILE = "port-ownership.json";

const ForeignServeMapping = Schema.Struct({
  servePort: Schema.Number,
  targetPort: Schema.Number,
  /** Other uids listening on the target port; empty when the tables could not be read. */
  heldBy: Schema.Array(Schema.Number),
  turnedOff: Schema.Boolean,
});
export type ForeignServeMapping = typeof ForeignServeMapping.Type;

export const PortOwnershipReport = Schema.Struct({
  /** The stored port another uid held at start, and the temporary port used instead. */
  storedPortTaken: Schema.optional(
    Schema.Struct({
      port: Schema.Number,
      heldBy: Schema.Array(Schema.Number),
      temporaryPort: Schema.Number,
    }),
  ),
  serveMappings: Schema.optional(Schema.Array(ForeignServeMapping)),
});
export type PortOwnershipReport = typeof PortOwnershipReport.Type;

const decodePortOwnershipReport = Schema.decodeUnknownOption(
  Schema.fromJsonString(PortOwnershipReport),
);

/** The last report, or an empty one when there is none; never fails. */
export const readPortOwnershipReport = (baseDir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const raw = yield* fs
      .readFileString(path.join(baseDir, PORT_OWNERSHIP_FILE))
      .pipe(Effect.orElseSucceed(() => ""));
    return Option.getOrElse(decodePortOwnershipReport(raw.trim()), (): PortOwnershipReport => ({}));
  });

/**
 * Replace the given parts of the report. A part set to undefined is cleared,
 * so a start that finds nothing wrong removes an earlier warning.
 */
export const updatePortOwnershipReport = (baseDir: string, update: Partial<PortOwnershipReport>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const merged: Record<string, unknown> = { ...(yield* readPortOwnershipReport(baseDir)) };
    for (const [key, value] of Object.entries(update)) {
      if (value === undefined) delete merged[key];
      else merged[key] = value;
    }
    yield* writeFileStringAtomically({
      filePath: path.join(baseDir, PORT_OWNERSHIP_FILE),
      // @effect-diagnostics-next-line preferSchemaOverJson:off - validated, flat report document.
      contents: `${JSON.stringify(merged, null, 2)}\n`,
    });
  });

const uidList = (uids: ReadonlyArray<number>) =>
  uids.length === 0 ? "another user" : `uid ${uids.join(", uid ")}`;

/** The command an administrator runs to remove a Serve mapping. */
export const serveOffCommand = (servePort: number) =>
  `sudo tailscale serve --https=${String(servePort)} off`;

/** Lines `service status` prints for the report; empty when all is well. */
export function formatPortOwnershipLines(report: PortOwnershipReport): string[] {
  const lines: string[] = [];
  const taken = report.storedPortTaken;
  if (taken !== undefined) {
    lines.push(
      `  Warning: the stored port ${String(taken.port)} is held by ${uidList(taken.heldBy)}, so this instance runs on the temporary port ${String(taken.temporaryPort)} and stays reachable through Connect. Stop that process or pick another port with \`specweave-studio service install --port\`.`,
    );
  }
  for (const mapping of report.serveMappings ?? []) {
    lines.push(
      mapping.turnedOff
        ? `  Tailscale Serve on HTTPS port ${String(mapping.servePort)} pointed at port ${String(mapping.targetPort)}, held by ${uidList(mapping.heldBy)}, and was turned off.`
        : `  Warning: Tailscale Serve on HTTPS port ${String(mapping.servePort)} forwards to port ${String(mapping.targetPort)}, held by ${uidList(mapping.heldBy)}. Its tailnet traffic reaches that user's process. An administrator removes it with \`${serveOffCommand(mapping.servePort)}\`.`,
    );
  }
  return lines;
}

/** Other uids on a port, or null when the tables cannot be read. */
export type OtherPortHolders = (port: number) => Promise<ReadonlyArray<number> | null>;

const defaultOtherPortHolders =
  (uid: number): OtherPortHolders =>
  (port) =>
    otherListenerUids(port, uid);

/** The local port a Serve route forwards to, when it forwards to this machine. */
export function serveRouteLocalPort(route: TailscaleServeRoute): number | null {
  let target: URL;
  try {
    target = new URL(
      /^[a-z][a-z0-9+.-]*:\/\//iu.test(route.proxy) ? route.proxy : `http://${route.proxy}`,
    );
  } catch {
    return null;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return null;
  const host = target.hostname.replace(/^\[|\]$/gu, "").toLowerCase();
  if (!isLoopbackHost(host) && !isWildcardHost(host)) return null;
  const port = Number(target.port || (target.protocol === "https:" ? "443" : "80"));
  return Number.isInteger(port) ? port : null;
}

/**
 * At each start on Linux: every Serve mapping that forwards to one of this
 * instance's ports (the stored one, the configured one, the one it listens on)
 * must reach only this uid's listeners. A mapping that reaches another uid is
 * turned off, which Tailscale allows root and its operator; for anyone else
 * the attempt fails and the mapping is reported loudly instead. A computer
 * without the `tailscale` command, or with Tailscale stopped, has nothing to
 * check.
 */
export const auditTailscaleServeOwnership = Effect.fn("tailscale.auditServeOwnership")(
  function* (input: {
    readonly ownPorts: ReadonlyArray<number>;
    readonly uid: number;
    readonly otherHolders?: OtherPortHolders;
  }) {
    const routes = yield* readTailscaleServeRoutes.pipe(
      Effect.map((value): ReadonlyArray<TailscaleServeRoute> | null => value),
      Effect.catch((error) =>
        (error._tag === "TailscaleCommandSpawnError"
          ? Effect.void
          : Effect.logInfo("Could not list Tailscale Serve mappings", { reason: error._tag })
        ).pipe(Effect.as(null)),
      ),
    );
    if (routes === null) return [] as ReadonlyArray<ForeignServeMapping>;
    const otherHolders = input.otherHolders ?? defaultOtherPortHolders(input.uid);
    const own = new Set(input.ownPorts);
    const foreign: ForeignServeMapping[] = [];
    for (const route of routes) {
      const targetPort = serveRouteLocalPort(route);
      if (targetPort === null || !own.has(targetPort)) continue;
      const holders = yield* Effect.promise(() => otherHolders(targetPort).catch(() => null));
      if (holders === null) {
        // Unknown is not proof of another user: never turn off a mapping on it.
        yield* Effect.logWarning(
          "Could not read the socket tables to check a Tailscale Serve mapping",
          { servePort: route.servePort, targetPort },
        );
        continue;
      }
      if (holders.length === 0) continue;
      const turnedOff = yield* disableTailscaleServe({ servePort: route.servePort }).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      const mapping: ForeignServeMapping = {
        servePort: route.servePort,
        targetPort,
        heldBy: holders,
        turnedOff,
      };
      foreign.push(mapping);
      yield* turnedOff
        ? Effect.logWarning("Turned off a Tailscale Serve mapping that reached another user", {
            servePort: route.servePort,
            targetPort,
            heldBy: mapping.heldBy,
          })
        : Effect.logError(
            `Tailscale Serve on HTTPS port ${String(route.servePort)} forwards to port ${String(targetPort)}, which ${uidList(mapping.heldBy)} holds. An administrator removes it with \`${serveOffCommand(route.servePort)}\`.`,
          );
    }
    return foreign as ReadonlyArray<ForeignServeMapping>;
  },
) satisfies (input: {
  readonly ownPorts: ReadonlyArray<number>;
  readonly uid: number;
  readonly otherHolders?: OtherPortHolders;
}) => Effect.Effect<
  ReadonlyArray<ForeignServeMapping>,
  never,
  ChildProcessSpawner.ChildProcessSpawner
>;

/**
 * Whether the Connect tunnel may point at `port`: on Linux, only when every
 * listener there is this uid's. Other platforms expose no per-socket owner
 * cheaply, so there it stays as before.
 */
export const tunnelPortIsOwn = (input: {
  readonly port: number;
  readonly platform: NodeJS.Platform;
  readonly uid: number | undefined;
  readonly heldOnlyBy?: (port: number, uid: number) => Promise<boolean>;
}): Effect.Effect<boolean> => {
  if (input.platform !== "linux") return Effect.succeed(true);
  const uid = input.uid;
  if (uid === undefined) return Effect.succeed(false);
  const heldOnlyBy = input.heldOnlyBy ?? ((port, owner) => portHeldOnlyByUid(port, owner));
  return Effect.promise(() => heldOnlyBy(input.port, uid).catch(() => false));
};

/**
 * Starts the stored Connect tunnel without relay confirmation only when
 * `tunnelPortIsOwn` says the port is this uid's alone; otherwise logs why it
 * held back and reports false without calling `start` (1736 AC-13).
 */
export const startStoredTunnelIfPortIsOwn = <E, R>(input: {
  readonly port: number;
  readonly platform: NodeJS.Platform;
  readonly uid: number | undefined;
  readonly heldOnlyBy?: (port: number, uid: number) => Promise<boolean>;
  readonly start: Effect.Effect<boolean, E, R>;
}): Effect.Effect<boolean, E, R> =>
  tunnelPortIsOwn(input).pipe(
    Effect.flatMap((owned) =>
      owned
        ? input.start
        : Effect.logError(
            `Studio Connect did not start the stored tunnel: another user also listens on port ${String(input.port)}`,
          ).pipe(Effect.as(false)),
    ),
  );

/**
 * The start-time check on Linux: audits Serve mappings to this instance's
 * stored, configured and listening ports, and records what it found for
 * `service status`. Never fails the start.
 */
export const checkPortOwnershipAtStart = (input: {
  readonly baseDir: string;
  readonly listeningPort: number;
  readonly configuredPort: number;
}) =>
  Effect.gen(function* () {
    const platform = yield* HostProcessPlatform;
    const uid = process.getuid?.();
    if (platform !== "linux" || uid === undefined) return;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const stored = yield* readInstanceSettingsFile(
      fs,
      path.join(input.baseDir, INSTANCE_SETTINGS_FILE),
    );
    const ownPorts = [input.listeningPort, input.configuredPort];
    if (stored.port !== undefined) ownPorts.push(stored.port);
    const foreign = yield* auditTailscaleServeOwnership({ ownPorts, uid });
    yield* updatePortOwnershipReport(input.baseDir, {
      serveMappings: foreign.length > 0 ? foreign : undefined,
    });
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not check who holds this instance's ports", { cause }),
    ),
  );
