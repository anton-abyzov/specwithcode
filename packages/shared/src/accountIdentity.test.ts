import { describe, expect, it } from "vite-plus/test";

import { accountIdentity, maskedAccountText } from "./accountIdentity.ts";

describe("accountIdentity (1713)", () => {
  it("names the account by its masked email, like Settings > Providers", () => {
    const identity = accountIdentity({ provider: "Claude", email: "adalovelace@example.com" });
    expect(identity.text).toBe("ad••••ce@ex••••le.com");
    expect(identity.kind).toBe("email");
    expect(identity.matchKey).toBe("adalovelace@example.com");
  });

  it("never prints an email in full, even one typed as a name or a login", () => {
    const identity = accountIdentity({
      name: "adalovelace@example.com",
      login: "jane.doe@work.example",
      provider: "Claude",
    });
    expect(identity.text).toBe("ad••••ce@ex••••le.com");
    expect(identity.text).not.toContain("adalovelace");
    expect(maskedAccountText("broken@")).toBeNull();
    expect(maskedAccountText("octocat")).toBe("octocat");
  });
});
