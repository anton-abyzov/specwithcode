/**
 * A send during an update: the host refuses it or the socket drops, and the
 * same command goes out again once the host is back, so it is neither lost
 * nor delivered twice.
 */
import { SERVICE_UPDATE_IN_PROGRESS_MESSAGE } from "@specweave-studio/contracts";
import { EnvironmentSendUnconfirmedError } from "@specweave-studio/client-runtime/rpc";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  composerFailureText,
  CONNECTION_DROPPED_MAYBE_SENT,
  hostSendFailureText,
  isTransientSendFailure,
  isUnsentHostFailure,
  retryTransientSend,
  THIS_MACHINE_MAYBE_SENT,
  THIS_MACHINE_NOT_SENT,
} from "./transientSendRetry";

const tagged = (tag: string) => Object.assign(new Error(tag), { _tag: tag });
const noSleep = async () => {};

describe("retryTransientSend", () => {
  it("sends the same command again after the update refused it", async () => {
    const commandIds: string[] = [];
    const commandId = "cmd-1";
    const send = vi.fn(async () => {
      commandIds.push(commandId);
      return commandIds.length === 1
        ? AsyncResult.failure(Cause.fail(new Error(SERVICE_UPDATE_IN_PROGRESS_MESSAGE)))
        : AsyncResult.success("accepted");
    });
    const waitForHost = vi.fn(async () => true);
    const result = await retryTransientSend(send, { waitForHost, sleep: noSleep });
    expect(result._tag).toBe("Success");
    expect(commandIds).toEqual(["cmd-1", "cmd-1"]);
    expect(waitForHost).toHaveBeenCalledOnce();
  });

  it("retries a send whose socket dropped during the restart", async () => {
    let calls = 0;
    const result = await retryTransientSend(
      async () =>
        (calls += 1) < 3
          ? AsyncResult.failure(Cause.fail(tagged("EnvironmentRpcUnavailableError")))
          : AsyncResult.success("accepted"),
      { waitForHost: async () => true, sleep: noSleep },
    );
    expect(result._tag).toBe("Success");
    expect(calls).toBe(3);
  });

  it("does not retry a send the host rejected", async () => {
    const send = vi.fn(async () =>
      AsyncResult.failure(Cause.fail(new Error("Thread is archived"))),
    );
    const result = await retryTransientSend(send, {
      waitForHost: async () => true,
      sleep: noSleep,
    });
    expect(result._tag).toBe("Failure");
    expect(send).toHaveBeenCalledOnce();
  });

  it("reports the failure once the host does not come back in time", async () => {
    let clock = 0;
    const send = vi.fn(async () =>
      AsyncResult.failure(Cause.fail(tagged("EnvironmentRpcUnavailableError"))),
    );
    const result = await retryTransientSend(send, {
      waitForHost: async () => true,
      sleep: async (ms) => void (clock += ms),
      now: () => clock,
      delaysMs: [1_000],
      deadlineMs: 3_500,
    });
    expect(result._tag).toBe("Failure");
    expect(send).toHaveBeenCalledTimes(4);
  });

  it("stops when the host never becomes ready", async () => {
    const send = vi.fn(async () =>
      AsyncResult.failure(Cause.fail(tagged("EnvironmentRpcUnavailableError"))),
    );
    const result = await retryTransientSend(send, {
      waitForHost: async () => false,
      sleep: noSleep,
    });
    expect(result._tag).toBe("Failure");
    expect(send).toHaveBeenCalledOnce();
  });

  it("finds a transient failure wrapped in a cause", () => {
    expect(isTransientSendFailure({ cause: tagged("RpcClientError") })).toBe(true);
    expect(isTransientSendFailure(new Error("Model not available"))).toBe(false);
    // A server from before the Persi name words its update hold with the earlier name.
    expect(
      isTransientSendFailure(
        new Error("SpecWithCode is finishing an update. Send this again in a minute."), // persi-rename-keep
      ),
    ).toBe(true);
  });

  it("never sends again a message send that already gave up waiting for the host", () => {
    // The send retried itself and may have landed; the composer shows the error.
    expect(
      isTransientSendFailure(
        new EnvironmentSendUnconfirmedError({
          environmentId: "environment-1",
          message: "Host did not confirm the message within 60 seconds.",
        }),
      ),
    ).toBe(false);
  });
});

