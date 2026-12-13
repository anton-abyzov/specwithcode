import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import {
  ExternalBrowserTarget,
  OpenInExternalBrowserInput,
  externalBrowserTargetLabel,
} from "./externalBrowser.ts";

const decodeOpenInput = Schema.decodeUnknownSync(OpenInExternalBrowserInput);
const decodeTarget = Schema.decodeUnknownSync(ExternalBrowserTarget);

const browsers = [
  {
    id: "chrome",
    name: "Chrome",
    profiles: [
      { directory: "Default", name: "Personal" },
      { directory: "Profile 2", name: "Work", account: "me@work.example" },
      { directory: "Profile 3", name: "Profile 3" },
    ],
  },
];

describe("externalBrowserTargetLabel", () => {
  it("names the browser and profile", () => {
    expect(externalBrowserTargetLabel(browsers, { browserId: "chrome" })).toBe("Chrome");
    expect(
      externalBrowserTargetLabel(browsers, { browserId: "chrome", profileDirectory: "Profile 2" }),
    ).toBe("Chrome — Work");
    expect(
      externalBrowserTargetLabel(browsers, { browserId: "chrome", profileDirectory: "Profile 3" }),
    ).toBe("Chrome — Profile 3");
  });
});

describe("OpenInExternalBrowserInput", () => {
  it("rejects empty ids", () => {
    expect(() =>
      decodeOpenInput({ url: "https://ads.google.com", target: { browserId: "" } }),
    ).toThrow();
    expect(
      decodeOpenInput({ url: "https://ads.google.com", target: { browserId: "chrome" } }),
    ).toEqual({
      url: "https://ads.google.com",
      target: { browserId: "chrome" },
    });
    expect(decodeTarget({ browserId: "chrome" })).toEqual({
      browserId: "chrome",
    });
  });
});
