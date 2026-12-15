/**
 * Persi Hands settings: their own private file, never part of the generic server settings, and
 * changed only through the owner-proved desktop route. The API key lives in the server secret
 * store under its own name, bound to the provider and origin it was saved for, and never leaves
 * the server: reads say only `hasKey`. No environment variable and never the voice key is used.
 *
 * Every saved change bumps `version`, which a session grant pins, so a change ends running grants.
 * Changing the provider, endpoint, model or decision model clears consent: the recipients change.
 * Changing the provider, endpoint or model also clears the prices: they were the old model's.
 *
 * The OpenAI Decisions check has its own key slot, bound to OpenAI, so a non-OpenAI planner and
 * the Decisions check can both have a key. A key write that is followed by a failed config write
 * is rolled back, so a refused save never changes which key a running session uses.
 *
 * A save is one transition under one lock, and it cannot be interrupted part way: the key slots
 * and the config file change together. Every read, key reads included, takes the same lock, so no
 * reader sees a new key beside the old config. A key is handed out only for the config version
 * that is published now, so a turn that passed its check on the old version never gets a key
 * saved after it. A rollback that itself fails leaves the slots unknown: no key is handed out
 * until a later save succeeds.
 */
import {
  LIVE_AGENT_DEFAULT_CONFIG,
  parseConfig,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
} from "@specweave-studio/shared/liveAgent/protocol";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";

export const LIVE_AGENT_KEY_SECRET = "live-agent-api-key";
/** The OpenAI key used only for OpenAI Decisions checks, bound to `OPENAI_ORIGIN`. */
export const LIVE_AGENT_DECISIONS_KEY_SECRET = "live-agent-decisions-api-key";
export const LIVE_AGENT_CONFIG_FILE = "live-agent.json";
export const OPENAI_ORIGIN = "https://api.openai.com";

