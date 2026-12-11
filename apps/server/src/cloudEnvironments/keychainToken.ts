// @effect-diagnostics-next-line nodeBuiltinImport:off - the macOS Keychain is reached through /usr/bin/security.
import * as NodeChildProcess from "node:child_process";
import * as Effect from "effect/Effect";

import { loginKeychainReachable } from "../auth/loginKeychain.ts";

/**
 * The Hetzner token in the macOS login Keychain (1648). The owner asked for the
 * OS keychain; the server is a plain Node process, so it uses /usr/bin/security.
 * The token goes in through `security -i` on stdin, never on a command line
 * another process could list. Elsewhere, or when the Keychain refuses (locked,
 * no login session), the caller falls back to the server's private secret store.
 */
const HETZNER_SERVICE = "SpecWithCode Hetzner token";
const SECURITY = "/usr/bin/security";
/** Hetzner tokens are 64 letters and digits; anything else never reaches `security -i`. */
const KEYCHAIN_SAFE = /^[A-Za-z0-9_-]{20,512}$/;

export interface KeychainToken {
  readonly available: boolean;
  readonly get: Effect.Effect<string | null>;
  /**
   * Like `get`, but tells a missing item apart from a read that failed (a
   * locked Keychain, a timeout): `unknown` must never be taken as removed.
   */
  readonly lookup: Effect.Effect<KeychainLookup>;
  /** False when the Keychain refused; the caller keeps the token elsewhere. */
  readonly set: (token: string) => Effect.Effect<boolean>;
  /** False when an item may still be there (locked Keychain); not found counts as cleared. */
  readonly clear: Effect.Effect<boolean>;
}

export type KeychainLookup =
  | { readonly type: "found"; readonly value: string }
  | { readonly type: "missing" }
  | { readonly type: "unknown" };

const run = (args: ReadonlyArray<string>, input?: string) =>
  Effect.callback<{ readonly code: number; readonly stdout: string }>((resume) => {
    const child = NodeChildProcess.spawn(SECURITY, [...args], {
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
    });
    let stdout = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.on("error", () => resume(Effect.succeed({ code: -1, stdout: "" })));
    child.on("close", (code) => resume(Effect.succeed({ code: code ?? -1, stdout })));
    if (input !== undefined && child.stdin) {
      // A locked or unavailable keychain can exit before accepting the command.
      child.stdin.on("error", () => resume(Effect.succeed({ code: -1, stdout: "" })));
      child.stdin.end(input);
    }
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.orElseSucceed(() => ({ code: -1, stdout: "" })),
  );

/**
 * `account` keeps two servers on one Mac apart: their state folders differ.
 * `service` names the item; the voice OpenAI key (1690) keeps its own.
 */
export const makeKeychainToken = (
  account: string,
  platform: string,
  service: string = HETZNER_SERVICE,
): KeychainToken => {
  // The account goes into a `security -i` line: a control character there keeps the file store.
  if (platform !== "darwin" || /[\u0000-\u001f"\\]/.test(account)) {
    return {
      available: false,
      get: Effect.succeed(null),
      lookup: Effect.succeed({ type: "missing" }),
      set: () => Effect.succeed(false),
      clear: Effect.succeed(true),
    };
  }
  // A redirected HOME (a scratch server) has no login Keychain: `security` would only raise a
  // dialog. An item may still exist, so this reads as unknown and never as removed.
  if (!loginKeychainReachable({ platform })) {
    return {
      available: false,
      get: Effect.succeed(null),
      lookup: Effect.succeed({ type: "unknown" }),
      set: () => Effect.succeed(false),
      clear: Effect.succeed(false),
    };
  }
  const quotedAccount = `"${account.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
  const get = run(["find-generic-password", "-s", service, "-a", account, "-w"]).pipe(
    Effect.map(({ code, stdout }) => (code === 0 && stdout.trim() !== "" ? stdout.trim() : null)),
  );
  const lookup = run(["find-generic-password", "-s", service, "-a", account, "-w"]).pipe(
    Effect.map(({ code, stdout }): KeychainLookup => {
      if (code === 0 && stdout.trim() !== "") return { type: "found", value: stdout.trim() };
      // 44 is errSecItemNotFound; anything else (locked, timeout) says nothing.
      return code === 44 ? { type: "missing" } : { type: "unknown" };
    }),
  );
  return {
    available: true,
    get,
    lookup,
    // `security -i` exits 0 even when its command fails, so the write is read back.
    set: (token) =>
      KEYCHAIN_SAFE.test(token)
        ? run(
            ["-i"],
            `add-generic-password -U -s "${service}" -a ${quotedAccount} -w ${token}\n`,
          ).pipe(
            Effect.andThen(get),
            Effect.map((stored) => stored === token),
          )
        : Effect.succeed(false),
    // 44 is errSecItemNotFound.
    clear: run(["delete-generic-password", "-s", service, "-a", account]).pipe(
      Effect.map(({ code }) => code === 0 || code === 44),
    ),
  };
};
