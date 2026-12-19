// @effect-diagnostics globalDate:off -- Only formats the supplied clock.
import {
  SCREEN_CONTROL_LOCK,
  SCREEN_SHARE_FEATURES,
  SCREEN_SHARE_UNLOCK_EVERY_MS,
  SCREEN_SHARE_UNLOCK_FAILURES,
  SCREEN_SHARE_UNLOCK_PAUSE_MS,
  SCREEN_SHARE_UNLOCK_RESULT_MS,
  readScreenShareUnlock,
  type ScreenShareAuditLockEvent,
  type ScreenShareEndReason,
} from "@specweave-studio/contracts";
import type { ScreenShareSessionDeps } from "./screenShareSession.deps.ts";
import type { Session } from "./screenShareSessionState.ts";
import type {
  ScreenControlGate,
  HelperEvent,
  ScreenControlUnlockResult,
} from "./screenControl.logic.ts";
import { ScreenShareRelock } from "./screenShareRelock.logic.ts";

interface SessionHost {
  current: () => Session | null;
  track: (work: Promise<unknown>) => void;
  refresh: (session: Session) => void;
  release: (session: Session) => void;
  locked: (session: Session, picture: boolean) => void;
  unlocked: (session: Session) => void;
  fault: (session: Session) => void;
}
interface Attempts {
  failures: number;
  pausedUntil: number;
  lastUnlock: number;
  generation: number;
}

export class ScreenShareLock {
  readonly relock: ScreenShareRelock;
  private readonly deps: ScreenShareSessionDeps;
  private readonly host: SessionHost;
  private readonly devices = new Map<string, Attempts>();
  private readonly lockedSeen = new WeakSet<Session>();

  constructor(deps: ScreenShareSessionDeps, host: SessionHost) {
    this.deps = deps;
    this.host = host;
    this.relock = new ScreenShareRelock({
      after: deps.after,
      track: host.track,
      verifyOrphan: () => deps.control?.relockOrphaned() ?? Promise.resolve(null),
      result: (sid, ok) => {
        this.event(sid, ok ? "relocked" : "relock_failed");
        const session = host.current();
        if (session?.sid === sid && session.phase === "live") {
          session.relockFailed = !ok;
          host.refresh(session);
        }
      },
    });
  }

  private event(sid: string, event: ScreenShareAuditLockEvent) {
    return this.deps.store.appendLockEvent(sid, event, new Date(this.deps.now()).toISOString());
  }

  mode(s: Session) {
    const { store, control } = this.deps;
    const {
      device,
      control: { link },
    } = s;
    if (!control?.lockScreen || link?.lockScreen === false) return "off";
    return device.kind === "connect" &&
      device.linked === true &&
      store.hasControlGrant(device.thumbprint) &&
      store.hasUnlockGrant(device.thumbprint)
      ? "on"
      : "available";
  }

  enabled(s: Session) {
    return !!s.lockOptIn && s.lockOffered === true && this.mode(s) === "on";
  }

  private attempts(s: Session) {
    const tp = s.device.thumbprint;
    let a = this.devices.get(tp);
    if (!a) {
      a = { failures: 0, pausedUntil: 0, lastUnlock: -Infinity, generation: 0 };
      this.devices.set(tp, a);
    }
    return a;
  }

  private paused(s: Session) {
    const until = this.devices.get(s.device.thumbprint)?.pausedUntil ?? 0;
    return until > this.deps.now() ? until : 0;
  }

  pictureAllowed(s: Session) {
    return (
      this.enabled(s) &&
      s.showingLocked &&
      s.lockGate === SCREEN_CONTROL_LOCK.gate &&
      s.control.mode === "on" &&
      s.control.link?.lockScreen === true
    );
  }

  private allowed(s: Session) {
    return this.pictureAllowed(s) && !this.paused(s);
  }

