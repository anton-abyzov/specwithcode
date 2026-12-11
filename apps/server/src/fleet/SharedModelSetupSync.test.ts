import { describe, expect, it } from "@effect/vitest";
import {
  AuthOrchestrationReadScope,
  AuthSessionId,
  AuthStandardClientScopes,
  type AuthEnvironmentScope,
  EnvironmentId,
  type ExecutionEnvironmentDescriptor,
  ProviderInstanceId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- temporary proof-key dir for the failover test.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import * as Auth from "../auth/EnvironmentAuth.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { join } from "../nodePath.ts";
import * as ServerSettings from "../serverSettings.ts";
import { loadOrCreateFleetProofKey } from "./fleetProofKey.ts";
import { makeFleetAddressBook, type FleetLink } from "./fleetTransport.ts";
import * as SharedModelSetupSync from "./SharedModelSetupSync.ts";
import {
  enableSharing,
  machineSetupValues,
  makeSharedTarget,
  updateSharedTarget,
} from "@specweave-studio/shared/sharedModelSetup";

const TOKENS: Record<string, ReadonlyArray<AuthEnvironmentScope>> = {
  "Bearer fleet-management": AuthStandardClientScopes,
  "Bearer read-only": [AuthOrchestrationReadScope],
};

const M4 = "env-m4";
const MINI = "env-mini";
const M1 = "env-m1";
const M3 = "env-m3";

/** One Persi server: its settings and its real shared-setup route behind a web handler. */
const makeServer = (url: string, environmentId: string, extraAuth?: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService.pipe(
      Effect.provide(ServerSettings.layerTest()),
    );
    const allowed = new Set(extraAuth ?? []);
    const envId = EnvironmentId.make(environmentId);
    const descriptor: ExecutionEnvironmentDescriptor = {
      environmentId: envId,
      label: environmentId,
      platform: { os: "darwin", arch: "arm64" },
      serverVersion: "0.1.0-test",
      orchestrationProtocolVersion: 2,
      capabilities: { repositoryIdentity: true },
    };
    // Route handlers resolve services per request, so they must stay in the built context.
    const routes = SharedModelSetupSync.routeLayer.pipe(
      Layer.provideMerge(Layer.succeed(ServerSettings.ServerSettingsService, settings)),
      Layer.provideMerge(
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getEnvironmentId: Effect.succeed(envId),
          getDescriptor: Effect.succeed(descriptor),
        }),
      ),
      Layer.provideMerge(
        Layer.mock(Auth.EnvironmentAuth)({
          authenticateHttpRequest: (request) => {
            const auth = request.headers.authorization ?? "";
            const scopes = allowed.has(auth) ? AuthStandardClientScopes : TOKENS[auth];
            return scopes
              ? Effect.succeed({
                  sessionId: AuthSessionId.make("fleet-session"),
                  subject: "fleet",
                  method: "bearer-access-token" as const,
                  scopes,
                })
              : Effect.fail(new Auth.ServerAuthMissingCredentialError({}));
          },
        }),
      ),
    );
    const { handler } = yield* Effect.acquireRelease(
      Effect.sync(() => HttpRouter.toWebHandler(routes, { disableLogger: true })),
      (web) => Effect.promise(() => web.dispose()),
    );
    const store = SharedModelSetupSync.settingsStore(
      settings,
      Effect.succeed({ environmentId, label: environmentId }),
    );
    const read = () => settings.getSettings;
    const write = (patch: Parameters<typeof settings.updateSettings>[0]) =>
      settings.updateSettings(patch);
    return { url, environmentId, handler, store, read, write };
  });

type Server = Effect.Success<ReturnType<typeof makeServer>>;

