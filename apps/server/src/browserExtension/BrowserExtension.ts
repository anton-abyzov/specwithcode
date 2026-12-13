// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off -- the pairing file and the relay are plain Node, shared with tests.
/**
 * The Persi Browser extension on this machine: the pairing code, the
 * loopback WebSocket route every paired Chrome profile keeps open, the
 * Settings › Machines › Chrome RPCs, and the hub the `chrome_*` MCP tools drive.
 */
import { teamRulesToolOff, teamRulesToolRefusal } from "@specweave-studio/shared/teamRules";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { currentTeamRules, watchTeamRules } from "../teamRules/TeamRules.ts";
import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import {
  BROWSER_EXTENSION_STORE_ID,
  BROWSER_EXTENSION_STORE_URL,
  type BrowserExtensionCheck,
  type BrowserExtensionPairing,
  type BrowserExtensionPeer,
  type BrowserExtensionStatus,
  BrowserSignInError,
  WS_METHODS,
  WsBrowserExtensionRpcGroup,
  AuthAccessWriteScope,
  EnvironmentAuthorizationError,
} from "@specweave-studio/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Socket from "effect/socket/Socket";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import { EXTENSION_VERSION } from "./extensionVersion.generated.ts";
import { chromeInstalled } from "../browserBridge/chromeBridgeFacts.ts";
import {
  BrowserRelayError,
  BrowserRelayHub,
  type RelayLifecycleEvent,
  type RelaySocket,
} from "./relayHub.ts";
import { SignInRequests } from "./signInRequests.ts";
import { makeUploadPathCheck, type UploadPathCheck } from "./uploadPaths.ts";
import { agentProtectedPathsForConfig } from "../provider/AgentProtectedPaths.ts";
import {
  BROWSER_EXTENSION_DIR,
  PAIRING_FILE,
  type PairingState,
  parsePairingState,
} from "./pairingState.ts";

export const BROWSER_RELAY_PATH = "/api/browser-relay";
export const PAIRING_PREFIX = "swc-chrome:1:";

const LOOPBACK_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export function newPairingToken(): string {
  return NodeCrypto.randomBytes(32).toString("base64url");
}

export function encodePairingCode(relayUrl: string, token: string, machine: string): string {
  const json = JSON.stringify({ u: relayUrl, t: token, m: machine });
  return PAIRING_PREFIX + Buffer.from(json, "utf8").toString("base64url");
}

export function tokensEqual(expected: string, presented: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(presented, "utf8");
  return a.length === b.length && a.length > 0 && NodeCrypto.timingSafeEqual(a, b);
}

export const BROWSER_EXTENSION_STORE_ORIGIN = `chrome-extension://${BROWSER_EXTENSION_STORE_ID}`;

/** Chrome extension ids are 32 letters from a to p. */
const EXTENSION_ORIGIN = /^chrome-extension:\/\/([a-p]{32})$/;

/** The extension id in an exact `chrome-extension://<id>` origin, or null. */
export function relayOriginExtensionId(origin: string | undefined): string | null {
  return (origin === undefined ? null : EXTENSION_ORIGIN.exec(origin)?.[1]) ?? null;
}

/**
 * Only the Chrome Web Store copy of the extension, from this computer, may
 * open the relay: a loopback peer, exactly the store's origin, and no proxy in
 * between (a tunnel or `tailscale serve` also arrives from loopback but adds
 * forwarding headers). `allowHandLoaded` (the developer switch in Settings ›
 * Machines › Chrome) also admits a copy loaded by hand under any extension id.
 *
 * This is a gate for browsers, not proof of who is calling: a local program
 * can send any `Origin`. The pairing token the hub checks in the first frame
 * stays the only authentication.
 */
export function relayRequestAllowed(input: {
  readonly remoteAddress: string | undefined;
  readonly origin: string | undefined;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly allowHandLoaded?: boolean;
}): boolean {
  if (!input.remoteAddress || !LOOPBACK_ADDRESSES.has(input.remoteAddress)) return false;
  const extensionId = relayOriginExtensionId(input.origin);
  if (extensionId === null) return false;
  if (extensionId !== BROWSER_EXTENSION_STORE_ID && input.allowHandLoaded !== true) return false;
  for (const header of ["x-forwarded-for", "forwarded", "x-real-ip", "cf-connecting-ip"])
    if (input.headers[header] !== undefined) return false;
  return true;
}

