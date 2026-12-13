// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalDateInEffect:off globalFetch:off globalFetchInEffect:off cryptoRandomUUIDInEffect:off - plain HTTP requests against a real Node server on the wall clock: proofs and vouches carry real time.
/**
 * The two vouch routes over real HTTP: a real Node server, the real sign-in
 * checks and approved list, sessions minted through the session store, and
 * requests carrying a bearer token or a DPoP token with its proof, the way an
 * app window sends them.
 */
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { NodeHttpServer } from "@effect/platform-node";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  AuthAccessWriteScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
} from "@specweave-studio/contracts";
import {
  CONNECT_MACHINE_LINK_PATH,
  CONNECT_WINDOW_VOUCH_PATH,
} from "@specweave-studio/contracts/connectDevices";
import {
  computeDpopAccessTokenHash,
  computeDpopJwkThumbprint,
  type DpopPublicJwk,
} from "@specweave-studio/shared/dpop";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServer } from "effect/http";
import * as NetAddress from "effect/net/NetAddress";

import { DESKTOP_OWNER_SUBJECT } from "../auth/deviceApprover.ts";
import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ConnectDeviceTrust from "./ConnectDeviceTrust.ts";
import { loadOrCreateFleetProofKey, type FleetProofKey } from "./fleetProofKey.ts";
import { layerNamingRecords, writeFleetList } from "./linkedMachineNames.testkit.ts";
import { signWindowVouch, verifyWindowVouch, WINDOW_VOUCH_TTL_SECONDS } from "./windowVouch.ts";
import { routeLayer } from "./windowVouchHttp.ts";
import { workerClientName } from "./workerGrantMint.ts";

/** The machine the window is on, as the listing machine's fleet list names it. */
const VIEWER = "env-viewer-machine";
const STRANGER = "env-not-in-the-list";

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A window with a real P-256 key, the way the app's window holds one. */
const makeWindow = Effect.promise(async () => {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const jwk = { kty: "EC", crv: "P-256", x: exported.x!, y: exported.y! } as DpopPublicJwk;
  const jws = async (header: Record<string, unknown>, payload: Record<string, unknown>) => {
    const signed = `${encode({ ...header, alg: "ES256", jwk })}.${encode(payload)}`;
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      pair.privateKey,
      new TextEncoder().encode(signed),
    );
    return `${signed}.${Buffer.from(signature).toString("base64url")}`;
  };
  return { jwk, thumbprint: computeDpopJwkThumbprint(jwk), jws };
});
type Window = Effect.Success<typeof makeWindow>;

const fleetKey = (name: string) =>
  Effect.promise(async () => {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), `studio-vouch-${name}-`));
    return loadOrCreateFleetProofKey(home);
  });

