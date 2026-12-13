/**
 * What a screen sharing view (1490) takes from the browser: the way to the
 * machine's server, this device's key, the machine keys saved here, the clock.
 */
import {
  SCREEN_SHARE_ASK_SETUP_PATH,
  SCREEN_SHARE_READINESS_PATH,
  SCREEN_SHARE_VIEW_PATH,
  ScreenShareAskSetupResult,
  ScreenShareMachineReadiness,
  type EnvironmentId,
  type ScreenShareRoute,
  type ScreenShareViewerAnnounce,
} from "@specweave-studio/contracts";
import {
  CONNECT_MACHINE_LINK_PATH,
  CONNECT_WINDOW_VOUCH_PATH,
} from "@specweave-studio/contracts/connectDevices";
import { ManagedRelay } from "@specweave-studio/client-runtime/relay";
import {
  isLocalLoopbackHost,
  isPrivateNetworkHost,
  isTailnetHost,
} from "@specweave-studio/shared/hostClassification";
import {
  type DeviceHubAccess,
  resolveDeviceHubAccess,
  withDeviceHubQuery,
} from "@specweave-studio/client-runtime/state/deviceHubAccess";
import { executeAtomQuery } from "@specweave-studio/client-runtime/state/runtime";
import {
  environmentEndpointUrl,
  executeAuthenticatedEnvironmentHttpRequest,
  RemoteEnvironmentAuthorization,
} from "@specweave-studio/client-runtime/studio";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";
import { Atom, AtomRegistry } from "effect/reactivity";

import { readStoredBrowserDpopKey, signBytesWithDeviceKey } from "../../cloud/dpop";
import { connectionAtomRuntime } from "../../connection/runtime";
import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { environmentSession, readPreparedConnection } from "../../state/session";
import type { ScreenViewerDeps, ScreenViewerSocket } from "./screenShareClient";
import type { MachineReadinessAnswer } from "./screenShareReadiness.logic";
import { screenShareMachineKeyStorageKey } from "./screenViewer.logic";
import {
  announceViewerMachine,
  VIEWER_VOUCH_TIMEOUT_MS,
  waitForViewerValue,
  vouchOf,
} from "./viewerVouch.logic";

// A ticket is for one connection: every view asks for a new one.
const screenShareAccessAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom((get) => {
      const prepared = Option.getOrNull(
        get(environmentSession.preparedConnectionValueAtom(environmentId)),
      );
      if (prepared === null) return Effect.never;
      const route = routeOfPrepared(prepared);
      return resolveDeviceHubAccess({ prepared, hubBasePath: SCREEN_SHARE_VIEW_PATH }).pipe(
        Effect.map((access) => ({ access, route })),
      );
    })
    .pipe(Atom.setIdleTTL(5_000), Atom.withLabel(`screen-share-access:${environmentId}`)),
);

const readScreenShareAccess = (
  environmentId: EnvironmentId,
): Promise<{ readonly access: DeviceHubAccess; readonly route: ScreenShareRoute } | null> => {
  const atom = screenShareAccessAtom(environmentId);
  appAtomRegistry.refresh(atom);
  return Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, atom, { suspendOnWaiting: true }).pipe(
      Effect.timeout("10 seconds"),
      Effect.orElseSucceed(() => null),
    ),
  );
};

const openBrowserSocket = (url: string): ScreenViewerSocket => {
  const ws = new WebSocket(url);
  ws.binaryType = "arraybuffer";
  let closed = false;
  const socket: ScreenViewerSocket = {
    send: (bytes) => {
      if (ws.readyState !== WebSocket.OPEN) return false;
      ws.send(bytes);
      return true;
    },
    close: () => ws.close(),
    onText: null,
    onBinary: null,
    onClose: null,
  };
  const done = (code: number, reason: string) => {
    if (closed) return;
    closed = true;
    socket.onClose?.(code, reason);
  };
  ws.addEventListener("message", (event) => {
    const data: unknown = event.data;
    if (typeof data === "string") socket.onText?.(data);
    else if (data instanceof ArrayBuffer) socket.onBinary?.(new Uint8Array(data));
  });
  ws.addEventListener("close", (event) => done(event.code, event.reason));
  ws.addEventListener("error", () => done(1006, ""));
  return socket;
};

