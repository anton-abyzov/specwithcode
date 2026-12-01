import { describe, expect, it } from "vite-plus/test";

import { makeScreenRecordingRequester } from "./screenRecordingRequest.ts";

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

  it("opens the pane on the same press when the request cannot run", async () => {
    const { mac, deps } = fakeMac({ promptFails: true });
    const requester = makeScreenRecordingRequester(deps);
    expect(await requester.request()).toBe("privacy-pane");
    expect(mac).toMatchObject({ panes: 1, marker: true });
    expect(await requester.request()).toBe("privacy-pane");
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
