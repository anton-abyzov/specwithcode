/**
 * Real sessions for the card answer proof matrix (1550 AC-07).
 *
 * One private test machine: the real auth service on an in-memory database,
 * its real device list, its real auth routes on a loopback socket, and the
 * resolver the WebSocket intake builds. Each session is minted the way the app
 * mints it, authenticated the way `/ws` authenticates an upgrade, and named by
 * `makeAnswerProvenanceResolver` with `arrivedFromThisMachine` judged on that
 * upgrade request. Nothing here reads a live store or a credential folder:
 * the machine's home is a fresh test folder.
 */
// @effect-diagnostics-next-line nodeBuiltinImport:off - a real socket, so the peer is real.
import * as NodeHttp from "node:http";

import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthAccessTokenType,
  AuthAdministrativeScopes,
  AuthEnvironmentBootstrapTokenType,
  AuthStandardClientScopes,
  AuthTokenExchangeGrantType,
  type CardAnswerProvenance,
  EnvironmentHttpApi,
  EnvironmentId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import { arrivedFromThisMachine } from "../auth/deviceApprover.ts";
import { makeTestDpopKey, type TestDpopKey } from "../auth/dpopProof.testkit.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as AuthHttp from "../auth/http.ts";
import {
  LOCAL_CLI_CREDENTIAL_SECRET,
  publishLocalCliCredential,
} from "../auth/LocalCliCredential.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ConnectDeviceTrust from "../fleet/ConnectDeviceTrust.ts";
import { writeFleetList } from "../fleet/linkedMachineNames.testkit.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import { issueFleetManagementSession } from "../studioFleetInvite.ts";
import { makeAnswerProvenanceResolver } from "./CardAnswerIntake.ts";

/** Machine A, another of the owner's machines, as this machine's fleet list names it. */
export const MACHINE_A = "env-machine-a";
export const MACHINE_A_LABEL = "Machine A";

/** The sessions AC-07 names; the first five must never accept a person-only card. */
export const CODE_SESSIONS = [
  "management-key",
  "fleet-window",
  "cli-desktop-bootstrap",
  "local-cli-credential",
  "startup-link",
] as const;
export const PERSON_SESSIONS = [
  "own-app",
  "paired-window",
  "device-sign-in",
  "connect-device",
  "phone",
] as const;
export type SessionName = (typeof CODE_SESSIONS)[number] | (typeof PERSON_SESSIONS)[number];
export const SESSION_NAMES: ReadonlyArray<SessionName> = [...CODE_SESSIONS, ...PERSON_SESSIONS];

/** What the session row said, so a fixture mistake (a bot Connect row) shows in the matrix. */
export interface SessionFacts {
  readonly subject: string;
  readonly clientDeviceType: string | undefined;
  readonly principalKind: string | undefined;
  readonly arrivedFromThisMachine: boolean;
}

export interface DerivedSessions {
  /** This machine's environment id. */
  readonly machineB: string;
  readonly answeredBy: Readonly<Record<SessionName, CardAnswerProvenance>>;
  readonly facts: Readonly<Record<SessionName, SessionFacts>>;
  /**
   * What `/api/auth/session` tells each session about itself on the same
   * request (`cardAnswerPresence`), or why it could not say.
   */
  readonly sessionState: Readonly<Record<SessionName, string>>;
  /** B's own app session, over a forwarded (proxied) request instead of straight from B. */
  readonly ownAppForwarded: CardAnswerProvenance;
  /** A worker grant: what `/ws` answered its upgrade, and how the resolver names its session. */
  readonly workerGrant: {
    readonly wsRefusal: string;
    readonly answeredBy: CardAnswerProvenance;
  };
}

const DESKTOP_TOKEN = "desktop-bootstrap-token-for-the-card-proof-matrix";
const CONNECT_HOST = "prod-0123456789abcdef.spec-weave.com";
const TAILNET_HOST = "machine-b.example.ts.net";

class AuthRoutes extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.auth) {}

const layerConfig = Layer.effect(
  ServerConfig.ServerConfig,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return {
      ...config,
      desktopBootstrapToken: DESKTOP_TOKEN,
    } satisfies ServerConfig.ServerConfig["Service"];
  }),
).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "studio-card-provenance-" })));

/** This machine's own name, as its descriptor gives it. */
export const MACHINE_B_LABEL = "Machine B";

