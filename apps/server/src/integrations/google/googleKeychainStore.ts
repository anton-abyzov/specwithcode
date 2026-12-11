// @effect-diagnostics-next-line nodeBuiltinImport:off - the macOS Keychain is reached through /usr/bin/security.
import * as NodeChildProcess from "node:child_process";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { loginKeychainReachable } from "../../auth/loginKeychain.ts";
import type * as ServerSecretStore from "../../auth/ServerSecretStore.ts";

/**
 * OS Keychain storage for Google OAuth secrets (refresh tokens and OAuth client
 * credentials). On macOS, secrets are stored in the login Keychain via
 * `/usr/bin/security` with stdin `-i` (never passed on the command line) and
 * base64-encoded so any JSON or token characters stay safe from shell/stdin
 * parsing. When Keychain is unavailable (non-macOS, locked Keychain, or tests),
 * callers fall back to `ServerSecretStore`.
 */
const SERVICE = "SpecWithCode Google OAuth";
const SECURITY = "/usr/bin/security";
const SAFE_KEY = /^[A-Za-z0-9._:-]{1,256}$/;

export interface GoogleKeychainStoreShape {
  readonly available: boolean;
  readonly get: (key: string) => Effect.Effect<string | null>;
  /** Returns true only when the Keychain write succeeded and verified on readback. */
  readonly set: (key: string, value: string) => Effect.Effect<boolean>;
  /** Returns true when removed or already absent (errSecItemNotFound = 44). */
  readonly remove: (key: string) => Effect.Effect<boolean>;
}

export const unavailableGoogleKeychain: GoogleKeychainStoreShape = {
  available: false,
  get: () => Effect.succeed(null),
  set: () => Effect.succeed(false),
  remove: () => Effect.succeed(true),
};

const runSecurity = (args: ReadonlyArray<string>, input?: string) =>
  Effect.callback<{ readonly code: number; readonly stdout: string }>((resume) => {
    const child = NodeChildProcess.spawn(SECURITY, [...args], {
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
    });
    let stdout = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("error", () => {});
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stdin?.on("error", () => {});
    child.on("error", () => resume(Effect.succeed({ code: -1, stdout: "" })));
    child.on("close", (code) => resume(Effect.succeed({ code: code ?? -1, stdout })));
    if (input !== undefined && child.stdin) {
      child.stdin.end(input);
    }
    return Effect.sync(() => {
      child.kill();
    });
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.orElseSucceed(() => ({ code: -1, stdout: "" })),
  );

const encodePayload = (value: string): string => Buffer.from(value, "utf8").toString("base64");

const decodePayload = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (trimmed === "" || !/^[A-Za-z0-9+/=]+$/.test(trimmed)) return null;
  try {
    return Buffer.from(trimmed, "base64").toString("utf8");
  } catch {
    return null;
  }
};

const hasUnsafeKeychainChar = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || value[i] === '"' || value[i] === "\\") return true;
  }
  return false;
};

/**
 * `namespace` separates multiple servers running on the same Mac (using their
 * `secretsDir` or `stateDir`), while `key` identifies the specific Google secret
 * (e.g. `google-refresh-token` or `google-oauth-client`).
 */
export const makeGoogleKeychainStore = (
  namespace: string,
  platform: string,
): GoogleKeychainStoreShape => {
  // A redirected HOME (a scratch server) has no login Keychain: `security` would only raise a dialog.
  if (
    platform !== "darwin" ||
    hasUnsafeKeychainChar(namespace) ||
    !loginKeychainReachable({ platform })
  ) {
    return unavailableGoogleKeychain;
  }
  const accountFor = (key: string): string | null =>
    SAFE_KEY.test(key) ? `${namespace}:${key}` : null;
  const quote = (value: string) => `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

  const get = (key: string) => {
    const account = accountFor(key);
    if (account === null) return Effect.succeed(null);
    return runSecurity(["find-generic-password", "-s", SERVICE, "-a", account, "-w"]).pipe(
      Effect.map(({ code, stdout }) => (code === 0 ? decodePayload(stdout) : null)),
    );
  };

  return {
    available: true,
    get,
    set: (key, value) => {
      const account = accountFor(key);
      if (account === null) return Effect.succeed(false);
      const encoded = encodePayload(value);
      return runSecurity(
        ["-i"],
        `add-generic-password -U -s "${SERVICE}" -a ${quote(account)} -w ${encoded}\n`,
      ).pipe(
        Effect.andThen(get(key)),
        Effect.map((stored) => stored === value),
      );
    },
    remove: (key) => {
      const account = accountFor(key);
      if (account === null) return Effect.succeed(true);
      return runSecurity(["delete-generic-password", "-s", SERVICE, "-a", account]).pipe(
        Effect.map(({ code }) => code === 0 || code === 44),
      );
    },
  };
};

/**
 * Optional override for tests; when absent, `GoogleAccountService` builds a
 * real macOS Keychain store in production and stays unavailable under Vitest.
 */
export class GoogleKeychainStore extends Context.Reference<GoogleKeychainStoreShape | null>(
  "specweave-studio/integrations/google/GoogleKeychainStore",
  { defaultValue: () => null },
) {}

/**
 * Wraps Keychain + fallback `ServerSecretStore` for Google OAuth secrets:
 * - Reads Keychain first; if found only in `ServerSecretStore` and Keychain is
 *   available, migrates into Keychain and removes the plaintext `.bin` file.
 * - Writes to Keychain when available (removing any legacy plaintext file),
 *   falling back to `ServerSecretStore` when Keychain is unavailable.
 * - Removes from both Keychain and `ServerSecretStore`.
 */
export const makeGoogleOAuthSecretStorage = (input: {
  readonly keychain: GoogleKeychainStoreShape;
  readonly secrets: ServerSecretStore.ServerSecretStore["Service"];
}) => {
  const { keychain, secrets } = input;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const read = (name: string) =>
    Effect.gen(function* () {
      if (keychain.available) {
        const fromKeychain = yield* keychain.get(name).pipe(Effect.orElseSucceed(() => null));
        if (fromKeychain !== null) return Option.some(fromKeychain);
      }
      const fromFile = yield* secrets.get(name).pipe(
        Effect.map(Option.map((bytes) => decoder.decode(bytes))),
        Effect.orElseSucceed(() => Option.none<string>()),
      );
      if (Option.isSome(fromFile) && keychain.available) {
        const migrated = yield* keychain
          .set(name, fromFile.value)
          .pipe(Effect.orElseSucceed(() => false));
        if (migrated) yield* secrets.remove(name).pipe(Effect.ignore);
      }
      return fromFile;
    });

  const write = (name: string, value: string) =>
    Effect.gen(function* () {
      if (keychain.available) {
        const stored = yield* keychain.set(name, value).pipe(Effect.orElseSucceed(() => false));
        if (stored) {
          yield* secrets.remove(name).pipe(Effect.ignore);
          return;
        }
      }
      yield* secrets.set(name, encoder.encode(value));
    });

  const remove = (name: string) =>
    Effect.gen(function* () {
      if (keychain.available) yield* keychain.remove(name).pipe(Effect.ignore);
      yield* secrets.remove(name).pipe(Effect.ignore);
    });

  return { read, write, remove };
};