  // Re-evaluate the current grants and the actual helper version at every boundary.
  sync(s: Session) {
    const link = s.control.link;
    const allowed = this.allowed(s);
    const changed = s.lockAllowed !== allowed;
    s.lockAllowed = allowed;
    if (!link?.lockScreen) return;
    link.configure({
      lockScreen: allowed,
      lockClicks: allowed && !!s.lockPicture && !!s.lockConfirmed,
      relockOnExit: this.relock.armed(s),
    });
    if (allowed && changed) {
      const epoch = s.lockEpoch;
      this.host.track(
        link.lockState().then((state) => {
          if (
            s.lockEpoch === epoch &&
            s.control.link === link &&
            state?.screenLocked === true &&
            state.lockScreen
          )
            this.lockedSeen.add(s);
        }),
      );
    }
  }

  fields(s: Session, features: string[]) {
    const mode = this.mode(s);
    s.lockOffered = mode === "on";
    s.lockAvailable = mode === "available";
    if (s.lockOffered) features.push(SCREEN_SHARE_FEATURES.lockScreen);
    else if (s.lockAvailable) features.push(SCREEN_SHARE_FEATURES.lockScreenAvailable);
    if (!this.enabled(s)) return {};
    const until = this.paused(s);
    const relock = s.relockFailed
      ? ("failed" as const)
      : this.relock.armed(s)
        ? ("armed" as const)
        : undefined;
    return {
      ...(relock ? { relock } : {}),
      ...(s.showingLocked && s.lockGate !== "locked"
        ? {
            lockScreen: {
              state: until
                ? "paused"
                : s.unlocking
                  ? "unlocking"
                  : s.stillLocked
                    ? "still_locked"
                    : "locked",
              picture: !!s.lockPicture && this.pictureAllowed(s),
              ...(until ? { pausedUntil: until } : {}),
            },
          }
        : {}),
    };
  }

  resetPicture(s: Session) {
    s.lockEpoch = (s.lockEpoch ?? 0) + 1;
    s.lockPicture = false;
    s.lockConfirmed = false;
    s.lastDigest = null;
  }

  gate(s: Session, raw: ScreenControlGate) {
    if (this.host.current() !== s || (s.control.mode !== "starting" && s.control.mode !== "on"))
      return;
    const before = s.lockGate;
    if (before === raw) return;
    const unlocked =
      before === SCREEN_CONTROL_LOCK.gate &&
      raw === null &&
      s.lockAllowed &&
      this.lockedSeen.has(s);
    s.lockGate = raw;
    if (before === undefined && raw === null) return;
    this.lockedSeen.delete(s);
    this.resetPicture(s);
    if (raw !== null) {
      if (s.control.mode === "on") {
        this.host.release(s);
        if (s.showingLocked) this.host.refresh(s);
        else this.host.locked(s, false);
      }
    } else if (unlocked) this.success(s);
    this.sync(s);
  }

  private success(s: Session) {
    const link = s.control.link;
    if (!link || this.host.current() !== s || s.control.mode !== "on") return;
    const a = this.attempts(s);
    a.generation++;
    a.failures = 0;
    a.pausedUntil = 0;
    s.stillLocked = false;
    s.unlocking = false;
    if (!s.showingLocked && this.relock.armed(s)) return;
    s.showingLocked = false;
    s.lockGate = null;
    this.resetPicture(s);
    this.relock.arm(s, link);
    this.sync(s);
    this.event(s.sid, "unlock_ok");
    this.deps.store.touchUnlockGrant(s.device.thumbprint);
    this.host.unlocked(s);
  }

  private failure(s: Session, a: Attempts) {
    this.event(s.sid, "unlock_failed");
    if (++a.failures >= SCREEN_SHARE_UNLOCK_FAILURES && !this.paused(s)) {
      a.pausedUntil = this.deps.now() + SCREEN_SHARE_UNLOCK_PAUSE_MS;
      a.failures = 0;
      const until = a.pausedUntil;
      this.deps.after(SCREEN_SHARE_UNLOCK_PAUSE_MS, () => {
        if (a.pausedUntil !== until) return;
        a.pausedUntil = 0;
        this.refreshDevice(s);
      });
    }
    this.refreshDevice(s);
  }

