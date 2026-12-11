import * as NodeCryptoLayer from "@effect/platform-node/NodeCrypto";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { accountPhoneIdentity, normalizePhoneIdentity, phoneGroupOf } from "./PhoneIdentity.ts";

const HINT = "a".repeat(64);

describe("PhoneIdentity", () => {
  it("accepts only 64 lowercase hex characters", () => {
    expect(normalizePhoneIdentity(HINT)).toBe(HINT);
    expect(normalizePhoneIdentity("0123456789abcdef".repeat(4))).toBe("0123456789abcdef".repeat(4));
    expect(normalizePhoneIdentity(undefined)).toBeUndefined();
    expect(normalizePhoneIdentity("")).toBeUndefined();
    expect(normalizePhoneIdentity("A".repeat(64))).toBeUndefined();
    expect(normalizePhoneIdentity("a".repeat(63))).toBeUndefined();
    expect(normalizePhoneIdentity("a".repeat(65))).toBeUndefined();
    expect(normalizePhoneIdentity(`${"a".repeat(63)}g`)).toBeUndefined();
    expect(normalizePhoneIdentity(` ${"a".repeat(63)}`)).toBeUndefined();
    expect(normalizePhoneIdentity(`${HINT}\n`)).toBeUndefined();
    expect(normalizePhoneIdentity(null)).toBeUndefined();
    expect(normalizePhoneIdentity(`  ${HINT}  `)).toBeUndefined();
  });

  it.effect("hashes the hint with the account, so accounts never share a value", () =>
    Effect.gen(function* () {
      const first = yield* accountPhoneIdentity("user-1", HINT);
      const second = yield* accountPhoneIdentity("user-2", HINT);
      expect(first).toBe("797c63d774158d0662a7fed581b482b0d641ec85bf974c3b49c2d250fbf754cf");
      expect(second).toBe("2387d5c3997ce115ae7d8def10a4eefca3368d55d3a392a791e7953aa99eb0fb");
      expect(first).not.toBe(HINT);
    }).pipe(Effect.provide(NodeCryptoLayer.layer)),
  );

  it("returns a 16-character group, or null without a stored value", () => {
    expect(phoneGroupOf("797c63d774158d0662a7fed581b482b0d641ec85bf974c3b49c2d250fbf754cf")).toBe(
      "797c63d774158d06",
    );
    expect(phoneGroupOf(null)).toBeNull();
    expect(phoneGroupOf(undefined)).toBeNull();
  });
});
