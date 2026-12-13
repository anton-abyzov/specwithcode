import { describe, expect, it } from "vite-plus/test";

import { clientPresentationMetadata } from "./clientMetadata";

const desktopChrome = {
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36",
  platform: "Win32",
  maxTouchPoints: 0,
};

describe("client telemetry metadata", () => {
  it("distinguishes hosted web from server-served web", () => {
    expect(
      clientPresentationMetadata({
        appVersion: "1.2.3",
        hosted: true,
        identity: desktopChrome,
        desktopBridge: undefined,
      }),
    ).toMatchObject({
      surface: "web",
      webDeployment: "hosted",
      deviceType: "desktop",
      os: "Windows",
      browser: "Chrome",
      appVersion: "1.2.3",
    });

    expect(
      clientPresentationMetadata({
        appVersion: "0.0.0",
        hosted: false,
        identity: desktopChrome,
        desktopBridge: undefined,
      }),
    ).toMatchObject({ surface: "web", webDeployment: "server" });
  });

  it("names the desktop by its machine, so another machine can tell it apart (1327)", () => {
    const bridge = { getClientPlatform: () => "darwin" };
    expect(
      clientPresentationMetadata({
        appVersion: "1.0.339",
        hosted: false,
        identity: desktopChrome,
        desktopBridge: bridge,
        machineName: " M5 ",
      }),
    ).toMatchObject({ label: "SpecWithCode Desktop", deviceName: "M5", os: "macOS" });
    const unnamed = clientPresentationMetadata({
      appVersion: "1.0.339",
      hosted: false,
      identity: desktopChrome,
      desktopBridge: bridge,
    });
    expect(unnamed).not.toHaveProperty("deviceName");
    // A browser names no machine: the machine asked describes it from its session.
    expect(
      clientPresentationMetadata({
        appVersion: "1.0.339",
        hosted: true,
        identity: desktopChrome,
        desktopBridge: undefined,
        machineName: "M5",
      }),
    ).not.toHaveProperty("deviceName");
  });
});
