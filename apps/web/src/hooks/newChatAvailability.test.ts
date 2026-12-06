import type { EnvironmentConnectionPhase } from "@specweave-studio/client-runtime/connection";
import { EnvironmentId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  machineNewChatDecision,
  newChatBlockToast,
  newChatDecision,
  unansweredRequestToast,
  type NewChatBlock,
  type NewChatDecision,
  type NewChatMachine,
} from "./newChatAvailability";

const here = EnvironmentId.make("this-machine");
const worker = EnvironmentId.make("worker");
const other = EnvironmentId.make("other-worker");

function machine(overrides: Partial<NewChatMachine> = {}): NewChatMachine {
  return {
    environmentId: here,
    label: "Laptop",
    isThisMachine: true,
    connection: { phase: "connected", error: null },
    access: "granted",
    configLoaded: true,
    scratchWorkspaceRoot: "/data/scratch",
    ...overrides,
  };
}
const remote = (overrides: Partial<NewChatMachine> = {}) =>
  machine({ environmentId: worker, label: "Worker", isThisMachine: false, ...overrides });

function blockOf(decision: NewChatDecision): NewChatBlock {
  if (decision.kind !== "blocked") throw new Error(`Expected a block, got ${decision.kind}`);
  return decision.block;
}
const toastOf = (decision: NewChatDecision) => newChatBlockToast(blockOf(decision));
const words = (decision: NewChatDecision) => {
  const toast = toastOf(decision);
  return `${toast.title} ${toast.description}`;
};

// Every phase is named: a phase added to the contract fails the typecheck here.
const PHASES: Record<EnvironmentConnectionPhase, true> = {
  available: true,
  offline: true,
  connecting: true,
  reconnecting: true,
  connected: true,
  error: true,
  unsupported: true,
};
const phases = Object.keys(PHASES) as EnvironmentConnectionPhase[];
const notConnected = phases.filter((phase) => phase !== "connected");

/** The sentence a machine that is not answering used to get, whatever was wrong. */
const WRONG_CAUSE = [/without a project/i, /open a folder/i, /no connected machine/i];

const NOT_CONNECTED_CASES = [true, false].flatMap((isThisMachine) =>
  notConnected.map((phase) => ({
    who: isThisMachine ? "this machine" : "another machine",
    isThisMachine,
    phase,
  })),
);

describe("a machine that is not connected never reads as a missing project", () => {
  it.each(NOT_CONNECTED_CASES)("$who, $phase", ({ isThisMachine, phase }) => {
    const target = machine({
      environmentId: isThisMachine ? here : worker,
      label: isThisMachine ? "Laptop" : "Worker",
      isThisMachine,
      connection: { phase, error: null },
      // What a stale or unloaded window holds while the machine is away.
      access: "unknown",
      configLoaded: false,
      scratchWorkspaceRoot: null,
    });
    const first = machineNewChatDecision(target);
    expect(first.kind).not.toBe("start");
    const settled = machineNewChatDecision(target, new Set(), true);
    expect(settled.kind).toBe("blocked");
    for (const pattern of WRONG_CAUSE) expect(words(settled)).not.toMatch(pattern);
    expect(words(settled)).toContain("The new chat was not started.");
  });
});

describe("this window's own machine", () => {
  it("is busy, never offline, while its service does not answer", () => {
    for (const phase of ["reconnecting", "connecting", "offline", "available"] as const) {
      const target = machine({ connection: { phase, error: "socket closed" } });
      expect(machineNewChatDecision(target)).toEqual({
        kind: "wait",
        environmentId: here,
        for: "connection",
      });
      expect(toastOf(machineNewChatDecision(target, new Set(), true))).toEqual({
        title: "SpecWithCode on this machine is busy",
        description: "The new chat was not started. Try again once it catches up.",
      });
    }
  });

  it("says its connection failed once the app stopped retrying", () => {
    const decision = machineNewChatDecision(
      machine({ connection: { phase: "error", error: "refused" } }),
    );
    expect(toastOf(decision).title).toBe("Connection to SpecWithCode on this machine failed");
  });

  it("is busy when it is connected but never confirms this window's permission", () => {
    const target = machine({ access: "unknown" });
    expect(machineNewChatDecision(target)).toEqual({
      kind: "wait",
      environmentId: here,
      for: "permission",
    });
    expect(toastOf(machineNewChatDecision(target, new Set([here]))).title).toBe(
      "SpecWithCode on this machine is busy",
    );
  });
});