/** `chromeInstalled` only where it was checked: an absent key counts as installed. */
function installedKey(installed: boolean | undefined) {
  return installed === undefined ? {} : { chromeInstalled: installed };
}

interface PairingStore {
  readonly read: () => string;
  readonly reset: () => string;
  /** Records that a Chrome profile presented the current code, once per code. */
  readonly markConnected: () => void;
  /** Forgets that record, so Claude threads keep Claude in Chrome until a profile pairs again. */
  readonly markUnpaired: () => void;
  /** A profile presented the current code and has not unpaired since. */
  readonly paired: () => boolean;
}

/** The token lives in the state folder, readable only by this user. */
function filePairingStore(dir: string): PairingStore {
  const file = NodePath.join(dir, PAIRING_FILE);
  let cached: PairingState | null = null;
  const write = (state: PairingState & { readonly token: string }) => {
    NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
    NodeFS.writeFileSync(
      file,
      JSON.stringify(
        state.connectedAt === null
          ? { token: state.token }
          : { token: state.token, connectedAt: state.connectedAt },
      ),
      { mode: 0o600 },
    );
    cached = state;
    return state;
  };
  const load = (): PairingState & { readonly token: string } => {
    if (cached?.token) return { token: cached.token, connectedAt: cached.connectedAt };
    try {
      const state = parsePairingState(NodeFS.readFileSync(file, "utf8"));
      if (state.token !== null) {
        cached = state;
        return { token: state.token, connectedAt: state.connectedAt };
      }
    } catch {
      // First use, or an unreadable file: start over with a new code.
    }
    return write({ token: newPairingToken(), connectedAt: null });
  };
  return {
    read: () => load().token,
    reset: () => write({ token: newPairingToken(), connectedAt: null }).token,
    markConnected: () => {
      const state = load();
      if (state.connectedAt !== null) return;
      try {
        write({ token: state.token, connectedAt: new Date().toISOString() });
      } catch {
        // The relay keeps working; Claude threads just keep Claude in Chrome.
      }
    },
    // A read: no file, or no code in it, means not paired, and no code is made.
    paired: () => {
      if (cached?.token) return cached.connectedAt !== null;
      try {
        const state = parsePairingState(NodeFS.readFileSync(file, "utf8"));
        return state.token !== null && state.connectedAt !== null;
      } catch {
        return false;
      }
    },
    markUnpaired: () => {
      const state = load();
      if (state.connectedAt === null) return;
      try {
        write({ token: state.token, connectedAt: null });
      } catch {
        // Claude threads keep starting without Claude in Chrome until the code is reset.
      }
    },
  };
}

interface PeerRecord {
  readonly machine: string;
  readonly label: string;
  /** Its threads are known here as `peer:<environmentId>:<threadId>`. */
  readonly environmentId: string;
  readonly state: BrowserExtensionPeer["state"];
  readonly requestedAt: string;
}

const MAX_PEERS = 50;

/**
 * Other machines' worker grants and the owner's answer to each, by session
 * id. A grant's name is the caller's own choice, so its use of this Chrome
 * waits for the owner to allow that one grant here.
 */
function filePeerStore(dir: string, onEvicted: (record: PeerRecord) => void) {
  const file = NodePath.join(dir, "peers.json");
  let peers: Map<string, PeerRecord> | null = null;
  const load = () => {
    if (peers) return peers;
    peers = new Map();
    try {
      const saved = JSON.parse(NodeFS.readFileSync(file, "utf8"))?.peers;
      if (saved && typeof saved === "object")
        for (const [id, record] of Object.entries(saved as Record<string, PeerRecord>))
          if (record && (record.state === "allowed" || record.state === "declined"))
            peers.set(id, record);
    } catch {
      // No answers yet.
    }
    return peers;
  };
  const save = () => {
    // Only answers outlive a restart; a request asks again.
    const answered = Object.fromEntries(
      [...load()].filter(([, record]) => record.state !== "pending"),
    );
    NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
    NodeFS.writeFileSync(file, JSON.stringify({ peers: answered }), { mode: 0o600 });
  };
  return {
    list: () => [...load()],
    get: (id: string) => load().get(id),
    set: (id: string, record: PeerRecord) => {
      const all = load();
      all.delete(id);
      all.set(id, record);
      // Forget unanswered requests first, then declines, then the oldest allowed.
      let evicted = false;
      for (const state of ["pending", "declined", "allowed"] as const)
        for (const [key, value] of all) {
          if (all.size <= MAX_PEERS) break;
          if (key !== id && value.state === state) {
            all.delete(key);
            evicted = true;
            onEvicted(value);
          }
        }
      if (record.state !== "pending" || evicted) save();
    },
    remove: (id: string) => {
      load().delete(id);
      save();
    },
  };
}

