import { describe, expect, it } from "vite-plus/test";

import {
  isNightlyDesktopVersion,
  resolveDefaultDesktopUpdateChannel,
  resolveDesktopUpdateChannel,
} from "./updateChannels.ts";

describe("updateChannels", () => {
  it("keeps preview builds branded as nightly but on the latest update channel", () => {
    expect(isNightlyDesktopVersion("0.0.41-preview.20260911.7")).toBe(true);
    expect(resolveDefaultDesktopUpdateChannel("0.0.41-preview.20260911.7")).toBe("latest");
    expect(resolveDefaultDesktopUpdateChannel("0.0.41-nightly.20260911.7")).toBe("nightly");
  });

  it("only matches the first prerelease identifier", () => {
    expect(isNightlyDesktopVersion("1.2.3-foo-preview.20260911.1")).toBe(false);
    expect(isNightlyDesktopVersion("1.2.3")).toBe(false);
  });

  it("reads a saved Insiders choice as Stable on every released build", () => {
    expect(resolveDesktopUpdateChannel("1.1.9", "nightly")).toBe("latest");
    expect(resolveDesktopUpdateChannel("1.1.9", "latest")).toBe("latest");
    expect(resolveDesktopUpdateChannel("0.0.41-preview.20260911.7", "nightly")).toBe("latest");
    expect(resolveDesktopUpdateChannel("0.0.41-nightly.20260911.7", "nightly")).toBe("nightly");
    expect(resolveDesktopUpdateChannel("0.0.41-nightly.20260911.7", "latest")).toBe("latest");
  });
});
