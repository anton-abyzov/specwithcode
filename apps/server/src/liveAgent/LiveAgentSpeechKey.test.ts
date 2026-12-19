/**
 * M3-06: a key the person already saved pays for OpenAI speech after consent, on the ChatGPT plan
 * too, so the app neither asks for it again nor moves speech to this Mac without saying so.
 */
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_SHARE_SCREEN,
} from "@specweave-studio/shared/liveAgent/protocol";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as LiveAgentConfig from "./LiveAgentConfig.ts";

const CANARY = "SYNTHETIC-m3-06";
const MODEL_KEY = `sk-test-${CANARY}-model`;
const CHECK_KEY = `sk-test-${CANARY}-checks`;
const SPEECH_KEY = `sk-test-${CANARY}-speech`;

const consent = {
  recipients: ["OpenAI"],
  version: LIVE_AGENT_CONSENT_VERSION,
  share: LIVE_AGENT_SHARE_SCREEN,
  audio: ["OpenAI"],
};

const { audio: _audio, ...localConsent } = consent;

/** A fresh state folder per test: the store, its settings file and its secrets. */
const fresh = () =>
  LiveAgentConfig.layer.pipe(
    Layer.provideMerge(ServerSecretStore.layer),
    Layer.provideMerge(
      Layer.fresh(ServerConfig.layerTest("/tmp", { prefix: "persi-speech-key-" })),
    ),
    Layer.provideMerge(NodeServices.layer),
  );

/** A store built afresh over the same files and secrets: what a restarted service reads. */
const restarted = Effect.provide(
  Effect.gen(function* () {
    return yield* LiveAgentConfig.LiveAgentConfigStore;
  }),
  Layer.fresh(LiveAgentConfig.layer),
);

const speechKeyText = Effect.gen(function* () {
  const store = yield* restarted;
  const read = yield* store.read;
  const key = yield* store.speechKey(read);
  return { read, key: key === null ? null : Redacted.value(key) };
});

it.effect("the plan with a key saved for safety checks: speech uses it, no second ask", () =>
  Effect.gen(function* () {
    const store = yield* LiveAgentConfig.LiveAgentConfigStore;
    // The welcome on the ChatGPT plan with OpenAI Decisions: the one key field is for checks.
    yield* store.save({
      enabled: true,
      provider: "codex-plan",
      decider: "openai-decisions",
      decisionsApiKey: CHECK_KEY,
    });
    const agreed = yield* store.save({ speechBackend: "openai-realtime", consent });
    expect(agreed).toMatchObject({
      hasSpeechKey: false,
      speechKeyFrom: "decisions",
      consent,
    });
    expect(JSON.stringify(agreed)).not.toContain(CANARY);
    const { read, key } = yield* speechKeyText;
    expect(read.speechKeyFrom).toBe("decisions");
    expect(key).toBe(CHECK_KEY);
  }).pipe(Effect.provide(fresh())),
);

it.effect("an OpenAI model key typed before the move to the plan still pays for speech", () =>
  Effect.gen(function* () {
    const store = yield* LiveAgentConfig.LiveAgentConfigStore;
    yield* store.save({ enabled: true, provider: "openai", model: "gpt-test", apiKey: MODEL_KEY });
    const moved = yield* store.save({
      provider: "codex-plan",
      speechBackend: "openai-realtime",
      consent,
    });
    // The plan needs no key, so the model's key reads as absent, yet speech still finds it.
    expect(moved).toMatchObject({ hasKey: false, hasSpeechKey: false, speechKeyFrom: "model" });
    const { key } = yield* speechKeyText;
    expect(key).toBe(MODEL_KEY);
    // Its own speech key comes first once saved.
    const own = yield* store.save({ speechApiKey: SPEECH_KEY, consent });
    expect(own).toMatchObject({ hasSpeechKey: true, speechKeyFrom: "speech" });
    expect((yield* speechKeyText).key).toBe(SPEECH_KEY);
  }).pipe(Effect.provide(fresh())),
);

it.effect("an OpenAI-compatible own server's key never pays for speech", () =>
  Effect.gen(function* () {
    const store = yield* LiveAgentConfig.LiveAgentConfigStore;
    yield* store.save({
      enabled: true,
      provider: "openai-compatible",
      baseUrl: "https://router.example/v1",
      model: "vision-test",
      apiKey: "sk-router-key",
      speechBackend: "openai-realtime",
    });
    let read = (yield* speechKeyText).read;
    expect(read).not.toHaveProperty("speechKeyFrom");
    expect((yield* speechKeyText).key).toBeNull();
    yield* store.save({ provider: "codex-plan" });
    read = (yield* speechKeyText).read;
    expect(read).not.toHaveProperty("speechKeyFrom");
    expect((yield* speechKeyText).key).toBeNull();
  }).pipe(Effect.provide(fresh())),
);

it.effect("changing any key that can pay for speech asks for consent again", () =>
  Effect.gen(function* () {
    const store = yield* LiveAgentConfig.LiveAgentConfigStore;
    yield* store.save({
      enabled: true,
      provider: "codex-plan",
      decider: "openai-decisions",
      decisionsApiKey: CHECK_KEY,
    });
    const agreed = yield* store.save({ speechBackend: "openai-realtime", consent });
    expect(agreed.consent).toEqual(consent);
    // A new key for checks now also pays for speech: the agreement made before is asked again.
    const rekeyed = yield* store.save({ decisionsApiKey: `${CHECK_KEY}-2` });
    expect(rekeyed.consent).toBeNull();
    // With speech on this Mac a key change moves no audio and keeps the agreement.
    yield* store.save({ speechBackend: "apple", consent: localConsent });
    const local = yield* store.save({ decisionsApiKey: CHECK_KEY });
    expect(local.consent).not.toBeNull();
  }).pipe(Effect.provide(fresh())),
);

it.effect("changing a key that does not pay for speech keeps the agreement", () =>
  Effect.gen(function* () {
    const store = yield* LiveAgentConfig.LiveAgentConfigStore;
    yield* store.save({
      enabled: true,
      provider: "codex-plan",
      decider: "openai-decisions",
      decisionsApiKey: CHECK_KEY,
      speechApiKey: SPEECH_KEY,
    });
    yield* store.save({ speechBackend: "openai-realtime", consent });
    // Speech's own key pays: a new key for checks changes nobody's speech bill.
    const checks = yield* store.save({ decisionsApiKey: `${CHECK_KEY}-2` });
    expect(checks).toMatchObject({ speechKeyFrom: "speech", consent });
    // Removing speech's own key moves the bill to the key for checks: asked again.
    const removed = yield* store.save({ speechApiKey: "" });
    expect(removed).toMatchObject({ speechKeyFrom: "decisions", consent: null });
  }).pipe(Effect.provide(fresh())),
);