export interface BrowserExtensionShape {
  readonly hub: BrowserRelayHub;
  readonly relayUrl: string;
  readonly pairing: (reset: boolean) => BrowserExtensionPairing;
  readonly status: () => BrowserExtensionStatus;
  readonly check: () => Promise<BrowserExtensionCheck>;
  /**
   * Whether another machine's grant may use this Chrome. The first request
   * is recorded as pending for the owner to answer in Settings › Machines › Chrome.
   */
  readonly peerAccess: (input: {
    readonly id: string;
    readonly machine: string;
    readonly label: string;
    readonly environmentId: string;
  }) => BrowserExtensionPeer["state"];
  /** The owner's answer so far, without recording a request. */
  readonly peerState: (id: string) => BrowserExtensionPeer["state"] | undefined;
  /** The owner's answer; taking access back also lets go of that machine's tabs. */
  readonly answerPeer: (id: string, allow: boolean) => Promise<void>;
  /** Sign-ins a person does here from another device (1488). */
  readonly signIn: SignInRequests;
}

export class BrowserExtension extends Context.Service<BrowserExtension, BrowserExtensionShape>()(
  "specweave-studio/browserExtension/BrowserExtension",
) {}

export function makeBrowserExtension(options: {
  readonly stateDir: string;
  readonly port: number;
  readonly machineName?: string;
  /** The developer switch, read live; when given, hand-loaded ids are refused at hello while it is off. */
  readonly allowHandLoaded?: () => boolean;
  /** Whether Google Chrome is installed; undefined where it is not checked, the default. */
  readonly chromeInstalled?: () => boolean | undefined;
  /** Structured lifecycle hook for relay connection diagnostics. */
  readonly onLifecycleEvent?: (event: RelayLifecycleEvent) => void;
  /** The credential-store check `chrome_upload` runs; without it uploads are refused. */
  readonly uploadPathCheck?: UploadPathCheck;
}): BrowserExtensionShape {
  const readChromeInstalled = options.chromeInstalled ?? (() => undefined);
  const dir = NodePath.join(options.stateDir, BROWSER_EXTENSION_DIR);
  const store = filePairingStore(dir);
  // A forgotten machine loses access like a declined one: let go of its tabs.
  const peerStore = filePeerStore(dir, (record) => {
    const stillAllowed = peerStore
      .list()
      .some(
        ([, other]) => other.environmentId === record.environmentId && other.state === "allowed",
      );
    if (!stillAllowed) void hub.stopThreadsWithPrefix(`peer:${record.environmentId}:`);
  });
  const machine = options.machineName ?? NodeOS.hostname().replace(/\.local$/, "");
  const relayUrl = `ws://127.0.0.1:${options.port}${BROWSER_RELAY_PATH}`;
  const hub = new BrowserRelayHub({
    verifyToken: (token) => {
      const ok = tokensEqual(store.read(), token);
      if (ok) store.markConnected();
      return ok;
    },
    machineName: () => machine,
    onUnpaired: () => store.markUnpaired(),
    ...(options.onLifecycleEvent === undefined
      ? {}
      : { onLifecycleEvent: options.onLifecycleEvent }),
    ...(options.uploadPathCheck === undefined ? {} : { uploadPathCheck: options.uploadPathCheck }),
    ...(options.allowHandLoaded === undefined
      ? {}
      : {
          extensionAllowed: (extensionId: string) =>
            extensionId === BROWSER_EXTENSION_STORE_ID || options.allowHandLoaded!(),
        }),
  });

  const check = async (): Promise<BrowserExtensionCheck> => {
    const profiles = hub.profiles();
    const checkedAt = new Date().toISOString();
    if (profiles.length === 0)
      return {
        state: "not_connected",
        profiles: [],
        message:
          "No Chrome profile is paired and connected. Open Chrome, click the Persi icon and paste the pairing code.",
        checkedAt,
      };
    const results = await Promise.all(
      profiles.map(async (profile) => {
        const started = Date.now();
        try {
          const tabs = (await hub.call(profile.id, "chrome.tabs.query", [{}], 5_000)) as unknown[];
          return {
            id: profile.id,
            label: profile.label,
            ok: true,
            // A tab held for a person's sign-in is not counted (1488).
            tabCount: Array.isArray(tabs)
              ? tabs.filter((tab) => {
                  const id = (tab as { id?: unknown } | null)?.id;
                  return typeof id !== "number" || !hub.heldForPerson(profile, id);
                }).length
              : 0,
            roundTripMs: Date.now() - started,
          };
        } catch (error) {
          return {
            id: profile.id,
            label: profile.label,
            ok: false,
            message: error instanceof Error ? error.message : String(error),
          };
        }
      }),
    );
    const allOk = results.every((result) => result.ok);
    return {
      state: allOk ? "connected" : "error",
      profiles: results,
      ...(allOk ? {} : { message: "A paired Chrome profile did not answer." }),
      checkedAt,
    };
  };

  const signIn = new SignInRequests(hub);

  return {
    hub,
    relayUrl,
    signIn,
    pairing: (reset) => {
      const token = reset ? store.reset() : store.read();
      if (reset) hub.disconnectAll("pairing code reset");
      return { pairingCode: encodePairingCode(relayUrl, token, machine), relayUrl };
    },
    status: () => ({
      relayUrl,
      bundledVersion: EXTENSION_VERSION,
      storeUrl: BROWSER_EXTENSION_STORE_URL,
      profiles: hub.profileSummaries().map(({ extensionId, ...profile }) => ({
        ...profile,
        fromStore: extensionId === BROWSER_EXTENSION_STORE_ID,
      })),
      recentActions: [...hub.recentActions()],
      peers: peerStore.list().map(([id, record]) => ({
        id,
        machine: record.machine,
        label: record.label,
        environmentId: record.environmentId,
        state: record.state,
        requestedAt: record.requestedAt,
      })),
      paired: store.paired(),
      ...installedKey(readChromeInstalled()),
    }),
    check,
    peerState: (id) => peerStore.get(id)?.state,
    peerAccess: (input) => {
      const known = peerStore.get(input.id);
      if (known) return known.state;
      peerStore.set(input.id, {
        machine: input.machine,
        label: input.label,
        environmentId: input.environmentId,
        state: "pending",
        requestedAt: new Date().toISOString(),
      });
      hub.changed();
      return "pending";
    },
    answerPeer: async (id, allow) => {
      const known = peerStore.get(id);
      if (!known) return;
      peerStore.set(id, { ...known, state: allow ? "allowed" : "declined" });
      if (!allow) await hub.stopThreadsWithPrefix(`peer:${known.environmentId}:`);
      hub.changed();
    },
  };
}

