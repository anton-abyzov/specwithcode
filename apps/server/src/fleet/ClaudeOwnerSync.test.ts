// @effect-diagnostics nodeBuiltinImport:off -- Each fixture server gets its own temporary state folder.
import * as NodeFS from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  AuthOrchestrationReadScope,
  AuthSessionId,
  AuthStandardClientScopes,
  type AuthEnvironmentScope,
  EnvironmentId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import { afterEach, describe, expect, it } from "vite-plus/test";

import * as Auth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import {
  CLAUDE_SESSION_OWNERS_FILE,
  emptySessionOwnerState,
  encodeSessionOwnersFile,
  ownerHash,
} from "../usage/claudeSessionOwners.ts";
import { CLAUDE_SHARED_OWNERS_FILE, decodeSharedOwnersFile } from "../usage/claudeSharedOwners.ts";
import * as ClaudeOwnerSync from "./ClaudeOwnerSync.ts";

const TOKENS: Record<string, ReadonlyArray<AuthEnvironmentScope>> = {
  "Bearer fleet-management": AuthStandardClientScopes,
  "Bearer read-only": [AuthOrchestrationReadScope],
};

const WORK = ownerHash("aaaa0001-0000-4000-8000-000000000000");
const ADMIN = ownerHash("bbbb0002-0000-4000-8000-000000000000");
const SALES = ownerHash("cccc0003-0000-4000-8000-000000000000");

const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((dir) => NodeFS.rm(dir, { recursive: true, force: true })));
});

/** One server: a private state folder, its own owner file, and the real route. */
async function server(
  url: string,
  environmentId: string,
  owners: ReadonlyArray<readonly [string, string, "signedIn" | "sessions"]>,
) {
  const stateDir = await NodeFS.mkdtemp(NodePath.join(NodeOS.tmpdir(), "claude-owner-sync-"));
  homes.push(stateDir);
  const state = emptySessionOwnerState();
  for (const [owner, accountKey, source] of owners) state.owners.set(owner, { accountKey, source });
  await NodeFS.writeFile(
    NodePath.join(stateDir, CLAUDE_SESSION_OWNERS_FILE),
    encodeSessionOwnersFile(state),
  );
  const store = ClaudeOwnerSync.storeLayer.pipe(
    Layer.provide(
      Layer.succeed(ServerConfig.ServerConfig, {
        stateDir,
      } as ServerConfig.ServerConfig["Service"]),
    ),
    Layer.provide(NodeServices.layer),
  );
  const routes = ClaudeOwnerSync.routeLayer.pipe(
    Layer.provideMerge(store),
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
  const storeService = await Effect.runPromise(
    Effect.gen(function* () {
      return yield* ClaudeOwnerSync.ClaudeOwnerStore;
    }).pipe(Effect.provide(store)),
  );
  const shared = async () =>
    decodeSharedOwnersFile(
      await NodeFS.readFile(NodePath.join(stateDir, CLAUDE_SHARED_OWNERS_FILE), "utf8").catch(
        () => "",
      ),
    );
  const named = async () =>
    Object.fromEntries([...(await shared())].map(([owner, entry]) => [owner, entry.accountKey]));
  return { url, environmentId, handler, dispose, store: storeService, named };
}

type Server = Awaited<ReturnType<typeof server>>;

function network(servers: ReadonlyArray<Server>) {
  const offline = new Set<string>();
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const href = String(input);
    const target = servers.find((candidate) => href.startsWith(candidate.url));
    if (!target || offline.has(target.url)) throw new TypeError("fetch failed");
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

const sync = (from: Server, to: Server, fetcher: typeof globalThis.fetch) =>
  Effect.runPromise(
    ClaudeOwnerSync.syncClaudeOwners({
      fetcher,
      peers: [
        {
          id: "peer",
          url: to.url,
          environmentId: EnvironmentId.make(to.environmentId),
          managementToken: "fleet-management",
        },
      ],
      store: from.store,
    }),
  );

describe("Claude owner sync", () => {
  it("names on one machine the account only another saw signed in, and back, in one exchange", async () => {
    const one = await server("https://one.fixture.ts.net", "env-one", [
      [WORK, "claudeAgent:dana@work.example.com", "signedIn"],
      // A vote is this machine's guess; it never travels.
      [SALES, "claudeAgent:guess@example.com", "sessions"],
    ]);
    const two = await server("https://two.fixture.ts.net", "env-two", [
      [ADMIN, "claudeAgent:admin@example.com", "signedIn"],
    ]);
    try {
      const { fetcher } = network([one, two]);
      expect(await sync(one, two, fetcher)).toEqual(["peer"]);
      // Each side keeps what the other saw signed in; the vote stayed home.
      expect(await two.named()).toEqual({ [WORK]: "claudeAgent:dana@work.example.com" });
      expect((await one.named())[ADMIN]).toBe("claudeAgent:admin@example.com");
      expect((await one.named())[SALES]).toBeUndefined();
    } finally {
      await Promise.all([one.dispose(), two.dispose()]);
    }
  });

  it("relays what a third machine shared, and catches up after being offline", async () => {
    const one = await server("https://one.fixture.ts.net", "env-one", [
      [WORK, "claudeAgent:dana@work.example.com", "signedIn"],
    ]);
    const two = await server("https://two.fixture.ts.net", "env-two", []);
    const mini = await server("https://mini.fixture.ts.net", "env-mini", []);
    try {
      const { fetcher, offline } = network([one, two, mini]);
      offline.add(mini.url);
      await sync(one, two, fetcher);
      expect(await sync(two, mini, fetcher)).toEqual([]);
      offline.delete(mini.url);
      expect(await sync(two, mini, fetcher)).toEqual(["peer"]);
      expect(await mini.named()).toEqual({ [WORK]: "claudeAgent:dana@work.example.com" });
    } finally {
      await Promise.all([one.dispose(), two.dispose(), mini.dispose()]);
    }
  });

  it("refuses callers without settings write and anything that is not an owner map", async () => {
    const two = await server("https://two.fixture.ts.net", "env-two", []);
    try {
      const post = (authorization: string | undefined, body: unknown) =>
        two.handler(
          new Request(`${two.url}${ClaudeOwnerSync.CLAUDE_OWNERS_PATH}`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              ...(authorization ? { authorization } : {}),
            },
            body: JSON.stringify(body),
          }),
        );
      const owners = { [WORK]: ["claudeAgent:dana@work.example.com", 1] };
      expect((await post(undefined, { owners })).status).toBe(401);
      expect((await post("Bearer read-only", { owners })).status).toBe(403);
      expect((await post("Bearer fleet-management", { owners: [1] })).status).toBe(400);
      expect(await two.named()).toEqual({});
      const accepted = await post("Bearer fleet-management", { owners });
      expect(accepted.status).toBe(200);
      expect(await two.named()).toEqual({ [WORK]: "claudeAgent:dana@work.example.com" });
    } finally {
      await two.dispose();
    }
  });
});
