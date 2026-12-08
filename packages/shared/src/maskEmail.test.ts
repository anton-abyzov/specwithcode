import { describe, expect, it } from "vite-plus/test";

import { maskEmail } from "./maskEmail.ts";

describe("maskEmail", () => {
  it("keeps two letters at each end of a long name and recognized mailbox domains", () => {
    expect(maskEmail("antonabyzov@gmail.com")).toBe("an••••ov@gmail.com #252c5e3b");
    expect(maskEmail("marketing@easychamp.com")).toBe("ma••••ng@ea••••mp.com #379029b6");
  });

  it("shows one character of a 1 or 2 character name", () => {
    expect(maskEmail("a@gmail.com")).toBe("a••••@gmail.com #75f4499b");
    expect(maskEmail("an@gmail.com")).toBe("a••••@gmail.com #96819b29");
  });

  it("shows the first and last character of a 3 to 5 character name", () => {
    expect(maskEmail("bob@gmail.com")).toBe("b••••b@gmail.com #300db02d");
    expect(maskEmail("anton@gmail.com")).toBe("a••••n@gmail.com #dc007d8c");
    expect(maskEmail("abcdef@gmail.com")).toBe("ab••••ef@gmail.com #6c8eed16");
  });

  it("uses the same mask whatever the name's length", () => {
    expect(maskEmail("abcdefghijklmnopqrstuvwxyz@x.io")).toBe("ab••••yz@••••.io #6372157f");
  });

  it("masks a plus tag with the name", () => {
    expect(maskEmail("anton+work@gmail.com")).toBe("an••••rk@gmail.com #66c58e06");
    expect(maskEmail("a+b@gmail.com")).toBe("a••••b@gmail.com #c9dc7b85");
  });

  it("hides subdomains and preserves compound suffixes", () => {
    expect(maskEmail("jane.doe@mail.eng.example.co.uk")).toBe(
      "ja••••oe@••••.ex••••le.co.uk #4d449ba9",
    );
    expect(maskEmail("Jane@Example.COM")).toBe("J••••e@ex••••le.com #8c87b489");
  });

  it("recognizes only exact public mailbox domains", () => {
    expect(maskEmail("alice@GMAIL.COM")).toBe("a••••e@GMAIL.COM #0beaac69");
    expect(maskEmail("alice@staff.gmail.com")).toBe("a••••e@••••.g••••l.com #8e2c0d25");
    expect(maskEmail("alice@olympus.com")).toBe("a••••e@ol••••us.com #f47d19b0");
    expect(maskEmail("alice@xy.co.uk")).toBe("a••••e@••••.co.uk #ffad171c");
    expect(maskEmail("alice@internal")).toBe("a••••e@•••• #8482bacc");
  });

  it("distinguishes identical masks across independent account reads", () => {
    const first = maskEmail("anton@examplestore.com");
    const second = maskEmail("aaron@exampleware.com");
    expect(first?.split(" #")[0]).toBe(second?.split(" #")[0]);
    expect(first).not.toBe(second);
    expect(maskEmail("  anton@EXAMPLESTORE.COM ")).toBe(first);
  });

  it("trims surrounding space", () => {
    expect(maskEmail("  antonabyzov@gmail.com \n")).toBe("an••••ov@gmail.com #252c5e3b");
  });

  it("splits on the last @ of a quoted name", () => {
    expect(maskEmail('"a@b"@example.com')).toBe('"••••"@ex••••le.com #4c23f530');
  });

  it("counts characters, not UTF-16 units", () => {
    expect(maskEmail("😀ab@x.io")).toBe("😀••••b@••••.io #e934ac7a");
  });

  it("returns null for anything that is not an email", () => {
    expect(maskEmail(undefined)).toBeNull();
    expect(maskEmail(null)).toBeNull();
    expect(maskEmail("")).toBeNull();
    expect(maskEmail("   ")).toBeNull();
    expect(maskEmail("octocat")).toBeNull();
    expect(maskEmail("@gmail.com")).toBeNull();
    expect(maskEmail("anton@")).toBeNull();
    expect(maskEmail("anton abyzov@gmail.com")).toBeNull();
  });
});
