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
import { graceEnds, ScreenShareRelock } from "./screenShareRelock.logic.ts";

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

interface PendingResult {
  readonly origin: Session;
  readonly done: Promise<void>;
  readonly finish: () => void;
  owner: Session;
  exit?: { reason: ScreenShareEndReason; leave: boolean; at: number };
}

export class ScreenShareLock {
  readonly relock: ScreenShareRelock;
  private readonly deps: ScreenShareSessionDeps;
  private readonly host: SessionHost;
  private readonly devices = new Map<string, Attempts>();
  private readonly lockedSeen = new WeakSet<Session>();
  private readonly probes = new WeakMap<Session, symbol>();
  private readonly pending = new Set<PendingResult>();
  private quitting = false;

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
    s.lockAllowed = allowed;
    if (!allowed) this.clearProbe(s);
    if (!link?.lockScreen) return;
    link.configure({
      lockScreen: allowed,
      lockClicks: allowed && !!s.lockPicture && !!s.lockConfirmed,
      relockOnExit: this.relock.armed(s),
    });
    // A display change invalidates pixels, not the helper's OS lock reading.
    // Invalidate the probe only when the gate, permission or helper changes.
    if (allowed && !this.lockedSeen.has(s) && !this.probes.has(s)) {
      const probe = Symbol();
      this.probes.set(s, probe);
      this.host.track(
        link
          .lockState()
          .catch(() => null)
          .then((state) => {
            if (this.probes.get(s) !== probe) return;
            this.probes.delete(s);
            if (
              s.control.link === link &&
              s.lockAllowed &&
              state?.screenLocked === true &&
              state.lockScreen
            )
              this.lockedSeen.add(s);
          }),
      );
    }
  }

  private clearProbe(s: Session) {
    this.probes.delete(s);
    this.lockedSeen.delete(s);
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
    this.clearProbe(s);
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

  private recordSuccess(s: Session) {
    const a = this.attempts(s);
    a.generation++;
    for (const check of this.pending)
      if (check.origin.device.thumbprint === s.device.thumbprint) check.finish();
    a.failures = 0;
    a.pausedUntil = 0;
    this.event(s.sid, "unlock_ok");
    this.deps.store.touchUnlockGrant(s.device.thumbprint);
  }

  private success(s: Session, origin = s) {
    const link = s.control.link;
    if (!link || this.host.current() !== s || s.control.mode !== "on") return;
    s.stillLocked = false;
    s.unlocking = false;
    if (!s.showingLocked && this.relock.armed(s)) return;
    this.recordSuccess(origin);
    s.showingLocked = false;
    s.lockGate = null;
    this.resetPicture(s);
    this.relock.arm(s, link);
    this.sync(s);
    this.host.unlocked(s);
  }

  private watch(s: Session): PendingResult {
    let resolve!: () => void;
    const done = new Promise<void>((complete) => {
      resolve = complete;
    });
    const pending: PendingResult = {
      origin: s,
      owner: s,
      done,
      finish: () => {
        this.pending.delete(pending);
        resolve();
      },
    };
    this.pending.add(pending);
    return pending;
  }

  hasPending() {
    return this.pending.size > 0;
  }

  shutdown() {
    this.quitting = true;
    this.force();
  }

  async settled() {
    // Ordinary control teardown must still allow a proven reconnect. The
    // bounded app quit must also wait for outstanding OS observations.
    if (this.quitting) await Promise.all(Array.from(this.pending, (p) => p.done));
    await this.relock.settled();
  }

  // Transfer a pending decision only after proof and a fresh grant check.
  reconnect(s: Session) {
    this.relock.reconnect(s);
    for (const pending of this.pending) {
      const end = pending.exit;
      if (!end || end.leave || !graceEnds.has(end.reason)) continue;
      if (pending.owner.device.thumbprint !== s.device.thumbprint) continue;
      pending.owner = s;
      delete pending.exit;
    }
  }

  // Revoking during a disconnect must also cover a result yet to arrive.
  force(thumbprint?: string) {
    for (const pending of this.pending) {
      if (thumbprint && pending.owner.device.thumbprint !== thumbprint) continue;
      const end = pending.exit;
      if (!end || end.leave || end.reason === "stopped_at_machine") continue;
      if (graceEnds.has(end.reason)) end.reason = "turned_off";
      if (this.deps.capture.lockState?.() === "unlocked") this.lateSuccess(pending);
    }
    this.relock.force(thumbprint);
  }

  private lateSuccess(pending: PendingResult) {
    const { origin, owner, exit } = pending;
    const live = this.host.current();
    const approved = this.deps.store.enabled && this.mode(owner) === "on";
    if (!exit && live === owner && approved && owner.control.mode === "on" && owner.control.link)
      return this.success(owner, origin);

    // Attribute the result to the original session even if the device is back
    // under another session id. A stopped helper cannot own the next deadline.
    this.recordSuccess(origin);
    if (exit?.reason === "stopped_at_machine" || exit?.leave) return;
    if (
      !approved ||
      (exit && !graceEnds.has(exit.reason)) ||
      (live && live !== owner && live.phase === "live")
    )
      return this.relock.orphan(origin.sid);
    this.relock.arm(owner, undefined);
    if (exit) this.relock.end(owner, undefined, exit.reason, false, this.deps.now() - exit.at);
    if (live === owner) this.host.refresh(owner);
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
    const pending = this.watch(s);
    this.event(s.sid, "unlock_tried");
    this.deps.after(SCREEN_SHARE_UNLOCK_RESULT_MS, () => {
      const check = async () => {
        const state =
          a.generation === generation && s.control.link === link
            ? await link.lockState().catch(() => null)
            : null;
        pending.finish();
        if (a.generation !== generation) return;
        const fallback = state === null ? this.deps.capture.lockState?.() : undefined;
        if (state?.screenLocked === true || fallback === "locked") this.failure(s, a);
        else if ((state?.screenLocked === false && !state.lockScreen) || fallback === "unlocked") {
          if (s.control.link !== link || pending.exit) this.lateSuccess(pending);
          else if (this.lockedSeen.has(s)) this.success(s);
        }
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
      // Even an older viewer can send y > 1 on pointerleave. Only desktop moves push the Dock.
      out.push(e.t === "move" && e.push ? { t: "move", x: e.x, y: e.y } : e);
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
      const pending = this.watch(s);
      const finish = (result: ScreenControlUnlockResult) => {
        if (generation !== a.generation) {
          pending.finish();
          return;
        }
        if (s.control.link === link) s.unlocking = false;
        if (!result.ok && (result.reason === "stopping" || result.reason === "timeout")) {
          // An interrupted response is not proof of failure. The OS can
          // publish its result several seconds after helper teardown.
          this.deps.after(SCREEN_SHARE_UNLOCK_RESULT_MS, () => {
            pending.finish();
            if (a.generation !== generation) return;
            const state = this.deps.capture.lockState?.();
            if (state === "unlocked") this.lateSuccess(pending);
            else if (state === "locked") this.failure(s, a);
            else this.event(s.sid, "unlock_failed");
          });
          if (this.host.current() === s) this.host.refresh(s);
          return;
        }
        pending.finish();
        if (result.ok) {
          if (s.control.link === link && this.host.current() === s) this.success(s);
          else this.lateSuccess(pending);
        } else if (
          result.reason === "not_lock_screen" ||
          result.reason === "caps_lock" ||
          result.reason === "busy"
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
    for (const pending of this.pending) {
      if (pending.owner !== s) continue;
      if (!pending.exit || (graceEnds.has(pending.exit.reason) && !pending.exit.leave))
        pending.exit = { reason, leave, at: pending.exit?.at ?? this.deps.now() };
    }
    const kept = this.relock.end(s, link, reason, leave);
    if (link?.lockScreen && !kept)
      link.configure({ lockScreen: false, lockClicks: false, relockOnExit: false });
    this.clearProbe(s);
    this.resetPicture(s);
    s.lockAllowed = false;
    delete s.lockGate;
    s.unlocking = false;
    return kept;
  }
}
