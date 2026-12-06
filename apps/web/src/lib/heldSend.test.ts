import { describe, expect, it } from "vite-plus/test";

import {
  connectedHeldSendStep,
  coordinatorDraftFingerprint,
  coordinatorHoldsWhileOut,
  createHeldSendRegistry,
  HELD_SEND_MAX_WAIT_MS,
  HELD_SEND_READY_GRACE_MS,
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

describe("coordinator held send", () => {
  it("is for the draft it was pressed on: its text and its files", () => {
    const base = { prompt: "Ship it", attachments: [{ id: "file-1" }] };
    const print = coordinatorDraftFingerprint(base);

    expect(coordinatorDraftFingerprint({ ...base })).toBe(print);
    expect(coordinatorDraftFingerprint({ ...base, prompt: "Ship it." })).not.toBe(print);
    expect(coordinatorDraftFingerprint({ ...base, attachments: [] })).not.toBe(print);
    expect(coordinatorDraftFingerprint({ ...base, attachments: [{ id: "file-2" }] })).not.toBe(
      print,
    );
  });

  it("ends as not ready, never as a machine that did not catch up, once connected", () => {
    const late = { ...now, nowMs: held.heldAtMs + HELD_SEND_MAX_WAIT_MS + 1 };

    expect(connectedHeldSendStep(held, { ...late, phase: "connected", composerReady: false })).toBe(
      "not-ready",
    );
    expect(connectedHeldSendStep(held, late)).toBe("timed-out");
    expect(connectedHeldSendStep(held, { ...now, phase: "connected", composerReady: true })).toBe(
      "send",
    );
    expect(connectedHeldSendStep(held, now)).toBe("wait");
  });

  it("stops waiting for a composer that stays blocked once the machine is back", () => {
    const back = {
      ...now,
      phase: "connected",
      composerReady: false,
      connectedSinceMs: 20_000,
    } as const;
    expect(connectedHeldSendStep(held, { ...back, nowMs: 20_000 + HELD_SEND_READY_GRACE_MS })).toBe(
      "wait",
    );
    expect(connectedHeldSendStep(held, { ...back, nowMs: 20_001 + HELD_SEND_READY_GRACE_MS })).toBe(
      "not-ready",
    );
    // Ready in time: it is sent, however long the connection has been back.
    expect(
      connectedHeldSendStep(held, {
        ...back,
        composerReady: true,
        nowMs: 20_001 + HELD_SEND_READY_GRACE_MS,
      }),
    ).toBe("send");
    // Still out: the time since an earlier connection does not count.
    expect(
      connectedHeldSendStep(held, {
        ...back,
        phase: "reconnecting",
        nowMs: 20_001 + HELD_SEND_READY_GRACE_MS,
      }),
    ).toBe("wait");
    // An edit is still what it says first.
    expect(
      connectedHeldSendStep(held, {
        ...back,
        fingerprint: "other",
        nowMs: 20_001 + HELD_SEND_READY_GRACE_MS,
      }),
    ).toBe("edited");
  });

  it("holds only when this machine's busy server is all that is in the way", () => {
    const busy = {
      hostIsThisDevice: true,
      hostTone: "busy",
      ownershipProblem: false,
      modelIncompatible: false,
      canStart: true,
      savingModel: false,
      sending: false,
    };
    expect(coordinatorHoldsWhileOut(busy)).toBe(true);
    for (const change of [
      { hostIsThisDevice: false },
      { hostTone: "offline" },
      { hostTone: "signed-out" },
      { hostTone: undefined },
      { ownershipProblem: true },
      { modelIncompatible: true },
      { canStart: false },
      { savingModel: true },
      { sending: true },
    ]) {
      expect(coordinatorHoldsWhileOut({ ...busy, ...change })).toBe(false);
    }
  });

  it("keeps a hold while its composer is mounted again, and gives it up when it leaves", () => {
    const deferred: Array<() => void> = [];
    const registry = createHeldSendRegistry<object>((run) => deferred.push(run));
    const flush = () => {
      for (const run of deferred.splice(0)) run();
    };
    const composer = {};
    const abandoned: Array<string> = [];
    let changes = 0;
    registry.subscribe(() => {
      changes += 1;
    });

    // The viewer borrows the box: the form leaves and is back in the same pass.
    const leaveFirst = registry.mount(composer, () => abandoned.push("first"));
    registry.hold(composer, held);
    leaveFirst();
    const leaveSecond = registry.mount(composer, () => abandoned.push("second"));
    flush();
    expect(registry.get(composer)).toBe(held);
    expect(abandoned).toEqual([]);

    // The person leaves the project: nothing is left to send it.
    leaveSecond();
    flush();
    expect(registry.get(composer)).toBeNull();
    expect(abandoned).toEqual(["second"]);
    expect(changes).toBe(2);
  });

  it("says nothing when a composer leaves with nothing held, and ends a hold once", () => {
    const deferred: Array<() => void> = [];
    const registry = createHeldSendRegistry<object>((run) => deferred.push(run));
    const composer = {};
    const other = {};
    const abandoned: Array<string> = [];

    registry.mount(composer, () => abandoned.push("empty"))();
    for (const run of deferred.splice(0)) run();
    expect(abandoned).toEqual([]);

    registry.hold(composer, held);
    expect(registry.get(other)).toBeNull();
    expect(registry.take(composer)).toBe(held);
    expect(registry.take(composer)).toBeNull();
  });
});
