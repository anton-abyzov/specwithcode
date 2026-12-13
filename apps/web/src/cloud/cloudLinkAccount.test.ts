import { describe, expect, it } from "vite-plus/test";

import { isLinkedToAnotherAccount } from "./cloudLinkAccount";

describe("isLinkedToAnotherAccount", () => {
  it("is false for an unlinked or unread machine", () => {
    expect(isLinkedToAnotherAccount(null, "user_b")).toBe(false);
    expect(isLinkedToAnotherAccount({ linked: false, cloudUserId: null }, "user_b")).toBe(false);
  });

  it("is false for the account the machine is linked to", () => {
    expect(isLinkedToAnotherAccount({ linked: true, cloudUserId: "user_a" }, "user_a")).toBe(false);
  });

  it("is true when another account is signed in", () => {
    expect(isLinkedToAnotherAccount({ linked: true, cloudUserId: "user_a" }, "user_b")).toBe(true);
  });

  it("leaves a signed-out window able to turn Connect off, as before", () => {
    expect(isLinkedToAnotherAccount({ linked: true, cloudUserId: "user_a" }, null)).toBe(false);
  });

  it("does not guess for a server that does not name the account", () => {
    expect(isLinkedToAnotherAccount({ linked: true, cloudUserId: null }, "user_b")).toBe(false);
  });
});