describe("isUnsentHostFailure", () => {
  it("is true only when the request never reached the host", () => {
    expect(isUnsentHostFailure(tagged("EnvironmentRpcUnavailableError"))).toBe(true);
    expect(isUnsentHostFailure(tagged("ServiceUpdateInProgressError"))).toBe(true);
    expect(isUnsentHostFailure(new Error(SERVICE_UPDATE_IN_PROGRESS_MESSAGE))).toBe(true);
    // A dropped socket may have carried the request.
    expect(isUnsentHostFailure(tagged("RpcClientError"))).toBe(false);
    expect(isUnsentHostFailure(new Error("Thread is archived"))).toBe(false);
  });

  it("limits a retry to sends the host never received", async () => {
    const send = vi.fn(async () => AsyncResult.failure(Cause.fail(tagged("RpcClientError"))));
    const result = await retryTransientSend(send, {
      waitForHost: async () => true,
      sleep: noSleep,
      retryable: isUnsentHostFailure,
    });
    expect(result._tag).toBe("Failure");
    expect(send).toHaveBeenCalledOnce();
  });
});

describe("hostSendFailureText", () => {
  // The connection's own words when there is no session.
  const notConnected = Object.assign(new Error("Anton's MacBook M4MAX is not connected."), {
    _tag: "EnvironmentRpcUnavailableError",
  });

  it("never calls the app's own machine not connected", () => {
    const text = hostSendFailureText(notConnected, { isThisMachine: true, fallback: "x" });
    expect(text).toBe(THIS_MACHINE_NOT_SENT);
    expect(text).not.toContain("not connected");
  });

  it("does not call a send unsent when the socket dropped under it", () => {
    const text = hostSendFailureText(tagged("RpcClientError"), {
      isThisMachine: true,
      fallback: "x",
    });
    expect(text).toBe(THIS_MACHINE_MAYBE_SENT);
    expect(text).not.toContain("not connected");
  });

  it("keeps another machine's words", () => {
    expect(hostSendFailureText(notConnected, { isThisMachine: false, fallback: "x" })).toBe(
      "Anton's MacBook M4MAX is not connected.",
    );
  });

  it("never shows a transport error's own words", () => {
    // What the coordinator composer printed on December 5, 2026.
    const read = Object.assign(new Error("SocketReadError: An error occurred during Read"), {
      _tag: "RpcClientError",
    });
    expect(hostSendFailureText(read, { isThisMachine: true, fallback: "x" })).toBe(
      THIS_MACHINE_MAYBE_SENT,
    );
    expect(hostSendFailureText(read, { isThisMachine: false, fallback: "x" })).toBe(
      CONNECTION_DROPPED_MAYBE_SENT,
    );
    // Untagged, as a wrapped or rethrown error arrives.
    for (const words of [
      "SocketReadError: An error occurred during Read",
      "RpcClientError: ping timeout",
      "An error occurred: ping timeout",
      "SocketCloseError: 1006",
    ]) {
      for (const isThisMachine of [true, false]) {
        const text = hostSendFailureText(new Error(words), { isThisMachine, fallback: "x" });
        expect(text).not.toMatch(/SocketReadError|SocketCloseError|RpcClientError|ping timeout/);
        expect(text).toContain("may not have gone through");
      }
      expect(composerFailureText(new Error(words), "Message not sent.")).toBe(
        CONNECTION_DROPPED_MAYBE_SENT,
      );
    }
  });

  it("never shows a socket error's own message, which names no class", () => {
    // effect 4: a SocketError's message is its reason's, without the tag.
    for (const words of [
      "An error occurred during Read",
      "An error occurred during Write",
      "An error occurred during Open",
      'timeout waiting for "open"',
      "SocketError: An error occurred during Read",
    ]) {
      expect(composerFailureText(new Error(words), "Message not sent.")).toBe(
        CONNECTION_DROPPED_MAYBE_SENT,
      );
      expect(hostSendFailureText(new Error(words), { isThisMachine: false, fallback: "x" })).toBe(
        CONNECTION_DROPPED_MAYBE_SENT,
      );
    }
    // A close says only its code, so the tag gives it away, however deep it sits.
    const close = Object.assign(new Error("1006"), { _tag: "SocketCloseError" });
    const socket = Object.assign(new Error("1006"), { _tag: "SocketError", reason: close });
    const wrapped = new Error("1006", { cause: socket });
    for (const error of [close, socket, wrapped]) {
      expect(composerFailureText(error, "Message not sent.")).toBe(CONNECTION_DROPPED_MAYBE_SENT);
    }
    expect(hostSendFailureText(socket, { isThisMachine: true, fallback: "x" })).toBe(
      THIS_MACHINE_MAYBE_SENT,
    );
    // A bare socket error is "the host was not there", so the send is tried again.
    expect(isTransientSendFailure(socket)).toBe(true);
    expect(isUnsentHostFailure(socket)).toBe(false);
  });

  it("keeps any other failure as it is in a composer", () => {
    expect(composerFailureText(new Error("Thread is archived"), "Message not sent.")).toBe(
      "Thread is archived",
    );
    expect(composerFailureText(new Error("M4 is not connected."), "Message not sent.")).toBe(
      "M4 is not connected.",
    );
    expect(composerFailureText("odd", "Message not sent.")).toBe("Message not sent.");
  });

  it("keeps a refusal from this machine's host", () => {
    expect(
      hostSendFailureText(new Error("Thread is archived"), { isThisMachine: true, fallback: "x" }),
    ).toBe("Thread is archived");
    expect(hostSendFailureText("odd", { isThisMachine: true, fallback: "Not sent." })).toBe(
      "Not sent.",
    );
  });
});

