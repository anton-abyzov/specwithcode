import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  AuthSessionId,
  AuthStandardClientScopes,
  EnvironmentId,
} from "@specweave-studio/contracts";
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
  lookForLocalEdits,
  routeLayer,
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
  let keyUnreadable = false;
  let refusesPreferences = false;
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
      lookup: Effect.sync(() =>
        keyUnreadable ? ("unknown" as const) : savedKey === null ? null : Redacted.make(savedKey),
      ),
      set: (value) => Effect.sync(() => void (savedKey = value)),
      clear: Effect.sync(() => void (savedKey = null)),
    },
    preferences: Effect.sync(() => preferences),
    self: Effect.succeed(environmentId),
    setKey: (value) => Effect.sync(() => void (savedKey = value)),
    clearKey: Effect.sync(() => void (savedKey = null)),
    setPreferences: (values) =>
      Effect.sync(() => {
        if (refusesPreferences) return false;
        preferences = values;
        return true;
      }),
    lock: Semaphore.makeUnsafe(1),
  };
  return {
    environmentId,
    target,
    key: () => savedKey,
    preferences: () => preferences,
    stamps: () => (stampText === null ? null : JSON.parse(stampText)),
    /** A local edit, as Settings makes it, seen by the sync's next look. */
    edit: (apply: () => void) =>
      Effect.gen(function* () {
        yield* lookForLocalEdits(target);
        apply();
        yield* Effect.sleep("2 millis");
        yield* lookForLocalEdits(target);
      }),
    setPrefs: (values: VoiceLivePreferences) => void (preferences = values),
    setRawKey: (value: string | null) => void (savedKey = value),
    lockKeychain: (locked: boolean) => void (keyUnreadable = locked),
    refusePreferences: (refuses: boolean) => void (refusesPreferences = refuses),
  };
}

type Machine = ReturnType<typeof machine>;

/** A round from `from` to `to`, answered as `to` would, with no HTTP in between. */
const round = (from: Machine, to: Machine, seen: Array<unknown> = []) =>
  syncVoiceLive({
    ask: (_peer, request) => {
      seen.push(request);
      return answerFor(to.target, request);
    },
    peers: [
      {
        id: to.environmentId,
        url: `https://${to.environmentId}.fixture.ts.net`,
        environmentId: EnvironmentId.make(to.environmentId),
        managementToken: "fleet-management",
      },
    ],
    target: from.target,
  });