/** A fleet network: requests reach a server only while it is online. */
function network(servers: ReadonlyArray<Server>) {
  const offline = new Set<string>();
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const href = String(input);
    const target = servers.find((candidate) => href.startsWith(candidate.url));
    if (!target || offline.has(target.url)) throw new TypeError("fetch failed");
    // Each server answers as itself before any token is sent to it.
    if (new URL(href).pathname === "/.well-known/studio/environment")
      return Response.json({
        environmentId: target.environmentId,
        label: target.environmentId,
        platform: { os: "darwin", arch: "arm64" },
        serverVersion: "0.1.0-test",
        orchestrationProtocolVersion: 2,
        capabilities: { repositoryIdentity: true },
      });
    return target.handler(new Request(href, init));
  }) as typeof globalThis.fetch;
  return { fetcher, offline };
}

const peerOf = (to: Server, id = to.environmentId, token = "fleet-management") => ({
  id,
  url: to.url,
  environmentId: EnvironmentId.make(to.environmentId),
  managementToken: token,
});

const sync = (
  from: Server,
  to: Server,
  fetcher: typeof globalThis.fetch,
  token = "fleet-management",
) =>
  SharedModelSetupSync.syncSharedModelSetup({
    fetcher,
    peers: [peerOf(to, "peer", token)],
    store: from.store,
  });

const sel = (instanceId: string, model: string) => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});
const fable = sel("claudeAgent", "claude-fable-5-2");
const astra = sel("codex", "gpt-6-astra");
const neon = sel("copilot", "gemini-4-neon");
const sonnet = sel("claudeAgent", "claude-sonnet-5-5");
const lanes = (complex: ReturnType<typeof sel>[]) => ({ modelLanes: { complex, routine: [] } });

/** Turns sharing on at `server` with its own setup, as the choice card does. */
const enable = (target: Server, at: string, recipients?: "all" | ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const current = yield* target.read();
    yield* target.write(
      enableSharing(
        machineSetupValues(current),
        { environmentId: target.environmentId, label: "M5" },
        { toISOString: () => at },
        recipients === undefined ? undefined : { target: recipients },
      ),
    );
  });

