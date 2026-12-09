import { describe, expect, it } from "vite-plus/test";

import {
  parseAllowlistedSystemSettingsHref,
  SYSTEM_SETTINGS_PANE_DESCRIPTORS,
  SYSTEM_SETTINGS_PANE_URLS,
} from "./systemSettingsLinks.ts";

describe("parseAllowlistedSystemSettingsHref", () => {
  it("resolves every canonical allowlisted System Settings pane URL", () => {
    for (const [pane, url] of Object.entries(SYSTEM_SETTINGS_PANE_URLS)) {
      const parsed = parseAllowlistedSystemSettingsHref(url);
      expect(parsed).toEqual(
        SYSTEM_SETTINGS_PANE_DESCRIPTORS[pane as keyof typeof SYSTEM_SETTINGS_PANE_DESCRIPTORS],
      );
    }
  });

  it("maps legacy Sharing and Remote Login URLs to the canonical sharing pane", () => {
    expect(
      parseAllowlistedSystemSettingsHref("x-apple.systempreferences:com.apple.preferences.sharing"),
    ).toEqual(SYSTEM_SETTINGS_PANE_DESCRIPTORS.sharing);
    expect(
      parseAllowlistedSystemSettingsHref(
        "x-apple.systempreferences:com.apple.preferences.sharing?Services_RemoteLogin",
      ),
    ).toEqual(SYSTEM_SETTINGS_PANE_DESCRIPTORS.sharing);
  });

  it("rejects arbitrary panes, query-injected URLs, and non-matching schemes", () => {
    expect(
      parseAllowlistedSystemSettingsHref(
        "x-apple.systempreferences:com.apple.Sharing-Settings.extension?extra=1",
      ),
    ).toBeNull();
    expect(
      parseAllowlistedSystemSettingsHref(
        "x-apple.systempreferences:com.apple.Sharing-Settings.extension#anchor",
      ),
    ).toBeNull();
    expect(
      parseAllowlistedSystemSettingsHref("x-apple.systempreferences:com.apple.Accounts-Settings"),
    ).toBeNull();
    expect(
      parseAllowlistedSystemSettingsHref("https://example.com/x-apple.systempreferences:"),
    ).toBeNull();
    expect(parseAllowlistedSystemSettingsHref("")).toBeNull();
    expect(parseAllowlistedSystemSettingsHref(null)).toBeNull();
  });
});
