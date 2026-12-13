// @effect-diagnostics-next-line nodeBuiltinImport:off - the macOS Keychain is reached through /usr/bin/security.
import * as NodeChildProcess from "node:child_process";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { loginKeychainReachable } from "../auth/loginKeychain.ts";
import type * as ServerSecretStore from "../auth/ServerSecretStore.ts";

/**
 * OS Keychain storage for an integration's OAuth secrets (refresh tokens, user
 * tokens, OAuth client credentials). On macOS, secrets are stored in the login
 * Keychain via `/usr/bin/security` with stdin `-i` (never passed on the
 * command line) and base64-encoded so any JSON or token characters stay safe
 * from shell/stdin parsing. When Keychain is unavailable (non-macOS, locked
 * Keychain, or tests), callers fall back to `ServerSecretStore`. Each
 * integration keeps its own Keychain service name.
 *
 * @module keychainSecrets
 */
const SECURITY = "/usr/bin/security";
const SAFE_KEY = /^[A-Za-z0-9._:-]{1,256}$/;

export interface KeychainStoreShape {
  readonly available: boolean;
  readonly get: (key: string) => Effect.Effect<string | null>;
  /** Returns true only when the Keychain write succeeded and verified on readback. */
  readonly set: (key: string, value: string) => Effect.Effect<boolean>;
  /** Returns true when removed or already absent (errSecItemNotFound = 44). */
  readonly remove: (key: string) => Effect.Effect<boolean>;
}

export const unavailableKeychain: KeychainStoreShape = {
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
 * `service` is the Keychain item's service name, one per integration.
 * `namespace` separates multiple servers running on the same Mac (using their
 * `baseDir`), while `key` identifies the specific secret.
 */
export const makeKeychainStore = (input: {
  readonly service: string;
  readonly namespace: string;
  readonly platform: string;
}): KeychainStoreShape => {
  const { service, namespace, platform } = input;
  // A redirected HOME (a scratch server) has no login Keychain: `security` would only raise a dialog.
  if (
    platform !== "darwin" ||
    !loginKeychainReachable({ platform }) ||
    hasUnsafeKeychainChar(namespace) ||
    hasUnsafeKeychainChar(service)
  ) {
    return unavailableKeychain;
  }
  const accountFor = (key: string): string | null =>
    SAFE_KEY.test(key) ? `${namespace}:${key}` : null;
  const quote = (value: string) => `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

  const get = (key: string) => {
    const account = accountFor(key);
    if (account === null) return Effect.succeed(null);
    return runSecurity(["find-generic-password", "-s", service, "-a", account, "-w"]).pipe(
      Effect.map(({ code, stdout }) => (code === 0 ? decodePayload(stdout) : null)),
    );
  };

  const remove = (key: string) => {
    const account = accountFor(key);
    if (account === null) return Effect.succeed(true);
    return runSecurity(["delete-generic-password", "-s", service, "-a", account]).pipe(
      Effect.map(({ code }) => code === 0 || code === 44),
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
        `add-generic-password -U -s ${quote(service)} -a ${quote(account)} -w ${encoded}\n`,
      ).pipe(
        Effect.flatMap(({ code }) => {
          if (code !== 0) return Effect.succeed(false);
          // `security -i` can exit 0 when the command it read failed, so only the readback counts.
          return get(key).pipe(Effect.map((stored) => stored === value));
        }),
      );
    },
    remove,
  };
};

/** Where a secret was written. */
export type KeychainSecretLocation = "keychain" | "file";

/**
 * Wraps Keychain + fallback `ServerSecretStore` for one integration's secrets:
 * - A copy in `ServerSecretStore` is read first. A Keychain write removes that
 *   file, so a file that exists is either an older install's copy or a value
 *   the Keychain refused, and in both cases it is the newest one. When the
 *   Keychain is available the read moves it there and removes the file.
 * - Writes to Keychain when available (removing any plaintext file), falling
 *   back to `ServerSecretStore` when the Keychain is unavailable or refuses.
 *   After a refused write the value is saved to the file first, and only then
 *   is the Keychain's copy (older, or unverified) dropped when it can be.
 *   When the file cannot be removed after a Keychain write, it is overwritten
 *   with the new value, because the file is the copy that is read first.
 * - Removes from both Keychain and `ServerSecretStore`.
 */
export const makeKeychainSecretStorage = (input: {
  readonly keychain: KeychainStoreShape;
  readonly secrets: ServerSecretStore.ServerSecretStore["Service"];
}) => {
  const { keychain, secrets } = input;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const read = (name: string) =>
    Effect.gen(function* () {
      const fromFile = yield* secrets.get(name).pipe(
        Effect.map(Option.map((bytes) => decoder.decode(bytes))),
        Effect.orElseSucceed(() => Option.none<string>()),
      );
      if (Option.isSome(fromFile)) {
        if (keychain.available) {
          const migrated = yield* keychain
            .set(name, fromFile.value)
            .pipe(Effect.orElseSucceed(() => false));
          if (migrated) yield* secrets.remove(name).pipe(Effect.ignore);
        }
        return fromFile;
      }
      if (!keychain.available) return Option.none<string>();
      const fromKeychain = yield* keychain.get(name).pipe(Effect.orElseSucceed(() => null));
      return Option.fromNullishOr(fromKeychain);
    });

  const write = (name: string, value: string) =>
    Effect.gen(function* () {
      if (keychain.available) {
        const stored = yield* keychain.set(name, value).pipe(Effect.orElseSucceed(() => false));
        if (stored) {
          const fileGone = yield* secrets.remove(name).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
          if (fileGone) return "keychain" as KeychainSecretLocation;
          // The file is read first, so one that stays must not hold an older value.
          yield* secrets.set(name, encoder.encode(value));
          return "file" as KeychainSecretLocation;
        }
      }
      yield* secrets.set(name, encoder.encode(value));
      // Only now that the value is saved: the Keychain may hold the one it replaces.
      if (keychain.available) yield* keychain.remove(name).pipe(Effect.ignore);
      return "file" as KeychainSecretLocation;
    });

  const remove = (name: string) =>
    Effect.gen(function* () {
      if (keychain.available) yield* keychain.remove(name).pipe(Effect.ignore);
      yield* secrets.remove(name).pipe(Effect.ignore);
    });

  return { read, write, remove };
};
