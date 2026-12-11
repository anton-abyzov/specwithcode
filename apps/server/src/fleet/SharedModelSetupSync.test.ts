import { describe, expect, it } from "@effect/vitest";
import {
  AuthOrchestrationReadScope,
  AuthSessionId,
  AuthStandardClientScopes,
  type AuthEnvironmentScope,
  EnvironmentId,
  ProviderInstanceId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- temporary proof-key dir for the failover test.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import * as Auth from "../auth/EnvironmentAuth.ts";
import { join } from "../nodePath.ts";
import * as ServerSettings from "../serverSettings.ts";
import { loadOrCreateFleetProofKey } from "./fleetProofKey.ts";
import { makeFleetAddressBook, type FleetLink } from "./fleetTransport.ts";
import * as SharedModelSetupSync from "./SharedModelSetupSync.ts";
import { enableSharing, machineSetupValues } from "@specweave-studio/shared/sharedModelSetup";

const TOKENS: Record<string, ReadonlyArray<AuthEnvironmentScope>> = {
  "Bearer fleet-management": AuthStandardClientScopes,
  "Bearer read-only": [AuthOrchestrationReadScope],
};

const M4 = "env-m4";
const MINI = "env-mini";
const M1 = "env-m1";

/** One Persi server: its settings and its real shared-setup route behind a web handler. */
const makeServer = (url: string, environmentId: string, extraAuth?: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService.pipe(
      Effect.provide(ServerSettings.layerTest()),
    );
    const allowed = new Set(extraAuth ?? []);
    // Route handlers resolve services per request, so they must stay in the built context.
    const routes = SharedModelSetupSync.routeLayer.pipe(
      Layer.provideMerge(Layer.succeed(ServerSettings.ServerSettingsService, settings)),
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

const sync = (
  from: Server,
  to: Server,
  fetcher: typeof globalThis.fetch,
  token = "fleet-management",
) =>
  SharedModelSetupSync.syncSharedModelSetup({
    fetcher,
    peers: [
      {
        id: "peer",
        url: to.url,
        environmentId: EnvironmentId.make(to.environmentId),
        managementToken: token,
      },
    ],
    store: from.store,
  });

const sel = (instanceId: string, model: string) => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});
const fable = sel("claudeAgent", "claude-fable-5-2");
const astra = sel("codex", "gpt-6-astra");
const neon = sel("copilot", "gemini-4-neon");
const lanes = (complex: ReturnType<typeof sel>[]) => ({ modelLanes: { complex, routine: [] } });

/** Turns sharing on at `server` with its own setup, as the one-time choice does. */
const enable = (target: Server, at: string) =>
  Effect.gen(function* () {
    const current = yield* target.read();
    yield* target.write(
      enableSharing(
        machineSetupValues(current),
        { environmentId: target.environmentId, label: "M5" },
        { toISOString: () => at },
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
            {
              id: "m4",
              url: m4.url,
              environmentId: EnvironmentId.make(M4),
              managementToken: "fleet-management",
            },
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
            peers: [
              {
                id: "m1",
                url: m1.url,
                environmentId: EnvironmentId.make(M1),
                managementToken: "fleet-management",
              },
              {
                id: "m4",
                url: m4.url,
                environmentId: EnvironmentId.make(M4),
                managementToken: "fleet-management",
              },
            ],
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
});
