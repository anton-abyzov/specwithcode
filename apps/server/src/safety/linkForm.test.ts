import { describe, expect, it } from "@effect/vitest";
import { linkForm, namedLinkCheck } from "./linkForm.ts";

describe("named browser links", () => {
  it("reports the limits of the check and skips history and blank tabs", () => {
    expect(linkForm("https://example.org")).toBe(
      "Requested link form checked. No threat list was consulted.",
    );
    expect(namedLinkCheck(undefined)).toEqual({});
  });
  it("checks the real host even with credentials and never repeats them", () => {
    const line = linkForm("http://reader:private@аpple.example/path?secret");
    expect(line).toContain("sign-in");
    expect(line).toContain("mixes scripts");
    expect(line).toContain("HTTPS");
    expect(line).not.toMatch(/reader|private|path|secret/);
  });
  it.each(["https://xn--bcher-kva.de", "https://bücher.de"])("flags %s", (url) => {
    expect(linkForm(url)).toContain("Punycode");
  });
  it.each(["", "https://", "https://example.org/../a", "file:///a", "x".repeat(8193)])(
    "reports an inconclusive check",
    (url) => {
      expect(linkForm(url)).toContain("Could not check");
    },
  );
});