/** This machine's id from its real identity, and a descriptor naming it. */
const layerEnvironment = Layer.effect(
  ServerEnvironment.ServerEnvironment,
  Effect.gen(function* () {
    const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
    const environmentId = yield* identity.getEnvironmentId;
    return ServerEnvironment.ServerEnvironment.of({
      getEnvironmentId: Effect.succeed(environmentId),
      getDescriptor: Effect.succeed({
        environmentId,
        label: MACHINE_B_LABEL,
        platform: { os: "darwin", arch: "arm64" },
        serverVersion: "0.0.0-test",
        capabilities: {},
      } as never),
    } as never);
  }),
);

const layerMachine = EnvironmentAuth.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(Layer.merge(layerEnvironment, ServerSettings.layerTest())),
  Layer.provideMerge(ServerEnvironment.layerIdentity),
  Layer.provideMerge(layerConfig),
  Layer.provideMerge(NodeServices.layer),
);

/** The real auth routes on a real loopback socket of the test machine. */
const layerRoutes = HttpRouter.serve(
  HttpApiBuilder.layer(AuthRoutes).pipe(
    Layer.provide(AuthHttp.layer),
    Layer.provide(AuthHttp.layerAuthenticatedAuth),
  ),
  { disableListenLog: true, disableLogger: true },
).pipe(
  Layer.provideMerge(layerMachine),
  Layer.provideMerge(
    NodeHttpServer.layer(() => NodeHttp.createServer(), { host: "127.0.0.1", port: 0 }),
  ),
);

type Via = "this-machine" | "forwarded" | "tailnet" | "lan" | "connect";

/**
 * A `/ws` upgrade as it reaches B: straight from B's own loopback, through a
 * proxy on B, over the tailnet (Tailscale serve adds forwarding headers), from
 * another host on the LAN, or over SpecWithCode Connect.
 */
const upgrade = (via: Via, authorization: string, dpop?: string) => {
  const headers: Record<string, string> = { authorization, ...(dpop ? { dpop } : {}) };
  if (via === "this-machine") headers.host = "127.0.0.1:8319";
  if (via === "forwarded")
    Object.assign(headers, { host: "127.0.0.1:8319", "x-forwarded-proto": "http" });
  if (via === "tailnet")
    Object.assign(headers, { host: TAILNET_HOST, "x-forwarded-proto": "https" });
  if (via === "lan") headers.host = "192.0.2.20:8319";
  if (via === "connect")
    Object.assign(headers, {
      host: CONNECT_HOST,
      "x-forwarded-proto": "https",
      "cf-connecting-ip": "203.0.113.9",
    });
  const peer = via === "lan" ? "192.0.2.31" : "127.0.0.1";
  return HttpServerRequest.fromWeb(new Request("http://127.0.0.1:8319/ws", { headers })).modify({
    remoteAddress: Option.some(peer),
  });
};

const connectUpgrade = (key: TestDpopKey, token: string) =>
  upgrade(
    "connect",
    `DPoP ${token}`,
    key.proof({ method: "GET", url: `https://${CONNECT_HOST}/ws`, accessToken: token }),
  );

const desktop = { deviceType: "desktop", os: "macOS", browser: "Chrome" } as const;

/** The body of a `/api/auth/pairing-token` request. */
const encodePairingTokenBody = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ scopes: Schema.Array(Schema.String) })),
);

