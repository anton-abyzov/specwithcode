import { describe, expect, it } from "@effect/vitest";
import { appAncestors, pageHeaders, wrapperDocument, wrapperHeaders } from "./snapshotPolicy.ts";

describe("snapshot containment", () => {
  const ancestors = appAncestors([
    "https://dev.example",
    "*",
    "https://bad.example/path",
    "data:text/html,",
  ]);
  const inner = new URL("https://app.example/api/snapshots/view/test/page/snapshot.html");
  it.each([false, true])("restricts both documents with scripts=%s", (scripts) => {
    expect(ancestors).toBe("'self' studio://app studio-dev://app https://dev.example");
    const wrapper = wrapperHeaders(inner, ancestors);
    const page = pageHeaders(scripts, ancestors);
    for (const headers of [wrapper, page]) {
      expect(headers).toMatchObject({
        "cache-control": "private, no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        "cross-origin-resource-policy": "same-origin",
        "permissions-policy": "camera=(), microphone=(), geolocation=()",
      });
      expect(headers["content-security-policy"].split("; ")).toEqual(
        expect.arrayContaining([
          "default-src 'none'",
          "base-uri 'none'",
          "form-action 'none'",
          "frame-ancestors " + ancestors,
        ]),
      );
    }
    expect(wrapper["content-security-policy"]).toContain("frame-src " + inner.href + ";");
    expect(page["content-security-policy"].split("; ")).toEqual(
      expect.arrayContaining([
        scripts ? "sandbox allow-scripts" : "sandbox",
        scripts ? "script-src 'unsafe-inline'" : "script-src 'none'",
        "connect-src 'none'",
        "frame-src 'none'",
        "worker-src 'none'",
      ]),
    );
    const html = wrapperDocument('"><script>bad()</script>', inner, scripts);
    expect(html).not.toContain("<script>");
    expect(html).toContain('sandbox="' + (scripts ? "allow-scripts" : "") + '"');
    expect(html).not.toContain("allow-same-origin");
  });
});