export const layer = Layer.effect(
  BrowserExtension,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    // The popup names this computer as the app does (its computer name), not by its host name.
    const { label } = yield* (yield* ServerEnvironment.ServerEnvironment).getDescriptor;
    // The developer switch, kept live for the hub's check at hello. Unreadable settings keep it off.
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    const changes = yield* serverSettings.subscribeChanges;
    let allowHandLoaded = yield* serverSettings.getSettings.pipe(
      Effect.map((settings) => settings.allowHandLoadedBrowserExtension),
      Effect.orElseSucceed(() => false),
    );
    // Chrome is looked for on macOS only; elsewhere the row does not claim it is missing.
    const platform = yield* HostProcessPlatform;
    const runLogSync = Effect.runSyncWith(yield* Effect.context<never>());
    const logLifecycleEvent = (event: RelayLifecycleEvent) => {
      if (event.kind === "rejected" || event.kind === "replaced") {
        runLogSync(Effect.logWarning("browser relay lifecycle", event));
      } else {
        runLogSync(Effect.logInfo("browser relay lifecycle", event));
      }
    };
    // chrome_upload hands host files to a page, so the app's credential stores
    // are refused there as in preview_upload.
    const uploadPathCheck = makeUploadPathCheck(
      yield* FileSystem.FileSystem,
      agentProtectedPathsForConfig(config, NodePath),
      Effect.runPromiseWith(yield* Effect.context<never>()),
    );
    const extension = makeBrowserExtension({
      stateDir: config.stateDir,
      port: config.port,
      machineName: label,
      uploadPathCheck,
      allowHandLoaded: () => allowHandLoaded,
      chromeInstalled: () =>
        platform === "darwin" ? chromeInstalled(NodeOS.homedir()) : undefined,
      onLifecycleEvent: logLifecycleEvent,
    });
    // Turning the switch off closes hand-loaded copies at once; the relay refuses their return.
    yield* changes.pipe(
      Stream.runForEach((settings) =>
        Effect.sync(() => {
          allowHandLoaded = settings.allowHandLoadedBrowserExtension;
          if (!allowHandLoaded)
            extension.hub.disconnectExtensions(
              (extensionId) => extensionId === BROWSER_EXTENSION_STORE_ID,
              "hand-loaded extension not allowed",
            );
        }),
      ),
      Effect.forkScoped,
    );
    // A paired profile stops at once when the rules turn Chrome off; the relay refuses its return.
    yield* watchTeamRules((state) =>
      Effect.sync(() => {
        // Not on a hold: a closed extension backs off for minutes, and the file may be a typo.
        if (teamRulesToolOff(state, "chrome")) {
          extension.hub.disconnectAll("team rules");
        }
      }),
    ).pipe(Effect.forkScoped);
    // Views open at shutdown end as cancelled and their tabs close.
    yield* Effect.addFinalizer(() => Effect.promise(() => extension.signIn.dispose()));
    return extension;
  }),
);