const deriveSessions = Effect.gen(function* () {
  const auth = yield* EnvironmentAuth.EnvironmentAuth;
  const trust = yield* ConnectDeviceTrust.ConnectDeviceTrust;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const config = yield* ServerConfig.ServerConfig;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  // The device list is read at start, before any session exists.
  yield* trust.snapshot;
  writeFleetList(config.baseDir, [
    { id: "machine-a", label: MACHINE_A_LABEL, environmentId: MACHINE_A },
  ]);
  const resolve = yield* makeAnswerProvenanceResolver;
  const address = (yield* HttpServer.HttpServer).address;
  if (!("port" in address)) return yield* Effect.die("expected a TCP test server");
  const base = `http://127.0.0.1:${address.port}`;

  const answeredBy = {} as Record<SessionName, CardAnswerProvenance>;
  const facts = {} as Record<SessionName, SessionFacts>;
  const sessionState = {} as Record<SessionName, string>;
  /** Authenticates the upgrade as `/ws` does and classifies it as the intake does. */
  const derive = (
    name: SessionName | undefined,
    request: HttpServerRequest.HttpServerRequest,
    /** A fresh request for the session read; a DPoP proof is good for one request. */
    stateRequest: () => HttpServerRequest.HttpServerRequest = () => request,
  ) =>
    Effect.gen(function* () {
      const session = yield* auth.authenticateWebSocketUpgrade(request);
      const arrived = arrivedFromThisMachine(request);
      const provenance = yield* resolve(session, arrived);
      if (name !== undefined) {
        const state = yield* auth.getSessionState(stateRequest()).pipe(
          Effect.map((reported) =>
            reported.authenticated
              ? (reported.cardAnswerPresence ?? "missing")
              : `signed out: ${reported.message ?? ""}`,
          ),
          Effect.catchCause((cause) => Effect.succeed(`failed: ${String(cause)}`)),
        );
        sessionState[name] = state;
        answeredBy[name] = provenance;
        facts[name] = {
          subject: session.subject,
          clientDeviceType: session.clientDeviceType,
          principalKind: session.principal?.kind,
          arrivedFromThisMachine: arrived,
        };
      }
      return provenance;
    });
  /** Approves a device that is waiting, the way the owner does on this machine. */
  const approveWaiting = (request: () => HttpServerRequest.HttpServerRequest) =>
    Effect.gen(function* () {
      const refused = yield* auth.authenticateWebSocketUpgrade(request()).pipe(Effect.flip);
      const code = (refused as { readonly deviceApprovalCode?: string }).deviceApprovalCode;
      if (code === undefined) return yield* Effect.die(`expected an approval code: ${refused}`);
      yield* trust.approve({ code, approvedBy: "this machine", approverKey: null });
    });
  const exchange = (credential: string) =>
    Effect.promise(async () => {
      // @effect-diagnostics-next-line globalFetchInEffect:off -- a real client on a real socket.
      const response = await fetch(`${base}/oauth/token`, {
        method: "POST",
        body: new URLSearchParams({
          grant_type: AuthTokenExchangeGrantType,
          subject_token: credential,
          subject_token_type: AuthEnvironmentBootstrapTokenType,
          requested_token_type: AuthAccessTokenType,
          client_label: "Browser on machine A",
          client_device_type: "desktop",
        }),
      });
      const result = (await response.json()) as { readonly access_token?: string };
      if (result.access_token === undefined) throw new Error(`exchange: ${response.status}`);
      return result.access_token;
    });

  // B's own app: the desktop bootstrap grant, straight from this machine.
  const ownApp = yield* auth.exchangeBootstrapCredentialForAccessToken(
    DESKTOP_TOKEN,
    undefined,
    desktop,
  );
  yield* derive("own-app", upgrade("this-machine", `Bearer ${ownApp.access_token}`));
  const ownAppForwarded = yield* derive(
    undefined,
    upgrade("forwarded", `Bearer ${ownApp.access_token}`),
  );

  // A browser paired on B with a one-time code, reaching B over its LAN.
  const pairing = yield* auth.issuePairingCredential();
  const paired = yield* auth.exchangeBootstrapCredentialForAccessToken(
    pairing.credential,
    undefined,
    { ...desktop, label: "Browser paired here" },
  );
  yield* derive("paired-window", upgrade("lan", `Bearer ${paired.access_token}`));

  // A browser that asked to sign in, approved by its code on B: the grant
  // `deviceSignInHttp.ts` mints once a machine-owner session confirms it.
  const signInGrant = yield* auth.createPairingLink({
    subject: "device-approval",
    scopes: AuthStandardClientScopes,
    label: "Safari on iPhone",
  });
  const signedIn = yield* auth.exchangeBootstrapCredentialForAccessToken(
    signInGrant.credential,
    undefined,
    { deviceType: "mobile", os: "iOS", browser: "Safari", label: "Safari on iPhone" },
  );
  yield* derive("device-sign-in", upgrade("lan", `Bearer ${signedIn.access_token}`));

  // A Connect device with its own key, approved on B.
  const laptop = makeTestDpopKey();
  const connectLink = yield* auth.createPairingLink({
    subject: "cloud-connect",
    scopes: AuthStandardClientScopes,
    proofKeyThumbprint: laptop.thumbprint,
  });
  const connect = yield* auth.exchangeBootstrapCredentialForAccessToken(
    connectLink.credential,
    undefined,
    { ...desktop, label: "Work laptop" },
    { proofKeyThumbprint: laptop.thumbprint, overConnect: true },
  );
  yield* approveWaiting(() => connectUpgrade(laptop, connect.access_token));
  yield* derive("connect-device", connectUpgrade(laptop, connect.access_token), () =>
    connectUpgrade(laptop, connect.access_token),
  );

  // A phone-link code, as `phoneMint` mints one for a session of B's own.
  const phoneLink = yield* auth.createPairingLink({
    subject: "phone-link:env-hub:hub-session-1",
    scopes: AuthStandardClientScopes,
    label: "iPhone",
  });
  const phone = yield* auth.exchangeBootstrapCredentialForAccessToken(
    phoneLink.credential,
    undefined,
    { deviceType: "mobile", os: "iOS", label: "iPhone" },
  );
  const phoneRequest = () => upgrade("tailnet", `Bearer ${phone.access_token}`);
  const phoneRefused = yield* auth
    .authenticateWebSocketUpgrade(phoneRequest())
    .pipe(Effect.flip, Effect.option);
  if (Option.isSome(phoneRefused)) yield* approveWaiting(phoneRequest);
  yield* derive("phone", phoneRequest());

  // Machine A's management key, and a window A paired here with a code it minted.
  const managementKey = yield* issueFleetManagementSession(EnvironmentId.make(MACHINE_A));
  yield* derive("management-key", upgrade("tailnet", `Bearer ${managementKey.token}`));
  const minted = yield* Effect.promise(async () => {
    // @effect-diagnostics-next-line globalFetchInEffect:off -- the real route on a real socket.
    const response = await fetch(`${base}/api/auth/pairing-token`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${managementKey.token}`,
      },
      body: encodePairingTokenBody({ scopes: AuthStandardClientScopes }),
    });
    const result = (await response.json()) as { readonly credential?: string };
    if (result.credential === undefined) throw new Error(`pairing-token: ${response.status}`);
    return result.credential;
  });
  const fleetWindow = yield* exchange(minted);
  yield* derive("fleet-window", upgrade("tailnet", `Bearer ${fleetWindow}`));

  // `auth session issue --subject desktop-bootstrap`, run in a shell on B.
  const issued = yield* auth.issueSession({
    subject: "desktop-bootstrap",
    scopes: AuthAdministrativeScopes,
  });
  yield* derive("cli-desktop-bootstrap", upgrade("this-machine", `Bearer ${issued.token}`));

  // The local CLI credential file, read back from B's secret store.
  yield* publishLocalCliCredential;
  const cliToken = Option.getOrThrow(yield* secrets.get(LOCAL_CLI_CREDENTIAL_SECRET));
  yield* derive(
    "local-cli-credential",
    upgrade("this-machine", `Bearer ${new TextDecoder().decode(cliToken)}`),
  );

  // The startup link from the service's log, opened on B.
  const startup = yield* auth.issueStartupPairingCredential();
  const startupToken = yield* exchange(startup.credential);
  yield* derive("startup-link", upgrade("this-machine", `Bearer ${startupToken}`));

  // A worker grant A holds on B.
  const grant = yield* auth.issueMcpClientSession({
    principal: { kind: "coordinator", environmentId: EnvironmentId.make(MACHINE_A) },
    label: "Machine A worker",
    access: "full-access",
    client: { deviceType: "bot" },
  });
  const wsRefusal = yield* auth
    .authenticateWebSocketUpgrade(upgrade("tailnet", `Bearer ${grant.token}`))
    .pipe(
      Effect.flip,
      Effect.map((error) => String((error as { readonly diagnostic?: unknown }).diagnostic)),
    );
  const grantSession = yield* auth.authenticateMcpClient(
    upgrade("tailnet", `Bearer ${grant.token}`),
  );
  // The MCP session carries no subject field; its row's subject is `mcp-client`.
  const grantAnsweredBy = yield* resolve(
    {
      ...grantSession,
      subject: EnvironmentAuth.MCP_CLIENT_SUBJECT,
      scopes: [],
      clientDeviceType: "bot",
    },
    false,
  );

  return {
    machineB: yield* environment.getEnvironmentId,
    answeredBy,
    facts,
    sessionState,
    ownAppForwarded,
    workerGrant: { wsRefusal, answeredBy: grantAnsweredBy },
  } satisfies DerivedSessions;
});

let derived: Promise<DerivedSessions> | undefined;

/**
 * The sessions, minted once per test file on a fresh machine. Runs on the real
 * clock: DPoP proofs carry wall-clock time.
 */
export const derivedSessions = (): Promise<DerivedSessions> => {
  derived ??= Effect.runPromise(
    // A failed setup fails every test in the file with its cause.
    deriveSessions.pipe(Effect.provide(layerRoutes), Effect.scoped, Effect.orDie),
  );
  return derived;
};
