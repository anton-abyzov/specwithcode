import type { EnvironmentConnectionPresentation } from "@specweave-studio/client-runtime/connection";
import { THIS_MACHINE_RPC_UNAVAILABLE_MESSAGE } from "@specweave-studio/client-runtime/errors";
import type { EnvironmentId } from "@specweave-studio/contracts";

import { machineUnavailableTitle, THIS_MACHINE_BUSY_TITLE } from "../lib/machineStatus";
import type { EnvironmentScopeAccess } from "../state/session";

/** What New chat needs to know about one machine in this window's list. */
export interface NewChatMachine {
  readonly environmentId: EnvironmentId;
  /** The name the person knows the machine by. */
  readonly label: string;
  /** The app's own machine: a slow answer from it means busy, never offline. */
  readonly isThisMachine: boolean;
  readonly connection: Pick<EnvironmentConnectionPresentation, "phase" | "error"> &
    Partial<Pick<EnvironmentConnectionPresentation, "connectSignInRequired">>;
  /** This window's permission to change threads there, as far as it is loaded. */
  readonly access: EnvironmentScopeAccess;
  /** Whether the machine's configuration has reached this window. */
  readonly configLoaded: boolean;
  /** The folder the machine offers chats that have no project, when it has one. */
  readonly scratchWorkspaceRoot: string | null;
}

/** Why a new chat cannot start. Every cause has its own words. */
export type NewChatBlock =
  | { readonly reason: "this-machine-busy"; readonly machine: NewChatMachine }
  | { readonly reason: "machine-unavailable"; readonly machine: NewChatMachine }
  | { readonly reason: "machine-not-ready"; readonly machine: NewChatMachine }
  | { readonly reason: "machine-not-answering"; readonly machine: NewChatMachine }
  | { readonly reason: "signed-out"; readonly machine: NewChatMachine }
  | { readonly reason: "no-permission"; readonly machine: NewChatMachine }
  | { readonly reason: "permission-unconfirmed"; readonly machine: NewChatMachine }
  | { readonly reason: "no-chat-folder"; readonly machine: NewChatMachine }
  | { readonly reason: "machine-not-listed" }
  | { readonly reason: "no-machine-connected" }
  | { readonly reason: "none-can-start" }
  | { readonly reason: "choose-machine"; readonly labels: ReadonlyArray<string> };

export type NewChatDecision =
  | { readonly kind: "start"; readonly environmentId: EnvironmentId }
  | {
      readonly kind: "wait";
      readonly environmentId: EnvironmentId;
      /** What is not known yet: the machine's connection, or this window's permission there. */
      readonly for: "connection" | "permission";
      /** With no current machine: the other machines whose permission is loaded in the same step. */
      readonly alongside?: ReadonlyArray<EnvironmentId>;
    }
  | { readonly kind: "blocked"; readonly block: NewChatBlock };

export interface NewChatDecisionInput {
  /** The machine the person is working on, or null when the page belongs to none. */
  readonly current: EnvironmentId | null;
  readonly machines: ReadonlyArray<NewChatMachine>;
  /** Machines whose permission was asked for and did not arrive; asking again will not help. */
  readonly permissionChecked?: ReadonlySet<EnvironmentId>;
  /** The time to wait is over: what would have been waited for is now the reason. */
  readonly giveUp?: boolean;
}

const start = (machine: NewChatMachine): NewChatDecision => ({
  kind: "start",
  environmentId: machine.environmentId,
});
const blocked = (block: NewChatBlock): NewChatDecision => ({ kind: "blocked", block });

/** A machine that may yet answer is waited for; once the wait is over it is the reason. */
function waitOrBlock(
  machine: NewChatMachine,
  waitFor: "connection" | "permission",
  giveUp: boolean,
  block: NewChatBlock,
): NewChatDecision {
  return giveUp
    ? blocked(block)
    : { kind: "wait", environmentId: machine.environmentId, for: waitFor };
}

