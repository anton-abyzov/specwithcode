import { describe, expect, it } from "vite-plus/test";

import { askThroughCapture, makeScreenRecordingRequester } from "./screenRecordingRequest.ts";

/** A fake Mac: one marker file, the native request and the pane, all counted. */
function fakeMac(options: { grantOnPrompt?: boolean; promptFails?: boolean } = {}) {
  const mac = {
    granted: false,
    marker: false,
    prompts: 0,
    panes: 0,
  };
  const deps = {
    granted: async () => mac.granted,
    wasAsked: async () => mac.marker,
    markAsked: async () => {
      mac.marker = true;
    },
    forgetAsked: async () => {
      mac.marker = false;
    },
    showSystemPrompt: async () => {
      if (options.promptFails) throw new Error("osascript and getSources both failed");
      mac.prompts += 1;
      if (options.grantOnPrompt) mac.granted = true;
    },
    openPrivacyPane: () => {
      mac.panes += 1;
    },
  };
  return { mac, deps };
}

describe("makeScreenRecordingRequester", () => {
  it("shows the system prompt on the first press, and opens no pane", async () => {
    const { mac, deps } = fakeMac();
    const outcome = await makeScreenRecordingRequester(deps).request();
    expect(outcome).toBe("system-prompt");
    expect(mac).toMatchObject({ prompts: 1, panes: 0, marker: true });
  });

  it("opens the pane on the second press and never prompts again", async () => {
    const { mac, deps } = fakeMac();
    const requester = makeScreenRecordingRequester(deps);
    await requester.request();
    expect(await requester.request()).toBe("privacy-pane");
    expect(await requester.request()).toBe("privacy-pane");
    expect(mac).toMatchObject({ prompts: 1, panes: 2 });
  });

  it("remembers the prompt across launches through the marker", async () => {
    const { mac, deps } = fakeMac();
    await makeScreenRecordingRequester(deps).request();
    const relaunched = makeScreenRecordingRequester(deps);
    expect(await relaunched.request()).toBe("privacy-pane");
    expect(mac).toMatchObject({ prompts: 1, panes: 1 });
  });

  it("opens nothing when the prompt was answered with Allow", async () => {
    const { mac, deps } = fakeMac({ grantOnPrompt: true });
    expect(await makeScreenRecordingRequester(deps).request()).toBe("granted");
    expect(mac).toMatchObject({ prompts: 1, panes: 0 });
  });

  it("does nothing when already allowed", async () => {
    const { mac, deps } = fakeMac();
    mac.granted = true;
    expect(await makeScreenRecordingRequester(deps).request()).toBe("granted");
    expect(mac).toMatchObject({ prompts: 0, panes: 0, marker: false });
  });

  it("prompts once when the button is pressed twice quickly", async () => {
    const { mac, deps } = fakeMac();
    const requester = makeScreenRecordingRequester(deps);
    const [first, second] = await Promise.all([requester.request(), requester.request()]);
    expect([first, second]).toEqual(["system-prompt", "system-prompt"]);
    expect(mac).toMatchObject({ prompts: 1, panes: 0 });
  });

  it("asks macOS again after a reset of the app's entry", async () => {
    const { mac, deps } = fakeMac();
    const requester = makeScreenRecordingRequester(deps);
    await requester.request();
    await requester.forget();
    expect(mac.marker).toBe(false);
    expect(await requester.request()).toBe("system-prompt");
    expect(mac).toMatchObject({ prompts: 2, panes: 0 });
  });

  it("opens the pane on the same press when the request cannot run, and asks on a later launch", async () => {
    const failing = fakeMac({ promptFails: true });
    const requester = makeScreenRecordingRequester(failing.deps);
    expect(await requester.request()).toBe("privacy-pane");
    expect(failing.mac).toMatchObject({ panes: 1, marker: false });
    // Same launch: never asks again.
    expect(await requester.request()).toBe("privacy-pane");
    expect(failing.mac.panes).toBe(2);
    // Next launch, with the request working again: it asks.
    const recovered = fakeMac();
    recovered.mac.marker = failing.mac.marker;
    expect(await makeScreenRecordingRequester(recovered.deps).request()).toBe("system-prompt");
    expect(recovered.mac.prompts).toBe(1);
  });

  it("a reset during a running request makes the next press ask again", async () => {
    const { mac, deps } = fakeMac();
    // Each native request waits until the test lets it go.
    const pending: Array<() => void> = [];
    let started: () => void = () => {};
    const nextStart = () =>
      new Promise<void>((resolve) => {
        started = resolve;
      });
    const requester = makeScreenRecordingRequester({
      ...deps,
      showSystemPrompt: () =>
        new Promise<void>((resolve) => {
          mac.prompts += 1;
          pending.push(resolve);
          started();
        }),
    });
    let firstStarted = nextStart();
    const first = requester.request();
    await firstStarted;
    const reset = requester.forget();
    pending.shift()?.();
    expect(await first).toBe("system-prompt");
    await reset;
    expect(mac.marker).toBe(false);
    firstStarted = nextStart();
    const second = requester.request();
    await firstStarted;
    pending.shift()?.();
    expect(await second).toBe("system-prompt");
    expect(mac).toMatchObject({ prompts: 2, panes: 0 });
  });

  it("a press made during a reset waits for it, and asks macOS", async () => {
    const { mac, deps } = fakeMac();
    let removeMarker: () => void = () => {};
    const requester = makeScreenRecordingRequester({
      ...deps,
      forgetAsked: () =>
        new Promise<void>((resolve) => {
          removeMarker = () => {
            mac.marker = false;
            resolve();
          };
        }),
    });
    await requester.request();
    expect(mac.marker).toBe(true);
    const reset = requester.forget();
    const press = requester.request();
    // The marker is still there while the reset runs; the press must not read it.
    await Promise.resolve();
    removeMarker();
    await reset;
    expect(await press).toBe("system-prompt");
    expect(mac).toMatchObject({ prompts: 2, panes: 0, marker: true });
  });

  it("reports a marker that a reset cannot remove", async () => {
    const { deps } = fakeMac();
    const requester = makeScreenRecordingRequester({
      ...deps,
      forgetAsked: async () => {
        throw new Error("permission denied");
      },
    });
    await expect(requester.forget()).rejects.toThrow("permission denied");
  });

  it("still asks when the marker cannot be written, but only once in this launch", async () => {
    const { mac, deps } = fakeMac();
    const requester = makeScreenRecordingRequester({
      ...deps,
      markAsked: async () => {
        throw new Error("read-only");
      },
    });
    expect(await requester.request()).toBe("system-prompt");
    expect(await requester.request()).toBe("privacy-pane");
    expect(mac).toMatchObject({ prompts: 1, panes: 1 });
  });
});

