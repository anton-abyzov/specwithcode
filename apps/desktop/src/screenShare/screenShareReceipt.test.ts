// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- A scratch folder and a fixed date.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  appendReceipt,
  isKeptReceipt,
  receiptLine,
  SCREEN_SHARE_RECEIPTS_FILE,
  SCREEN_SHARE_RECEIPTS_MAX_BYTES,
} from "./screenShareReceipt.ts";

const RECEIPT = {
  v: 1,
  route: "relay",
  announce: { outcome: "failed", step: "sign" },
  picture: "auto",
  seconds: 61.2,
  frames: 140,
  fps: 2.3,
  width: 2560,
  height: 1440,
  confirm: { p50: 410, p95: 880, count: 139 },
  input: { p50: 520, p95: 1100, count: 18 },
  controlled: true,
  keys: 20,
  keysBlocked: { browser: 6 },
};
const AT = new Date("2026-11-29T18:00:00.000Z");

describe("what a view measured is kept on the viewing machine (1519)", () => {
  it("keeps a receipt as one line, with the time it ended", () => {
    expect(JSON.parse(receiptLine(RECEIPT, AT)!)).toEqual({ at: AT.toISOString(), ...RECEIPT });
  });

  it("keeps nothing that is not a receipt: no extra fields, nothing malformed", () => {
    expect(receiptLine({ ...RECEIPT, typed: "hunter2" }, AT)).not.toContain("hunter2");
    expect(receiptLine({ ...RECEIPT, route: "somewhere" }, AT)).toBeNull();
    expect(receiptLine({ ...RECEIPT, frames: 1.5 }, AT)).toBeNull();
    expect(receiptLine("hello", AT)).toBeNull();
    expect(receiptLine(undefined, AT)).toBeNull();
    expect(isKeptReceipt(RECEIPT)).toBe(true);
    expect(isKeptReceipt({ ...RECEIPT, frames: 1.5 })).toBe(false);
    // The receipt the app keeps from the moment it accepts a view.
    expect(
      isKeptReceipt({
        v: 1,
        route: "unknown",
        picture: "auto",
        seconds: 0,
        frames: 0,
        fps: 0,
        controlled: false,
        keys: 0,
        keysBlocked: {},
      }),
    ).toBe(true);
  });

  it("appends to the log and starts a new file past the cap", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "receipts-"));
    try {
      expect(appendReceipt(dir, RECEIPT, AT)).toBe(true);
      expect(appendReceipt(dir, RECEIPT, AT)).toBe(true);
      const file = NodePath.join(dir, SCREEN_SHARE_RECEIPTS_FILE);
      expect(NodeFS.readFileSync(file, "utf8").trim().split("\n")).toHaveLength(2);
      NodeFS.writeFileSync(file, "x".repeat(512 * 1024));
      expect(appendReceipt(dir, RECEIPT, AT)).toBe(true);
      expect(NodeFS.readFileSync(file, "utf8").trim().split("\n")).toHaveLength(1);
      expect(NodeFS.statSync(`${file}.1`).size).toBe(512 * 1024);
      expect(appendReceipt(dir, { nope: true }, AT)).toBe(false);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("never lets the file pass the cap, counting the line's newline", () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "receipts-"));
    try {
      const file = NodePath.join(dir, SCREEN_SHARE_RECEIPTS_FILE);
      const bytes = receiptLine(RECEIPT, AT)!.length + 1;
      // Exactly at the cap with this line: kept in place.
      NodeFS.writeFileSync(file, "x".repeat(SCREEN_SHARE_RECEIPTS_MAX_BYTES - bytes));
      expect(appendReceipt(dir, RECEIPT, AT)).toBe(true);
      expect(NodeFS.statSync(file).size).toBe(SCREEN_SHARE_RECEIPTS_MAX_BYTES);
      // One byte more: the old file moves aside first.
      NodeFS.writeFileSync(file, "x".repeat(SCREEN_SHARE_RECEIPTS_MAX_BYTES - bytes + 1));
      expect(appendReceipt(dir, RECEIPT, AT)).toBe(true);
      expect(NodeFS.statSync(file).size).toBe(bytes);
    } finally {
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});
