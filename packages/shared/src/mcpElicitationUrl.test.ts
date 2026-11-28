import { describe, expect, it } from "vite-plus/test";

import {
  checkMcpElicitationUrl,
  MCP_ELICITATION_URL_MAX_LENGTH,
  registrableDomainOf,
} from "./mcpElicitationUrl.ts";

const link = (raw: string) => {
  const checked = checkMcpElicitationUrl(raw);
  if (!checked.ok) throw new Error(`refused: ${checked.reason}`);
  return checked.link;
};

describe("checkMcpElicitationUrl", () => {
  it("keeps an https link exactly as the server sent it", () => {
    const raw = "https://GitHub.com/login/device?code=AB%2FCD#step-2";
    const checked = link(raw);
    expect(checked.url).toBe(raw);
    expect(checked.scheme).toBe("https");
    expect(checked.host).toBe("github.com");
    expect(checked.registrableDomain).toBe("github.com");
    expect(checked.warnings).toEqual([]);
  });

  it("refuses links that are not http or https", () => {
    for (const raw of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,hi",
      "vscode://open",
      "ftp://example.com/",
      "mailto:a@example.com",
    ])
      expect(checkMcpElicitationUrl(raw)).toEqual({ ok: false, reason: "scheme" });
  });

  it("refuses user info, even empty, before the host", () => {
    for (const raw of [
      "https://github.com@evil.example/login",
      "https://user:pass@example.com/",
      "https://@example.com/",
    ])
      expect(checkMcpElicitationUrl(raw)).toEqual({ ok: false, reason: "user-info" });
    // An @ after the host is part of the path or query, not user info.
    expect(link("https://example.com/users/@me?to=a@b.example").registrableDomain).toBe(
      "example.com",
    );
  });

  it("refuses what does not parse, and links that are too long", () => {
    for (const raw of ["", "not a url", "https://", 42, null])
      expect(checkMcpElicitationUrl(raw)).toEqual({ ok: false, reason: "unparseable" });
    expect(
      checkMcpElicitationUrl(`https://example.com/${"a".repeat(MCP_ELICITATION_URL_MAX_LENGTH)}`),
    ).toEqual({ ok: false, reason: "too-long" });
  });

  it("warns on Punycode and shows the decoded host", () => {
    // A Cyrillic "а" in "аpple.com": the parser turns it into Punycode.
    const checked = link("https://аpple.com/sign-in");
    expect(checked.host).toBe("xn--pple-43d.com");
    expect(checked.displayHost).toBe("аpple.com");
    expect(checked.warnings).toEqual(["punycode", "mixed-script"]);
    expect(link("https://xn--bcher-kva.example/").displayHost).toBe("bücher.example");
    // An all-Cyrillic host is Punycode but does not mix scripts.
    expect(link("https://пример.рф/").warnings).toEqual(["punycode"]);
  });

  it("does not count Japanese or Korean as mixed scripts", () => {
    expect(link("https://東京タワー.jp/").warnings).toEqual(["punycode"]);
  });

  it("warns on plain http except for a loopback host", () => {
    expect(link("http://example.com/").warnings).toEqual(["not-https"]);
    for (const raw of [
      "http://localhost:8080/callback",
      "http://127.0.0.1:3000/",
      "http://[::1]:8000/",
      "http://app.localhost/",
    ])
      expect(link(raw).warnings).toEqual([]);
  });

  it("refuses a link that would not go where it reads (1498 review)", () => {
    for (const raw of [
      // Resolved against the page it is on, not to example.test.
      "https:example.test/sign-in",
      "HTTPS:example.test",
      "https:/example.test/",
      "https:\\\\evil.example/x",
      "https://\\evil.example/x",
      "https://good.example\\@evil.example/",
      " https://example.com/",
      "https://example.com/ ",
      "https://exa\tmple.com/",
      "https://example.com/a\nb",
      "https://example.com/\u007f",
      // No host right after `//` (1498 review round 2).
      "https:///@example.test/",
      "https:///example.test/",
      "https://?q=example.test",
      // Dot segments are folded away on opening (round 3).
      "https://example.com/account/%2e%2e/login",
      "https://example.com/account/../login",
      "https://example.com/./login",
      "https://example.com/a/%2E/b",
      // Bidirectional controls reorder the shown text (round 4).
      "https://example.com/\u202egnp.exe",
      "https://example.com/a\u2066b\u2069",
      "https://example.com/\u200f",
      // Invisible characters hide part of the shown link (round 5).
      "https://example.test/a\u2028b",
      "https://example.test/a\u2029b",
      "https://example.test/a\u200db",
      "https://example.test/a\u200bb",
      "https://example.test/a\u2060b",
      "https://example.test/a\ufeffb",
      "https://example.test/a\u00adb",
      "https://example.test/a\u200cb",
      "https://example.test/?q=a\u200db",
    ])
      expect(checkMcpElicitationUrl(raw)).toEqual({ ok: false, reason: "unparseable" });
    // A valid IDN may hold a join control (round 6): it is shown in ASCII.
    for (const raw of [
      "https://\u0645\u06cc\u200c\u0631\u0648\u0645.example/",
      "https://xn--11b2ezcw70k.example/",
    ]) {
      const shown = link(raw);
      expect(shown.displayHost).toBe(shown.host);
      expect(shown.host).toMatch(/^xn--[a-z0-9-]+\.example$/);
      expect(shown.warnings).toContain("punycode");
      expect(shown.url).toBe(raw);
    }
    // A lookalike keeps its warning when the host is shown in ASCII.
    expect(
      link("https://g\u0456thub.\u0645\u06cc\u200c\u0631\u0648\u0645.example/").warnings,
    ).toContain("mixed-script");
    expect(link("HTTPS://Example.com/a").host).toBe("example.com");
    // Dots inside a segment, in the query or in the fragment are not segments.
    for (const raw of [
      "https://example.com/v1.2/..config",
      "https://example.com/a?next=/../b",
      "https://example.com/a#/../b",
    ])
      expect(link(raw).url).toBe(raw);
  });

  it("finds the registrable domain", () => {
    expect(registrableDomainOf("a.b.example.com")).toBe("example.com");
    expect(registrableDomainOf("login.example.co.uk")).toBe("example.co.uk");
    expect(registrableDomainOf("evil.github.io")).toBe("evil.github.io");
    expect(registrableDomainOf("tenant.gitlab.io")).toBe("tenant.gitlab.io");
    expect(registrableDomainOf("shop.myshopify.com")).toBe("shop.myshopify.com");
    expect(registrableDomainOf("svc-abc.a.run.app")).toBe("svc-abc.a.run.app");
    expect(registrableDomainOf("api.svc-abc.a.run.app")).toBe("svc-abc.a.run.app");
    expect(registrableDomainOf("svc.region.mtls.run.app")).toBe("svc.region.mtls.run.app");
    expect(registrableDomainOf("example.com.")).toBe("example.com");
    expect(registrableDomainOf("localhost")).toBe("localhost");
    expect(registrableDomainOf("192.168.1.10")).toBe("192.168.1.10");
    expect(registrableDomainOf("[::1]")).toBe("[::1]");
    expect(link("https://accounts.google.com.evil.example/").registrableDomain).toBe(
      "evil.example",
    );
  });
});
