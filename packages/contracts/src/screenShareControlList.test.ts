import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  ScreenShareSessionState,
  screenShareControlListFor,
  screenShareControlListName,
} from "./screenShare.ts";

describe("screen control list name (1519)", () => {
  it("uses the macOS 27 name from macOS 27 on, and the old one before", () => {
    expect(screenShareControlListFor("27.2.1")).toBe("device_control");
    expect(screenShareControlListFor("28.0")).toBe("device_control");
    expect(screenShareControlListFor("26.4.1")).toBe("accessibility");
    expect(screenShareControlListFor("15.7")).toBe("accessibility");
    // An unreadable version is taken as current.
    expect(screenShareControlListFor("")).toBe("device_control");
  });

  it("names each list, and both for a machine that did not say", () => {
    expect(screenShareControlListName("device_control")).toBe("Device Control and Data Access");
    expect(screenShareControlListName("accessibility")).toBe("Accessibility");
    expect(screenShareControlListName(undefined)).toBe(
      "Device Control and Data Access (Accessibility on older macOS)",
    );
    expect(screenShareControlListName("something_newer")).toBe(
      "Device Control and Data Access (Accessibility on older macOS)",
    );
  });

  it("reads a live state with or without the list", () => {
    const decode = Schema.decodeUnknownSync(ScreenShareSessionState);
    const live = { phase: "live", displays: [], displayId: "1", endsAt: 1 };
    expect(decode({ ...live, controlList: "device_control" })).toMatchObject({
      controlList: "device_control",
    });
    expect(decode(live)).not.toHaveProperty("controlList");
  });
});
