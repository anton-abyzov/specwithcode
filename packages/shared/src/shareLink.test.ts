import { expect, it } from "@effect/vitest";
import { parseShareLink, shareLink } from "./shareLink.ts";
it("accepts only a canonical HTTPS wrapper, never an unlock or nested resource", () => {
  const token = "a".repeat(32) + "." + "b".repeat(64);
  const origin = "https://example.test";
  const url = shareLink(origin, token);
  expect(parseShareLink(url)).toEqual({ origin, token });
  for (const bad of [
    url + "u/private/f/doc",
    url + "?open=a",
    url + "#secret",
    url.replace("https", "http"),
    url.replace("example", "user@example"),
    url.replace("/s/", "/other/../s/"),
    url.slice(0, -2) + "/",
  ])
    expect(parseShareLink(bad)).toBeNull();
});
