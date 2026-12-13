import { describe, expect, it } from "@effect/vitest";

import { personalLinkIdForAccount } from "./personalLinkId.ts";

describe("the account's Persi link id (1448 D-11)", () => {
  it("is logical:percy: and the first 32 hex characters of SHA-256 of percy:<user id>", () => {
    // printf 'percy:user_test_0001' | shasum -a 256
    expect(personalLinkIdForAccount("user_test_0001")).toBe(
      "logical:percy:7035e952171cd91854deef5689d491cb",
    );
  });
});
