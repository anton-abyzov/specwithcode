/**
 * A coordinator message sent while this machine's own server is out.
 *
 * The composer used to refuse it: Send was off and the line above the box
 * said the machine was busy, so the person had to come back and press Send
 * again. Now the send is held as the thread view holds one (`lib/heldSend.ts`):
 * the text stays in the box and goes out once, when the server is back, unless
 * it changed, was cancelled, the person left the project or ten minutes passed.
 *
 * The hold is kept outside the component, by composer: the form is mounted
 * again when the viewer borrows the box, and the hold must outlive that.
 */
import type { EnvironmentConnectionPresentation } from "@specweave-studio/client-runtime/connection";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { useClockWhile } from "../../hooks/useClockWhile";
import { useLatestRef } from "../../hooks/useLatestRef";
import {
  connectedHeldSendStep,
  coordinatorDraftFingerprint,
  createHeldSendRegistry,
  type ComposerSubmitOutcome,
} from "../../lib/heldSend";
import { HELD_SEND_TOAST, heldSendStoppedToast } from "../../lib/machineStatus";
import type { ProjectCoordinatorComposer } from "../../studio/projectCoordinatorComposer";
import { toastManager } from "../ui/toast";

const HELD_TOAST_ID = "coordinator-send-held";
const holds = createHeldSendRegistry<ProjectCoordinatorComposer>();
const none = () => null;

const stopped = (reason: Parameters<typeof heldSendStoppedToast>[0]) =>
  toastManager.add({ type: "warning", ...heldSendStoppedToast(reason, "project") });

export function useCoordinatorHeldSend(input: {
  /** One per machine and project; the hold belongs to it. */
  readonly composer: ProjectCoordinatorComposer;
  /** The connection to the coordinator's machine; unknown reads as still out. */
  readonly phase: EnvironmentConnectionPresentation["phase"] | undefined;
  /** The Send button could send right now. */
  readonly ready: boolean;
  /** The composer's own send, which reports how it ended. */
  readonly send: () => Promise<ComposerSubmitOutcome>;
}): { readonly held: boolean; readonly hold: () => void } {
  const { composer, ready } = input;
  const phase = input.phase ?? "offline";
  const held = useSyncExternalStore(holds.subscribe, () => holds.get(composer), none);
  // Every second: it notices an edited draft, and the ten minutes.
  const nowMs = useClockWhile(held !== null, 1_000);
  const send = useLatestRef(input.send);

  const hold = useCallback(() => {
    const already = holds.get(composer) !== null;
    holds.hold(composer, {
      threadKey: "coordinator",
      fingerprint: coordinatorDraftFingerprint(composer.getSnapshot()),
      dispatchMode: null,
      submissionIntent: null,
      heldAtMs: Date.now(),
    });
    if (already) return;
    toastManager.add({
      type: "info",
      ...HELD_SEND_TOAST,
      timeout: 0,
      actionProps: {
        children: "Cancel",
        onClick: () => {
          holds.take(composer);
          toastManager.close(HELD_TOAST_ID);
        },
      },
      id: HELD_TOAST_ID,
    });
  }, [composer]);

  useEffect(() => {
    if (held === null) return;
    const step = connectedHeldSendStep(held, {
      threadKey: held.threadKey,
      fingerprint: coordinatorDraftFingerprint(composer.getSnapshot()),
      phase,
      composerReady: ready,
      nowMs,
    });
    if (step === "wait") return;
    holds.take(composer);
    toastManager.close(HELD_TOAST_ID);
    if (step !== "send") {
      stopped(step);
      return;
    }
    // A send that failed says why beside the box. One that was skipped says
    // nothing, and a held send never ends without a word.
    void send.current().then((outcome) => {
      if (outcome === "skipped") stopped("not-ready");
    });
  }, [composer, held, nowMs, phase, ready, send]);

  // Leaving the project with a send still held: say it was not sent.
  useEffect(
    () =>
      holds.mount(composer, () => {
        toastManager.close(HELD_TOAST_ID);
        stopped("left");
      }),
    [composer],
  );

  return { held: held !== null, hold };
}
