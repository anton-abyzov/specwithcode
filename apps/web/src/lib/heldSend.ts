/**
 * A thread send made while this machine's own server is out.
 *
 * The app's own machine is never offline: a server that does not answer is
 * busy or restarting and comes back by itself. A send pressed during that
 * used to be refused, and the person had to notice the machine was back and
 * press Send again (increment 1668). Now the thread view holds it: the draft
 * stays in the composer, and it is sent once when the connection is back,
 * unless the draft changed, the person cancelled or left the thread, or the
 * machine did not come back in time.
 *
 * The hold lives in the window's memory only. A reload forgets it and the
 * draft is still in the composer.
 *
 * The project coordinator's composer holds a send the same way
 * (`components/studio/useCoordinatorHeldSend.ts`), with the registry below.
 */
import type { EnvironmentConnectionPresentation } from "@specweave-studio/client-runtime/connection";

import { isThisMachineCatchingUp } from "./machineStatus";

/** After this long the send is dropped: later it would arrive as a surprise. */
export const HELD_SEND_MAX_WAIT_MS = 10 * 60_000;

export interface HeldSend<Mode = unknown, Intent = unknown> {
  /** The thread whose composer holds the draft. */
  readonly threadKey: string;
  /** What the draft held when Send was pressed. */
  readonly fingerprint: string;
  readonly dispatchMode: Mode;
  readonly submissionIntent: Intent;
  readonly heldAtMs: number;
}

interface FingerprintedDraft {
  readonly prompt: string;
  readonly images: ReadonlyArray<{ readonly id: string }>;
  readonly files: ReadonlyArray<{ readonly id: string }>;
  readonly terminalContexts: ReadonlyArray<unknown>;
  readonly previewAnnotations: ReadonlyArray<unknown>;
  readonly reviewComments: ReadonlyArray<unknown>;
  readonly threadContexts: ReadonlyArray<unknown>;
}

/** Identifies what a draft holds, so a held send goes out only for the draft it was pressed on. */
export function heldSendFingerprint(draft: FingerprintedDraft | null | undefined): string {
  if (draft === null || draft === undefined) return "empty";
  return JSON.stringify([
    draft.prompt,
    draft.images.map((image) => image.id),
    draft.files.map((file) => file.id),
    draft.terminalContexts.length,
    draft.previewAnnotations.length,
    draft.reviewComments.length,
    draft.threadContexts.length,
  ]);
}

export type HeldSendStep =
  /** The machine is still out, or the composer is not ready yet. */
  | "wait"
  /** Connected, the composer is ready and the draft is the one that was held. */
  | "send"
  | "edited"
  | "left"
  | "timed-out"
  /** The connection failed for good; nothing will bring it back by itself. */
  | "stopped";

export function heldSendStep(
  held: HeldSend,
  now: {
    readonly threadKey: string;
    readonly fingerprint: string;
    readonly phase: EnvironmentConnectionPresentation["phase"];
    /** Every state that makes the send handler return without sending is clear. */
    readonly composerReady: boolean;
    readonly nowMs: number;
  },
): HeldSendStep {
  if (now.threadKey !== held.threadKey) return "left";
  if (now.fingerprint !== held.fingerprint) return "edited";
  if (now.phase === "connected" && now.composerReady) return "send";
  if (now.phase !== "connected" && !isThisMachineCatchingUp(now.phase)) return "stopped";
  return now.nowMs - held.heldAtMs > HELD_SEND_MAX_WAIT_MS ? "timed-out" : "wait";
}

/**
 * Whether a held send that was handed to the send handler went nowhere. The
 * handler has returns that say nothing. A held send never ends that way: a
 * draft that is unchanged, not on its way and not held again was not sent,
 * and the thread says so.
 */
export function heldSendWentNowhere(input: {
  readonly fingerprintHeld: string;
  readonly fingerprintNow: string;
  readonly sendInFlight: boolean;
  readonly heldAgain: boolean;
}): boolean {
  return !input.heldAgain && !input.sendInFlight && input.fingerprintNow === input.fingerprintHeld;
}

