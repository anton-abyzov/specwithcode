import { encodeScreenShareFrame, SCREEN_CAPTURE_LOCK } from "@specweave-studio/contracts";
import { fastLooksAfter } from "./screenSharePicture.logic.ts";
import type { ScreenShareSessionDeps, ScreenShareGrab } from "./screenShareSession.deps.ts";
import type { Session } from "./screenShareSessionState.ts";

type FrameOwner = {
  current: () => boolean;
  allowLock: () => boolean;
  locked: (picture: boolean) => void;
  desktop: () => void;
  send: (frame: Uint8Array, safe: () => boolean) => void;
};

export const desktopReady = (session: Session, deps: ScreenShareSessionDeps) =>
  !session.deferredBanner && !session.cancelBanner && deps.banner.ready();

/** A capture, its state update and the final send must all refer to the same screen. */
export async function grabSessionFrame(
  session: Session,
  deps: ScreenShareSessionDeps,
  now: number,
  owner: FrameOwner,
) {
  const { capture } = deps;
  const lock = owner.allowLock();
  const state = capture.lockState?.();
  if (!lock && state !== "locked" && !desktopReady(session, deps)) return;
  const { displayId, lockEpoch } = session;
  const generation = capture.generation?.();
  const inputSeen = lock ? undefined : session.control.lastInput;
  session.grabbing = true;
  session.lastLookAt = now;
  const grab = await capture
    .grab(displayId, {
      viewport: session.viewport,
      previousDigest: session.lastDigest,
      ...(lock ? { lockScreenView: true } : {}),
    })
    .catch((): ScreenShareGrab => (lock ? { kind: "locked", picture: false } : { kind: "none" }));
  session.grabbing = false;
  if (!owner.current() || session.displayId !== displayId || session.lockEpoch !== lockEpoch)
    return;
  if (grab.kind === "locked" || grab.kind === "none") {
    session.fastLooks = fastLooksAfter(session.fastLooks, false);
    if (grab.kind === "locked" || lock) owner.locked(false);
    return;
  }
  const stable = () => generation === capture.generation?.() && lockEpoch === session.lockEpoch;
  const allowed = () =>
    lock
      ? owner.allowLock() && session.lockPicture === true
      : !session.showingLocked &&
        desktopReady(session, deps) &&
        (capture.lockState?.() ?? "unlocked") === "unlocked";
  if (!stable()) return;
  if (lock) {
    if (!owner.allowLock()) return;
    if (grab.kind === SCREEN_CAPTURE_LOCK.same && session.lockPicture) {
      session.fastLooks = fastLooksAfter(session.fastLooks, false);
      return;
    }
    if (grab.kind !== SCREEN_CAPTURE_LOCK.frame) return owner.locked(false);
    owner.locked(true);
  } else {
    if (grab.kind !== "frame" && grab.kind !== "same") return;
    if (session.lockGate != null) return;
    if (session.showingLocked) owner.desktop();
  }
  if (!allowed()) return;
  const changed = "digest" in grab && grab.digest !== session.lastDigest;
  session.fastLooks = fastLooksAfter(session.fastLooks, changed);
  if (!("digest" in grab) || !changed) return;
  session.lastDigest = grab.digest;
  session.unconfirmed = ++session.seq;
  session.unconfirmedAt = now;
  session.frames++;
  // At the lock screen, no pressed-key counters or input timing in frame statistics.
  const stats =
    session.viewport === null || lock
      ? {}
      : {
          stats: {
            ...(session.lastConfirmMs === undefined ? {} : { confirmMs: session.lastConfirmMs }),
            grabMs: grab.grabMs ?? 0,
            ...(grab.prepMs === undefined ? {} : { prepMs: grab.prepMs }),
            encodeMs: grab.encodeMs ?? 0,
            quality: grab.quality ?? 0,
            ...(inputSeen === undefined ? {} : { input: inputSeen }),
          },
        };
  owner.send(
    encodeScreenShareFrame(
      {
        seq: session.seq,
        displayId,
        width: grab.width,
        height: grab.height,
        ...(grab.pointer === undefined ? {} : { pointer: grab.pointer }),
        ...stats,
      },
      grab.jpeg,
    ),
    () => stable() && allowed() && (!lock || session.displayId === displayId),
  );
}
