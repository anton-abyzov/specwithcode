/**
 * Persi Hands settings: their own private file, never part of the generic server settings, and
 * changed only through the owner-proved desktop route. The API key lives in the server secret
 * store under its own name, bound to the provider and origin it was saved for, and never leaves
 * the server: reads say only `hasKey`. No environment variable and never the voice key is used.
 *
 * Every saved change bumps `version`, which a session grant pins, so a change ends running grants.
 * Changing the provider, endpoint, model or decision model clears consent: the recipients change.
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

type Stored = Omit<LiveAgentConfig, "hasKey">;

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
    const { hasKey: _hasKey, ...rest } = parsed;
    return rest;
  } catch {
    return null;
  }
}

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

const CONSENT_FIELDS = ["provider", "baseUrl", "model", "decider"] as const;

/** The config after a patch, or null when the patch cannot apply. Pure. */
export function applyPatch(current: Stored, patch: LiveAgentConfigPatch): Stored | null {
  const { apiKey: _apiKey, ...fields } = patch;
  const next: Stored = { ...current, ...fields, version: current.version + 1 };
  const withUrl = next.provider === "openai-compatible" ? next : { ...next, baseUrl: "" as const };
  const changed = CONSENT_FIELDS.some((field) => withUrl[field] !== current[field]);
  if (patch.apiKey !== undefined && patch.apiKey !== "" && keyOrigin(withUrl) === null) return null;
  return changed && patch.consent === undefined ? { ...withUrl, consent: null } : withUrl;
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

  const load = Effect.gen(function* () {
    if (cached !== null) return cached;
    const text = yield* fs.readFileString(file).pipe(Effect.option);
    // A missing or damaged file reads as the default: off.
    const stored =
      (Option.isSome(text) ? parseStored(text.value) : null) ?? LIVE_AGENT_DEFAULT_CONFIG;
    cached = stored;
    return stored;
  });

  const keyFor = (config: Pick<LiveAgentConfig, "provider" | "baseUrl">) =>
    secrets.get(LIVE_AGENT_KEY_SECRET).pipe(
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

  const redact = (stored: Stored) =>
    Effect.map(keyFor(stored), (key): LiveAgentConfig => ({ ...stored, hasKey: key !== null }));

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
    lock.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* load;
        const next = applyPatch(current, patch);
        if (next === null) return yield* new LiveAgentConfigError({ reason: "invalid" });
        if (patch.apiKey !== undefined) {
          const write =
            patch.apiKey === ""
              ? secrets.remove(LIVE_AGENT_KEY_SECRET)
              : secrets.set(
                  LIVE_AGENT_KEY_SECRET,
                  encode({ provider: next.provider, origin: keyOrigin(next), key: patch.apiKey }),
                );
          yield* write.pipe(
            Effect.mapError((cause) => new LiveAgentConfigError({ reason: "persist", cause })),
          );
        }
        yield* persist(next).pipe(
          Effect.mapError((cause) => new LiveAgentConfigError({ reason: "persist", cause })),
        );
        cached = next;
        return yield* redact(next);
      }),
    );

  return LiveAgentConfigStore.of({
    read: Effect.flatMap(load, redact),
    save,
    apiKey: (config) =>
      Effect.map(keyFor(config), (key) => (key === null ? null : Redacted.make(key))),
  });
});

export const layer = Layer.effect(LiveAgentConfigStore, make);
