import { describe, expect, it, vi } from "vite-plus/test";

import type { ScreenControlLink, ScreenControlStart } from "./screenControl.logic.ts";

const fs = vi.hoisted(() => ({ version: 1, executable: true, trusted: true }));
vi.mock("electron", () => ({
  systemPreferences: { isTrustedAccessibilityClient: vi.fn(() => fs.trusted) },
  screen: {},
}));
vi.mock("../permissions/currentPermissions.ts", () => ({
  currentPermissions: vi.fn(async () => ({ accessibility: fs.trusted })),
}));
vi.mock("node:fs", () => ({
  constants: { X_OK: 1 },
  accessSync: () => {},
  statSync: () => ({ isFile: () => fs.executable, ino: fs.version }),
}));
vi.mock("./ScreenControlHelper.ts", () => ({
  SCREEN_CONTROL_HELPER_NAME: "mock-control",
  probeScreenControlHelper: vi.fn(),
  startScreenControlHelper: vi.fn(),
  releaseWithFreshHelper: vi.fn(),
  relockWithFreshHelper: vi.fn(),
}));

const { screenControlStatusReader, makeScreenControlDeps } = await import("./ScreenControlDeps.ts");
const {
  probeScreenControlHelper,
  startScreenControlHelper,
  releaseWithFreshHelper,
  relockWithFreshHelper,
} = await import("./ScreenControlHelper.ts");
const { liveControlGate } = await import("../window/liveControlGate.ts");
const { systemPreferences } = await import("electron");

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

const remote = () => {
  vi.stubGlobal("process", { ...process, getSystemVersion: () => "26.0" });
  try {
    return makeScreenControlDeps({
      isPackaged: true,
      resourcesPath: "/mock",
      rootDir: "/mock",
      now: () => 0,
    });
  } finally {
    vi.unstubAllGlobals();
  }
};

const events = { onBlocked: vi.fn(), onExit: vi.fn() };

const linkFor = (stop: () => Promise<void>, lockScreen = false): ScreenControlLink => ({
  post: vi.fn(),
  release: async () => true,
  action: vi.fn(),
  rescues: true,
  lockScreen,
  configure: vi.fn(),
  unlock: async () => ({ ok: false }),
  relock: async () => false,
  leaveUnlocked: async () => false,
  lockState: async () => null,
  keepAlive: vi.fn(),
  stop,
});

describe("checking the installed helper before offering lock controls", () => {
  it("shares one probe, reserves no controller, and drops gate 3 after a helper downgrade", async () => {
    const controls = remote();
    const ready = Promise.withResolvers<boolean>();
    const probe = vi
      .mocked(probeScreenControlHelper)
      .mockClear()
      .mockReturnValueOnce(ready.promise)
      .mockResolvedValueOnce(false);
    expect(controls.lockScreen).toBe(false);
    const both = Promise.all([controls.status(), controls.status()]);
    await vi.waitFor(() => expect(probe).toHaveBeenCalledTimes(1));
    expect(controls.lockScreen).toBe(false);
    expect(liveControlGate.begin()).toBe(true);
    liveControlGate.end();
    ready.resolve(true);
    expect(await both).toEqual([null, null]);
    expect(controls.lockScreen).toBe(true);
    await controls.status();
    expect(probe).toHaveBeenCalledTimes(1);
    fs.version += 1;
    const downgraded = controls.status();
    expect(controls.lockScreen).toBe(false);
    expect(await downgraded).toBeNull();
    expect(controls.lockScreen).toBe(false);
    expect(probe).toHaveBeenCalledTimes(2);
    expect(systemPreferences.isTrustedAccessibilityClient).toHaveBeenCalledWith(false);
    expect(systemPreferences.isTrustedAccessibilityClient).not.toHaveBeenCalledWith(true);
  });

  it("never enables a stale result, and retries a failed probe without blocking ordinary control", async () => {
    const controls = remote();
    const ready = Promise.withResolvers<boolean>();
    const probe = vi
      .mocked(probeScreenControlHelper)
      .mockClear()
      .mockReturnValueOnce(ready.promise)
      .mockRejectedValueOnce(new Error("no helper"))
      .mockResolvedValueOnce(true);
    const old = controls.status();
    await vi.waitFor(() => expect(probe).toHaveBeenCalledTimes(1));
    fs.version += 1;
    ready.resolve(true);
    await old;
    expect(controls.lockScreen).toBe(false);
    await expect(controls.status()).resolves.toBeNull();
    expect(controls.lockScreen).toBe(false);
    await controls.status();
    expect(controls.lockScreen).toBe(true);
    expect(probe).toHaveBeenCalledTimes(3);
  });

  it("does not spawn a helper without its executable or Accessibility", async () => {
    const controls = remote();
    const probe = vi.mocked(probeScreenControlHelper).mockClear();
    try {
      fs.executable = false;
      expect(await controls.status()).toBe("helper_missing");
      expect(await controls.start(events)).toEqual({ kind: "unavailable" });
      fs.executable = true;
      fs.trusted = false;
      expect(await controls.status()).toBe("accessibility");
      expect(controls.lockScreen).toBe(false);
      expect(probe).not.toHaveBeenCalled();
    } finally {
      fs.executable = true;
      fs.trusted = true;
    }
  });
});

