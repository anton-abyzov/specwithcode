import { describe, expect, it } from "@effect/vitest";

import { screenShareControlListFor } from "./screenShare.ts";

describe("screen control list name (1519)", () => {
  it("uses the macOS 27 name from macOS 27 on, and the old one before", () => {
    expect(screenShareControlListFor("27.2.1")).toBe("device_control");
    expect(screenShareControlListFor("28.0")).toBe("device_control");
    expect(screenShareControlListFor("26.4.1")).toBe("accessibility");
    expect(screenShareControlListFor("15.7")).toBe("accessibility");
    // An unreadable version is taken as current.
    expect(screenShareControlListFor("")).toBe("device_control");
  });
});