function connectedMachineDecision(
  machine: NewChatMachine,
  permissionChecked: ReadonlySet<EnvironmentId>,
  giveUp: boolean,
): NewChatDecision {
  const quiet: NewChatBlock = machine.isThisMachine
    ? { reason: "this-machine-busy", machine }
    : { reason: "machine-not-ready", machine };
  // Connected, but its configuration has not arrived: it says nothing yet about chat folders.
  if (!machine.configLoaded) return waitOrBlock(machine, "connection", giveUp, quiet);
  switch (machine.access) {
    case "granted":
      return machine.scratchWorkspaceRoot === null
        ? blocked({ reason: "no-chat-folder", machine })
        : start(machine);
    case "signed-out":
      return blocked({ reason: "signed-out", machine });
    case "denied":
      return blocked({ reason: "no-permission", machine });
    case "unknown":
      // Not loaded is not a refusal: the record is dropped after five idle minutes.
      return waitOrBlock(
        machine,
        "permission",
        giveUp || permissionChecked.has(machine.environmentId),
        machine.isThisMachine
          ? { reason: "this-machine-busy", machine }
          : { reason: "permission-unconfirmed", machine },
      );
  }
}

/**
 * Whether one machine can start a chat now. The switch names every connection
 * phase, so a new phase fails the typecheck here instead of falling into a
 * sentence written for another cause.
 */
export function machineNewChatDecision(
  machine: NewChatMachine,
  permissionChecked: ReadonlySet<EnvironmentId> = new Set(),
  giveUp = false,
): NewChatDecision {
  const phase = machine.connection.phase;
  switch (phase) {
    case "connected":
      return connectedMachineDecision(machine, permissionChecked, giveUp);
    case "connecting":
    case "reconnecting":
      return waitOrBlock(
        machine,
        "connection",
        giveUp,
        machine.isThisMachine
          ? { reason: "this-machine-busy", machine }
          : { reason: "machine-unavailable", machine },
      );
    case "available":
    case "offline":
      // The app's own server shares this device, so it is catching up. Another
      // machine nobody is connecting to will not appear by waiting.
      return machine.isThisMachine
        ? waitOrBlock(machine, "connection", giveUp, { reason: "this-machine-busy", machine })
        : blocked({ reason: "machine-unavailable", machine });
    case "error":
    case "unsupported":
      return blocked({ reason: "machine-unavailable", machine });
    default: {
      const unhandled: never = phase;
      return unhandled;
    }
  }
}

/**
 * Where a new chat starts, what it waits for, or why it cannot start. A chat
 * starts on the machine the person is working on and only there; with no such
 * machine it starts on the one machine that can, never on a silent pick.
 */
export function newChatDecision(input: NewChatDecisionInput): NewChatDecision {
  const permissionChecked = input.permissionChecked ?? new Set<EnvironmentId>();
  const giveUp = input.giveUp ?? false;
  if (input.current !== null) {
    const machine = input.machines.find((entry) => entry.environmentId === input.current);
    return machine
      ? machineNewChatDecision(machine, permissionChecked, giveUp)
      : blocked({ reason: "machine-not-listed" });
  }
  const decisions = input.machines.map((machine) => ({
    machine,
    decision: machineNewChatDecision(machine, permissionChecked, giveUp),
  }));
  // Permissions first, all in one step: loading them is quick, and until they are
  // known nobody can say which machines are able. A machine that is still
  // connecting must never keep a connected one from being asked.
  const unconfirmed = decisions.filter(
    (entry) => entry.decision.kind === "wait" && entry.decision.for === "permission",
  );
  if (unconfirmed.length > 0) {
    const [first, ...rest] = unconfirmed.map((entry) => entry.machine.environmentId);
    return {
      kind: "wait",
      environmentId: first!,
      for: "permission",
      ...(rest.length > 0 ? { alongside: rest } : {}),
    };
  }
  const able = decisions.filter((entry) => entry.decision.kind === "start");
  if (able.length === 1) return able[0]!.decision;
  if (able.length > 1) {
    return blocked({ reason: "choose-machine", labels: able.map((entry) => entry.machine.label) });
  }
  // None can start yet: one that is connecting may be a moment from ready.
  const connecting = decisions.find((entry) => entry.decision.kind === "wait");
  if (connecting) return connecting.decision;
  const own = decisions.find((entry) => entry.machine.isThisMachine) ?? decisions[0];
  if (own && (own.machine.isThisMachine || decisions.length === 1)) return own.decision;
  return blocked({
    reason: input.machines.some((machine) => machine.connection.phase === "connected")
      ? "none-can-start"
      : "no-machine-connected",
  });
}