/** The saved machine keys, in this browser profile's storage. Public keys only. */
export const browserMachineKeyPins: ScreenViewerDeps["pins"] & {
  readonly forget: (environmentId: string) => void;
} = {
  read: (environmentId) => {
    try {
      return localStorage.getItem(screenShareMachineKeyStorageKey(environmentId)) ?? undefined;
    } catch {
      return undefined;
    }
  },
  write: (environmentId, machineKey) => {
    try {
      localStorage.setItem(screenShareMachineKeyStorageKey(environmentId), machineKey);
    } catch {
      // Not kept: the next view is a first time again, with the code.
    }
  },
  forget: (environmentId) => {
    try {
      localStorage.removeItem(screenShareMachineKeyStorageKey(environmentId));
    } catch {
      // Nothing was kept.
    }
  },
};

type PreparedConnection = NonNullable<ReturnType<typeof readPreparedConnection>>;

/** The way the last screen socket to each machine went: the connection that supplied it. */
const socketRoutes = new Map<EnvironmentId, ScreenShareRoute>();

/**
 * Which way this window reaches the machine (1519), for the view's numbers:
 * the way its last screen socket went, or else the connection prepared now.
 */
export const screenShareRouteOf = (environmentId: EnvironmentId): ScreenShareRoute => {
  const socket = socketRoutes.get(environmentId);
  if (socket !== undefined) return socket;
  const prepared = readPreparedConnection(environmentId);
  return prepared === null ? "unknown" : routeOfPrepared(prepared);
};

const routeOfPrepared = (prepared: PreparedConnection): ScreenShareRoute => {
  if (prepared.target._tag === "RelayConnectionTarget") return "relay";
  let host: string;
  try {
    host = new URL(prepared.httpBaseUrl).hostname;
  } catch {
    return "unknown";
  }
  if (isLocalLoopbackHost(host)) return "loopback";
  if (isTailnetHost(host)) return "tailnet";
  if (isPrivateNetworkHost(host)) return "lan";
  return "public";
};

/** How a machine answered one request: its status and JSON body, or that it could not be reached. */
type MachineAnswer =
  | { readonly status: number; readonly body: unknown }
  | { readonly status: "unreachable" };

/**
 * One JSON request to a machine over this window's session there. Any status
 * comes back as an answer, never as a failure: nothing here may read as a
 * failed sign-in (that would renew the credential and hold back the view's
 * own requests).
 */
const requestMachine = async (
  environmentId: EnvironmentId,
  path: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<MachineAnswer> => {
  const prepared =
    signal === undefined
      ? readPreparedConnection(environmentId)
      : await waitForViewerValue(
          appAtomRegistry,
          Atom.make((get) =>
            Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(environmentId))),
          ),
          signal,
        );
  if (prepared === null) return { status: "unreachable" };
  let requestUrl = "";
  const result = await executeAtomQuery(
    appAtomRegistry,
    connectionAtomRuntime.atom(
      Effect.gen(function* () {
        return yield* executeAuthenticatedEnvironmentHttpRequest({
          prepared,
          signer: yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner),
          remoteAuthorization: yield* Effect.serviceOption(RemoteEnvironmentAuthorization),
          group: "connectDevices",
          method: "POST",
          url: (base) => (requestUrl = environmentEndpointUrl(base, path)),
          timeoutMs: VIEWER_VOUCH_TIMEOUT_MS,
          request: ({ headers }) =>
            Effect.gen(function* () {
              const client = yield* HttpClient.HttpClient;
              const response = yield* client.execute(
                HttpClientRequest.post(requestUrl).pipe(
                  HttpClientRequest.setHeaders({ ...headers }),
                  HttpClientRequest.bodyJsonUnsafe(body),
                ),
              );
              const json: unknown =
                response.status === 200
                  ? yield* response.json.pipe(Effect.orElseSucceed((): unknown => null))
                  : null;
              return { status: response.status, body: json } as MachineAnswer;
            }).pipe(Effect.orElseSucceed((): MachineAnswer => ({ status: "unreachable" }))),
        });
      }),
    ),
    { reportFailure: false, reportDefect: false, ...(signal && { signal }) },
  );
  return result._tag === "Failure" ? { status: "unreachable" } : result.value;
};

/** The answer's body when it was 200, else null: an older machine has no such path. */
const postToMachine = async (
  environmentId: EnvironmentId,
  path: string,
  body: unknown,
): Promise<unknown> => {
  const answer = await requestMachine(environmentId, path, body);
  return answer.status === 200 ? answer.body : null;
};

