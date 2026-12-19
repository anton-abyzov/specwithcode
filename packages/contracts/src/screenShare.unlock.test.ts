import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";

import {
  SCREEN_SHARE_FEATURES,
  SCREEN_SHARE_RECORD,
  SCREEN_SHARE_UNLOCK_MAX_BYTES,
  SCREEN_SHARE_UNLOCK_RECORD_BYTES,
  ScreenShareAuditEntry,
  ScreenShareLocalState,
  ScreenShareSessionState,
  ScreenShareViewerDevice,
  packScreenShareUnlock,
  readScreenShareUnlock,
} from "./screenShare.ts";

const packed = (value: string): Uint8Array => {
  const out = packScreenShareUnlock(value);
  if (typeof out === "string") throw new Error(`refused: ${out}`);
  return out;
};

describe("unlock record (1958)", () => {
  it("takes a free record number and names its features", () => {
    const taken = Object.entries(SCREEN_SHARE_RECORD).filter(([name]) => name !== "unlock");
    expect(SCREEN_SHARE_RECORD.unlock).toBe(25);
    expect(taken.map(([, type]) => type)).not.toContain(25);
    expect(SCREEN_SHARE_FEATURES.lockScreen).toBe("lock_screen");
    expect(SCREEN_SHARE_FEATURES.lockScreenAvailable).toBe("lock_screen_available");
  });

  it("packs a password into exactly 256 bytes: length, UTF-8, zeros", () => {
    const out = packed("hunter2");
    expect(out.length).toBe(SCREEN_SHARE_UNLOCK_RECORD_BYTES);
    expect(out[0]).toBe(7);
    expect(new TextDecoder().decode(out.subarray(1, 8))).toBe("hunter2");
    expect(out.subarray(8).every((byte) => byte === 0)).toBe(true);
  });

  it("is the same size whatever the length, so a sealed record says nothing about it", () => {
    expect(packed("a").length).toBe(256);
    expect(packed("a".repeat(SCREEN_SHARE_UNLOCK_MAX_BYTES)).length).toBe(256);
  });

  it("refuses an empty password", () => {
    expect(packScreenShareUnlock("")).toBe("empty");
  });

  it("takes 200 bytes and refuses 201", () => {
    const most = packed("x".repeat(200));
    expect(most[0]).toBe(200);
    expect(most.subarray(201).every((byte) => byte === 0)).toBe(true);
    expect(packScreenShareUnlock("x".repeat(201))).toBe("too_long");
    // Longer than the record itself, so the encoder stops part way.
    expect(packScreenShareUnlock("x".repeat(400))).toBe("too_long");
  });

  it("counts multibyte UTF-8 in bytes, not characters", () => {
    // "é" is 2 bytes, "€" 3, "😀" 4.
    const out = packed("é€😀");
    expect(out[0]).toBe(9);
    expect(new TextDecoder().decode(out.subarray(1, 10))).toBe("é€😀");
    expect(packScreenShareUnlock("é".repeat(100))).not.toBe("too_long");
    expect(packScreenShareUnlock("é".repeat(101))).toBe("too_long");
    // 66 three-byte characters are 198 bytes; one more is 201.
    expect(packed("€".repeat(66))[0]).toBe(198);
    expect(packScreenShareUnlock("€".repeat(67))).toBe("too_long");
  });

  it("reads back the very buffer it was given, so zeroing it zeroes the password", () => {
    const body = packed("hunter2");
    expect(readScreenShareUnlock(body)).toBe(body);
    body.fill(0);
    expect(readScreenShareUnlock(body)).toBeNull();
  });

  it("reads a body of the longest password", () => {
    const body = packed("x".repeat(200));
    expect(readScreenShareUnlock(body)).toBe(body);
  });

  it("refuses a wrong length", () => {
    const short = packed("hunter2").subarray(0, 255);
    expect(readScreenShareUnlock(short)).toBeNull();
    const long = new Uint8Array(257);
    long.set(packed("hunter2"));
    expect(readScreenShareUnlock(long)).toBeNull();
    expect(readScreenShareUnlock(new Uint8Array(0))).toBeNull();
  });

  it("refuses a length of 0 or over 200", () => {
    expect(readScreenShareUnlock(new Uint8Array(256))).toBeNull();
    const over = new Uint8Array(256).fill(0x61);
    over[0] = 201;
    over.fill(0, 202);
    expect(readScreenShareUnlock(over)).toBeNull();
    over[0] = 255;
    expect(readScreenShareUnlock(over)).toBeNull();
  });

  it("refuses padding that is not all zeros", () => {
    const body = packed("hunter2");
    body[8] = 1;
    expect(readScreenShareUnlock(body)).toBeNull();
    const last = packed("hunter2");
    last[255] = 1;
    expect(readScreenShareUnlock(last)).toBeNull();
  });
});