describe("another machine as the current machine", () => {
  it("is waited for while it connects, then named with the app's words for its state", () => {
    const target = remote({ connection: { phase: "reconnecting", error: "timed out" } });
    expect(machineNewChatDecision(target)).toMatchObject({ kind: "wait", for: "connection" });
    const toast = toastOf(machineNewChatDecision(target, new Set(), true));
    expect(toast.title).toBe("Can't reach Worker");
    expect(toast.description).toContain("A new chat starts on the machine you are working on.");
    expect(toast.description).toContain("once Worker is back");
  });

  it("is not waited for when nothing is connecting to it", () => {
    expect(
      toastOf(machineNewChatDecision(remote({ connection: { phase: "available", error: null } })))
        .title,
    ).toBe("Worker is not connected");
    expect(
      toastOf(machineNewChatDecision(remote({ connection: { phase: "offline", error: null } })))
        .title,
    ).toBe("This device is offline");
    expect(
      toastOf(machineNewChatDecision(remote({ connection: { phase: "unsupported", error: null } })))
        .title,
    ).toBe("Worker needs an app update");
  });

  it("asks for a sign-in when that is what stopped the connection", () => {
    const decision = machineNewChatDecision(
      remote({ connection: { phase: "error", error: null, connectSignInRequired: true } }),
    );
    expect(toastOf(decision).title).toBe("Sign in to reach Worker");
  });
});

describe("a connected machine", () => {
  it("starts the chat when this window may change threads and a chat folder is offered", () => {
    expect(machineNewChatDecision(machine())).toEqual({ kind: "start", environmentId: here });
  });

  it("has its permission loaded before it is read as a refusal", () => {
    const target = remote({ access: "unknown" });
    expect(machineNewChatDecision(target)).toEqual({
      kind: "wait",
      environmentId: worker,
      for: "permission",
    });
    // Asked once and nothing came: asking again will not help.
    expect(toastOf(machineNewChatDecision(target, new Set([worker]))).title).toBe(
      "Worker did not confirm this window's access",
    );
  });

  it("names a missing permission, a lost sign-in and a missing chat folder apart", () => {
    expect(words(machineNewChatDecision(remote({ access: "denied" })))).toBe(
      "Could not start a chat on Worker This connection cannot change threads or projects on that machine.",
    );
    expect(toastOf(machineNewChatDecision(remote({ access: "signed-out" }))).title).toBe(
      "This window is signed out of Worker",
    );
    expect(words(machineNewChatDecision(remote({ scratchWorkspaceRoot: null })))).toBe(
      "Could not start a chat on Worker That machine offers no folder for chats without a project. Start the chat in one of its projects.",
    );
  });

  it("waits for its configuration before saying it has no chat folder", () => {
    const target = remote({ configLoaded: false, scratchWorkspaceRoot: null });
    expect(machineNewChatDecision(target)).toMatchObject({ kind: "wait", for: "connection" });
    expect(toastOf(machineNewChatDecision(target, new Set(), true)).title).toBe(
      "Worker is not ready yet",
    );
  });
});

