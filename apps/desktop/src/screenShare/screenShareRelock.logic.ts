// @effect-diagnostics globalDate:off -- Dates only format the supplied clock.
import {
  SCREEN_SHARE_RELOCK_CHECK_MS,
  SCREEN_SHARE_RELOCK_GRACE_MS,
  type ScreenShareEndReason,
} from "@specweave-studio/contracts";
import type { ScreenControlLink } from "./screenControl.logic.ts";
import type { ScreenShareSessionDeps } from "./screenShareSession.deps.ts";

type Owner = { readonly sid: string; readonly device: { readonly thumbprint: string } };
type Helper = Pick<
  ScreenControlLink,
  "configure" | "relock" | "stop" | "leaveUnlocked" | "lockState" | "keepAlive"
>;
type Clock = Pick<ScreenShareSessionDeps, "after">;
interface Deps extends Clock {
  readonly verifyOrphan: () => Promise<boolean | null>;
  readonly result: (sid: string, locked: boolean) => void;
  readonly track: (work: Promise<unknown>) => void;
}
interface Duty {
  sid: string;
  readonly thumbprint: string;
  // A result can arrive after the control helper has already stopped.
  link: Helper | undefined;
  cancelKeep?: () => void;
  cancelGrace?: () => void;
  detached: boolean;
}

export const graceEnds = new Set<ScreenShareEndReason>([
  "viewer_ended",
  "viewer_silent",
  "no_host",
  "time_limit",
]);

/**
 * After a successful unlock, one helper owns the fallback even when the
 * WebSocket has gone. Keep that helper until a new one is armed or a final
 * decision has been sent. An ordinary control teardown would close stdin
 * and make the helper lock immediately.
 */
export class ScreenShareRelock {
  private duty: Duty | null = null;
  private readonly deps: Deps;
  private closing = false;
  private verification: Promise<void> = Promise.resolve();

  settled() {
    return this.verification;
  }
  constructor(deps: Deps) {
    this.deps = deps;
  }

  armed(session: Owner) {
    return this.duty?.sid === session.sid && this.duty.thumbprint === session.device.thumbprint;
  }

  blocks(session: Owner) {
    return (
      this.closing || (this.duty !== null && this.duty.thumbprint !== session.device.thumbprint)
    );
  }

  arm(session: Owner, link: Helper | undefined) {
    if (this.blocks(session)) return;
    const old = this.duty;
    if (old && (old.link === link || !link)) return;
    const duty: Duty = {
      sid: session.sid,
      thumbprint: session.device.thumbprint,
      link,
      detached: false,
    };
    this.duty = duty;
    const keep = () => {
      if (this.duty !== duty || !link) return;
      link.keepAlive();
      duty.cancelKeep = this.deps.after(30_000, keep);
    };
    if (link) duty.cancelKeep = this.deps.after(30_000, keep);
    if (old) {
      old.cancelGrace?.();
      old.cancelKeep?.();
      if (old.link) this.deps.track(this.disarm(old.link));
    }
  }

  // Called after the device proof, view approval, and the local grant checks.
  reconnect(session: Owner) {
    const duty = this.duty;
    if (!duty?.cancelGrace || this.blocks(session)) return;
    duty.cancelGrace();
    delete duty.cancelGrace;
    duty.sid = session.sid;
  }

  // An approved reconnect may remain view-only. Until control actually starts,
  // that view retains its old helper, configured to accept no further input.
  replace(session: Owner, link: Helper) {
    if (!this.armed(session)) return;
    this.reconnect(session);
    link.configure({ lockScreen: false, lockClicks: false, relockOnExit: true });
    this.arm(session, link);
  }

  private disarm(link: Helper) {
    return link
      .leaveUnlocked()
      .catch(() => false)
      .then(() => link.stop());
  }

  private take(): Duty | null {
    const duty = this.duty;
    this.duty = null;
    duty?.cancelKeep?.();
    duty?.cancelGrace?.();
    return duty;
  }

  /** Returns true if the ordinary teardown must leave this helper alone. */
  end(
    session: Owner,
    link: Helper | undefined,
    reason: ScreenShareEndReason,
    leave = false,
    elapsedMs = 0,
  ) {
    const duty = this.duty;
    if (!duty || !this.armed(session)) return false;
    const owns = !!link && duty.link === link;
    if (reason === "stopped_at_machine" || (reason === "viewer_ended" && leave)) {
      this.take();
      if (duty.link) this.deps.track(this.disarm(duty.link));
    } else if (!graceEnds.has(reason)) this.force();
    else if (!duty.cancelGrace) {
      duty.detached = true;
      duty.link?.configure({ lockScreen: false, lockClicks: false, relockOnExit: true });
      duty.cancelGrace = this.deps.after(
        Math.max(0, SCREEN_SHARE_RELOCK_GRACE_MS - elapsedMs),
        () => {
          if (this.duty === duty && duty.cancelGrace) this.force();
        },
      );
    }
    return owns;
  }

  /** Also covers revocation or app quit during the reconnect grace. */
  force(thumbprint?: string) {
    if (thumbprint !== undefined && this.duty?.thumbprint !== thumbprint) return;
    const duty = this.take();
    if (!duty) return;
    if (!duty.link) return this.orphan(duty.sid);
    this.closing = true;
    duty.link.configure({ lockScreen: false, lockClicks: false, relockOnExit: true });
    // The return value says only that the shortcut was posted. Verify the OS
    // reading independently, even on a failed acknowledgement.
    this.deps.track(duty.link.relock().catch(() => false));
    this.verification = new Promise<void>((resolve) => {
      this.deps.after(SCREEN_SHARE_RELOCK_CHECK_MS, () => {
        const checked = this.verify(duty);
        this.deps.track(checked);
        resolve(checked);
      });
    });
  }

  private async verify(duty: Duty) {
    let locked = false;
    try {
      const state = (await duty.link?.lockState().catch(() => null)) ?? null;
      locked = state?.screenLocked === true;
      if (state === null) locked = (await this.deps.verifyOrphan().catch(() => null)) === true;
    } finally {
      this.deps.result(duty.sid, locked);
      await duty.link?.stop().catch(() => {});
      this.closing = false;
    }
  }

  /** Handles a helper exit even after its original session is gone. */
  gone(link: Helper) {
    if (this.duty?.link !== link) return;
    const duty = this.take()!;
    this.orphan(duty.sid);
    if (duty.detached) this.deps.track(link.stop());
  }

  orphan(sid: string) {
    if (this.closing) return;
    this.closing = true;
    this.verification = this.deps
      .verifyOrphan()
      .catch(() => null)
      .then((locked) => {
        this.closing = false;
        this.deps.result(sid, locked === true);
      });
    this.deps.track(this.verification);
  }
}