const decodeState = Schema.decodeUnknownSync(ScreenShareSessionState);
const decodeAudit = Schema.decodeUnknownSync(ScreenShareAuditEntry);
const decodeDevice = Schema.decodeUnknownSync(ScreenShareViewerDevice);
const decodeLocal = Schema.decodeUnknownSync(ScreenShareLocalState);

const live = {
  phase: "live",
  displays: [{ id: "1", label: "Built-in", primary: true }],
  displayId: "1",
  endsAt: 1_000,
  features: ["viewport", "control"],
};

describe("lock-screen live state (1958)", () => {
  it("still decodes a live state from a machine before 1958", () => {
    const state = decodeState(live);
    expect(state.phase).toBe("live");
    expect("lockScreen" in state).toBe(false);
    expect("relock" in state).toBe(false);
  });

  it("decodes lockScreen and relock", () => {
    const state = decodeState({
      ...live,
      features: ["control", "lock_screen"],
      lockScreen: { state: "paused", picture: false, pausedUntil: 2_000 },
      relock: "armed",
    });
    expect(state).toMatchObject({
      lockScreen: { state: "paused", picture: false, pausedUntil: 2_000 },
      relock: "armed",
    });
    expect(decodeState({ ...live, relock: "failed" })).toMatchObject({ relock: "failed" });
  });

  it("keeps a state value it does not know, so a later machine never ends the session", () => {
    const state = decodeState({ ...live, lockScreen: { state: "later_value", picture: true } });
    expect(state).toMatchObject({ lockScreen: { state: "later_value", picture: true } });
  });

  it("refuses a relock value outside the list", () => {
    expect(() => decodeState({ ...live, relock: "maybe" })).toThrow();
  });
});

describe("lock-screen grants and audit (1958)", () => {
  const entry = {
    id: "00000000-0000-4000-8000-000000000000",
    at: "2026-12-18T10:00:00.000Z",
    label: "Laptop",
    shortId: "AB12",
    mode: "view",
    outcome: "allowed_by_grant",
  };

  it("still decodes an audit entry without lock events", () => {
    expect("lock" in decodeAudit(entry)).toBe(false);
  });

  it("decodes an audit entry with lock events, kinds and times only", () => {
    const decoded = decodeAudit({
      ...entry,
      lock: [
        { event: "unlock_tried", at: "2026-12-18T10:00:01.000Z" },
        { event: "unlock_ok", at: "2026-12-18T10:00:03.000Z" },
        { event: "relocked", at: "2026-12-18T10:30:00.000Z" },
      ],
    });
    expect(decoded.lock?.map((item) => item.event)).toEqual([
      "unlock_tried",
      "unlock_ok",
      "relocked",
    ]);
    expect(() =>
      decodeAudit({ ...entry, lock: [{ event: "typed", at: "2026-12-18T10:00:01.000Z" }] }),
    ).toThrow();
  });

  it("decodes a grant change outside a session as its own entry", () => {
    const decoded = decodeAudit({
      ...entry,
      id: "unlock-grant-2026-12-18T10:00:00.000Z",
      outcome: "allowed_always",
      lock: [{ event: "unlock_grant_added", at: "2026-12-18T10:00:00.000Z" }],
    });
    expect(decoded.lock).toHaveLength(1);
  });

  it("carries unlock grants on the local state, and reads a state without them", () => {
    const base = {
      supported: true,
      enabled: true,
      link: "attached",
      screenRecording: true,
      storeHealthy: true,
      storeWritable: true,
      grants: [],
      audit: [],
      active: null,
    };
    expect("unlockGrants" in decodeLocal(base)).toBe(false);
    const grant = {
      thumbprint: "tp",
      grantedAt: "2026-12-18T10:00:00.000Z",
      lastUsedAt: "2026-12-18T10:00:00.000Z",
    };
    expect(decodeLocal({ ...base, unlockGrants: [grant] }).unlockGrants).toEqual([grant]);
  });

  it("reads linked on a viewer device only as true", () => {
    const device = { thumbprint: "tp", label: "Laptop", shortId: "AB12", kind: "connect" };
    expect("linked" in decodeDevice(device)).toBe(false);
    expect(decodeDevice({ ...device, linked: true }).linked).toBe(true);
    expect(() => decodeDevice({ ...device, linked: false })).toThrow();
  });
});