/**
 * Only the desktop app has a machine of its own to vouch for it, and only for
 * a view of another machine. A browser tab or a phone announces nothing.
 */
const announceFrom = (
  environmentId: EnvironmentId,
  onAnnounce?: (result: ScreenShareViewerAnnounce) => void,
): ScreenViewerDeps["announce"] => {
  if (
    typeof window === "undefined" ||
    window.desktopBridge === undefined ||
    isLocalEnvironmentDisabled()
  )
    return undefined;
  return async () => {
    const result = await announceViewerMachine<EnvironmentId>(environmentId, {
      primary: (signal) => waitForViewerValue(appAtomRegistry, primaryEnvironmentIdAtom, signal),
      windowKey: async () =>
        (await Effect.runPromise(readStoredBrowserDpopKey()))?.thumbprint ?? null,
      sign: async (own, input, signal) => {
        const answer = await requestMachine(own, CONNECT_WINDOW_VOUCH_PATH, input, signal);
        return answer.status === 200 ? vouchOf(answer.body) : null;
      },
      deliver: async (vouch, signal) => {
        const answer = await requestMachine(
          environmentId,
          CONNECT_MACHINE_LINK_PATH,
          { vouch },
          signal,
        );
        if (
          answer.status !== 200 ||
          !answer.body ||
          typeof answer.body !== "object" ||
          !("linked" in answer.body) ||
          typeof answer.body.linked !== "boolean"
        )
          throw new Error("Invalid machine link response");
        return answer.body.linked;
      },
    });
    console.info("Screen sharing viewer announcement", result);
    onAnnounce?.(result);
    return result;
  };
};

/** What a view needs from this browser: the way to the machine, this device's key, the saved keys, the clock. */
export const browserScreenViewerDeps = (
  environmentId: EnvironmentId,
  onAnnounce?: (result: ScreenShareViewerAnnounce) => void,
): Pick<
  ScreenViewerDeps,
  "environmentId" | "open" | "deviceKey" | "announce" | "pins" | "now" | "every"
> => {
  const announce = announceFrom(environmentId, onAnnounce);
  return { ...(announce === undefined ? {} : { announce }), ...viewerDeps(environmentId) };
};

const viewerDeps = (
  environmentId: EnvironmentId,
): Pick<ScreenViewerDeps, "environmentId" | "open" | "deviceKey" | "pins" | "now" | "every"> => ({
  environmentId,
  open: async () => {
    const opened = await readScreenShareAccess(environmentId);
    if (opened === null) return null;
    socketRoutes.set(environmentId, opened.route);
    return openBrowserSocket(withDeviceHubQuery(opened.access.wsBase, opened.access));
  },
  deviceKey: async () => {
    const key = await Effect.runPromise(readStoredBrowserDpopKey());
    return key === null
      ? null
      : { publicJwk: key.publicJwk, sign: (data) => signBytesWithDeviceKey(key, data) };
  },
  pins: browserMachineKeyPins,
  now: () => Date.now(),
  every: (ms, run) => {
    const timer = setInterval(run, ms);
    return () => clearInterval(timer);
  },
});

const decodeReadiness = Schema.decodeUnknownOption(ScreenShareMachineReadiness);
const decodeAsk = Schema.decodeUnknownOption(ScreenShareAskSetupResult);

/**
 * What another machine still needs before this device can view and control
 * it (1519), from that machine's server, or why it did not say: `old` (no such
 * path there), `refused` (this device is not on its approved list) or
 * `unreachable`.
 */
export const readMachineReadiness = async (
  environmentId: EnvironmentId,
): Promise<MachineReadinessAnswer> => {
  const answer = await requestMachine(environmentId, SCREEN_SHARE_READINESS_PATH, {});
  if (answer.status === "unreachable") return "unreachable";
  if (answer.status === 401 || answer.status === 403) return "refused";
  if (answer.status !== 200) return answer.status >= 500 ? "unreachable" : "old";
  // A newer machine's answer this build cannot read is treated as an older one's.
  return Option.getOrElse(decodeReadiness(answer.body), () => "old" as const);
};

/** Asks the person at another machine to finish setting it up (1519): a notice there, nothing more. */
export const askMachineToSetUp = async (
  environmentId: EnvironmentId,
): Promise<ScreenShareAskSetupResult | null> =>
  Option.getOrNull(decodeAsk(await postToMachine(environmentId, SCREEN_SHARE_ASK_SETUP_PATH, {})));