export interface NewChatBlockToast {
  readonly title: string;
  readonly description: string;
}

const NOT_STARTED = "The new chat was not started.";

function listLabels(labels: ReadonlyArray<string>): string {
  if (labels.length <= 2) return labels.join(" and ");
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

/** The toast for a new chat that did not start: what is wrong, then what to do. */
export function newChatBlockToast(block: NewChatBlock): NewChatBlockToast {
  switch (block.reason) {
    case "this-machine-busy":
      return {
        title: THIS_MACHINE_BUSY_TITLE,
        description: `${NOT_STARTED} Try again once it catches up.`,
      };
    case "machine-unavailable": {
      const { machine } = block;
      const title = machineUnavailableTitle(
        machine.label,
        machine.connection,
        machine.isThisMachine,
      );
      return machine.isThisMachine
        ? { title, description: NOT_STARTED }
        : {
            title,
            description: `${NOT_STARTED} A new chat starts on the machine you are working on. Try again once ${machine.label} is back, or open a chat or project on another machine first.`,
          };
    }
    case "machine-not-ready":
      return {
        title: `${block.machine.label} is not ready yet`,
        description: `${NOT_STARTED} It is connected but has not sent its settings. Try again in a moment.`,
      };
    case "machine-not-answering":
      return {
        title: `${block.machine.label} isn't answering`,
        description: `${NOT_STARTED} A new chat starts on the machine you are working on. Try again once ${block.machine.label} answers, or open a chat or project on another machine first.`,
      };
    case "signed-out":
      return {
        title: `This window is signed out of ${block.machine.label}`,
        description: `${NOT_STARTED} Reload the window to sign in again.`,
      };
    case "no-permission":
      return {
        title: `Could not start a chat on ${block.machine.label}`,
        description: "This connection cannot change threads or projects on that machine.",
      };
    case "permission-unconfirmed":
      return {
        title: `${block.machine.label} did not confirm this window's access`,
        description: `${NOT_STARTED} Try again in a moment.`,
      };
    case "no-chat-folder":
      return {
        title: `Could not start a chat on ${block.machine.label}`,
        description:
          "That machine offers no folder for chats without a project. Start the chat in one of its projects.",
      };
    case "machine-not-listed":
      return {
        title: "Could not start a chat",
        description:
          "The machine this page belongs to is no longer in this window's list. Open a chat or project on another machine first.",
      };
    case "no-machine-connected":
      return {
        title: "No machine is connected",
        description: `${NOT_STARTED} Try again once a machine is connected.`,
      };
    case "none-can-start":
      return {
        title: "Could not start a chat",
        description:
          "None of the connected machines can start one from this window. Open Settings > Machines to see why.",
      };
    case "choose-machine":
      return {
        title: "Choose a machine for the new chat",
        description: `${listLabels(block.labels)} can each start one. Open a chat or project on the machine you want, then start the chat.`,
      };
  }
}

/**
 * The toast for a request the machine never answered (a dropped socket, a ping
 * timeout). The window still read the machine as connected when it was sent, so
 * this is the first sign that its service stopped answering: it is the machine's
 * state and gets the machine's words, never the transport error's own text.
 * `startsChat` is the New chat action; other actions keep their own title.
 */
export function unansweredRequestToast(input: {
  readonly title: string;
  readonly machine: NewChatMachine;
  readonly startsChat: boolean;
}): NewChatBlockToast {
  const { machine } = input;
  if (input.startsChat) {
    return newChatBlockToast({
      reason: machine.isThisMachine ? "this-machine-busy" : "machine-not-answering",
      machine,
    });
  }
  return {
    title: input.title,
    description: machine.isThisMachine
      ? THIS_MACHINE_RPC_UNAVAILABLE_MESSAGE
      : `${machine.label} did not answer. Try again once it is back.`,
  };
}
