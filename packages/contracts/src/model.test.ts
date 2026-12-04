import { describe, expect, it } from "vite-plus/test";

import {
  CURSOR_ACCOUNT_CONNECTION_NAME,
  GROK_BUILD_CURSOR_ACCOUNT_NAME,
  GROK_BUILD_PROVIDER_NAME,
  PROVIDER_DISPLAY_NAMES,
} from "./model.ts";
import { ProviderDriverKind } from "./providerInstance.ts";

describe("Grok Build provider names (1639)", () => {
  it("names both connections Grok Build and tells the Cursor account one apart", () => {
    const grok = PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("grok")];
    const cursor = PROVIDER_DISPLAY_NAMES[ProviderDriverKind.make("cursor")];
    expect(grok).toBe(GROK_BUILD_PROVIDER_NAME);
    expect(grok).toBe("Grok Build");
    expect(cursor).toBe(GROK_BUILD_CURSOR_ACCOUNT_NAME);
    expect(cursor).toBe(`Grok Build (${CURSOR_ACCOUNT_CONNECTION_NAME})`);
    // Two rows in one list must never read the same.
    expect(cursor).not.toBe(grok);
  });

  it("gives every driver its own name, since lists and charts show them side by side", () => {
    const names = Object.values(PROVIDER_DISPLAY_NAMES);
    expect(new Set(names).size).toBe(names.length);
  });

  it("keeps the driver ids that settings, threads and sign-ins are stored under", () => {
    expect(Object.keys(PROVIDER_DISPLAY_NAMES)).toEqual(expect.arrayContaining(["cursor", "grok"]));
  });
});
