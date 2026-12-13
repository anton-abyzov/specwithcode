import { describe, expect, it } from "@effect/vitest";

import { ownerLogin, parseGitHubHttpsRemote, pushAuthFixHint } from "./gitHubPushAccount.ts";

describe("parseGitHubHttpsRemote", () => {
  it("reads host and owner from https GitHub remotes", () => {
    expect(parseGitHubHttpsRemote("https://github.com/anton-abyzov/specweave-umb.git")).toEqual({
      host: "github.com",
      owner: "anton-abyzov",
    });
    expect(parseGitHubHttpsRemote("https://acme.ghe.com/Acme/repo")).toBeNull();
    expect(parseGitHubHttpsRemote("https://github.com:8443/Acme/repo")).toBeNull();
  });

  it("rejects SSH, other hosts and malformed values", () => {
    expect(parseGitHubHttpsRemote("git@github.com:anton-abyzov/repo.git")).toBeNull();
    expect(parseGitHubHttpsRemote("ssh://git@github.com/anton-abyzov/repo.git")).toBeNull();
    expect(parseGitHubHttpsRemote("https://gitlab.com/anton-abyzov/repo.git")).toBeNull();
    expect(parseGitHubHttpsRemote("https://github.com/anton-abyzov")).toBeNull();
    expect(parseGitHubHttpsRemote("not a url")).toBeNull();
    expect(parseGitHubHttpsRemote(null)).toBeNull();
  });
});

describe("pushAuthFixHint", () => {
  const logins = [
    { login: "abycrash", active: true },
    { login: "anton-abyzov", active: false },
  ];

  it("names the refused login and the owner-named one", () => {
    const hint = pushAuthFixHint({
      owner: "anton-abyzov",
      logins,
      hasCredentialHelper: true,
    });
    expect(hint).toContain('gh login "abycrash"');
    expect(hint).toContain('"anton-abyzov"');
    expect(hint).not.toContain("gh auth switch");
  });

  it("matches the owner case-insensitively in gh's spelling", () => {
    expect(ownerLogin(logins, "ANTON-ABYZOV")?.login).toBe("anton-abyzov");
  });
});
