import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentConnectionPresentation } from "@specweave-studio/client-runtime/connection";

import { THIS_MACHINE_BUSY_DESCRIPTION } from "../components/ChatView.logic";
import {
  environmentConnectionStatusText,
  environmentConnectionStatusTitle,
  environmentUnavailableSendToast,
  HELD_SEND_TOAST,
  heldSendStoppedToast,
  isUnansweredEnvironmentRequest,
  lastSeenLabel,
  machineDetail,
  machineStatus,
  machineUnavailableTitle,
  readableConnectionReason,
  reasonNeedsPairing,
  savedMachineStatus,
} from "./machineStatus";

describe("machineStatus", () => {
  const NOW = 1_000_000;
  const dropped = (
    secondsAgo: number,
    cause?: "not-answering" | "no-service" | "relay-unreachable",
  ) =>
    ({
      phase: "reconnecting",
      error: "M1 could not establish a WebSocket connection.",
      lostAt: NOW - secondsAgo * 1_000,
      lastConnectedAt: NOW - secondsAgo * 1_000,
      ...(cause ? { cause } : {}),
    }) as const;

  it("reads a machine that just dropped as reconnecting, without an error", () => {
    expect(machineStatus(dropped(16, "not-answering"), true, false, NOW)).toEqual({
      text: "Reconnecting…",
      short: "Reconnecting",
      reason: null,
      retryable: true,
    });
  });

  it("says why a machine is down once its grace has passed, with the reason", () => {
    expect(machineStatus({ phase: "connected", error: null }, true)).toEqual({
      text: "Connected",
      short: "Connected",
      reason: null,
      retryable: false,
    });
    expect(machineStatus({ phase: "connecting", error: null }, true).text).toBe("Connecting…");
    expect(machineStatus(dropped(61, "not-answering"), true, false, NOW)).toEqual({
      text: "Not answering. Retrying by itself",
      short: "Not answering",
      reason: "M1 could not establish a WebSocket connection.",
      retryable: true,
    });
    expect(machineStatus(dropped(61, "no-service"), true, false, NOW).text).toBe(
      "Offline. Retrying by itself",
    );
    expect(machineStatus(dropped(61, "relay-unreachable"), true, false, NOW).text).toBe(
      "Can't reach. Retrying by itself",
    );
    expect(machineStatus({ phase: "offline", error: null }, true, false, NOW)).toMatchObject({
      text: "This device has no network",
      short: "No network",
    });
    expect(machineStatus({ phase: "error", error: "Sign in again." }, true)).toEqual({
      text: "Connection failed",
      short: "Connection failed",
      reason: "Sign in again.",
      retryable: true,
    });
    expect(machineStatus({ phase: "available", error: null }, true).retryable).toBe(false);
    expect(machineStatus({ phase: "connected", error: null }, false).text).toMatch(/Permission/);
  });
});

describe("machineStatus for this machine", () => {
  const STALL =
    "Environment endpoint http://127.0.0.1:8319/.well-known/studio/environment timed out after 10000ms.";

  it("says it is catching up, without a reason or a failure retry, while its server is busy", () => {
    for (const phase of ["connecting", "reconnecting", "offline"] as const) {
      expect(machineStatus({ phase, error: STALL }, true, true)).toEqual({
        text: "Catching up…",
        short: "Catching up",
        reason: null,
        retryable: false,
      });
    }
  });

  it("keeps Connection failed only for a stopped connection", () => {
    expect(machineStatus({ phase: "error", error: "Sign in again." }, true, true)).toEqual({
      text: "Connection failed",
      short: "Connection failed",
      reason: "Sign in again.",
      retryable: true,
    });
    expect(machineStatus({ phase: "connected", error: null }, true, true).text).toBe("Connected");
  });

  it("still calls another machine unreachable", () => {
    expect(machineStatus({ phase: "reconnecting", error: STALL }, true, false).text).toBe(
      "Not answering. Retrying by itself",
    );
  });
});