export class LiveAgentConfigError extends Schema.TaggedError<LiveAgentConfigError>()(
  "LiveAgentConfigError",
  {
    /** `invalid`: the patch does not fit the provider; `persist`: the file or key could not be written. */
    reason: Schema.Literals(["invalid", "persist"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.reason === "invalid"
      ? "The Persi Hands settings change does not fit the provider."
      : "Could not save the Persi Hands settings.";
  }
}

type Stored = Omit<LiveAgentConfig, "hasKey" | "hasDecisionsKey">;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** A server on this Mac: it needs no key and costs nothing. */
export function isLoopbackEndpoint(baseUrl: string): boolean {
  try {
    return LOOPBACK.has(new URL(baseUrl).hostname);
  } catch {
    return false;
  }
}

/** Where the key may be sent; null when the provider uses no key. */
export function keyOrigin(config: Pick<LiveAgentConfig, "provider" | "baseUrl">): string | null {
  if (config.provider === "openai") return OPENAI_ORIGIN;
  if (config.provider !== "openai-compatible" || config.baseUrl === "") return null;
  try {
    return new URL(config.baseUrl).origin;
  } catch {
    return null;
  }
}

interface BoundKey {
  readonly provider: string;
  readonly origin: string;
  readonly key: string;
}

const readBound = (bytes: Uint8Array): BoundKey | null => {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (
      value !== null &&
      typeof value === "object" &&
      typeof (value as BoundKey).provider === "string" &&
      typeof (value as BoundKey).origin === "string" &&
      typeof (value as BoundKey).key === "string" &&
      (value as BoundKey).key !== ""
    )
      return value as BoundKey;
  } catch {
    // A damaged entry is no key.
  }
  return null;
};

/** The stored config in a file's text, or null when it is missing or damaged. */
function parseStored(text: string): Stored | null {
  try {
    const parsed = parseConfig({ ...JSON.parse(text), hasKey: false });
    if (parsed === null) return null;
    const { hasKey: _hasKey, hasDecisionsKey: _hasDecisionsKey, ...rest } = parsed;
    return rest;
  } catch {
    return null;
  }
}

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

const CONSENT_FIELDS = ["provider", "baseUrl", "model", "decider"] as const;
/** The prices belong to this provider, endpoint and model; any other one needs its own. */
const PRICE_FIELDS = ["provider", "baseUrl", "model"] as const;

/** The config after a patch, or null when the patch cannot apply. Pure. */
export function applyPatch(current: Stored, patch: LiveAgentConfigPatch): Stored | null {
  const { apiKey: _apiKey, decisionsApiKey: _decisionsApiKey, ...fields } = patch;
  const next: Stored = { ...current, ...fields, version: current.version + 1 };
  const withUrl = next.provider === "openai-compatible" ? next : { ...next, baseUrl: "" as const };
  const changed = CONSENT_FIELDS.some((field) => withUrl[field] !== current[field]);
  const repriced = PRICE_FIELDS.some((field) => withUrl[field] !== current[field]);
  if (patch.apiKey !== undefined && patch.apiKey !== "" && keyOrigin(withUrl) === null) return null;
  const priced = repriced && patch.prices === undefined ? { ...withUrl, prices: null } : withUrl;
  return changed && patch.consent === undefined ? { ...priced, consent: null } : priced;
}

export class LiveAgentConfigStore extends Context.Service<
  LiveAgentConfigStore,
  {
    /** The redacted config: `hasKey` instead of the key. */
    readonly read: Effect.Effect<LiveAgentConfig>;
    readonly save: (
      patch: LiveAgentConfigPatch,
    ) => Effect.Effect<LiveAgentConfig, LiveAgentConfigError>;
    /** The key bound to this config's provider and origin, or null. Only adapters read it. */
    readonly apiKey: (config: LiveAgentConfig) => Effect.Effect<Redacted.Redacted<string> | null>;
    /**
     * The OpenAI key for OpenAI Decisions: its own slot, else the planner's key when the planner
     * is OpenAI itself. Never another endpoint's key. Only the decision adapter reads it.
     */
    readonly decisionsKey: (
      config: LiveAgentConfig,
    ) => Effect.Effect<Redacted.Redacted<string> | null>;
  }
>()("specweave-studio/liveAgent/LiveAgentConfig/LiveAgentConfigStore") {}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const file = path.join(stateDir, LIVE_AGENT_CONFIG_FILE);
  const lock = yield* Semaphore.make(1);
  let cached: Stored | null = null;
  /** A failed save could not put the old keys back: the slots are not known to match the config. */
  let unrestored = false;

  const load = Effect.gen(function* () {
    if (cached !== null) return cached;
    const text = yield* fs.readFileString(file).pipe(Effect.option);
    // A missing or damaged file reads as the default: off.
    const stored =
      (Option.isSome(text) ? parseStored(text.value) : null) ?? LIVE_AGENT_DEFAULT_CONFIG;
    cached = stored;
    return stored;
  });

  const keyFor = (
    config: Pick<LiveAgentConfig, "provider" | "baseUrl">,
    name: string = LIVE_AGENT_KEY_SECRET,
  ) =>
    secrets.get(name).pipe(
      Effect.map((bytes) => {
        if (Option.isNone(bytes)) return null;
        const bound = readBound(bytes.value);
        const origin = keyOrigin(config);
        return bound !== null &&
          origin !== null &&
          bound.provider === config.provider &&
          bound.origin === origin
          ? bound.key
          : null;
      }),
      Effect.orElseSucceed(() => null),
    );

  const OPENAI_ONLY = { provider: "openai", baseUrl: "" } as const;
  const decisionsKeyFor = (stored: Pick<LiveAgentConfig, "provider" | "baseUrl">) =>
    Effect.flatMap(keyFor(OPENAI_ONLY, LIVE_AGENT_DECISIONS_KEY_SECRET), (own) =>
      own !== null || stored.provider !== "openai" ? Effect.succeed(own) : keyFor(stored),
    );

  const redact = (stored: Stored) =>
    Effect.gen(function* () {
      const key = yield* keyFor(stored);
      const decisions = yield* keyFor(OPENAI_ONLY, LIVE_AGENT_DECISIONS_KEY_SECRET);
      return {
        ...stored,
        hasKey: key !== null,
        hasDecisionsKey: decisions !== null,
      } satisfies LiveAgentConfig;
    });

  const persist = (stored: Stored) =>
    Effect.gen(function* () {
      yield* fs.makeDirectory(stateDir, { recursive: true, mode: 0o700 });
      const temp = `${file}.${yield* crypto.randomUUIDv4}.tmp`;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* fs.open(temp, { flag: "wx", mode: 0o600 });
          yield* handle.writeAll(encode(stored));
          yield* handle.sync;
        }),
      );
      yield* fs.chmod(temp, 0o600);
      yield* fs.rename(temp, file).pipe(Effect.tapError(() => fs.remove(temp).pipe(Effect.ignore)));
    });

  const save = (patch: LiveAgentConfigPatch) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const current = yield* load;
          const next = applyPatch(current, patch);
          if (next === null) return yield* new LiveAgentConfigError({ reason: "invalid" });
          const writes: Array<{ readonly name: string; readonly value: Uint8Array | null }> = [];
          if (patch.apiKey !== undefined)
            writes.push({
              name: LIVE_AGENT_KEY_SECRET,
              value:
                patch.apiKey === ""
                  ? null
                  : encode({ provider: next.provider, origin: keyOrigin(next), key: patch.apiKey }),
            });
          if (patch.decisionsApiKey !== undefined)
            writes.push({
              name: LIVE_AGENT_DECISIONS_KEY_SECRET,
              value:
                patch.decisionsApiKey === ""
                  ? null
                  : encode({
                      provider: "openai",
                      origin: OPENAI_ORIGIN,
                      key: patch.decisionsApiKey,
                    }),
            });
          // What each slot held before, so a failed save can put it back.
          const before: Array<{ readonly name: string; readonly value: Uint8Array | null }> = [];
          const restore = Effect.forEach(
            before,
            ({ name, value }) =>
              (value === null ? secrets.remove(name) : secrets.set(name, value)).pipe(
                Effect.catch(() =>
                  Effect.andThen(
                    Effect.sync(() => {
                      unrestored = true;
                    }),
                    Effect.logError("live-agent key rollback failed").pipe(
                      Effect.annotateLogs({ stage: "config" }),
                    ),
                  ),
                ),
              ),
            { discard: true },
          );
          const failed = (cause: unknown) =>
            Effect.andThen(restore, new LiveAgentConfigError({ reason: "persist", cause }));
          for (const write of writes) {
            const old = yield* secrets.get(write.name).pipe(Effect.option);
            if (Option.isNone(old)) return yield* failed(undefined);
            before.push({ name: write.name, value: Option.getOrNull(old.value) });
            yield* (
              write.value === null
                ? secrets.remove(write.name)
                : secrets.set(write.name, write.value)
            ).pipe(Effect.catch((cause) => failed(cause)));
          }
          yield* persist(next).pipe(Effect.catch((cause) => failed(cause)));
          cached = next;
          unrestored = false;
          return yield* redact(next);
        }),
      )
      .pipe(Effect.uninterruptible);

  /** The key for `config` only while it is the published version and the slots are known. */
  const published = (
    config: LiveAgentConfig,
    read: (stored: Stored) => Effect.Effect<string | null>,
  ) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* load;
        if (unrestored || current.version !== config.version) return null;
        const key = yield* read(current);
        return key === null ? null : Redacted.make(key);
      }),
    );

  return LiveAgentConfigStore.of({
    read: lock.withPermits(1)(Effect.flatMap(load, redact)),
    save,
    // The key of the published config itself, so the provider, origin and version agree.
    apiKey: (config) => published(config, (stored) => keyFor(stored)),
    decisionsKey: (config) => published(config, (stored) => decisionsKeyFor(stored)),
  });
});

export const layer = Layer.effect(LiveAgentConfigStore, make);
