import { describe, expect, it } from "vite-plus/test";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
} from "@specweave-studio/contracts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Semaphore from "effect/Semaphore";
import * as HttpRouter from "effect/http/HttpRouter";

import * as Auth from "../../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../../config.ts";
import { newReceivingKey } from "../../fleet/fileTransfer/seal.ts";
import { DEFAULT_VOICE_LIVE_PREFERENCES, type VoiceLivePreferences } from "./liveBudget.ts";
import { VoiceKeyStore } from "./VoiceKeyStore.ts";
import {
  answerFor,
  routeLayer,
  lookForLocalEdits,
  syncVoiceLive,
  VOICE_LIVE_SYNC_PATH,
  type VoiceSyncTarget,
} from "./VoiceLiveSync.ts";
import type { VoiceSpendFile } from "./VoiceSpend.ts";
import { UNSTAMPED_AT } from "./voiceLiveSyncCore.ts";

const KEY_A = "sk-proj-AAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const KEY_B = "sk-proj-BBBBBBBBBBBBBBBBBBBBBBBBBBBB";

/** One machine: an in-memory stamp file, key store and preferences. */
function machine(environmentId: string, key: string | null = null) {
  let stampText: string | null = null;
  let savedKey = key;
  let preferences: VoiceLivePreferences = DEFAULT_VOICE_LIVE_PREFERENCES;
  const stampFile: VoiceSpendFile = {
    read: Effect.sync(() =>
      stampText === null
        ? { type: "missing" as const }
        : { type: "text" as const, text: stampText },
    ),
    write: (text) =>
      Effect.sync(() => {
        stampText = text;
        return true;
      }),
  };
  const target: VoiceSyncTarget = {
    stampFile,
    keys: {
      get: Effect.sync(() => (savedKey === null ? null : Redacted.make(savedKey))),
      set: (value) => Effect.sync(() => void (savedKey = value)),
      clear: Effect.sync(() => void (savedKey = null)),
    },
    preferences: Effect.sync(() => preferences),
    self: Effect.succeed(environmentId),
    setKey: (value) => Effect.sync(() => void (savedKey = value)),
    clearKey: Effect.sync(() => void (savedKey = null)),
    setPreferences: (values) => Effect.sync(() => void (preferences = values)),
    lock: Semaphore.makeUnsafe(1),
  };
  return {
    environmentId,
    target,
    key: () => savedKey,
    preferences: () => preferences,
    stamps: () => (stampText === null ? null : JSON.parse(stampText)),
    /** A local edit, as Settings makes it, seen by the sync's next look. */
    edit: async (apply: () => void) => {
      await Effect.runPromise(lookForLocalEdits(target));
      apply();
      await Effect.runPromise(Effect.sleep("2 millis"));
      await Effect.runPromise(lookForLocalEdits(target));
    },
    setPrefs: (values: VoiceLivePreferences) => void (preferences = values),
    setRawKey: (value: string | null) => void (savedKey = value),
  };
}

type Machine = ReturnType<typeof machine>;

/** A fetcher that answers as `to` would, with no HTTP in between. */
const directFetcher = (to: Machine, seen: Array<unknown> = []) =>
  (async (input: string | URL | Request, init?: RequestInit) => {
    // Each machine answers as itself before any token is sent to it.
    if (new URL(String(input)).pathname === "/.well-known/studio/environment")
      return Response.json({
        environmentId: to.environmentId,
        label: to.environmentId,
        platform: { os: "darwin", arch: "arm64" },
        serverVersion: "0.1.0-test",
        orchestrationProtocolVersion: 2,
        capabilities: { repositoryIdentity: true },
      });
    const request = JSON.parse(String(init?.body));
    seen.push(request);
    const answer = await Effect.runPromise(answerFor(to.target, request));
    return Response.json(answer);
  }) as typeof globalThis.fetch;

const round = (from: Machine, to: Machine, seen?: Array<unknown>) =>
  Effect.runPromise(
    syncVoiceLive({
      fetcher: directFetcher(to, seen),
      peers: [
        {
          id: to.environmentId,
          url: `https://${to.environmentId}.fixture.ts.net`,
          environmentId: EnvironmentId.make(to.environmentId),
          managementToken: "fleet-management",
        },
      ],
      target: from.target,
    }),
  );