describe("askThroughCapture", () => {
  const never = () => new Promise<never>(() => {});

  it("counts Electron's refusal while access is missing as asked", async () => {
    await expect(
      askThroughCapture(() => Promise.reject(new Error("Failed to get sources.")), never, 3_000),
    ).resolves.toBeUndefined();
  });

  it("goes on after the wait when the capture call does not settle", async () => {
    await expect(askThroughCapture(never, async () => undefined, 3_000)).resolves.toBeUndefined();
  });

  it("fails only when the call cannot start", async () => {
    expect(() =>
      askThroughCapture(
        () => {
          throw new Error("no desktopCapturer");
        },
        never,
        3_000,
      ),
    ).toThrow("no desktopCapturer");
  });

  it("keeps the marker when Electron refuses on the first press", async () => {
    let marker = false;
    let panes = 0;
    const requester = makeScreenRecordingRequester({
      granted: async () => false,
      wasAsked: async () => marker,
      markAsked: async () => {
        marker = true;
      },
      forgetAsked: async () => {
        marker = false;
      },
      showSystemPrompt: () =>
        askThroughCapture(() => Promise.reject(new Error("Failed to get sources.")), never, 3_000),
      openPrivacyPane: () => {
        panes += 1;
      },
    });
    expect(await requester.request()).toBe("system-prompt");
    expect({ marker, panes }).toEqual({ marker: true, panes: 0 });
  });
});