describe("shared model setup sync", () => {
  it.live("a machine that turned sharing on brings a paired machine to its setup, both ways", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const m5 = yield* makeServer("https://m5.fixture.ts.net", MINI);
        const m4 = yield* makeServer("https://m4.fixture.ts.net", M4);
        const { fetcher } = network([m5, m4]);
        yield* m5.write(lanes([fable, astra]));
        yield* m4.write(lanes([neon]));
        yield* enable(m5, "2026-12-08T15:00:00.000Z");

        // Nothing to send from a machine where sharing is still off.
        expect(yield* sync(m4, m5, fetcher)).toEqual([]);
        expect(yield* sync(m5, m4, fetcher)).toEqual(["peer"]);
        expect((yield* m4.read()).modelLanes.complex).toEqual([fable, astra]);
        expect((yield* m4.read()).sharedModelSetup.enabled).toBe(true);

        // An edit on m4 spreads back to M5 on m4's next exchange.
        yield* m4.write(lanes([astra, fable]));
        expect(yield* sync(m4, m5, fetcher)).toEqual(["peer"]);
        expect((yield* m5.read()).modelLanes.complex).toEqual([astra, fable]);
        expect((yield* m5.read()).sharedModelSetup.sections.tracks?.stamp.environmentId).toBe(M4);
      }),
    ),
  );

  it.live("an offline machine catches up when it is reachable again", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const m5 = yield* makeServer("https://m5.fixture.ts.net", MINI);
        const m4 = yield* makeServer("https://m4.fixture.ts.net", M4);
        const { fetcher, offline } = network([m5, m4]);
        yield* m5.write(lanes([fable]));
        yield* enable(m5, "2026-12-08T15:00:00.000Z");
        offline.add(m4.url);
        expect(yield* sync(m5, m4, fetcher)).toEqual([]);
        expect((yield* m4.read()).sharedModelSetup.enabled).toBe(false);
        offline.delete(m4.url);
        expect(yield* sync(m5, m4, fetcher)).toEqual(["peer"]);
        expect((yield* m4.read()).modelLanes.complex).toEqual([fable]);
      }),
    ),
  );

  it.live("an edit made with no peer in reach is stamped then, not when a peer is back", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const m5 = yield* makeServer("https://m5.fixture.ts.net", MINI);
        yield* m5.write(lanes([fable]));
        yield* enable(m5, "2026-12-08T15:00:00.000Z");
        yield* m5.write(lanes([astra]));
        yield* SharedModelSetupSync.syncSharedModelSetup({
          fetcher: fetch,
          peers: [],
          store: m5.store,
        });
        const tracks = (yield* m5.read()).sharedModelSetup.sections.tracks;
        expect(tracks?.values.modelLanes?.complex).toEqual([astra]);
        expect(tracks?.seen?.[MINI]).toBe("2026-12-08T15:00:00.000Z");
      }),
    ),
  );

  it.live("a token without settings write is refused and the machine stays behind", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const m5 = yield* makeServer("https://m5.fixture.ts.net", MINI);
        const m4 = yield* makeServer("https://m4.fixture.ts.net", M4);
        const { fetcher } = network([m5, m4]);
        yield* m5.write(lanes([fable]));
        yield* enable(m5, "2026-12-08T15:00:00.000Z");
        expect(yield* sync(m5, m4, fetcher, "read-only")).toEqual([]);
        expect((yield* m4.read()).modelLanes.complex).toEqual([]);
        const post = (authorization: string | undefined, body: unknown) =>
          Effect.promise(() =>
            m4.handler(
              new Request(`${m4.url}${SharedModelSetupSync.SHARED_MODEL_SETUP_PATH}`, {
                method: "POST",
                headers: {
                  "content-type": "application/json",
                  ...(authorization ? { authorization } : {}),
                },
                body: JSON.stringify(body),
              }),
            ),
          );
        expect((yield* post(undefined, { setup: {} })).status).toBe(401);
        expect((yield* post("Bearer read-only", { setup: {} })).status).toBe(403);
        expect((yield* post("Bearer fleet-management", { setup: { enabled: "yes" } })).status).toBe(
          400,
        );
      }),
    ),
  );

  it.live("an offline peer earlier in the list does not block delivery to online peers", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const m5 = yield* makeServer("https://m5.fixture.ts.net", MINI);
        const m4 = yield* makeServer("https://m4.fixture.ts.net", M4);
        const { fetcher: base } = network([m5, m4]);
        yield* m5.write(lanes([fable, astra]));
        yield* enable(m5, "2026-12-08T15:00:00.000Z");

        const events: Array<string> = [];
        let releaseOffline!: () => void;
        const offlinePending = new Promise<void>((resolve) => {
          releaseOffline = resolve;
        });
        const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
          const href = String(input);
          if (href.startsWith("https://offline.fixture.ts.net")) {
            events.push("offline-start");
            await offlinePending;
            events.push("offline-fail");
            throw new TypeError("fetch failed");
          }
          const response = await base(input, init);
          if (new URL(href).pathname === SharedModelSetupSync.SHARED_MODEL_SETUP_PATH) {
            events.push("m4-done");
            releaseOffline();
          }
          return response;
        }) as typeof globalThis.fetch;

        const reached = yield* SharedModelSetupSync.syncSharedModelSetup({
          fetcher,
          peers: [
            {
              id: "offline-first",
              url: "https://offline.fixture.ts.net",
              environmentId: EnvironmentId.make("env-offline"),
              managementToken: "fleet-management",
            },
            peerOf(m4, "m4"),
          ],
          store: m5.store,
        });

        expect(reached).toEqual(["m4"]);
        expect((yield* m4.read()).modelLanes.complex).toEqual([fable, astra]);
        expect(events.indexOf("m4-done")).toBeLessThan(events.indexOf("offline-fail"));
      }),
    ),
  );

  it.live(
    "propagates a newer edit learned from one peer to other online peers in the same round",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const m5 = yield* makeServer("https://m5.fixture.ts.net", MINI);
          const m4 = yield* makeServer("https://m4.fixture.ts.net", M4);
          const m1 = yield* makeServer("https://m1.fixture.ts.net", M1);
          const { fetcher } = network([m5, m4, m1]);
          yield* m5.write(lanes([fable]));
          yield* enable(m5, "2026-12-08T15:00:00.000Z");
          yield* sync(m5, m4, fetcher);
          yield* sync(m5, m1, fetcher);

          // m4 edits its Tracks section and stamps it locally before M5 syncs with [m1, m4].
          yield* m4.write(lanes([astra, neon]));
          yield* m4.store.outgoing;

          const reached = yield* SharedModelSetupSync.syncSharedModelSetup({
            fetcher,
            peers: [peerOf(m1, "m1"), peerOf(m4, "m4")],
            store: m5.store,
          });

          expect(reached).toEqual(["m1", "m4"]);
          expect((yield* m5.read()).modelLanes.complex).toEqual([astra, neon]);
          expect((yield* m1.read()).modelLanes.complex).toEqual([astra, neon]);
        }),
      ),
  );

  it.live(
    "fails over to a peer's fallback address when the preferred address resets mid-POST",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const keyDir = yield* Effect.acquireRelease(
            Effect.promise(() => NodeFSP.mkdtemp(join(NodeOS.tmpdir(), "shared-setup-failover-"))),
            (dir) => Effect.promise(() => NodeFSP.rm(dir, { recursive: true, force: true })),
          );
          const key = yield* Effect.promise(() => loadOrCreateFleetProofKey(keyDir));
          const bound = `${Buffer.from(JSON.stringify({ sid: "s1", jkt: key.thumbprint })).toString("base64url")}.sig`;
          const connectUrl = "https://prod-0123456789abcdef.spec-weave.com";
          const tailnetUrl = "https://m4.fixture.ts.net";
          const m5 = yield* makeServer("https://m5.fixture.ts.net", MINI);
          const m4 = yield* makeServer(tailnetUrl, M4, [`DPoP ${bound}`]);
          yield* m5.write(lanes([fable, astra]));
          yield* enable(m5, "2026-12-08T15:00:00.000Z");

          const calls: Array<string> = [];
          const link: FleetLink = {
            proofKey: async () => key,
            book: makeFleetAddressBook(),
            fetch: (async (input: string | URL | Request, init?: RequestInit) => {
              const href = String(input);
              const parsed = new URL(href);
              calls.push(`${init?.method ?? "GET"} ${parsed.origin}${parsed.pathname}`);
              if (parsed.pathname === "/.well-known/studio/environment")
                return Response.json({
                  environmentId: M4,
                  label: M4,
                  platform: { os: "darwin", arch: "arm64" },
                  serverVersion: "0.1.0-test",
                  orchestrationProtocolVersion: 2,
                  capabilities: { repositoryIdentity: true },
                });
              if (parsed.origin === connectUrl) throw new TypeError("connection reset");
              return m4.handler(new Request(`${tailnetUrl}${parsed.pathname}`, init));
            }) as typeof globalThis.fetch,
          };

          const reached = yield* SharedModelSetupSync.syncSharedModelSetup({
            fetcher: link,
            peers: [
              {
                id: "m4",
                url: tailnetUrl,
                connectUrl,
                environmentId: EnvironmentId.make(M4),
                managementToken: bound,
              },
            ],
            store: m5.store,
          });

          expect(reached).toEqual(["m4"]);
          expect((yield* m4.read()).modelLanes.complex).toEqual([fable, astra]);
          expect(calls).toContain(
            `POST ${connectUrl}${SharedModelSetupSync.SHARED_MODEL_SETUP_PATH}`,
          );
          expect(calls).toContain(
            `POST ${tailnetUrl}${SharedModelSetupSync.SHARED_MODEL_SETUP_PATH}`,
          );
        }),
      ),
  );

  it.live(
    "sends selective setup only to target members and never touches excluded peers (1808)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const m5 = yield* makeServer("https://m5.fixture.ts.net", MINI);
          const m4 = yield* makeServer("https://m4.fixture.ts.net", M4);
          const m3 = yield* makeServer("https://m3.fixture.ts.net", M3);
          const { fetcher: base } = network([m5, m4, m3]);
          const touchedHosts: Array<string> = [];
          const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
            touchedHosts.push(new URL(String(input)).host);
            return base(input, init);
          }) as typeof globalThis.fetch;

          yield* m5.write(lanes([fable, astra]));
          yield* m4.write(lanes([neon]));
          yield* m3.write(lanes([sonnet]));
          yield* enable(m5, "2026-12-08T15:00:00.000Z", [M4]);

          const reached = yield* SharedModelSetupSync.syncSharedModelSetup({
            fetcher,
            peers: [peerOf(m4, "m4"), peerOf(m3, "m3")],
            store: m5.store,
          });

          expect(reached).toEqual(["m4"]);
          expect((yield* m4.read()).modelLanes.complex).toEqual([fable, astra]);
          expect((yield* m4.read()).sharedModelSetup.enabled).toBe(true);
          expect((yield* m3.read()).modelLanes.complex).toEqual([sonnet]);
          expect((yield* m3.read()).sharedModelSetup.enabled).toBe(false);
          expect(touchedHosts).not.toContain("m3.fixture.ts.net");
        }),
      ),
  );

  it.live(
    "disables an offline-removed peer on reconnect without letting its local edit overwrite the group, and rejoins cleanly (1808)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const m5 = yield* makeServer("https://m5.fixture.ts.net", MINI);
          const m4 = yield* makeServer("https://m4.fixture.ts.net", M4);
          const m3 = yield* makeServer("https://m3.fixture.ts.net", M3);
          const { fetcher } = network([m5, m4, m3]);
          yield* m5.write(lanes([fable]));
          yield* enable(m5, "2026-12-08T15:00:00.000Z", [M4, M3]);
          yield* SharedModelSetupSync.syncSharedModelSetup({
            fetcher,
            peers: [peerOf(m4, "m4"), peerOf(m3, "m3")],
            store: m5.store,
          });
          expect((yield* m3.read()).modelLanes.complex).toEqual([fable]);

          // M5 removes m3 while m3 is offline.
          const currentM5 = yield* m5.read();
          const narrowed = makeSharedTarget(
            [MINI, M4],
            { environmentId: MINI, label: "M5" },
            { toISOString: () => "2026-12-08T15:05:00.000Z" },
            currentM5.sharedModelSetup.target?.stamp,
          );
          yield* m5.write(updateSharedTarget(narrowed));
          yield* sync(m5, m4, fetcher);

          // m3 edits locally to [sonnet] while still holding the old target and reconnects to M5.
          yield* m3.write(lanes([sonnet]));
          yield* sync(m3, m5, fetcher);

          // M5 kept [fable] and replied with enabled: false + newer target -> m3 disabled cleanly and kept [sonnet].
          expect((yield* m5.read()).modelLanes.complex).toEqual([fable]);
          expect((yield* m3.read()).sharedModelSetup.enabled).toBe(false);
          expect((yield* m3.read()).sharedModelSetup.sections).toEqual({});
          expect((yield* m3.read()).modelLanes.complex).toEqual([sonnet]);

          // Later, M5 re-adds m3: m3 takes [fable] and does NOT publish [sonnet] over M5/m4.
          const readded = makeSharedTarget(
            [MINI, M4, M3],
            { environmentId: MINI, label: "M5" },
            { toISOString: () => "2026-12-08T15:10:00.000Z" },
            narrowed.stamp,
          );
          yield* m5.write(updateSharedTarget(readded));
          yield* sync(m5, m3, fetcher);
          expect((yield* m3.read()).sharedModelSetup.enabled).toBe(true);
          expect((yield* m3.read()).modelLanes.complex).toEqual([fable]);
          yield* sync(m3, m5, fetcher);
          expect((yield* m5.read()).modelLanes.complex).toEqual([fable]);
        }),
      ),
  );

  it.live(
    "fans out to a newly added member in pass 2 of the same round while still skipping excluded peers (1808)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const m5 = yield* makeServer("https://m5.fixture.ts.net", MINI);
          const m4 = yield* makeServer("https://m4.fixture.ts.net", M4);
          const m1 = yield* makeServer("https://m1.fixture.ts.net", M1);
          const m3 = yield* makeServer("https://m3.fixture.ts.net", M3);
          const { fetcher } = network([m5, m4, m1, m3]);

          yield* m5.write(lanes([fable]));
          yield* m1.write(lanes([neon]));
          yield* m3.write(lanes([sonnet]));
          yield* enable(m5, "2026-12-08T15:00:00.000Z", [M4]);
          yield* sync(m5, m4, fetcher);

          // m4 adds m1 to the shared group and updates Tracks to [astra].
          const m4Before = yield* m4.read();
          const expanded = makeSharedTarget(
            [MINI, M4, M1],
            { environmentId: M4, label: "m4" },
            { toISOString: () => "2026-12-08T15:05:00.000Z" },
            m4Before.sharedModelSetup.target?.stamp,
          );
          yield* m4.write({ ...lanes([astra]), ...updateSharedTarget(expanded) });
          yield* m4.store.outgoing;

          // M5 runs one round: pass 1 learns expanded target + [astra] from m4, pass 2 delivers to m1, never touches m3.
          const reached = yield* SharedModelSetupSync.syncSharedModelSetup({
            fetcher,
            peers: [peerOf(m4, "m4"), peerOf(m1, "m1"), peerOf(m3, "m3")],
            store: m5.store,
          });

          expect([...reached].sort()).toEqual(["m1", "m4"]);
          expect((yield* m5.read()).modelLanes.complex).toEqual([astra]);
          expect((yield* m1.read()).modelLanes.complex).toEqual([astra]);
          expect((yield* m1.read()).sharedModelSetup.enabled).toBe(true);
          expect((yield* m3.read()).modelLanes.complex).toEqual([sonnet]);
          expect((yield* m3.read()).sharedModelSetup.enabled).toBe(false);
        }),
      ),
  );

  it.live(
    "sends targetNoticeOf to newly excluded or disabled peers via notifyExcluded without contacting never-member peers (1808)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const m5 = yield* makeServer("https://m5.fixture.ts.net", MINI);
          const m4 = yield* makeServer("https://m4.fixture.ts.net", M4);
          const m3 = yield* makeServer("https://m3.fixture.ts.net", M3);
          const { fetcher: base } = network([m5, m4, m3]);
          const hosts: Array<string> = [];
          const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
            const parsed = new URL(String(input));
            if (parsed.pathname === SharedModelSetupSync.SHARED_MODEL_SETUP_PATH) {
              hosts.push(parsed.host);
            }
            return base(input, init);
          }) as typeof globalThis.fetch;

          yield* m5.write(lanes([fable]));
          yield* m3.write(lanes([sonnet]));
          yield* enable(m5, "2026-12-08T15:00:00.000Z", [M4]);
          yield* sync(m5, m4, fetcher);
          hosts.length = 0;

          // M5 turns sharing off (<2 machines); m4 is notified via notifyExcluded even though local.enabled is false, while m3 is untouched.
          const currentM5 = yield* m5.read();
          const offTarget = makeSharedTarget(
            [MINI],
            { environmentId: MINI, label: "M5" },
            { toISOString: () => "2026-12-08T15:05:00.000Z" },
            currentM5.sharedModelSetup.target?.stamp,
          );
          yield* m5.write(updateSharedTarget(offTarget));

          const delivered: Array<string> = [];
          const reached = yield* SharedModelSetupSync.syncSharedModelSetup({
            fetcher,
            peers: [peerOf(m4, "m4"), peerOf(m3, "m3")],
            store: m5.store,
            notifyExcluded: new Set([M4]),
            onTargetNoticeDelivered: (envId) => delivered.push(envId),
          });

          expect(reached).toEqual(["m4"]);
          expect(delivered).toEqual([M4]);
          expect((yield* m4.read()).sharedModelSetup.enabled).toBe(false);
          expect((yield* m4.read()).sharedModelSetup.sections).toEqual({});
          expect((yield* m4.read()).modelLanes.complex).toEqual([fable]);
          expect(hosts).toEqual(["m4.fixture.ts.net"]);
        }),
      ),
  );

  it.live(
    "skips redundant pass-2 POST to a peer whose pass-1 reply already matches merged state despite different fromEnvironmentId (1808)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const m5 = yield* makeServer("https://m5.fixture.ts.net", MINI);
          const m4 = yield* makeServer("https://m4.fixture.ts.net", M4);
          const m1 = yield* makeServer("https://m1.fixture.ts.net", M1);
          const { fetcher: base } = network([m5, m4, m1]);
          const postCounts = new Map<string, number>();
          const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
            const parsed = new URL(String(input));
            if (parsed.pathname === SharedModelSetupSync.SHARED_MODEL_SETUP_PATH) {
              postCounts.set(parsed.host, (postCounts.get(parsed.host) ?? 0) + 1);
            }
            return base(input, init);
          }) as typeof globalThis.fetch;

          yield* m5.write(lanes([fable]));
          yield* enable(m5, "2026-12-08T15:00:00.000Z", [M4, M1]);
          yield* sync(m5, m4, fetcher);
          yield* sync(m5, m1, fetcher);
          postCounts.clear();

          // m4 makes a newer edit; M5 runs one round with [m1, m4].
          yield* m4.write(lanes([astra, neon]));
          yield* m4.store.outgoing;

          yield* SharedModelSetupSync.syncSharedModelSetup({
            fetcher,
            peers: [peerOf(m1, "m1"), peerOf(m4, "m4")],
            store: m5.store,
          });

          // m1 needed pass 2 to receive m4's edit (2 POSTs), but m4 already had it (only 1 POST).
          expect(postCounts.get("m1.fixture.ts.net")).toBe(2);
          expect(postCounts.get("m4.fixture.ts.net")).toBe(1);
        }),
      ),
  );

  it.live(
    "tags legacy peer replies with peer.environmentId so an excluded legacy peer with a behind clock cannot overwrite the group (1808)",
    () =>
      Effect.scoped(
        Effect.gen(function* () {
          const m5 = yield* makeServer("https://m5.fixture.ts.net", MINI);
          yield* m5.write(lanes([fable]));
          yield* enable(m5, "2026-12-08T15:00:00.000Z", [M4, M3]);
          const before = yield* m5.read();
          const narrowed = makeSharedTarget(
            [MINI, M4],
            { environmentId: MINI, label: "M5" },
            { toISOString: () => "2026-12-08T15:05:00.000Z" },
            before.sharedModelSetup.target?.stamp,
          );
          yield* m5.write(updateSharedTarget(narrowed));

          // Legacy m3 omits `target` and `fromEnvironmentId` and replies with a behind-clock edit (15:00:00.001Z <= 15:05:00Z).
          const legacyReply = {
            enabled: true,
            enabledAt: "2026-12-08T15:00:00.000Z",
            sections: {
              tracks: {
                values: { modelLanes: { complex: [sonnet], routine: [] } },
                stamp: {
                  updatedAt: "2026-12-08T15:00:00.001Z",
                  environmentId: M3,
                  label: "m3",
                },
              },
            },
          };
          const fetcher = (async (input: string | URL | Request) => {
            const parsed = new URL(String(input));
            if (parsed.pathname === "/.well-known/studio/environment") {
              return Response.json({
                environmentId: M3,
                label: "m3",
                platform: { os: "darwin", arch: "arm64" },
                serverVersion: "0.1.0-test",
                orchestrationProtocolVersion: 2,
                capabilities: { repositoryIdentity: true },
              });
            }
            return Response.json({ setup: legacyReply });
          }) as typeof globalThis.fetch;

          yield* SharedModelSetupSync.syncSharedModelSetup({
            fetcher,
            peers: [
              {
                id: "m3",
                url: "https://m3.fixture.ts.net",
                environmentId: EnvironmentId.make(M3),
                managementToken: "fleet-management",
              },
            ],
            store: m5.store,
            notifyExcluded: new Set([M3]),
          });

          // Because syncSharedModelSetup attaches peer.environmentId (M3), M5 rejects excluded m3's behind-clock edit.
          expect((yield* m5.read()).modelLanes.complex).toEqual([fable]);
        }),
      ),
  );
});