  private refreshDevice(s: Session) {
    const current = this.host.current();
    if (current?.device.thumbprint !== s.device.thumbprint || current.phase !== "live") return;
    current.stillLocked = !!this.attempts(current).failures;
    if (this.paused(current)) this.host.release(current);
    this.sync(current);
    this.host.refresh(current);
  }

  // A Return sent as normal keyboard input counts too, even if the socket
  // closes before the five-second reading. Success invalidates old timers.
  private returned(s: Session) {
    const link = s.control.link!;
    const a = this.attempts(s);
    const generation = a.generation;
    this.event(s.sid, "unlock_tried");
    this.deps.after(SCREEN_SHARE_UNLOCK_RESULT_MS, () => {
      if (a.generation !== generation) return;
      const check = async () => {
        const state = s.control.link === link ? await link.lockState().catch(() => null) : null;
        if (a.generation !== generation) return;
        if (
          state?.screenLocked === true ||
          (state === null && this.deps.capture.lockState?.() === "locked")
        )
          this.failure(s, a);
        else if (
          state?.screenLocked === false &&
          !state.lockScreen &&
          s.control.link === link &&
          this.lockedSeen.has(s)
        )
          this.success(s);
      };
      this.host.track(check());
    });
  }

  filter(s: Session, events: ReadonlyArray<HelperEvent>) {
    if (!this.allowed(s) || s.unlocking) return s.control.held.releasesIn(events);
    const out: HelperEvent[] = [];
    for (const e of events) {
      if (e.t === "button" && e.down && !(s.lockConfirmed && s.lockPicture)) continue;
      if (e.t === "key" && e.down && (e.code === "Enter" || e.code === "NumpadEnter")) {
        if (e.repeat) continue;
        this.returned(s);
      }
      out.push(e);
    }
    return out;
  }

  unlock(s: Session, bytes: Uint8Array) {
    try {
      if (s.phase !== "live" || !s.lockOffered || !readScreenShareUnlock(bytes))
        return this.host.fault(s);
      s.lastHeard = this.deps.now();
      const link = s.control.link;
      const a = this.attempts(s);
      if (
        !link ||
        !this.allowed(s) ||
        s.unlocking ||
        s.lastHeard - a.lastUnlock < SCREEN_SHARE_UNLOCK_EVERY_MS
      ) {
        return this.host.refresh(s);
      }
      if (!this.event(s.sid, "unlock_tried")) return this.host.fault(s);
      a.lastUnlock = s.lastHeard;
      s.unlocking = true;
      this.host.release(s);
      this.host.refresh(s);
      const generation = a.generation;
      const finish = (result: ScreenControlUnlockResult) => {
        if (generation !== a.generation) return;
        s.unlocking = false;
        if (result.ok) {
          if (s.control.link === link && this.host.current() === s) this.success(s);
          else this.relock.orphan(s.sid);
        } else if (
          result.reason === "not_lock_screen" ||
          result.reason === "caps_lock" ||
          result.reason === "busy" ||
          result.reason === "stopping"
        ) {
          this.event(s.sid, "unlock_failed");
          if (this.host.current() === s) this.host.refresh(s);
        } else this.failure(s, a);
      };
      this.host.track(
        link.unlock(bytes).then(finish, () => finish({ ok: false, reason: "stopping" })),
      );
    } finally {
      bytes.fill(0);
    }
  }

  /** A session ending in the middle of a submission must not let the helper
   * continue typing into a session that has just lost its grant. */
  end(s: Session, reason: ScreenShareEndReason, leave: boolean) {
    const link = s.control.link;
    const wasArmed = this.relock.armed(s);
    const kept = this.relock.end(s, link, reason, leave);
    if (link?.lockScreen && !kept)
      link.configure({ lockScreen: false, lockClicks: false, relockOnExit: false });
    if (!wasArmed && s.unlocking && reason !== "stopped_at_machine") {
      this.deps.after(SCREEN_SHARE_UNLOCK_RESULT_MS, () => {
        if (this.deps.capture.lockState?.() === "unlocked" && !this.host.current())
          this.relock.orphan(s.sid);
      });
    }
    this.resetPicture(s);
    s.lockAllowed = false;
    delete s.lockGate;
    s.unlocking = false;
    return kept;
  }
}