const startServer = (window: Window) =>
  Effect.gen(function* () {
    const config = ServerConfig.layerTest(process.cwd(), { prefix: "studio-window-vouch-test-" });
    const context = yield* Layer.build(
      // The handlers read their services on each request, as they do in the server.
      HttpRouter.serve(routeLayer, { disableListenLog: true, disableLogger: true }).pipe(
        Layer.provideMerge(layerNamingRecords()),
        Layer.provideMerge(EnvironmentAuth.layer),
        Layer.provideMerge(SqlitePersistence.layerMemory),
        Layer.provideMerge(ServerSecretStore.layer),
        Layer.provideMerge(ServerEnvironment.layerIdentity),
        Layer.provideMerge(config),
        Layer.provideMerge(
          NodeHttpServer.layer(() => NodeHttp.createServer(), { port: 0, host: "127.0.0.1" }),
        ),
      ),
    );
    const address = Context.get(context, HttpServer.HttpServer).address;
    const port = NetAddress.isInetAddress(address) ? address.port : 0;
    const http = `http://127.0.0.1:${port}`;
    const sessions = Context.get(context, SessionStore.SessionStore);
    const trust = Context.get(context, ConnectDeviceTrust.ConnectDeviceTrust);
    const baseDir = Context.get(context, ServerConfig.ServerConfig).baseDir;
    // This machine's own fleet list: it names the viewer's machine, and no other.
    writeFleetList(baseDir, [{ id: "office", label: "Office Mac", environmentId: VIEWER }]);
    const environmentId = String(
      yield* Context.get(context, ServerEnvironment.ServerEnvironmentIdentity).getEnvironmentId,
    );

    // The window is approved here the ordinary way, under the stand-in it first gave.
    yield* trust.snapshot;
    const asked = yield* trust.check({
      subject: ConnectDeviceTrust.CONNECT_SUBJECT,
      proofKeyThumbprint: window.thumbprint,
      clientLabel: "SpecWithCode Desktop",
      clientDeviceType: "desktop",
      clientOs: "macOS",
    });
    if (asked._tag !== "refused" || asked.approvalCode === undefined)
      return yield* Effect.die("A device that was never approved must be given a code.");
    yield* trust.approve({
      code: asked.approvalCode,
      approvedBy: "this machine",
      approverKey: null,
    });

    const post = (
      path: string,
      body: unknown,
      headers: Record<string, string>,
    ): Effect.Effect<{ readonly status: number; readonly body: Record<string, unknown> }> =>
      Effect.promise(async () => {
        const response = await fetch(`${http}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", ...headers },
          body: JSON.stringify(body),
        });
        const text = await response.text();
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(text) as Record<string, unknown>;
        } catch {
          // Not JSON: the status says the rest.
        }
        return { status: response.status, body: parsed };
      });

    /** The window's own session here: a Connect sign-in bound to its key. */
    const windowSession = yield* sessions.issue({
      subject: ConnectDeviceTrust.CONNECT_SUBJECT,
      method: "dpop-access-token",
      proofKeyThumbprint: window.thumbprint,
      scopes: [AuthOrchestrationReadScope],
      client: { deviceType: "desktop", os: "macOS", label: "SpecWithCode Desktop" },
    });
    const asWindow = (path: string, by: Window = window, token = windowSession.token) =>
      Effect.promise(async () => ({
        authorization: `DPoP ${token}`,
        dpop: await by.jws(
          { typ: "dpop+jwt" },
          {
            htm: "POST",
            htu: `${http}${path}`,
            jti: crypto.randomUUID(),
            iat: Math.floor(Date.now() / 1000),
            ath: computeDpopAccessTokenHash(token),
          },
        ),
      }));
    const link = (vouch: unknown) =>
      asWindow(CONNECT_MACHINE_LINK_PATH).pipe(
        Effect.flatMap((headers) => post(CONNECT_MACHINE_LINK_PATH, { vouch }, headers)),
      );
    const linkedMachine = trust.snapshot.pipe(
      Effect.map(
        (snapshot) =>
          snapshot.devices.find((device) => device.key === `jkt:${window.thumbprint}`)?.machine,
      ),
    );
    /** The worker grant this machine issued to the viewer's machine, bound to its fleet key. */
    const workerSession = (key: FleetProofKey, environment = VIEWER) =>
      sessions.issue({
        principal: { kind: "coordinator", environmentId: EnvironmentId.make(environment) },
        subject: EnvironmentAuth.MCP_CLIENT_SUBJECT,
        method: "dpop-access-token",
        proofKeyThumbprint: key.thumbprint,
        scopes: [AuthOrchestrationReadScope],
        client: { label: workerClientName(environment), deviceType: "bot" },
      });
    const vouchFrom = (
      key: FleetProofKey,
      over: Partial<Parameters<typeof signWindowVouch>[0]> = {},
    ) =>
      signWindowVouch({
        key,
        window: window.thumbprint,
        aud: environmentId,
        iss: VIEWER,
        nowEpochSeconds: Math.floor(Date.now() / 1000),
        ...over,
      });
    return {
      http,
      post,
      sessions,
      trust,
      baseDir,
      environmentId,
      windowSession,
      asWindow,
      link,
      linkedMachine,
      workerSession,
      vouchFrom,
    };
  });

const run = <A, E>(
  test: (
    server: Effect.Success<ReturnType<typeof startServer>>,
    window: Window,
  ) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const window = yield* makeWindow;
    return yield* test(yield* startServer(window), window);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("the vouch a window's own machine signs", () => {
  it.live("is given to this machine's own app and verifies for the machine it names", () =>
    run((server, window) =>
      Effect.gen(function* () {
        const key = yield* Effect.promise(() => loadOrCreateFleetProofKey(server.baseDir));
        const app = yield* server.sessions.issue({
          subject: DESKTOP_OWNER_SUBJECT,
          method: "bearer-access-token",
          scopes: [AuthAccessWriteScope, AuthOrchestrationReadScope],
        });
        const answer = yield* server.post(
          CONNECT_WINDOW_VOUCH_PATH,
          { window: window.thumbprint, aud: "env-another-machine" },
          { authorization: `Bearer ${app.token}` },
        );
        assert.strictEqual(answer.status, 200);
        const verified = verifyWindowVouch({
          vouch: answer.body.vouch,
          environmentId: "env-another-machine",
          window: window.thumbprint,
          nowEpochSeconds: Math.floor(Date.now() / 1000),
        });
        assert.deepStrictEqual(verified, {
          iss: server.environmentId,
          keyThumbprint: key.thumbprint,
        });
        // Not for this machine itself, and not without a key to name or a machine to tell.
        for (const body of [
          { window: window.thumbprint, aud: server.environmentId },
          { window: "short", aud: "env-another-machine" },
          { window: window.thumbprint },
        ]) {
          const refused = yield* server.post(CONNECT_WINDOW_VOUCH_PATH, body, {
            authorization: `Bearer ${app.token}`,
          });
          assert.deepStrictEqual(refused, { status: 200, body: { vouch: null } });
        }
      }),
    ),
  );

  it.live("is given to no one but this machine's own app", () =>
    run((server, window) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => loadOrCreateFleetProofKey(server.baseDir));
        const body = { window: window.thumbprint, aud: "env-another-machine" };
        // A Connect window, even an approved one.
        const connect = yield* server.asWindow(CONNECT_WINDOW_VOUCH_PATH);
        assert.deepStrictEqual(yield* server.post(CONNECT_WINDOW_VOUCH_PATH, body, connect), {
          status: 200,
          body: { vouch: null },
        });
        // A worker grant is not let in at all: its sessions are for the MCP endpoint.
        const worker = yield* server.sessions.issue({
          subject: EnvironmentAuth.MCP_CLIENT_SUBJECT,
          method: "bearer-access-token",
          scopes: [AuthAccessWriteScope, AuthOrchestrationReadScope],
          client: { label: workerClientName(VIEWER), deviceType: "bot" },
        });
        assert.deepStrictEqual(
          yield* server.post(CONNECT_WINDOW_VOUCH_PATH, body, {
            authorization: `Bearer ${worker.token}`,
          }),
          { status: 401, body: { error: "unauthorized" } },
        );
        // A paired browser, and the app's kind of session without its scope.
        const others = [
          yield* server.sessions.issue({
            method: "bearer-access-token",
            scopes: [AuthAccessWriteScope, AuthOrchestrationReadScope],
          }),
          yield* server.sessions.issue({
            subject: DESKTOP_OWNER_SUBJECT,
            method: "bearer-access-token",
            scopes: [AuthOrchestrationReadScope],
          }),
        ];
        for (const session of others) {
          const answer = yield* server.post(CONNECT_WINDOW_VOUCH_PATH, body, {
            authorization: `Bearer ${session.token}`,
          });
          assert.deepStrictEqual(answer.body, { vouch: null });
        }
        // A phone paired through a hub is no window of this machine.
        const phone = yield* server.sessions.issue({
          subject: "phone-link:hub-1:session-9",
          method: "bearer-access-token",
          scopes: [AuthAccessWriteScope, AuthOrchestrationReadScope],
          client: { deviceType: "mobile" },
        });
        const fromPhone = yield* server.post(CONNECT_WINDOW_VOUCH_PATH, body, {
          authorization: `Bearer ${phone.token}`,
        });
        assert.isFalse(typeof fromPhone.body.vouch === "string");
        // The app's own token is good only on a request that came straight from
        // this machine: one a proxy or a tunnel passed on is not the app's window.
        const app = yield* server.sessions.issue({
          subject: DESKTOP_OWNER_SUBJECT,
          method: "bearer-access-token",
          scopes: [AuthAccessWriteScope, AuthOrchestrationReadScope],
        });
        for (const forwarded of [
          { "x-forwarded-for": "203.0.113.9" },
          { "cf-connecting-ip": "203.0.113.9" },
          { forwarded: "for=203.0.113.9" },
        ]) {
          const answer = yield* server.post(CONNECT_WINDOW_VOUCH_PATH, body, {
            authorization: `Bearer ${app.token}`,
            ...forwarded,
          });
          assert.isFalse(typeof answer.body.vouch === "string");
        }
        // The same token, straight from this machine, is the app.
        const direct = yield* server.post(CONNECT_WINDOW_VOUCH_PATH, body, {
          authorization: `Bearer ${app.token}`,
        });
        assert.isString(direct.body.vouch);
        assert.strictEqual((yield* server.post(CONNECT_WINDOW_VOUCH_PATH, body, {})).status, 401);
      }),
    ),
  );

  it.live("is not signed on a machine that has no fleet key", () =>
    run((server, window) =>
      Effect.gen(function* () {
        const app = yield* server.sessions.issue({
          subject: DESKTOP_OWNER_SUBJECT,
          method: "bearer-access-token",
          scopes: [AuthAccessWriteScope, AuthOrchestrationReadScope],
        });
        const answer = yield* server.post(
          CONNECT_WINDOW_VOUCH_PATH,
          { window: window.thumbprint, aud: "env-another-machine" },
          { authorization: `Bearer ${app.token}` },
        );
        assert.deepStrictEqual(answer, { status: 200, body: { vouch: null } });
        // Asking made no key either.
        assert.isFalse(NodeFS.existsSync(NodePath.join(server.baseDir, "studio-fleet-key.json")));
      }),
    ),
  );
});

describe("linking an approved device to the machine that vouched for it", () => {
  it.live("links a previously approved stand-in with no machine on its next valid vouch", () =>
    run((server, window) =>
      Effect.gen(function* () {
        const key = yield* fleetKey("viewer");
        yield* server.workerSession(key);
        const snapshot = yield* server.trust.snapshot;
        assert.isEmpty(snapshot.pending);
        const before = snapshot.devices[0]!;
        assert.strictEqual(before.label, "A Mac");
        assert.isFalse(before.named);
        assert.notProperty(before, "machine");

        const answer = yield* server.link(server.vouchFrom(key));
        assert.deepStrictEqual(answer, { status: 200, body: { linked: true } });
        assert.strictEqual(yield* server.linkedMachine, VIEWER);
        const after = (yield* server.trust.snapshot).devices[0]!;
        assert.deepStrictEqual({ ...after, machine: undefined }, { ...before, machine: undefined });
        // Said again on the next view: still linked, nothing else changes.
        assert.deepStrictEqual((yield* server.link(server.vouchFrom(key))).body, { linked: true });
        const binding = yield* server.trust.bindingFor(`jkt:${window.thumbprint}`);
        assert.strictEqual(binding?.approval, before.approvalId);
      }),
    ),
  );

  it.live("refuses a vouch that is not for this machine, this window or this moment", () =>
    run((server) =>
      Effect.gen(function* () {
        const key = yield* fleetKey("viewer");
        yield* server.workerSession(key);
        const now = Math.floor(Date.now() / 1000);
        const refused = [
          // For another machine.
          server.vouchFrom(key, { aud: "env-another-machine" }),
          // About another window's key.
          server.vouchFrom(key, { window: "A".repeat(43) }),
          // Run out, and one dated ahead of this machine's clock.
          server.vouchFrom(key, { nowEpochSeconds: now - WINDOW_VOUCH_TTL_SECONDS - 120 }),
          server.vouchFrom(key, { nowEpochSeconds: now + 600 }),
          // Changed on the way.
          `${server.vouchFrom(key).slice(0, -4)}AAAA`,
          "not-a-vouch",
          42,
        ];
        for (const vouch of refused)
          assert.deepStrictEqual(yield* server.link(vouch), {
            status: 200,
            body: { linked: false },
          });
        assert.isUndefined(yield* server.linkedMachine);
      }),
    ),
  );

  it.live("refuses a key that is not that machine's own", () =>
    run((server, window) =>
      Effect.gen(function* () {
        const key = yield* fleetKey("viewer");
        const worker = yield* server.workerSession(key);

        // Signed by some other key, naming the viewer's machine.
        const other = yield* fleetKey("other");
        assert.deepStrictEqual((yield* server.link(server.vouchFrom(other))).body, {
          linked: false,
        });

        // A machine this machine's records do not name, though it holds a worker session here.
        yield* server.workerSession(other, STRANGER);
        assert.deepStrictEqual(
          (yield* server.link(server.vouchFrom(other, { iss: STRANGER }))).body,
          { linked: false },
        );

        // A forged label: any MCP client may call itself that machine's workers and
        // bind its own key. This machine issued it no grant for that machine.
        const taker = yield* fleetKey("taker");
        yield* server.sessions.issue({
          subject: EnvironmentAuth.MCP_CLIENT_SUBJECT,
          method: "dpop-access-token",
          proofKeyThumbprint: taker.thumbprint,
          scopes: [AuthOrchestrationReadScope],
          client: { label: workerClientName(VIEWER), deviceType: "bot" },
        });
        assert.deepStrictEqual((yield* server.link(server.vouchFrom(taker))).body, {
          linked: false,
        });
        // Nor does a grant issued to another machine, under the viewer machine's name.
        const neighbour = yield* fleetKey("neighbour");
        yield* server.sessions.issue({
          principal: { kind: "coordinator", environmentId: EnvironmentId.make(STRANGER) },
          subject: EnvironmentAuth.MCP_CLIENT_SUBJECT,
          method: "dpop-access-token",
          proofKeyThumbprint: neighbour.thumbprint,
          scopes: [AuthOrchestrationReadScope],
          client: { label: workerClientName(VIEWER), deviceType: "bot" },
        });
        assert.deepStrictEqual((yield* server.link(server.vouchFrom(neighbour))).body, {
          linked: false,
        });

        // The same name on a Connect sign-in bound to the signing key.
        const forger = yield* fleetKey("forger");
        yield* server.sessions.issue({
          subject: ConnectDeviceTrust.CONNECT_SUBJECT,
          method: "dpop-access-token",
          proofKeyThumbprint: forger.thumbprint,
          scopes: [AuthOrchestrationReadScope],
          client: { label: workerClientName(VIEWER), deviceType: "desktop" },
        });
        assert.deepStrictEqual((yield* server.link(server.vouchFrom(forger))).body, {
          linked: false,
        });

        // The window signing for itself with its own key.
        const selfSigned = yield* Effect.promise(() =>
          window.jws(
            { typ: "specwithcode-window-vouch+jwt" },
            {
              window: window.thumbprint,
              aud: server.environmentId,
              iss: VIEWER,
              iat: Math.floor(Date.now() / 1000),
              exp: Math.floor(Date.now() / 1000) + 300,
            },
          ),
        );
        assert.deepStrictEqual((yield* server.link(selfSigned)).body, { linked: false });
        assert.isUndefined(yield* server.linkedMachine);

        // The machine's worker grant was revoked here: its key vouches for nothing.
        yield* server.sessions.revoke(worker.sessionId);
        assert.deepStrictEqual((yield* server.link(server.vouchFrom(key))).body, {
          linked: false,
        });
        assert.isUndefined(yield* server.linkedMachine);
      }),
    ),
  );

  it.live("refuses a machine whose work here was revoked, until it is allowed again", () =>
    run((server) =>
      Effect.gen(function* () {
        const key = yield* fleetKey("viewer");
        yield* server.workerSession(key);
        const machine = { kind: "coordinator" as const, environmentId: EnvironmentId.make(VIEWER) };
        // Revoking a machine's work revokes its principal, and with it every session
        // of that machine: none of them speaks for the machine any more.
        yield* server.sessions.setPrincipalRevoked(machine, true);
        assert.deepStrictEqual((yield* server.link(server.vouchFrom(key))).body, {
          linked: false,
        });
        // No new grant is issued to it while that stands.
        assert.strictEqual((yield* Effect.exit(server.workerSession(key)))._tag, "Failure");
        assert.isUndefined(yield* server.linkedMachine);

        // Allowed again, the old grant stays ended; the vouch holds once the machine
        // is issued a new one.
        yield* server.sessions.setPrincipalRevoked(machine, false);
        assert.deepStrictEqual((yield* server.link(server.vouchFrom(key))).body, {
          linked: false,
        });
        yield* server.workerSession(key);
        assert.deepStrictEqual((yield* server.link(server.vouchFrom(key))).body, {
          linked: true,
        });
        assert.strictEqual(yield* server.linkedMachine, VIEWER);
      }),
    ),
  );

  it.live("takes a vouch only from the approved device itself", () =>
    run((server) =>
      Effect.gen(function* () {
        const key = yield* fleetKey("viewer");
        yield* server.workerSession(key);
        const vouch = server.vouchFrom(key);
        // This machine's own app, a paired browser and the worker grant are no person's device.
        const others = [
          yield* server.sessions.issue({
            subject: DESKTOP_OWNER_SUBJECT,
            method: "bearer-access-token",
            scopes: [AuthAccessWriteScope, AuthOrchestrationReadScope],
          }),
          yield* server.sessions.issue({
            method: "bearer-access-token",
            scopes: [AuthOrchestrationReadScope],
          }),
        ];
        for (const session of others)
          assert.deepStrictEqual(
            yield* server.post(
              CONNECT_MACHINE_LINK_PATH,
              { vouch },
              { authorization: `Bearer ${session.token}` },
            ),
            { status: 200, body: { linked: false } },
          );
        assert.strictEqual(
          (yield* server.post(CONNECT_MACHINE_LINK_PATH, { vouch }, {})).status,
          401,
        );
        // Another approved-looking window: a Connect sign-in with a key of its own
        // that this machine never approved gets no session to hand anything over.
        const stranger = yield* makeWindow;
        const session = yield* server.sessions.issue({
          subject: ConnectDeviceTrust.CONNECT_SUBJECT,
          method: "dpop-access-token",
          proofKeyThumbprint: stranger.thumbprint,
          scopes: [AuthOrchestrationReadScope],
          client: { deviceType: "desktop", os: "macOS" },
        });
        const headers = yield* server.asWindow(CONNECT_MACHINE_LINK_PATH, stranger, session.token);
        const answer = yield* server.post(CONNECT_MACHINE_LINK_PATH, { vouch }, headers);
        assert.notDeepEqual(answer.body, { linked: true });
        assert.isUndefined(yield* server.linkedMachine);
      }),
    ),
  );
});
