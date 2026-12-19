import * as Schema from "effect/Schema";
import { describe, expect, it } from "@effect/vitest";

import {
  COMPUTER_USE_BUNDLE_ID_MAX_LENGTH,
  ComputerUseAction,
  ComputerUseActionResult,
  computerUsePermissionFor,
  ComputerUseRespondInput,
} from "./computerUse.ts";

const decodeAction = Schema.decodeUnknownSync(ComputerUseAction);
const decodeResult = Schema.decodeUnknownSync(ComputerUseActionResult);
const decodeRespond = Schema.decodeUnknownSync(ComputerUseRespondInput);

const base = { platform: "macos", permissions: { screenRecording: true, accessibility: true } };

describe("computer-use bundle ids", () => {
  it("decodes actions and results without any bundle id, as older hosts and servers send them", () => {
    expect(decodeAction({ kind: "click", x: 1, y: 2, application: "Notes" })).toEqual({
      kind: "click",
      x: 1,
      y: 2,
      application: "Notes",
    });
    expect(decodeAction({ kind: "open", application: "Notes" })).toEqual({
      kind: "open",
      application: "Notes",
    });
    expect(decodeResult({ ...base, frontmostApplication: "Notes" })).toEqual({
      ...base,
      frontmostApplication: "Notes",
    });
    expect(decodeResult({ ...base, application: { name: "Notes" } })).toEqual({
      ...base,
      application: { name: "Notes" },
    });
  });

  it("drops fields it does not know, so an older server reads a newer host's result", () => {
    expect(decodeResult({ ...base, frontmostApplication: "Notes", laterField: true })).toEqual({
      ...base,
      frontmostApplication: "Notes",
    });
  });

  it("decodes the expected bundle id on every input action, screenshot, and toBundleId on drag", () => {
    const expected = { expectedBundleId: "com.apple.Notes" };
    for (const action of [
      { kind: "click", x: 1, y: 2 },
      { kind: "move", x: 1, y: 2 },
      { kind: "scroll", x: 1, y: 2, direction: "down" },
      { kind: "type", text: "hi" },
      { kind: "key", keys: "return" },
      { kind: "screenshot", application: "Notes" },
      { kind: "drag", fromX: 1, fromY: 2, toX: 3, toY: 4, toBundleId: "com.apple.finder" },
    ]) {
      expect(decodeAction({ ...action, ...expected })).toEqual({ ...action, ...expected });
    }
  });

  it("decodes bundleId on open and appInfo, and the appWindow query", () => {
    expect(decodeAction({ kind: "open", bundleId: "com.microsoft.VSCode" })).toEqual({
      kind: "open",
      bundleId: "com.microsoft.VSCode",
    });
    expect(
      decodeAction({ kind: "appInfo", application: "Code", bundleId: "com.microsoft.VSCode" }),
    ).toEqual({ kind: "appInfo", application: "Code", bundleId: "com.microsoft.VSCode" });
    expect(decodeAction({ kind: "appWindow", application: "Code" })).toEqual({
      kind: "appWindow",
      application: "Code",
    });
    expect(computerUsePermissionFor("appWindow")).toBeUndefined();
  });

  it("decodes frontmostBundleId, the bundleIdChecks capability and a window's pid", () => {
    const result = {
      ...base,
      frontmostApplication: "Code",
      frontmostBundleId: "com.microsoft.VSCode",
      bundleIdChecks: true,
      application: { name: "Code", bundleId: "com.microsoft.VSCode", pid: 4242 },
    };
    expect(decodeResult(result)).toEqual(result);
    expect(
      decodeRespond({ hostId: "host", requestId: "request", result }).result?.frontmostBundleId,
    ).toBe("com.microsoft.VSCode");
  });

  it("refuses bundle ids that are not plain reverse-DNS text or are too long", () => {
    const tooLong = `com.${"a".repeat(COMPUTER_USE_BUNDLE_ID_MAX_LENGTH)}`;
    for (const bad of ["", " com.apple.Notes", "com.apple/Notes", "com apple", "../x", tooLong]) {
      expect(() => decodeAction({ kind: "click", x: 1, y: 2, expectedBundleId: bad })).toThrow();
      expect(() => decodeResult({ ...base, frontmostBundleId: bad })).toThrow();
      expect(() => decodeResult({ ...base, application: { name: "X", bundleId: bad } })).toThrow();
    }
    expect(() => decodeAction({ kind: "open", bundleId: "-x" })).toThrow();
  });
});
