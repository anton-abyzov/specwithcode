import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("electron", () => ({ systemPreferences: {}, screen: {} }));
vi.mock("../permissions/currentPermissions.ts", () => ({ currentPermissions: vi.fn() }));

const { screenControlStatusReader } = await import("./ScreenControlDeps.ts");

const reader = (input: { helper?: boolean; here?: boolean; probe?: boolean }) => {
  let now = 0;
  const state = {
    helper: input.helper ?? true,
    here: input.here ?? false,
    probe: input.probe ?? false,
    probes: 0,
  };
  const read = screenControlStatusReader({
    helperReady: () => state.helper,
    trustedHere: () => state.here,
    probe: async () => {
      state.probes += 1;
      return state.probe;
    },
    now: () => now,
  });
  return { read, state, wait: (ms: number) => (now += ms) };
};

describe("whether this Mac can be controlled", () => {
  it("is unknown before the first check, then ready with the helper and Accessibility", async () => {
    const { read, state } = reader({ here: true });
    expect(read.last()).toBeUndefined();
    expect(await read.status()).toBeNull();
    expect(read.last()).toBeNull();
    expect(state.probes).toBe(0);
  });

  it("names a missing helper before Accessibility", async () => {
    const { read } = reader({ helper: false, here: false });
    expect(await read.status()).toBe("helper_missing");
  });

  it("asks a fresh process at most every ten seconds while this one says no", async () => {
    const { read, state, wait } = reader({});
    expect(await read.status()).toBe("accessibility");
    expect(await read.status()).toBe("accessibility");
    expect(state.probes).toBe(1);
    state.probe = true;
    wait(9_000);
    expect(await read.status()).toBe("accessibility");
    wait(1_000);
    expect(await read.status()).toBeNull();
    expect(state.probes).toBe(2);
  });

  it("sees a grant this process reads at once, without waiting for the next probe", async () => {
    const { read, state } = reader({});
    expect(await read.status()).toBe("accessibility");
    state.here = true;
    expect(await read.status()).toBeNull();
  });
});
