import { expect, it } from "@effect/vitest";
import { linkSigner } from "./linkSigning.ts";
it("separates purposes, keys and grants and checks the signed expiry", () => {
  const id = "a".repeat(32),
    other = "b".repeat(32);
  const signer = linkSigner(Buffer.alloc(32, 1));
  const token = signer.token(id),
    unlock = signer.unlock(id, 30);
  const frame = signer.frame(id, 43200030);
  expect(signer.expiry(id, frame, 31, "frame")).toBe(43200030);
  expect(signer.expiry(id, frame, 31)).toBeNull();
  expect(signer.expiry(id, unlock, 31, "frame")).toBeNull();
  expect(signer.expiry(other, frame, 31, "frame")).toBeNull();
  expect(signer.verify(token)).toBe(id);
  expect(signer.verify(token.replace(id, other))).toBeNull();
  expect(linkSigner(Buffer.alloc(32, 2)).verify(token)).toBeNull();
  expect(signer.expiry(id, unlock, 31)).toBe(43200030);
  for (const bad of [
    unlock.replace("30.", "31."),
    "43200030." + token.split(".")[1],
    token,
    "invalid",
  ])
    expect(signer.expiry(id, bad, 31)).toBeNull();
  expect(signer.expiry(other, unlock, 31)).toBeNull();
  expect(signer.expiry(id, unlock, 43200030)).toBeNull();
  expect(signer.verify(id + "." + unlock.split(".")[1])).toBeNull();
});
