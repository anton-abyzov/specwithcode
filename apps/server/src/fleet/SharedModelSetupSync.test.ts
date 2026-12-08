import { describe, expect, it } from "vite-plus/test";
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

import * as Auth from "../auth/EnvironmentAuth.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SharedModelSetupSync from "./SharedModelSetupSync.ts";
import { enableSharing, machineSetupValues } from "@specweave-studio/shared/sharedModelSetup";

const TOKENS: Record<string, ReadonlyArray<AuthEnvironmentScope>> = {
  "Bearer fleet-management": AuthStandardClientScopes,
  "Bearer read-only": [AuthOrchestrationReadScope],
};

const M4 = "env-m4";
const MINI = "env-mini";

const loadSettings = () =>
  Effect.runPromise(
    Effect.gen(function* () {
      return yield* ServerSettings.ServerSettingsService;
    }).pipe(Effect.provide(ServerSettings.layerTest())),
  );

/** One SpecWithCode server: its settings and its real shared-setup route behind a web handler. */
async function server(url: string, environmentId: string) {
  const settings = await loadSettings();
  // Route handlers resolve services per request, so they must stay in the built context.
  const routes = SharedModelSetupSync.routeLayer.pipe(
    Layer.provideMerge(Layer.succeed(ServerSettings.ServerSettingsService, settings)),
    Layer.provideMerge(
      Layer.mock(Auth.EnvironmentAuth)({
        authenticateHttpRequest: (request) => {
          const scopes = TOKENS[request.headers.authorization ?? ""];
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
  const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
  const store = SharedModelSetupSync.settingsStore(
    settings,
    Effect.succeed({ environmentId, label: environmentId }),
  );
  const read = () => Effect.runPromise(settings.getSettings);
  const write = (patch: Parameters<typeof settings.updateSettings>[0]) =>
    Effect.runPromise(settings.updateSettings(patch));
  return { url, environmentId, handler, dispose, store, read, write };
}

type Server = Awaited<ReturnType<typeof server>>;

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
  Effect.runPromise(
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
    }),
  );

const sel = (instanceId: string, model: string) => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});
const fable = sel("claudeAgent", "claude-fable-5-2");
const astra = sel("codex", "gpt-6-astra");
const neon = sel("copilot", "gemini-4-neon");
const lanes = (complex: ReturnType<typeof sel>[]) => ({ modelLanes: { complex, routine: [] } });

/** Turns sharing on at `server` with its own setup, as the one-time choice does. */
async function enable(server: Server, at: string) {
  const current = await server.read();
  await server.write(
    enableSharing(
      machineSetupValues(current),
      { environmentId: server.environmentId, label: "M5" },
      { toISOString: () => at },
    ),
  );
}

describe("shared model setup sync", () => {
  it("a machine that turned sharing on brings a paired machine to its setup, both ways", async () => {
    const m5 = await server("https://m5.fixture.ts.net", MINI);
    const m4 = await server("https://m4.fixture.ts.net", M4);
    try {
      const { fetcher } = network([m5, m4]);
      await m5.write(lanes([fable, astra]));
      await m4.write(lanes([neon]));
      await enable(m5, "2026-12-08T15:00:00.000Z");

      // Nothing to send from a machine where sharing is still off.
      expect(await sync(m4, m5, fetcher)).toEqual([]);
      expect(await sync(m5, m4, fetcher)).toEqual(["peer"]);
      expect((await m4.read()).modelLanes.complex).toEqual([fable, astra]);
      expect((await m4.read()).sharedModelSetup.enabled).toBe(true);

      // An edit on m4 spreads back to M5 on m4's next exchange.
      await m4.write(lanes([astra, fable]));
      expect(await sync(m4, m5, fetcher)).toEqual(["peer"]);
      expect((await m5.read()).modelLanes.complex).toEqual([astra, fable]);
      expect((await m5.read()).sharedModelSetup.sections.tracks?.stamp.environmentId).toBe(M4);
    } finally {
      await Promise.all([m5.dispose(), m4.dispose()]);
    }
  });

  it("an offline machine catches up when it is reachable again", async () => {
    const m5 = await server("https://m5.fixture.ts.net", MINI);
    const m4 = await server("https://m4.fixture.ts.net", M4);
    try {
      const { fetcher, offline } = network([m5, m4]);
      await m5.write(lanes([fable]));
      await enable(m5, "2026-12-08T15:00:00.000Z");
      offline.add(m4.url);
      expect(await sync(m5, m4, fetcher)).toEqual([]);
      expect((await m4.read()).sharedModelSetup.enabled).toBe(false);
      offline.delete(m4.url);
      expect(await sync(m5, m4, fetcher)).toEqual(["peer"]);
      expect((await m4.read()).modelLanes.complex).toEqual([fable]);
    } finally {
      await Promise.all([m5.dispose(), m4.dispose()]);
    }
  });

  it("an edit made with no peer in reach is stamped then, not when a peer is back", async () => {
    const m5 = await server("https://m5.fixture.ts.net", MINI);
    try {
      await m5.write(lanes([fable]));
      await enable(m5, "2026-12-08T15:00:00.000Z");
      await m5.write(lanes([astra]));
      await Effect.runPromise(
        SharedModelSetupSync.syncSharedModelSetup({ fetcher: fetch, peers: [], store: m5.store }),
      );
      const tracks = (await m5.read()).sharedModelSetup.sections.tracks;
      expect(tracks?.values.modelLanes?.complex).toEqual([astra]);
      expect(tracks?.basedOn?.updatedAt).toBe("2026-12-08T15:00:00.000Z");
    } finally {
      await m5.dispose();
    }
  });

  it("a token without settings write is refused and the machine stays behind", async () => {
    const m5 = await server("https://m5.fixture.ts.net", MINI);
    const m4 = await server("https://m4.fixture.ts.net", M4);
    try {
      const { fetcher } = network([m5, m4]);
      await m5.write(lanes([fable]));
      await enable(m5, "2026-12-08T15:00:00.000Z");
      expect(await sync(m5, m4, fetcher, "read-only")).toEqual([]);
      expect((await m4.read()).modelLanes.complex).toEqual([]);
      const post = (authorization: string | undefined, body: unknown) =>
        m4.handler(
          new Request(`${m4.url}${SharedModelSetupSync.SHARED_MODEL_SETUP_PATH}`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(authorization ? { authorization } : {}),
            },
            body: JSON.stringify(body),
          }),
        );
      expect((await post(undefined, { setup: {} })).status).toBe(401);
      expect((await post("Bearer read-only", { setup: {} })).status).toBe(403);
      expect((await post("Bearer fleet-management", { setup: { enabled: "yes" } })).status).toBe(
        400,
      );
    } finally {
      await Promise.all([m5.dispose(), m4.dispose()]);
    }
  });
});
