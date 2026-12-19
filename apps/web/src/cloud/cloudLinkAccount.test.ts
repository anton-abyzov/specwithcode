import { describe, expect, it } from "vite-plus/test";

import {
  isLinkedToAnotherAccount,
  LINKED_TO_ANOTHER_ACCOUNT_CHOICES,
  SHARE_A_COMPUTER_GUIDE_URL,
} from "./cloudLinkAccount";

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

describe("LINKED_TO_ANOTHER_ACCOUNT_CHOICES (1736)", () => {
  it("names the three ways out, with the guide on the shared-computer one", () => {
    expect(LINKED_TO_ANOTHER_ACCOUNT_CHOICES.map((choice) => choice.title)).toEqual([
      "Sign in with that account",
      "This is my computer and I changed accounts",
      "Someone else uses this computer too",
    ]);
    expect(LINKED_TO_ANOTHER_ACCOUNT_CHOICES.map((choice) => choice.href ?? null)).toEqual([
      null,
      null,
      SHARE_A_COMPUTER_GUIDE_URL,
    ]);
    expect(SHARE_A_COMPUTER_GUIDE_URL).toMatch(/\/docs\/user\/share-a-computer\.md$/);
  });

  it("tells a person who changed accounts how to really remove the link", () => {
    const changed = LINKED_TO_ANOTHER_ACCOUNT_CHOICES[1]!.description;
    // Turning off remote access alone keeps the link while phone notifications stay on.
    expect(changed).toContain(
      "turn off both Persi remote access and activity for phone notifications",
    );
    expect(changed).toContain("Deregister this machine under Manage account > Machines");
  });
});