// ── The relay route ─────────────────────────────────────────────────────────

const relayHandler = (
  extension: BrowserExtensionShape,
  serverSettings: ServerSettings.ServerSettingsService["Service"],
) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const url = HttpServerRequest.toURL(request);
    if (
      Option.isNone(url) ||
      url.value.pathname !== BROWSER_RELAY_PATH ||
      request.headers.upgrade?.toLowerCase() !== "websocket"
    )
      return HttpServerResponse.text("Not Found", { status: 404 });
    const incoming = NodeHttpServerRequest.toIncomingMessage(request);
    // Unreadable settings keep the switch off: only the store copy connects.
    const allowHandLoaded = yield* serverSettings.getSettings.pipe(
      Effect.map((settings) => settings.allowHandLoadedBrowserExtension),
      Effect.orElseSucceed(() => false),
    );
    if (
      !relayRequestAllowed({
        remoteAddress: incoming.socket.remoteAddress,
        origin: request.headers.origin,
        headers: request.headers,
        allowHandLoaded,
      })
    )
      return HttpServerResponse.text("Forbidden", { status: 403 });
    const ruled = teamRulesToolRefusal(yield* currentTeamRules, "chrome");
    if (ruled !== null) return HttpServerResponse.text(ruled.message, { status: 403 });
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const socket = yield* request.upgrade;
        const reader = yield* socket.reader;
        const writer = yield* socket.writer;
        const outgoing = yield* Queue.unbounded<string | Socket.CloseEvent>();
        const relaySocket: RelaySocket = {
          send: (text) => {
            Queue.offerUnsafe(outgoing, text);
          },
          close: (code, reason) => {
            Queue.offerUnsafe(outgoing, new Socket.CloseEvent(code, reason));
          },
        };
        const session = extension.hub.open(relaySocket, {
          extensionId: relayOriginExtensionId(request.headers.origin) ?? "",
        });
        // The extension says why it closed ("unpaired" from its popup) in the close frame.
        let closeReason: string | undefined;
        let closeCode: number | undefined;
        const decoder = new TextDecoder();
        const send = Effect.forever(
          Queue.take(outgoing).pipe(
            Effect.flatMap((item) =>
              writer
                .write(item)
                .pipe(
                  Effect.andThen(
                    item instanceof Socket.CloseEvent ? Effect.interrupt : Effect.void,
                  ),
                ),
            ),
          ),
        );
        const receive = Effect.forever(
          reader.pull.pipe(
            Effect.map((chunks) => {
              for (const chunk of chunks)
                session.receive(typeof chunk === "string" ? chunk : decoder.decode(chunk));
            }),
          ),
        ).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (error.reason._tag === "SocketCloseError") {
                closeReason = error.reason.closeReason;
                closeCode = error.reason.code;
              }
            }),
          ),
        );
        return yield* Effect.raceFirst(send, receive).pipe(
          Effect.ensuring(Effect.sync(() => session.closed(closeReason, closeCode))),
        );
      }),
    ).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty()));
  });

