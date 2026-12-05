import { act } from "react";
import { create } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const clerk = vi.hoisted(() => ({
  value: null as unknown,
}));
vi.mock("@clerk/react", () => ({ useClerk: () => clerk.value }));
vi.mock("../../env", () => ({ isElectron: true }));

import { CONNECT_SIGN_IN_STARTED_KEY } from "../../cloud/connectSignInStarted";
import { useStudioConnectAuthPrompt } from "./useStudioConnectAuthPrompt";

type Prompt = ReturnType<typeof useStudioConnectAuthPrompt>;

function fakeClerk(verification: { status: string; error?: { code: string } } | null) {
  let releaseCreate: () => void = () => {};
  const value = {
    client: {
      signIn: {
        id: verification ? "sia_1" : undefined,
        firstFactorVerification: verification,
        reload: vi.fn(async () => ({})),
        create: vi.fn(
          () =>
            new Promise((resolve) => {
              releaseCreate = () => resolve({});
            }),
        ),
      },
      signUp: {
        create: vi.fn(async () => ({ status: "complete", createdSessionId: "sess_new" })),
      },
    },
    setActive: vi.fn(async () => {}),
    openSignIn: vi.fn(),
  };
  return { value, release: () => releaseCreate() };
}

function renderPrompt(): Prompt {
  let prompt: Prompt | null = null;
  function Probe() {
    prompt = useStudioConnectAuthPrompt();
    return null;
  }
  act(() => {
    create(<Probe />);
  });
  return prompt!;
}

const store = new Map<string, string>();
const flush = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));

beforeEach(() => {
  store.clear();
  vi.stubGlobal("window", {
    location: { href: "studio://app/#/" },
    sessionStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const NEW_IDENTITY = { status: "transferable", error: { code: "external_account_not_found" } };
const startedNote = (origin: string) =>
  JSON.stringify({
    origin,
    at: Date.now() - 60_000,
    ...(origin === "renew" ? { renewing: "user_a" } : {}),
  });

describe("useStudioConnectAuthPrompt", () => {
  it("opens the combined sign-in-or-up modal", async () => {
    const fake = fakeClerk(null);
    clerk.value = fake.value;
    renderPrompt().openAuthPrompt();
    await flush();
    expect(fake.value.openSignIn).toHaveBeenCalledWith(
      expect.objectContaining({ withSignUp: true }),
    );
    expect(store.has(CONNECT_SIGN_IN_STARTED_KEY)).toBe(true);
  });

  it("ignores a second press while the first settles, so an old attempt never counts as recent", async () => {
    const fake = fakeClerk(NEW_IDENTITY);
    clerk.value = fake.value;
    const prompt = renderPrompt();
    prompt.openAuthPrompt();
    prompt.openAuthPrompt();
    await flush();
    fake.release();
    await flush();
    expect(fake.value.client.signUp.create).not.toHaveBeenCalled();
    expect(fake.value.client.signIn.create).toHaveBeenCalledTimes(1);
    expect(fake.value.openSignIn).toHaveBeenCalledTimes(1);
  });

  it("finishes a recent new Google or Apple attempt this window started", async () => {
    const fake = fakeClerk(NEW_IDENTITY);
    clerk.value = fake.value;
    store.set(CONNECT_SIGN_IN_STARTED_KEY, startedNote("setup"));
    renderPrompt().openSetupAuthPrompt();
    await flush();
    expect(fake.value.setActive).toHaveBeenCalledWith({ session: "sess_new" });
    expect(fake.value.openSignIn).not.toHaveBeenCalled();
    expect(JSON.parse(store.get(CONNECT_SIGN_IN_STARTED_KEY)!).origin).toBe("setup");
  });

  it("never creates an account while renewing one", async () => {
    const fake = fakeClerk(NEW_IDENTITY);
    clerk.value = fake.value;
    store.set(CONNECT_SIGN_IN_STARTED_KEY, startedNote("renew"));
    renderPrompt().openRenewAuthPrompt("user_a");
    await flush();
    fake.release();
    await flush();
    expect(fake.value.client.signUp.create).not.toHaveBeenCalled();
    expect(fake.value.openSignIn).toHaveBeenCalledTimes(1);
  });

  it("leaves no note when the old attempt cannot be cleared", async () => {
    const fake = fakeClerk(NEW_IDENTITY);
    fake.value.client.signIn.create = vi.fn(async () => {
      throw new Error("network");
    });
    clerk.value = fake.value;
    store.set(CONNECT_SIGN_IN_STARTED_KEY, startedNote("app"));
    fake.value.client.signUp.create = vi.fn(async () => {
      throw new Error("network");
    });
    renderPrompt().openAuthPrompt();
    await flush();
    expect(store.has(CONNECT_SIGN_IN_STARTED_KEY)).toBe(false);
    expect(fake.value.openSignIn).toHaveBeenCalledTimes(1);
  });

  it("leaves no note when finishing fails after the note was written for another origin", async () => {
    const fake = fakeClerk(NEW_IDENTITY);
    fake.value.setActive = vi.fn(async () => {
      throw new Error("network");
    });
    fake.value.client.signIn.create = vi.fn(async () => {
      throw new Error("network");
    });
    clerk.value = fake.value;
    store.set(CONNECT_SIGN_IN_STARTED_KEY, startedNote("setup"));
    renderPrompt().openAuthPrompt();
    await flush();
    expect(fake.value.client.signUp.create).toHaveBeenCalledTimes(1);
    expect(store.has(CONNECT_SIGN_IN_STARTED_KEY)).toBe(false);
  });
});