describe("a send that ended without an answer", () => {
  it("is one the host never confirmed, a lost connection or a transport failure", async () => {
    const { isUnconfirmedSendFailure } = await import("./transientSendRetry");
    // What `startThreadTurn` fails with after its own retries and deadline.
    expect(
      isUnconfirmedSendFailure({
        _tag: "EnvironmentSendUnconfirmedError",
        environmentId: "m5",
        message: "The message may not have been sent.",
      }),
    ).toBe(true);
    expect(
      isUnconfirmedSendFailure(
        new Error("wrapped", { cause: { _tag: "EnvironmentSendUnconfirmedError" } }),
      ),
    ).toBe(true);
    expect(isUnconfirmedSendFailure({ _tag: "RpcClientError" })).toBe(true);
    expect(isUnconfirmedSendFailure({ _tag: "EnvironmentRpcUnavailableError" })).toBe(true);
    expect(isUnconfirmedSendFailure({ _tag: "SocketReadError" })).toBe(true);
    expect(
      isUnconfirmedSendFailure(new Error("SocketReadError: An error occurred during Read")),
    ).toBe(true);
  });

  it("is not a host that said no", async () => {
    const { isUnconfirmedSendFailure } = await import("./transientSendRetry");
    expect(isUnconfirmedSendFailure(new Error("Choose a model for the coordinator."))).toBe(false);
    expect(isUnconfirmedSendFailure({ _tag: "OrchestratorCommandPreviouslyRejectedError" })).toBe(
      false,
    );
    expect(isUnconfirmedSendFailure(null)).toBe(false);
  });
});