describe("live voice sync between paired machines (1719)", () => {
  it("a key saved on one machine reaches a peer, sealed, never in clear", async () => {
    const m5 = machine("env-m5");
    const m1 = machine("env-m1");
    await m5.edit(() => m5.setRawKey(KEY_A));
    const seen: Array<unknown> = [];
    // m1 asks m5: m5's key is newer, so it comes back sealed to m1's one-use key.
    await round(m1, m5, seen);
    expect(m1.key()).toBe(KEY_A);
    expect(m1.stamps().key).toEqual(m5.stamps().key);
    expect(JSON.stringify(seen)).not.toContain(KEY_A);
  });

  it("the answer carries only ciphertext that another receiving key cannot open", async () => {
    const m5 = machine("env-m5", KEY_A);
    const asker = newReceivingKey();
    const answer = await Effect.runPromise(
      answerFor(m5.target, {
        state: { key: null, preferences: null },
        receivingKey: asker.publicKey,
      }),
    );
    expect(answer.sealedKey).toBeDefined();
    expect(JSON.stringify(answer)).not.toContain(KEY_A);
    // m5's key was saved before stamps existed: it counts as made at the epoch.
    expect(answer.state.key).toEqual({ at: UNSTAMPED_AT, by: "env-m5", cleared: false });
  });

  it("the newest key wins either way, and an older one is never sent back", async () => {
    const m5 = machine("env-m5", KEY_A);
    const m1 = machine("env-m1");
    await m1.edit(() => m1.setRawKey(KEY_B));
    // m5 asks m1: m1's stamped key beats m5's unstamped one.
    await round(m5, m1);
    expect(m5.key()).toBe(KEY_B);
    // m1 asks m5: equal stamps now, nothing moves.
    const seen: Array<unknown> = [];
    await round(m1, m5, seen);
    expect(m1.key()).toBe(KEY_B);
  });

  it("a removal spreads, and a peer's older key does not come back", async () => {
    const m5 = machine("env-m5");
    const m1 = machine("env-m1");
    await m5.edit(() => m5.setRawKey(KEY_A));
    await round(m1, m5);
    expect(m1.key()).toBe(KEY_A);
    await m5.edit(() => m5.setRawKey(null));
    await round(m1, m5);
    expect(m1.key()).toBeNull();
    expect(m1.stamps().key.cleared).toBe(true);
    await round(m5, m1);
    expect(m5.key()).toBeNull();
  });

  it("preferences, with the locked-phone switch, reach a peer through its own bridge", async () => {
    const m5 = machine("env-m5");
    const m1 = machine("env-m1");
    const chosen = { monthlyCapUsd: 25, sessionLimitMinutes: 30, lockedPhoneVoice: true };
    await m5.edit(() => m5.setPrefs(chosen));
    await round(m1, m5);
    expect(m1.preferences()).toEqual(chosen);
    const off = { ...chosen, lockedPhoneVoice: false };
    await m1.edit(() => m1.setPrefs(off));
    await round(m5, m1);
    expect(m5.preferences()).toEqual(off);
  });

  it("untouched defaults are not shared and never override a peer's choice", async () => {
    const m5 = machine("env-m5");
    const m1 = machine("env-m1");
    const chosen = { monthlyCapUsd: 5, sessionLimitMinutes: 10, lockedPhoneVoice: true };
    m1.setPrefs(chosen); // changed before stamps existed
    await round(m1, m5);
    expect(m1.preferences()).toEqual(chosen);
    await round(m5, m1);
    expect(m5.preferences()).toEqual(chosen);
  });
});

describe("the voice live sync route", () => {
  const TOKENS: Record<string, { subject: string; scopes: typeof AuthStandardClientScopes }> = {
    "Bearer fleet": { subject: Auth.FLEET_INVITATION_SUBJECT, scopes: AuthStandardClientScopes },
    "Bearer window": { subject: "browser", scopes: AuthStandardClientScopes },
  };
  const handler = () => {
    const routes = routeLayer.pipe(
      Layer.provideMerge(
        Layer.succeed(VoiceKeyStore, {
          get: Effect.succeed(Redacted.make(KEY_A)),
          set: () => Effect.void,
          clear: Effect.void,
        }),
      ),
      Layer.provideMerge(
        ServerConfig.layerTest(process.cwd(), { prefix: "voice-live-sync-test-" }).pipe(
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
      Layer.provideMerge(
        Layer.mock(Auth.EnvironmentAuth)({
          authenticateHttpRequest: (request) => {
            const token = TOKENS[request.headers.authorization ?? ""];
            return token
              ? Effect.succeed({
                  sessionId: AuthSessionId.make("session"),
                  subject: token.subject,
                  method: "bearer-access-token" as const,
                  scopes: token.scopes,
                })
              : Effect.fail(new Auth.ServerAuthMissingCredentialError({}));
          },
        }),
      ),
    );
    return HttpRouter.toWebHandler(routes, { disableLogger: true });
  };
  const ask = (handle: (request: Request) => Promise<Response>, token: string) =>
    handle(
      new Request(`http://localhost${VOICE_LIVE_SYNC_PATH}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({
          state: { key: null, preferences: null },
          receivingKey: newReceivingKey().publicKey,
        }),
      }),
    );

  it("answers a paired machine with the key sealed, and refuses a window or phone token", async () => {
    const { handler: handle, dispose } = handler();
    try {
      const fleet = await ask(handle, "fleet");
      expect(fleet.status).toBe(200);
      const body = await fleet.text();
      expect(body).toContain("sealedKey");
      expect(body).not.toContain(KEY_A);
      expect((await ask(handle, "window")).status).toBe(403);
      expect((await ask(handle, "nobody")).status).toBe(401);
    } finally {
      await dispose();
    }
  });
});