describe("where a new chat starts", () => {
  it("starts on the current machine and never on another one that could", () => {
    const busy = machine({ connection: { phase: "reconnecting", error: null } });
    const decision = newChatDecision({ current: here, machines: [busy, remote()], giveUp: true });
    expect(blockOf(decision).reason).toBe("this-machine-busy");
    expect(newChatDecision({ current: worker, machines: [busy, remote()] })).toEqual({
      kind: "start",
      environmentId: worker,
    });
  });

  it("says the page's machine is gone when it is no longer listed", () => {
    expect(blockOf(newChatDecision({ current: other, machines: [machine()] })).reason).toBe(
      "machine-not-listed",
    );
  });

  it("with no current machine, starts on the one machine that can", () => {
    expect(
      newChatDecision({
        current: null,
        machines: [remote(), remote({ environmentId: other, access: "denied" })],
      }),
    ).toEqual({ kind: "start", environmentId: worker });
  });

  it("with no current machine, settles every machine before it picks the only one", () => {
    const loading = remote({ environmentId: other, label: "Other", access: "unknown" });
    expect(newChatDecision({ current: null, machines: [remote(), loading] })).toEqual({
      kind: "wait",
      environmentId: other,
      for: "permission",
    });
  });

  it("with no current machine, loads every unknown permission in one step", () => {
    const first = remote({ access: "unknown" });
    const second = remote({ environmentId: other, label: "Other", access: "unknown" });
    expect(newChatDecision({ current: null, machines: [first, second] })).toEqual({
      kind: "wait",
      environmentId: worker,
      for: "permission",
      alongside: [other],
    });
  });

  it("with no current machine, a machine that is connecting never keeps a connected one from being asked", () => {
    const connecting = remote({ connection: { phase: "connecting", error: null } });
    const unloaded = remote({ environmentId: other, label: "Other", access: "unknown" });
    // Listed first, and still not the one that is waited for.
    expect(newChatDecision({ current: null, machines: [connecting, unloaded] })).toEqual({
      kind: "wait",
      environmentId: other,
      for: "permission",
    });
    // Once the connected machine is known to be able, the chat starts there at once.
    expect(
      newChatDecision({
        current: null,
        machines: [connecting, remote({ environmentId: other, label: "Other" })],
      }),
    ).toEqual({ kind: "start", environmentId: other });
  });

  it("with no current machine and none able yet, waits for one that is connecting", () => {
    const connecting = remote({ connection: { phase: "reconnecting", error: null } });
    const refused = remote({ environmentId: other, label: "Other", access: "denied" });
    expect(newChatDecision({ current: null, machines: [refused, connecting] })).toEqual({
      kind: "wait",
      environmentId: worker,
      for: "connection",
    });
  });

  it("with no current machine and several that can, asks which instead of claiming none can", () => {
    const decision = newChatDecision({
      current: null,
      machines: [remote(), remote({ environmentId: other, label: "Other" })],
    });
    expect(toastOf(decision)).toEqual({
      title: "Choose a machine for the new chat",
      description:
        "Worker and Other can each start one. Open a chat or project on the machine you want, then start the chat.",
    });
  });

  it("with no current machine and none that can, gives the real reason", () => {
    const away = { phase: "available", error: null } as const;
    expect(newChatDecision({ current: null, machines: [] })).toEqual({
      kind: "blocked",
      block: { reason: "no-machine-connected" },
    });
    expect(
      toastOf(
        newChatDecision({
          current: null,
          machines: [
            remote({ connection: away }),
            remote({ environmentId: other, connection: away }),
          ],
        }),
      ).title,
    ).toBe("No machine is connected");
    // One machine only: its own reason, not a general one.
    expect(
      toastOf(newChatDecision({ current: null, machines: [remote({ connection: away })] })).title,
    ).toBe("Worker is not connected");
    expect(
      blockOf(
        newChatDecision({
          current: null,
          machines: [
            remote({ access: "denied" }),
            remote({ environmentId: other, scratchWorkspaceRoot: null }),
          ],
        }),
      ).reason,
    ).toBe("none-can-start");
  });
});

describe("a request the machine never answered", () => {
  it("is this machine being busy when New chat was pressed, not a missing project", () => {
    expect(
      unansweredRequestToast({
        title: "Could not start a chat",
        machine: machine(),
        startsChat: true,
      }),
    ).toEqual({
      title: "SpecWithCode on this machine is busy",
      description: "The new chat was not started. Try again once it catches up.",
    });
  });

  it("names another machine that stopped answering", () => {
    const toast = unansweredRequestToast({
      title: "Could not start a chat",
      machine: remote(),
      startsChat: true,
    });
    expect(toast.title).toBe("Worker isn't answering");
    expect(toast.description).toContain("The new chat was not started.");
  });

  it("keeps another action's title and replaces only the transport error's words", () => {
    expect(
      unansweredRequestToast({
        title: "Could not switch machine",
        machine: remote(),
        startsChat: false,
      }),
    ).toEqual({
      title: "Could not switch machine",
      description: "Worker did not answer. Try again once it is back.",
    });
    expect(
      unansweredRequestToast({
        title: "Could not switch machine",
        machine: machine(),
        startsChat: false,
      }).description,
    ).toBe("SpecWithCode on this machine is busy. Try again once it catches up.");
  });
});