/** What the coordinator's draft holds: the text and which files are attached. */
export function coordinatorDraftFingerprint(draft: {
  readonly prompt: string;
  readonly attachments: ReadonlyArray<{ readonly id: string }>;
}): string {
  return JSON.stringify([draft.prompt, draft.attachments.map((attachment) => attachment.id)]);
}

/**
 * How a composer's own send ended. `skipped` is the only end that says
 * nothing: the draft was empty, already on its way, or changed under the send.
 */
export type ComposerSubmitOutcome = "sent" | "handled" | "failed" | "skipped";

/**
 * Once the machine is back, how long a composer that still cannot send is
 * waited for. Long enough for a loaded server's first snapshot; past it the
 * block is something else, and the notice must stop promising a send.
 */
export const HELD_SEND_READY_GRACE_MS = 30_000;

/**
 * The step for a composer that can stay blocked while connected (no model,
 * a project that changed hands). Then the machine did catch up, so the wait
 * ends as "not ready", never as "this machine did not catch up", and it ends
 * {@link HELD_SEND_READY_GRACE_MS} after the connection came back.
 */
export function connectedHeldSendStep(
  held: HeldSend,
  now: Parameters<typeof heldSendStep>[1] & {
    /** When the connection was seen to be back, or null while it is out. */
    readonly connectedSinceMs?: number | null;
  },
): HeldSendStep | "not-ready" {
  const step = heldSendStep(held, now);
  if (now.phase !== "connected") return step;
  if (step === "timed-out") return "not-ready";
  const since = now.connectedSinceMs ?? null;
  return step === "wait" && since !== null && now.nowMs - since > HELD_SEND_READY_GRACE_MS
    ? "not-ready"
    : step;
}

/**
 * Whether the coordinator's composer holds a send pressed now: the only thing
 * in the way is this machine's own server being busy. Signed out or stopped is
 * not busy, and a send that something else would refuse once the server is
 * back is not held, so Send is never live for a message that cannot go out.
 */
export function coordinatorHoldsWhileOut(input: {
  readonly hostIsThisDevice: boolean;
  /** The tone of the status line above the box, or none when nothing is in the way. */
  readonly hostTone: string | null | undefined;
  readonly ownershipProblem: boolean;
  readonly modelIncompatible: boolean;
  /** A model is chosen, or the project already has a coordinator. */
  readonly canStart: boolean;
  readonly savingModel: boolean;
  readonly sending: boolean;
}): boolean {
  return (
    input.hostIsThisDevice &&
    input.hostTone === "busy" &&
    !input.ownershipProblem &&
    !input.modelIncompatible &&
    input.canStart &&
    !input.savingModel &&
    !input.sending
  );
}

/**
 * Held sends by the composer they belong to, kept outside any component: a
 * composer that is mounted again (the viewer borrows the coordinator's box)
 * keeps its hold. A composer that leaves and is not back a moment later gives
 * its hold up, and `onAbandoned` says so.
 */
export function createHeldSendRegistry<Key extends object>(
  defer: (run: () => void) => void = (run) => {
    setTimeout(run, 0);
  },
) {
  const holds = new Map<Key, HeldSend>();
  const mounts = new Map<Key, number>();
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of listeners) listener();
  };
  const take = (key: Key): HeldSend | null => {
    const held = holds.get(key) ?? null;
    if (held !== null) {
      holds.delete(key);
      emit();
    }
    return held;
  };
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: (key: Key): HeldSend | null => holds.get(key) ?? null,
    hold: (key: Key, held: HeldSend) => {
      holds.set(key, held);
      emit();
    },
    /** Ends the hold and returns it, or null when there was none. */
    take,
    /** A composer for `key` is on screen; call the result when it leaves. */
    mount: (key: Key, onAbandoned: () => void) => {
      mounts.set(key, (mounts.get(key) ?? 0) + 1);
      return () => {
        mounts.set(key, Math.max(0, (mounts.get(key) ?? 1) - 1));
        defer(() => {
          if ((mounts.get(key) ?? 0) > 0) return;
          mounts.delete(key);
          if (take(key) !== null) onAbandoned();
        });
      };
    },
  };
}
