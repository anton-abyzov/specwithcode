import { describe, expect, it } from "vite-plus/test";

import { loginKeychainReachable } from "./keychainSecrets.ts";

describe("loginKeychainReachable", () => {
  const home = () => "/Users/person";

  it("is reachable from the account's own home folder", () => {
    expect(loginKeychainReachable({ HOME: "/Users/person" }, home)).toBe(true);
    expect(loginKeychainReachable({ HOME: "/Users/person/" }, home)).toBe(true);
    expect(loginKeychainReachable({}, home)).toBe(true);
  });

  it("is unreachable when HOME points at a scratch folder", () => {
    expect(loginKeychainReachable({ HOME: "/tmp/studio-slack-abc/home" }, home)).toBe(false);
  });

  it("is unreachable when the account's home folder cannot be read", () => {
    expect(
      loginKeychainReachable({ HOME: "/Users/person" }, () => {
        throw new Error("no passwd entry");
      }),
    ).toBe(false);
  });
});