describe("live voice sync between paired machines (1719)", () => {
  it.live("a key saved on one machine reaches a peer, sealed, never in clear", () =>
    Effect.gen(function* () {
      const m5 = machine("env-m5");
      const m1 = machine("env-m1");
      yield* m5.edit(() => m5.setRawKey(KEY_A));
      const seen: Array<unknown> = [];
      // m1 asks m5: m5's key is newer, so it comes back sealed to m1's one-use key.
      expect(yield* round(m1, m5, seen)).toEqual(["env-m5"]);
      expect(m1.key()).toBe(KEY_A);
      expect(m1.stamps().key).toEqual(m5.stamps().key);
      expect(JSON.stringify(seen)).not.toContain(KEY_A);
    }),
  );

  it.live("the answer carries only ciphertext, and an unstamped key counts from the epoch", () =>
    Effect.gen(function* () {
      const m5 = machine("env-m5", KEY_A);
      const asker = newReceivingKey();
      const answer = yield* answerFor(m5.target, {
        state: { key: null, preferences: null },
        receivingKey: asker.publicKey,
      });
      expect(answer.sealedKey).toBeDefined();
      expect(JSON.stringify(answer)).not.toContain(KEY_A);
      expect(answer.state.key).toEqual({ at: UNSTAMPED_AT, by: "env-m5", cleared: false });
    }),
  );

  it.live("the newest key wins either way, and an older one is never sent back", () =>
    Effect.gen(function* () {
      const m5 = machine("env-m5", KEY_A);
      const m1 = machine("env-m1");
      yield* m1.edit(() => m1.setRawKey(KEY_B));
      // m5 asks m1: m1's stamped key beats m5's unstamped one.
      yield* round(m5, m1);
      expect(m5.key()).toBe(KEY_B);
      // m1 asks m5: equal stamps now, nothing moves.
      yield* round(m1, m5);
      expect(m1.key()).toBe(KEY_B);
    }),
  );

  it.live("a removal spreads, and a peer's older key does not come back", () =>
    Effect.gen(function* () {
      const m5 = machine("env-m5");
      const m1 = machine("env-m1");
      yield* m5.edit(() => m5.setRawKey(KEY_A));
      yield* round(m1, m5);
      expect(m1.key()).toBe(KEY_A);
      yield* m5.edit(() => m5.setRawKey(null));
      yield* round(m1, m5);
      expect(m1.key()).toBeNull();
      expect(m1.stamps().key.cleared).toBe(true);
      yield* round(m5, m1);
      expect(m5.key()).toBeNull();
    }),
  );

  it.live("an edit made here outranks a peer's older change that arrives after it", () =>
    Effect.gen(function* () {
      const m5 = machine("env-m5");
      const m1 = machine("env-m1");
      yield* m5.edit(() => m5.setRawKey(KEY_A));
      yield* lookForLocalEdits(m1.target);
      // Saved on m1 after m5's edit, and not yet looked at when m1 asks.
      yield* Effect.sleep("2 millis");
      m1.setRawKey(KEY_B);
      yield* round(m1, m5);
      expect(m1.key()).toBe(KEY_B);
      yield* round(m5, m1);
      expect(m5.key()).toBe(KEY_B);
    }),
  );

  it.live("preferences, with the locked-phone switch, reach a peer through its own bridge", () =>
    Effect.gen(function* () {
      const m5 = machine("env-m5");
      const m1 = machine("env-m1");
      const chosen = { monthlyCapUsd: 25, sessionLimitMinutes: 30, lockedPhoneVoice: true };
      yield* m5.edit(() => m5.setPrefs(chosen));
      yield* round(m1, m5);
      expect(m1.preferences()).toEqual(chosen);
      const off = { ...chosen, lockedPhoneVoice: false };
      yield* m1.edit(() => m1.setPrefs(off));
      yield* round(m5, m1);
      expect(m5.preferences()).toEqual(off);
    }),
  );

  it.live("untouched defaults are not shared and never override a peer's choice", () =>
    Effect.gen(function* () {
      const m5 = machine("env-m5");
      const m1 = machine("env-m1");
      const chosen = { monthlyCapUsd: 5, sessionLimitMinutes: 10, lockedPhoneVoice: true };
      m1.setPrefs(chosen); // changed before stamps existed
      yield* round(m1, m5);
      expect(m1.preferences()).toEqual(chosen);
      yield* round(m5, m1);
      expect(m5.preferences()).toEqual(chosen);
    }),
  );

  it.live("a locked Keychain is never taken as a removal, here or on a peer", () =>
    Effect.gen(function* () {
      const m5 = machine("env-m5");
      const m1 = machine("env-m1");
      yield* m5.edit(() => m5.setRawKey(KEY_A));
      yield* round(m1, m5);
      m1.lockKeychain(true);
      yield* lookForLocalEdits(m1.target);
      expect(m1.stamps().key.cleared).toBe(false);
      // A peer asking a locked machine gets no key state from it.
      const answer = yield* answerFor(m1.target, {
        state: { key: null, preferences: null },
        receivingKey: newReceivingKey().publicKey,
      });
      expect(answer.state.key).toBeNull();
      yield* round(m5, m1);
      expect(m5.key()).toBe(KEY_A);
      // A newer key from a peer waits until this machine can read its own.
      yield* Effect.sleep("2 millis");
      yield* m5.edit(() => m5.setRawKey(KEY_B));
      yield* round(m1, m5);
      expect(m1.key()).toBe(KEY_A);
      m1.lockKeychain(false);
      yield* round(m1, m5);
      expect(m1.key()).toBe(KEY_B);
    }),
  );

  it.live("preferences a machine refused are not stamped, so the next round retries", () =>
    Effect.gen(function* () {
      const m5 = machine("env-m5");
      const m1 = machine("env-m1");
      const chosen = { monthlyCapUsd: 25, sessionLimitMinutes: 30, lockedPhoneVoice: true };
      yield* m5.edit(() => m5.setPrefs(chosen));
      m1.refusePreferences(true);
      yield* round(m1, m5);
      expect(m1.stamps()?.preferences).toBeUndefined();
      m1.refusePreferences(false);
      yield* round(m1, m5);
      expect(m1.preferences()).toEqual(chosen);
    }),
  );

  it.live("an edit not yet stamped is withheld rather than offered under an older stamp", () =>
    Effect.gen(function* () {
      const m5 = machine("env-m5");
      yield* m5.edit(() => m5.setRawKey(KEY_A));
      m5.setRawKey(KEY_B); // saved, not yet looked at
      const answer = yield* answerFor(m5.target, {
        state: { key: null, preferences: null },
        receivingKey: newReceivingKey().publicKey,
      });
      expect(answer.state.key).toBeNull();
      expect(answer.sealedKey).toBeUndefined();
    }),
  );
});

describe("the voice live sync route", () => {
  const TOKENS: Record<string, { subject: string; scopes: typeof AuthStandardClientScopes }> = {
    "Bearer fleet": { subject: Auth.FLEET_INVITATION_SUBJECT, scopes: AuthStandardClientScopes },
    "Bearer window": { subject: "browser", scopes: AuthStandardClientScopes },
  };
  const routes = routeLayer.pipe(
    Layer.provideMerge(
      Layer.succeed(VoiceKeyStore, {
        get: Effect.succeed(Redacted.make(KEY_A)),
        lookup: Effect.succeed(Redacted.make(KEY_A)),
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
  const ask = (handle: (request: Request) => Promise<Response>, token: string) =>
    Effect.promise(() =>
      handle(
        new Request(`http://localhost${VOICE_LIVE_SYNC_PATH}`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({
            state: { key: null, preferences: null },
            receivingKey: newReceivingKey().publicKey,
          }),
        }),
      ),
    );

  it.live("answers a paired machine with the key sealed, and refuses a window or phone token", () =>
    Effect.acquireUseRelease(
      Effect.sync(() => HttpRouter.toWebHandler(routes, { disableLogger: true })),
      ({ handler }) =>
        Effect.gen(function* () {
          const fleet = yield* ask(handler, "fleet");
          expect(fleet.status).toBe(200);
          const body = yield* Effect.promise(() => fleet.text());
          expect(body).toContain("sealedKey");
          expect(body).not.toContain(KEY_A);
          expect((yield* ask(handler, "window")).status).toBe(403);
          expect((yield* ask(handler, "nobody")).status).toBe(401);
        }),
      ({ dispose }) => Effect.promise(() => dispose()),
    ),
  );
});
