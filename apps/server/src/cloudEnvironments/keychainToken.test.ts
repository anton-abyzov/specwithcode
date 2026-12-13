import { describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import * as Effect from "effect/Effect";

import { makeKeychainToken } from "./keychainToken.ts";

// The CI host has no login Keychain folder; these tests are about what reaches `security -i`.
vi.mock("../auth/loginKeychain.ts", () => ({ loginKeychainReachable: () => true }));

describe("Hetzner token in the OS keychain (1648)", () => {
  it.effect("is unavailable off macOS, so the private secret store keeps the token", () =>
    Effect.gen(function* () {
      const keychain = makeKeychainToken("/state", "linux");
      expect(keychain.available).toBe(false);
      expect(yield* keychain.set("a".repeat(64))).toBe(false);
      expect(yield* keychain.get).toBeNull();
    }),
  );

  it("keeps a state folder with a newline or quote out of `security -i`", () => {
    expect(makeKeychainToken("/state\nadd-generic-password", "darwin").available).toBe(false);
    expect(makeKeychainToken('/state"x', "darwin").available).toBe(false);
  });

  it.effect("never hands a token with spaces or quotes to `security -i`", () =>
    Effect.gen(function* () {
      const keychain = makeKeychainToken("/state", "darwin");
      expect(keychain.available).toBe(true);
      expect(yield* keychain.set('abc" -w x; delete-keychain login')).toBe(false);
    }),
  );

  // Writes and deletes one dummy item in the login Keychain: opt in with STUDIO_KEYCHAIN_TEST=1.
  // The opt-in flag is only ever set by hand on a Mac.
  it.live.skipIf(process.env.STUDIO_KEYCHAIN_TEST !== "1")(
    "stores, reads back and deletes the token in the login Keychain",
    () =>
      Effect.gen(function* () {
        const keychain = makeKeychainToken(`/tmp/specwithcode-1648-test-${process.pid}`, "darwin");
        const token = "Zq7".repeat(21) + "x";
        expect(yield* keychain.set(token)).toBe(true);
        expect(yield* keychain.get).toBe(token);
        yield* keychain.clear;
        expect(yield* keychain.get).toBeNull();
      }),
  );
});