describe("machineUnavailableTitle", () => {
  it("never says this machine can't be reached or is offline", () => {
    for (const phase of ["connecting", "reconnecting", "offline", "available"] as const) {
      const title = machineUnavailableTitle("Anton's MacBook M4MAX", { phase, error: "x" }, true);
      expect(title).toBe("SpecWithCode on this machine is busy");
    }
    const failed = machineUnavailableTitle("M4", { phase: "error", error: null }, true);
    expect(failed).toMatch(/failed/);
    expect(failed).not.toMatch(/Can't reach|offline/);
  });

  it("keeps today's titles for another machine", () => {
    expect(machineUnavailableTitle("M1", { phase: "reconnecting", error: "x" })).toBe(
      "Can't reach M1",
    );
    expect(machineUnavailableTitle("M1", { phase: "offline", error: null })).toBe(
      "This device is offline",
    );
  });
});

describe("savedMachineStatus", () => {
  it("reads Catching up for this machine and the reach word for another", () => {
    const connection = { phase: "reconnecting", error: "timed out" } as const;
    expect(savedMachineStatus(connection, true, true)).toEqual({
      text: "Catching up",
      tone: "muted",
      reason: null,
      retryable: false,
    });
    expect(savedMachineStatus(connection, true, false)).toEqual({
      text: "Not answering",
      tone: "error",
      reason: "timed out",
      retryable: true,
    });
    // Inside its grace the row is calm and shows no error text.
    expect(
      savedMachineStatus(
        { ...connection, lostAt: 990_000, lastConnectedAt: 990_000 },
        true,
        false,
        1_000_000,
      ),
    ).toEqual({ text: "Reconnecting", tone: "muted", reason: null, retryable: true });
    expect(savedMachineStatus({ phase: "offline", error: null }, true, true).text).toBe(
      "Catching up",
    );
    expect(savedMachineStatus({ phase: "error", error: null }, true, true)).toEqual({
      text: "Connection failed",
      tone: "error",
      reason: null,
      retryable: true,
    });
    expect(savedMachineStatus(connection, false, true).text).toBe("Off");
  });
  it("judges a retry and a lost network by reach, not by the phase", () => {
    const lost = { lostAt: 900_000, lastConnectedAt: 900_000 } as const;
    // A retry inside the grace keeps reading Reconnecting.
    expect(
      savedMachineStatus({ phase: "connecting", error: null, ...lost }, true, false, 930_000).text,
    ).toBe("Reconnecting");
    // A retry on a machine already down keeps naming why, with no flicker.
    expect(
      savedMachineStatus(
        { phase: "connecting", error: "timed out", cause: "not-answering", ...lost },
        true,
        false,
        1_000_000,
      ),
    ).toMatchObject({ text: "Not answering", tone: "error" });
    expect(
      savedMachineStatus({ phase: "offline", error: null, ...lost }, true, false, 1_000_000),
    ).toEqual({ text: "No network", tone: "muted", reason: null, retryable: false });
    expect(savedMachineStatus({ phase: "connecting", error: null }, true, false).text).toBe(
      "Connecting",
    );
  });
  it("keeps the status short and returns the reason apart", () => {
    const reason =
      "Approve this device again in SpecWithCode. Create a new pairing code on the receiving machine and sign in again.";
    const status = savedMachineStatus({ phase: "error", error: reason }, true, false);
    expect(status.text).toBe("Connection failed");
    expect(status.reason).toBe(reason);
  });
});

describe("reasonNeedsPairing", () => {
  it("is true only when the machine wants this device paired again", () => {
    expect(
      reasonNeedsPairing(
        "Approve this device again in SpecWithCode. Create a new pairing code on the receiving machine and sign in again.",
      ),
    ).toBe(true);
    expect(reasonNeedsPairing("Failed to fetch environment endpoint")).toBe(false);
    expect(reasonNeedsPairing(null)).toBe(false);
  });
});

describe("lastSeenLabel", () => {
  it("says how long ago a machine was last connected", () => {
    const now = Date.parse("2026-10-17T18:00:00Z");
    expect(lastSeenLabel(null, now)).toBeNull();
    expect(lastSeenLabel(now - 20_000, now)).toBe("last seen just now");
    expect(lastSeenLabel(now - 2 * 3_600_000, now)).toBe("last seen 2h ago");
  });
});

describe("machineDetail", () => {
  it("puts last seen before a long reason so truncation keeps it", () => {
    expect(machineDetail("last seen 1m ago", "Failed to fetch environment endpoint")).toBe(
      "last seen 1m ago · Failed to fetch environment endpoint",
    );
    expect(machineDetail(null, "Sign in again.")).toBe("Sign in again.");
    expect(machineDetail("last seen 2h ago", null)).toBe("last seen 2h ago");
    expect(machineDetail(null, null)).toBe("");
  });
});

describe("this Mac in pickers and settings panels", () => {
  const reconnecting = {
    phase: "reconnecting",
    error: "Test environment stopped responding.",
  } as EnvironmentConnectionPresentation;

  it("reads Catching up instead of a failure while its server is busy", () => {
    expect(environmentConnectionStatusText(reconnecting, true)).toBe("Catching up…");
    expect(environmentConnectionStatusTitle(reconnecting, true)).toBe("Catching up…");
    expect(machineStatus(reconnecting, true, true).text).toBe("Catching up…");
  });

  it("keeps the failure text for another machine", () => {
    expect(environmentConnectionStatusText(reconnecting, false)).toBe(
      "Failed to connect. Reconnecting... Reason: Test environment stopped responding.",
    );
    expect(environmentConnectionStatusTitle(reconnecting, false)).toBe(
      "Failed to connect. Reconnecting...",
    );
  });

  it("keeps the failure out of the sentence inside the reconnect grace", () => {
    const fresh = { ...reconnecting, lostAt: 990_000, lastConnectedAt: 990_000 };
    expect(environmentConnectionStatusText(fresh, false, 1_000_000)).toBe("Reconnecting...");
    expect(environmentConnectionStatusTitle(fresh, false, 1_000_000)).toBe("Reconnecting...");
    expect(environmentConnectionStatusText(fresh, false, 1_100_000)).toMatch(/^Failed to connect/);
  });
});

describe("a send refused while the machine is not connected", () => {
  it("tells this Mac's user the draft is kept, without promising a queue", () => {
    const toast = environmentUnavailableSendToast({
      label: "Anton's MacBook",
      isThisMachineCatchingUp: true,
      continueOn: null,
    });
    expect(toast.title).toBe("SpecWithCode on this machine is busy: not sent yet");
    expect(toast.description).toBe(
      "Your message stays in the composer. Send it once it catches up.",
    );
    // Nothing queues a refused send, and this Mac is never "back" from anywhere.
    for (const text of [toast.description, THIS_MACHINE_BUSY_DESCRIPTION]) {
      expect(text).not.toMatch(/messages send|is back/i);
    }
  });

  it("keeps the waiting text for another machine", () => {
    expect(
      environmentUnavailableSendToast({
        label: "M1",
        isThisMachineCatchingUp: false,
        continueOn: "M3",
      }),
    ).toEqual({
      title: "Waiting for M1: not sent yet",
      description:
        "Your message stays in the composer. Send it once M1 is back, or continue on M3.",
    });
  });
});

describe("a send held while this machine catches up", () => {
  it("says the message will be sent and how to stop it", () => {
    expect(HELD_SEND_TOAST.title).toBe(
      "SpecWithCode on this machine is busy: will send when it catches up",
    );
    expect(HELD_SEND_TOAST.description).toMatch(/stays in the composer and is sent once/);
    expect(HELD_SEND_TOAST.description).toMatch(/Edit it or press Cancel to stop/);
  });

  it("says so when it did not go out, and where the message is", () => {
    for (const reason of ["edited", "left", "timed-out", "stopped", "not-ready"] as const) {
      const toast = heldSendStoppedToast(reason);
      expect(toast.title).toMatch(/^Not sent/);
      // Never a transport error's own words.
      expect(`${toast.title} ${toast.description}`).not.toMatch(/Socket|Rpc|timeout/);
    }
    expect(heldSendStoppedToast("left").description).toBe(
      "Your message is still in that thread's composer.",
    );
    expect(heldSendStoppedToast("timed-out").title).toContain("10 minutes");
  });

  it("names the project when the coordinator's composer held it", () => {
    expect(heldSendStoppedToast("left", "project")).toEqual({
      title: "Not sent: you left the project first",
      description: "Your message is still in that project's composer.",
    });
    expect(heldSendStoppedToast("not-ready", "project").description).toBe(
      "Your message is still in the composer. Check the project, then press Send.",
    );
    expect(heldSendStoppedToast("not-ready").description).toContain("Check the thread");
    expect(heldSendStoppedToast("edited", "project")).toEqual(heldSendStoppedToast("edited"));
  });
});

describe("isUnansweredEnvironmentRequest", () => {
  it("holds for this machine's own server not answering, as on a busy Linux desktop", () => {
    expect(
      isUnansweredEnvironmentRequest(
        "Failed to fetch environment endpoint http://127.0.0.1:36465/.well-known/studio/environment (HttpClientError: Transport error (GET http://127.0.0.1:36465/.well-known/studio/environment)).",
      ),
    ).toBe(true);
    expect(
      isUnansweredEnvironmentRequest(
        "Environment endpoint http://127.0.0.1:36465/.well-known/studio/environment timed out after 8000ms.",
      ),
    ).toBe(true);
  });
  it("does not hide a request the server answered or refused for a reason", () => {
    expect(isUnansweredEnvironmentRequest("Repository not found.")).toBe(false);
    expect(
      isUnansweredEnvironmentRequest(
        "Failed to fetch environment endpoint https://box/.well-known/studio/environment (HttpClientError: InvalidUrl (GET https://box/.well-known/studio/environment)).",
      ),
    ).toBe(false);
  });
});

describe("readableConnectionReason", () => {
  it("says which host did not answer instead of the raw HTTP client error", () => {
    expect(
      readableConnectionReason(
        "Failed to fetch environment endpoint https://box.tailnet.ts.net:8444/.well-known/studio/environment (HttpClientError: Transport error (GET https://box.tailnet.ts.net:8444/.well-known/studio/environment)).",
      ),
    ).toBe("No answer from box.tailnet.ts.net:8444.");
    expect(
      readableConnectionReason(
        "Environment endpoint https://box.tailnet.ts.net/.well-known/studio/environment timed out after 8000ms.",
      ),
    ).toBe("No answer from box.tailnet.ts.net within 8s.");
  });
  it("shows the unreachable reason readably in the machine status", () => {
    expect(
      machineStatus({
        phase: "reconnecting",
        error:
          "Failed to fetch environment endpoint https://box.tailnet.ts.net/.well-known/studio/environment (TypeError: fetch failed).",
      }).reason,
    ).toBe("No answer from box.tailnet.ts.net.");
  });
  it("keeps the cause when the address answered but the request still failed", () => {
    const certificate =
      "Failed to fetch environment endpoint https://box.tailnet.ts.net/.well-known/studio/environment (HttpClientError: InvalidUrl (GET https://box.tailnet.ts.net/.well-known/studio/environment)).";
    expect(readableConnectionReason(certificate)).toBe(certificate);
  });
  it("reads the same on a saved machine's row", () => {
    expect(
      savedMachineStatus(
        {
          phase: "reconnecting",
          error:
            "Failed to fetch environment endpoint https://box.tailnet.ts.net/.well-known/studio/environment (HttpClientError: Transport error (GET https://box.tailnet.ts.net/.well-known/studio/environment)).",
        },
        true,
      ).reason,
    ).toBe("No answer from box.tailnet.ts.net.");
  });
  it("passes other reasons through", () => {
    expect(readableConnectionReason("Failed to fetch environment endpoint")).toBe(
      "Failed to fetch environment endpoint",
    );
  });
});
