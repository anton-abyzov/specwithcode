import { describe, expect, it } from "vite-plus/test";

import {
  HELD_SEND_MAX_WAIT_MS,
  heldSendFingerprint,
  heldSendStep,
  type HeldSend,
  heldSendWentNowhere,
} from "./heldSend";

const draft = {
  prompt: "Deploy it",
  images: [{ id: "img-1" }],
  files: [],
  terminalContexts: [],
  previewAnnotations: [],
  reviewComments: [],
  threadContexts: [],
};
const held: HeldSend = {
  threadKey: "m5:thread-1",
  fingerprint: heldSendFingerprint(draft),
  dispatchMode: "auto",
  submissionIntent: "foreground",
  heldAtMs: 1_000,
};
const now = {
  threadKey: held.threadKey,
  fingerprint: held.fingerprint,
  phase: "reconnecting",
  composerReady: false,
  nowMs: 31_000,
} as const;

describe("held send", () => {
  it("waits while this machine catches up", () => {
    for (const phase of ["connecting", "reconnecting", "offline", "available"] as const) {
      expect(heldSendStep(held, { ...now, phase })).toBe("wait");
    }
  });

  it("sends once the connection is back and the composer is ready", () => {
    expect(heldSendStep(held, { ...now, phase: "connected" })).toBe("wait");
    expect(heldSendStep(held, { ...now, phase: "connected", composerReady: true })).toBe("send");
  });

  it("never sends a draft that changed", () => {
    const edited = heldSendFingerprint({ ...draft, prompt: "Deploy it tomorrow" });
    expect(
      heldSendStep(held, { ...now, phase: "connected", composerReady: true, fingerprint: edited }),
    ).toBe("edited");
    expect(heldSendStep(held, { ...now, fingerprint: edited })).toBe("edited");
  });

  it("stops when the person leaves the thread, before anything else", () => {
    expect(
      heldSendStep(held, {
        ...now,
        threadKey: "m5:thread-2",
        phase: "connected",
        composerReady: true,
      }),
    ).toBe("left");
  });

  it("gives up after ten minutes, also when connected with a composer that never got ready", () => {
    const late = held.heldAtMs + HELD_SEND_MAX_WAIT_MS + 1;
    expect(heldSendStep(held, { ...now, nowMs: late - 2 })).toBe("wait");
    expect(heldSendStep(held, { ...now, nowMs: late })).toBe("timed-out");
    expect(heldSendStep(held, { ...now, phase: "connected", nowMs: late })).toBe("timed-out");
    // Ready at the last moment still sends.
    expect(
      heldSendStep(held, { ...now, phase: "connected", composerReady: true, nowMs: late }),
    ).toBe("send");
  });

  it("stops when the connection failed for good", () => {
    expect(heldSendStep(held, { ...now, phase: "error" })).toBe("stopped");
    expect(heldSendStep(held, { ...now, phase: "unsupported" })).toBe("stopped");
  });
});

describe("held send fingerprint", () => {
  it("changes with the text, an attachment or an added context", () => {
    const base = heldSendFingerprint(draft);
    expect(heldSendFingerprint({ ...draft })).toBe(base);
    expect(heldSendFingerprint({ ...draft, prompt: "Deploy it " })).not.toBe(base);
    expect(heldSendFingerprint({ ...draft, images: [] })).not.toBe(base);
    expect(heldSendFingerprint({ ...draft, files: [{ id: "f-1" }] })).not.toBe(base);
    expect(heldSendFingerprint({ ...draft, threadContexts: [{}] })).not.toBe(base);
    expect(heldSendFingerprint(null)).toBe("empty");
  });
});

describe("heldSendWentNowhere", () => {
  const same = { fingerprintHeld: "a", fingerprintNow: "a", sendInFlight: false, heldAgain: false };

  it("is true only for an unchanged draft that is neither on its way nor held again", () => {
    expect(heldSendWentNowhere(same)).toBe(true);
    // The send consumed the draft.
    expect(heldSendWentNowhere({ ...same, fingerprintNow: "empty" })).toBe(false);
    // Still being sent.
    expect(heldSendWentNowhere({ ...same, sendInFlight: true })).toBe(false);
    // This machine dropped again and the send is held once more.
    expect(heldSendWentNowhere({ ...same, heldAgain: true })).toBe(false);
  });
});