describe("Live Control admission on this Mac", () => {
  it("keeps a crashed controller reserved through rescue and releases it even without stop", async () => {
    vi.mocked(startScreenControlHelper).mockResolvedValueOnce({
      kind: "ok",
      link: linkFor(async () => {}, true),
    });
    const controls = remote();
    const result = await controls.start(events);
    if (result.kind !== "ok") throw new Error("helper failed to start");
    const helper = vi.mocked(startScreenControlHelper).mock.calls.at(-1)![0];
    expect(controls.lockScreen).toBe(true);
    helper.onExit({ exitedArmed: true });
    expect(liveControlGate.begin()).toBe(false);
    helper.onFinished?.();
    expect(liveControlGate.begin()).toBe(true);
    liveControlGate.end();
    await result.link.stop();
    expect(liveControlGate.begin()).toBe(true);
    liveControlGate.end();
  });

  it("keeps fresh re-lock helpers out while Live Control is active", async () => {
    const controls = remote();
    const helper = vi.mocked(relockWithFreshHelper).mockResolvedValueOnce(true);
    expect(liveControlGate.begin()).toBe(true);
    try {
      await expect(controls.relockOrphaned()).resolves.toBeNull();
      expect(helper).not.toHaveBeenCalled();
    } finally {
      liveControlGate.end();
    }
    await expect(controls.relockOrphaned()).resolves.toBe(true);
    expect(helper).toHaveBeenCalledTimes(1);
  });

  it("refuses a late remote helper, a second panel and agent operations without starting them", async () => {
    const controls = remote();
    const run = vi.fn(async () => "ran");
    expect(liveControlGate.begin()).toBe(true);
    try {
      expect(liveControlGate.active).toBe(true);
      expect(liveControlGate.begin()).toBe(false);
      await expect(controls.start(events)).resolves.toEqual({ kind: "unavailable" });
      expect(startScreenControlHelper).not.toHaveBeenCalled();
      await expect(liveControlGate.withAgent(run)).rejects.toThrow("Stop Live Control");
      expect(run).not.toHaveBeenCalled();
    } finally {
      liveControlGate.end();
    }
    await expect(liveControlGate.withAgent(run)).resolves.toBe("ran");
  });

  it("waits for all agent operations, even if one rejects or throws synchronously", async () => {
    const first = Promise.withResolvers<string>();
    const second = Promise.withResolvers<string>();
    const a = liveControlGate.withAgent(() => first.promise);
    const b = liveControlGate.withAgent(() => second.promise);
    expect(liveControlGate.begin()).toBe(false);
    first.reject(new Error("interrupted"));
    await expect(a).rejects.toThrow("interrupted");
    expect(liveControlGate.begin()).toBe(false);
    second.resolve("finished");
    await expect(b).resolves.toBe("finished");
    await expect(
      liveControlGate.withAgent(() => {
        throw new Error("failed");
      }),
    ).rejects.toThrow("failed");
    expect(liveControlGate.begin()).toBe(true);
    liveControlGate.end();
  });

  it("holds the reservation from remote start through actual exit, including a parallel rescue", async () => {
    const ready = Promise.withResolvers<ScreenControlStart>();
    const exit = Promise.withResolvers<void>();
    const rescue = Promise.withResolvers<boolean>();
    vi.mocked(startScreenControlHelper).mockReturnValueOnce(ready.promise);
    vi.mocked(releaseWithFreshHelper).mockReturnValueOnce(rescue.promise);
    const controls = remote();
    const pending = controls.start(events);
    expect(liveControlGate.begin()).toBe(false);
    ready.resolve({
      kind: "ok",
      link: linkFor(() => exit.promise),
    });
    const started = await pending;
    if (started.kind !== "ok") throw new Error("helper failed to start");
    expect(started.link.rescues).toBe(true);
    expect(liveControlGate.begin()).toBe(false);
    const stopping = started.link.stop();
    const again = started.link.stop();
    const releasing = controls.releaseOrphaned({ keys: ["KeyA"], buttons: [] });
    controls.controlled(false);
    expect(liveControlGate.begin()).toBe(false);
    exit.resolve();
    await Promise.all([stopping, again]);
    expect(liveControlGate.begin()).toBe(false);
    rescue.resolve(true);
    await releasing;
    expect(liveControlGate.begin()).toBe(true);
    liveControlGate.end();
  });

  it("retires the reservation even when the exit promise reports an error", async () => {
    const exit = Promise.withResolvers<void>();
    vi.mocked(startScreenControlHelper).mockResolvedValueOnce({
      kind: "unavailable",
      exited: exit.promise,
    });
    const result = await remote().start(events);
    if (result.kind !== "unavailable") throw new Error("unexpected start");
    expect(liveControlGate.begin()).toBe(false);
    exit.reject(new Error("failed cleanup"));
    await expect(result.exited).rejects.toThrow("failed cleanup");
    expect(liveControlGate.begin()).toBe(true);
    liveControlGate.end();
  });

  it("releases failed starts only once the spawned process has exited", async () => {
    const controls = remote();
    const exit = Promise.withResolvers<void>();
    vi.mocked(startScreenControlHelper)
      .mockRejectedValueOnce(new Error("spawn failed"))
      .mockResolvedValueOnce({ kind: "unavailable" })
      .mockResolvedValueOnce({ kind: "no_permission", exited: exit.promise });
    await expect(controls.start(events)).rejects.toThrow("spawn failed");
    await expect(controls.start(events)).resolves.toEqual({ kind: "unavailable" });
    const refused = await controls.start(events);
    if (refused.kind !== "no_permission") throw new Error("permission should be refused");
    expect(liveControlGate.begin()).toBe(false);
    exit.resolve();
    await refused.exited;
    expect(liveControlGate.begin()).toBe(true);
    liveControlGate.end();
  });
});
