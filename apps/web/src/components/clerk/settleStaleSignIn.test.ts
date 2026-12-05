import { describe, expect, it, vi } from "vite-plus/test";

import { settleStaleSignIn, type StaleSignInClerk } from "./settleStaleSignIn";

function fakeClerk(
  verification: { status?: string; error?: { code: string } } | null,
  signUpResult: { status: string; createdSessionId: string | null } | Error = {
    status: "complete",
    createdSessionId: "sess_new",
  },
) {
  const signInCreate = vi.fn(async () => ({}));
  const signUpCreate = vi.fn(async () => {
    if (signUpResult instanceof Error) throw signUpResult;
    return signUpResult;
  });
  const setActive = vi.fn(async () => {});
  const clerk: StaleSignInClerk = {
    client: {
      signIn: { firstFactorVerification: verification, create: signInCreate },
      signUp: { create: signUpCreate },
    },
    setActive,
  };
  return { clerk, signInCreate, signUpCreate, setActive };
}

const NEW_IDENTITY = {
  status: "transferable",
  error: { code: "external_account_not_found" },
};

describe("settleStaleSignIn", () => {
  it("leaves a clean attempt alone", async () => {
    const fake = fakeClerk(null);
    expect(await settleStaleSignIn(fake.clerk, { recent: true })).toBe("none");
    expect(fake.signInCreate).not.toHaveBeenCalled();
    expect(fake.signUpCreate).not.toHaveBeenCalled();
  });

  it("creates the account from a recent new Google or Apple identity and signs in", async () => {
    const fake = fakeClerk(NEW_IDENTITY);
    expect(await settleStaleSignIn(fake.clerk, { recent: true })).toBe("signed-up");
    expect(fake.signUpCreate).toHaveBeenCalledWith({ transfer: true });
    expect(fake.setActive).toHaveBeenCalledWith({ session: "sess_new" });
    expect(fake.signInCreate).not.toHaveBeenCalled();
  });

  it("never finishes an attempt this window did not start recently", async () => {
    const fake = fakeClerk(NEW_IDENTITY);
    expect(await settleStaleSignIn(fake.clerk, { recent: false })).toBe("cleared");
    expect(fake.signUpCreate).not.toHaveBeenCalled();
    expect(fake.setActive).not.toHaveBeenCalled();
    expect(fake.signInCreate).toHaveBeenCalledWith({});
  });

  it("clears the attempt when the account needs more steps, so the modal opens clean", async () => {
    const fake = fakeClerk(NEW_IDENTITY, {
      status: "missing_requirements",
      createdSessionId: null,
    });
    expect(await settleStaleSignIn(fake.clerk, { recent: true })).toBe("cleared");
    expect(fake.setActive).not.toHaveBeenCalled();
    expect(fake.signInCreate).toHaveBeenCalledWith({});
  });

  it("clears the attempt when creating the account fails", async () => {
    const fake = fakeClerk(NEW_IDENTITY, new Error("network"));
    expect(await settleStaleSignIn(fake.clerk, { recent: true })).toBe("cleared");
    expect(fake.signInCreate).toHaveBeenCalledWith({});
  });

  it("clears any other failed attempt", async () => {
    const fake = fakeClerk({ status: "failed", error: { code: "oauth_access_denied" } });
    expect(await settleStaleSignIn(fake.clerk, { recent: true })).toBe("cleared");
    expect(fake.signUpCreate).not.toHaveBeenCalled();
    expect(fake.signInCreate).toHaveBeenCalledWith({});
  });

  it("does nothing before Clerk has a client", async () => {
    expect(await settleStaleSignIn({ client: null, setActive: vi.fn() }, { recent: true })).toBe(
      "none",
    );
  });
});