export const routeLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const extension = yield* BrowserExtension;
    const serverSettings = yield* ServerSettings.ServerSettingsService;
    yield* router.add("GET", BROWSER_RELAY_PATH, relayHandler(extension, serverSettings));
  }),
);

// ── Settings › Machines › Chrome RPCs ──────────────────────────────────────────────────

/** The sign-in view's answers; its errors never carry what the person typed. */
export const signInError = (error: unknown): BrowserSignInError => {
  if (!(error instanceof BrowserRelayError))
    return new BrowserSignInError({ code: "failed", reason: "Chrome did not answer. Try again." });
  const code =
    error.code === "not_connected"
      ? "not_connected"
      : error.code === "tab_in_use"
        ? "already_open"
        : /changed since the frame|keeps changing/.test(error.message)
          ? "page_changed"
          : /has ended|does not exist/.test(error.message)
            ? "ended"
            : "invalid_request";
  return new BrowserSignInError({ code, reason: error.message.slice(0, 300) });
};

const signInCall = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: signInError });

export const layerRpcHandlers = WsBrowserExtensionRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const extension = yield* BrowserExtension;
    const failed = (error: unknown): BrowserExtensionCheck => ({
      state: "error",
      profiles: [],
      message: error instanceof Error ? error.message : String(error),
      checkedAt: new Date().toISOString(),
    });
    return {
      [WS_METHODS.browserExtensionStatus]: () => Effect.sync(() => extension.status()),
      [WS_METHODS.browserExtensionPairing]: (payload) =>
        Effect.gen(function* () {
          const refused = teamRulesToolRefusal(yield* currentTeamRules, "chrome");
          if (refused !== null) {
            return yield* new EnvironmentAuthorizationError({
              message: refused.message,
              requiredScope: AuthAccessWriteScope,
            });
          }
          return extension.pairing(payload.reset === true);
        }),
      [WS_METHODS.browserExtensionTest]: () =>
        Effect.promise(() => extension.check().catch(failed)),
      [WS_METHODS.browserExtensionReconnect]: () =>
        Effect.promise(async () => {
          extension.hub.requestReconnect();
          // Sockets close and come back within a couple of seconds.
          await new Promise((resolve) => setTimeout(resolve, 1_500));
          await extension.hub.waitForProfiles(6_000);
          return extension.check().catch(failed);
        }),
      [WS_METHODS.browserExtensionStop]: (payload) =>
        Effect.promise(async () => {
          await extension.hub.stop(payload.profileId, payload.threadId);
          return extension.status();
        }),
      [WS_METHODS.browserExtensionPeer]: (payload) =>
        Effect.promise(async () => {
          await extension.answerPeer(payload.id, payload.allow);
          return extension.status();
        }),
      [WS_METHODS.browserSignInStart]: (payload) =>
        signInCall(() => extension.signIn.start(payload.requestId, payload.viewerKey)),
      [WS_METHODS.browserSignInFrame]: (payload) =>
        signInCall(() => extension.signIn.frame(payload.viewId)),
      [WS_METHODS.browserSignInInput]: (payload) =>
        signInCall(async () => {
          await extension.signIn.input(payload.viewId, payload.token, payload.input);
          return {};
        }),
      [WS_METHODS.browserSignInEnd]: (payload) =>
        signInCall(async () => {
          await extension.signIn.end(payload.viewId, payload.end, payload.token);
          return {};
        }),
    };
  }),
);
