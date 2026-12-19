// @effect-diagnostics globalDate:off -- A plain class outside any Effect fiber; its clock is handed in and only formatted here.
/**
 * The rules of a screen sharing session on the machine being viewed (1490).
 * No Electron in here: the windows, the capture, the clock and the system's
 * authentication are handed in, so every rule below runs in a plain test.
 *
 * One session at a time. Its life:
 *
 *   hello -> proof -> (prompt -> authenticate) -> (code, first use) -> live -> ended
 *
 * - Nothing starts while sharing is off, unsupported, without the Screen
 *   Recording grant, busy, or while the device is in its quiet time.
 * - Whether this is a device's first time is read from this machine's own
 *   record of devices that typed its code. What the viewer says about itself
 *   can only add a first time, never take one away.
 * - A grant skips the prompt only when it is not a first time. A first-time
 *   viewer is always asked, so its first view needs a person at this machine.
 * - "Allow" is a click plus the system's own authentication. A click alone
 *   never allows: a click can be synthetic. The system's dialog names the
 *   exact thing being allowed, one dialog is up at a time, and its answer
 *   counts only for the session and the choice it was asked for.
 * - On first use no frame leaves before the viewer sent back the code that
 *   only this machine's screen shows. The code is for the person at the
 *   viewing device: it tells them the machine is theirs and not a stand-in.
 *   It is not what protects this machine; the prompt and the system's
 *   authentication are.
 * - The banner comes before the first frame. No banner, no session.
 * - The session is written to the list before the first frame. No entry, no session.
 * - From the viewer only four records are read; anything else ends the session.
 *   1519 adds a fifth, `viewport`, which this machine announces in its `live`
 *   state; only a viewer that saw that sends it, and only after it arrived do
 *   frames carry anything slice 1 did not.
 * - Control (1519) is asked for from a live view, only when this machine
 *   announced `control`: its own prompt, its own grant ("Always allow
 *   control" plus the system's authentication), its own banner wording. A
 *   view grant never allows control; a control grant counts only inside a
 *   view that the view rules already let start. The banner says
 *   "is controlling" and the list records it before the helper starts, and
 *   every end of control lets go of every key and button held.
 *   While a view is live this machine checks every few seconds whether it
 *   could be controlled, and tells a viewer that reads `control_status` why
 *   not, and as soon as that changes.
 */
import {
  SCREEN_SHARE_FAST_LOOKS,
  SCREEN_SHARE_FRAME_MIN_MS,
  SCREEN_SHARE_HELD_SILENCE_MS,
  SCREEN_SHARE_HANDSHAKE_MS,
  SCREEN_SHARE_INPUT_PER_SECOND,
  SCREEN_SHARE_MAX_BUFFER_BYTES,
  SCREEN_SHARE_RECORD,
  SCREEN_SHARE_SESSION_MAX_MS,
  SCREEN_SHARE_SILENCE_MS,
  SCREEN_SHARE_WIRE,
  decodeScreenShareJson,
  encodeScreenShareWire,
  type ScreenShareAuditOutcome,
  type ScreenShareControlReason,
  type ScreenShareControlState,
  type ScreenShareEndReason,
  type ScreenShareHostStatus,
  type ScreenShareInputSource,
  type ScreenShareSessionState,
  type ScreenShareTypingBlock,
  type ScreenShareViewerDevice,
  type ScreenShareViewerMachine,
} from "@specweave-studio/contracts";
import type {
  ScreenShareInputRecord,
  ScreenShareTyped,
  ScreenShareTyping,
} from "@specweave-studio/contracts";
import {
  parseInputRecord,
  takeInputTurn,
  toHelperEvents,
  type ScreenControlStart,
} from "./screenControl.logic.ts";
import {
  nextLookDelay,
  parseViewport,
  takeViewportTurn,
  type Viewport,
} from "./screenSharePicture.logic.ts";
import {
  DISPLAYS_CHECK_MS,
  isUnknownActionName,
  parseAction,
  sameDisplays,
} from "./screenShareActions.logic.ts";
import { bannerClaimOf, namedViewerOf as who } from "./screenShareViewerName.logic.ts";
import { controllingStateOf, sameInputSource } from "./screenShareText.logic.ts";
import { isTypingEvents, liveFeatures } from "./screenShareTyping.logic.ts";

import { audit, controlAudit, newSession, type Session } from "./screenShareSessionState.ts";
import { desktopReady, grabSessionFrame, type FrameDecision } from "./screenShareFrames.logic.ts";
import { ScreenShareLock } from "./screenShareLock.logic.ts";
import { ScreenShareConsent } from "./screenShareConsent.logic.ts";
export { AUTHENTICATE_PAUSE_MS, AUTHENTICATE_TRIES } from "./screenShareConsent.logic.ts";

/** After input is read, the machine looks this soon: long enough for most apps to have drawn it. */
const INPUT_LOOK_MS = 16;

/** Only a viewer that sent its viewport, and not "classic", gets looks sooner than slice 1's pace. */
const quickLooks = (session: { readonly viewport: Viewport | null }): boolean =>
  session.viewport !== null && session.viewport.picture !== "classic";

export type {
  ScreenShareBannerView,
  ScreenShareControlDeps,
  ScreenShareGrab,
  ScreenShareLook,
  ScreenSharePromptView,
  ScreenShareSessionDeps,
} from "./screenShareSession.deps.ts";
import type { ScreenShareBannerView, ScreenShareSessionDeps } from "./screenShareSession.deps.ts";

/**
 * 1884: the main process's viewer admission. A session takes it when it opens, before anything
 * awaits, and gives it back once the session and every control helper of it are gone, so Persi
 * Hands never starts beside a device that views this Mac and none opens while it runs. Null
 * means a view may not open now. Absent in plain tests: every view is admitted.
 */
export interface ScreenShareViewerAdmission {
  readonly admitViewer?: () => (() => void) | null;
  /** True while Ask Persi holds the screen: `status().busy`, so the server turns viewers away. */
  readonly viewerBusy?: () => boolean;
}

const encoder = new TextEncoder();
const wire = encodeScreenShareWire;
const jsonBody = decodeScreenShareJson;

/**
 * 1519 security review: what may wait to be opened from one viewer at once. Records are opened one
 * after another, and a viewer that sends faster than they open would otherwise grow the queue
 * without end. The bytes are the bound that matters: no more than the relay itself may hold for
 * one peer. The record count is generous: a viewer sends input below the host's rate plus a
 * frame confirmation per frame and a few viewports, so a main process that stalled for several
 * seconds still takes the burst. Past either the session ends and its backlog is dropped.
 */
export const INBOX_RECORDS = SCREEN_SHARE_INPUT_PER_SECOND * 32;
export const INBOX_BYTES = SCREEN_SHARE_MAX_BUFFER_BYTES;

/** How often a session checks again whether this machine could be controlled. */
export const SCREEN_SHARE_CONTROL_RECHECK_MS = 3_000;

/**
 * Ends that count toward a device's quiet time, and only once a person here
 * was asked. Before that the device has proved nothing: whoever holds a copy
 * of its sign-in ticket could open and fail as often as the server lets it,
 * and counting those would keep the real device away. The server's own limit
 * on opens bounds them instead.
 */
const STRIKES: ReadonlySet<ScreenShareEndReason> = new Set([
  "denied",
  "prompt_timeout",
  "wrong_code",
  // Leaving, or sending something that makes no sense, after a person was made to look.
  "viewer_ended",
  "protocol_error",
]);

export class ScreenShareSessions {
  private session: Session | null = null;
  private pending: Promise<unknown> = Promise.resolve();
  /** The session whose banner is up. A late hide of an ended session never takes down a newer one's. */
  private bannerOf: Session | null = null;
  /**
   * 1519 security review: every control helper not yet gone, as one barrier: each one told to stop
   * (until it really exited and any rescue after it finished), and each start still under way
   * (until it was installed or its stale helper was told to stop). While any is here the banner
   * stays, every end waits on all of them, no new helper starts and no new session opens.
   */
  private readonly teardowns = new Set<Promise<void>>();
  /**
   * Each install attempt about to quit the app holds one fence: no session opens past any of them.
   * An attempt lifts only its own (1519 security review, fixes round 4).
   */
  private readonly updateFences = new Set<symbol>();
  /** The session whose banner goes back to viewing once the helpers are gone (one wait each). */
  private restoreAfterTeardown: Session | null = null;
  private readonly deps: ScreenShareSessionDeps & ScreenShareViewerAdmission;

  private readonly lock: ScreenShareLock;
  private readonly consent: ScreenShareConsent;

  constructor(deps: ScreenShareSessionDeps & ScreenShareViewerAdmission) {
    this.deps = deps;
    this.lock = new ScreenShareLock(deps, {
      current: () => this.session,
      track: (work) => void this.track(work),
      release: (s) => this.releaseHeld(s),
      locked: (s, picture) => this.showLocked(s, picture),
      unlocked: (s) => {
        this.restoreBanner(s, true);
        if (this.session === s) this.refresh(s);
      },
      refresh: (s) => this.refresh(s),
      fault: (s) => this.end(s, "protocol_error"),
    });
    this.consent = new ScreenShareConsent(deps, {
      current: () => this.session,
      sendState: (session, state) => this.sendState(session, state),
      sendControl: (session, state) => this.sendControl(session, state),
      goLive: (session) => this.goLive(session),
      start: (session, unlock) => this.startControl(session, "allowed_always", unlock),
      end: (session, reason) => this.end(session, reason),
      changed: (tp, on) => {
        const session = this.session;
        if (session?.device.thumbprint !== tp || session.phase !== "live") return;
        if (!on) return this.end(session, "grant_removed");
        this.refresh(session);
      },
    });
  }

  private track<T>(work: Promise<T>): Promise<T> {
    this.pending = Promise.all([
      this.pending,
      work.then(
        () => undefined,
        () => undefined,
      ),
    ]);
    return work;
  }

  /**
   * Resolves once everything already under way has finished: records being
   * opened or sealed, a look at the screen, a last word on its way out. The
   * app waits on it before quitting; nothing waits on it to decide anything.
   */
  async idle(): Promise<void> {
    for (;;) {
      const seen = this.pending;
      await seen;
      if (seen === this.pending) return;
    }
  }

  /** What the server repeats to a device that asks before a session exists. */
  status(): ScreenShareHostStatus {
    const { store, platformSupported } = this.deps;
    return {
      enabled: store.enabled,
      supported: platformSupported && store.supported,
      busy:
        this.session !== null ||
        this.teardowns.size > 0 ||
        this.updateFences.size > 0 ||
        this.deps.viewerBusy?.() === true,
    };
  }

  /**
   * Before the updater's quit: a fence no session opens past, or null while a session is live. An
   * update never ends a live session; it waits for a later quiet moment.
   */
  fenceForUpdate(): symbol | null {
    if (this.session !== null || this.lock.hasPending()) return null;
    const fence = Symbol("update");
    const wasBusy = this.status().busy;
    this.updateFences.add(fence);
    this.lock.force();
    if (!wasBusy) this.deps.changed();
    return fence;
  }

  /** Whether `fence` still stands with no session open: what its holder may take down is its own. */
  holdsUpdateFence(fence: symbol): boolean {
    return this.updateFences.has(fence) && this.session === null;
  }

  /** The install that held `fence` did not quit the app. Lifts that fence only. */
  liftUpdateFence(fence: symbol): void {
    if (!this.updateFences.delete(fence)) return;
    if (!this.status().busy) this.deps.changed();
  }

  /**
   * Resolves once no control helper is starting or on its way out, however many there were. A
   * stop resolves only on a real exit, so this does not end on a timer; the app's quit bounds it.
   */
  async controlGone(): Promise<void> {
    while (this.teardowns.size > 0) await Promise.all(this.teardowns);
    await this.lock.settled();
  }

  /** Adds one piece of helper teardown to the barrier, until it resolves. */
  private teardown(work: Promise<unknown>): void {
    const piece: Promise<void> = work.then(
      () => undefined,
      () => undefined,
    );
    this.teardowns.add(piece);
    void piece.then(() => {
      this.teardowns.delete(piece);
      // The relay keeps the last status it was told: busy until the last helper went, so the
      // way back to idle is published too, or the next viewer is turned away as busy.
      if (this.teardowns.size === 0 && this.session === null) this.deps.changed();
    });
  }

  /** The barrier to wait on now, or null when no helper is starting or on its way out. */
  private barrier(): Promise<void> | null {
    return this.teardowns.size > 0 ? this.controlGone() : null;
  }

  /** The device viewing right now, for the settings page. */
  active(): {
    readonly label: string;
    readonly shortId: string;
    readonly machine?: ScreenShareViewerMachine;
    readonly startedAt: string;
    readonly controlling?: boolean;
  } | null {
    const session = this.session;
    return session === null || session.startedAt === undefined
      ? null
      : {
          ...who(session.device),
          startedAt: new Date(session.startedAt).toISOString(),
          ...(session.control.mode === "on" ? { controlling: true } : {}),
        };
  }

  // -------------------------------------------------------------------------
  // From the server.

  opened(sid: string, environmentId: string, device: ScreenShareViewerDevice): void {
    const { store, platformSupported } = this.deps;
    const refuse = (reason: ScreenShareEndReason) => {
      audit(this.deps, { id: sid, device, outcome: "refused", reason, endedAt: this.deps.now() });
      this.deps.close(sid, reason);
    };
    // A helper from the last session still on its way out: its banner is still up, so this waits.
    if (this.session !== null || this.teardowns.size > 0 || this.updateFences.size > 0)
      return this.deps.close(sid, "busy");
    if (!platformSupported || !store.supported) return refuse("unsupported");
    if (!store.enabled) return refuse("off");
    if (!this.deps.screenRecording()) return refuse("no_permission");
    if (store.inCooldown(device.thumbprint)) return refuse("cooldown");
    // Taken here, synchronously with the checks above: Ask Persi holds the screen.
    const releaseViewer = this.deps.admitViewer ? this.deps.admitViewer() : () => undefined;
    if (releaseViewer === null) return this.deps.close(sid, "busy");

    const session = newSession(sid, environmentId, device, this.deps.now(), releaseViewer);
    this.session = session;
    this.checkControl(session);
    session.cancelStage = this.deps.after(SCREEN_SHARE_HANDSHAKE_MS, () =>
      this.end(session, "handshake_failed"),
    );
    this.deps.changed();
  }

  /** A message from the viewer of `sid`, as the server passed it on. */
  received(sid: string, payload: Uint8Array): void {
    const session = this.session;
    if (session === null || session.sid !== sid || payload.length === 0) return;
    // Counted before the payload is kept: a viewer over the budget ends its session, and what
    // it queued is let go of, not opened.
    if (
      session.inboxQueue.length >= INBOX_RECORDS ||
      session.inboxBytes + payload.length > INBOX_BYTES
    )
      return this.end(session, "protocol_error");
    session.inboxQueue.push(payload);
    session.inboxBytes += payload.length;
    if (session.inboxRunning) return;
    session.inboxRunning = true;
    // Never handled inside this call: the first record waits a turn, as every later one does.
    session.inbox = this.track(session.inbox.then(() => this.drainInbox(session)));
  }

  private async drainInbox(session: Session): Promise<void> {
    try {
      while (this.session === session && session.inboxQueue.length > 0) {
        const payload = session.inboxQueue.shift()!;
        session.inboxBytes -= payload.length;
        try {
          await this.handle(session, payload);
        } catch {
          this.end(session, "protocol_error");
        }
      }
    } finally {
      session.inboxRunning = false;
      if (this.session !== session) {
        session.inboxQueue.length = 0;
        session.inboxBytes = 0;
      }
    }
  }

  /** The viewer's socket closed, or the server ended it with a reason of its own. */
  closed(sid: string, reason?: ScreenShareEndReason): void {
    const session = this.session;
    if (session !== null && session.sid === sid) this.end(session, reason ?? "viewer_ended");
  }

  /** The server went away: every session it carried is over. */
  disconnected(): void {
    if (this.session !== null) this.end(this.session, "no_host");
  }

  // -------------------------------------------------------------------------
  // From this machine's own windows.

  answerPrompt(sid: string, answer: "deny" | "once" | "always", unlock = false): Promise<void> {
    return this.consent.answerPrompt(sid, answer, unlock);
  }

  setEnabled(on: boolean): Promise<boolean> {
    const result = this.consent.setEnabled(on);
    if (!on) this.lock.force();
    return result;
  }

  setUnlockGrant(thumbprint: string, on: boolean): Promise<boolean> {
    const result = this.consent.setUnlockGrant(thumbprint, on);
    if (!on) this.lock.force(thumbprint);
    return result;
  }

  removeGrant(thumbprint: string): void {
    this.consent.removeGrant(thumbprint);
    this.lock.force(thumbprint);
  }

  /** Stop on the banner. */
  stop(): void {
    if (this.session !== null) this.end(this.session, "stopped_at_machine");
  }

  /** The banner window is gone and was not closed by us. */
  bannerLost(): void {
    if (this.session?.phase === "live") this.end(this.session, "banner_lost");
  }

  /** The app is quitting. */
  shutdown(): void {
    if (this.session !== null) this.end(this.session, "app_quit");
    this.lock.shutdown();
  }

  // -------------------------------------------------------------------------

  private async handle(session: Session, payload: Uint8Array): Promise<void> {
    const type = payload[0];
    const body = payload.subarray(1);
    if (type === SCREEN_SHARE_WIRE.hello && session.phase === "hello")
      return this.consent.hello(session, body);
    if (type === SCREEN_SHARE_WIRE.proof && session.phase === "proof")
      return this.consent.proof(session, body);
    if (type === SCREEN_SHARE_WIRE.sealed && session.opener !== undefined) {
      const record = await session.opener.open(body);
      try {
        if (this.session !== session) return;
        if (record.type === SCREEN_SHARE_RECORD.unlock)
          return this.lock.unlock(session, record.data);
        return this.record(session, record.type, record.data);
      } finally {
        record.data.fill(0);
      }
    }
    this.end(session, session.opener === undefined ? "handshake_failed" : "protocol_error");
  }

  private record(session: Session, type: number, data: Uint8Array): void {
    const body = jsonBody(data);
    if (body === null) return this.end(session, "protocol_error");
    if (type === SCREEN_SHARE_RECORD.end)
      return this.end(
        session,
        "viewer_ended",
        body.leaveUnlocked === true && this.lock.enabled(session),
      );

    if (type === SCREEN_SHARE_RECORD.confirmCode && session.phase === "code")
      return this.consent.confirm(session, body);
    if (session.phase === "live") {
      if (type === SCREEN_SHARE_RECORD.frameReceived && Number.isInteger(body.seq)) {
        const seq = body.seq as number;
        // A viewer can only have drawn what was sent.
        if (seq < 0 || seq > session.seq) return this.end(session, "protocol_error");
        session.lastHeard = this.deps.now();
        if (seq === session.unconfirmed) {
          if (session.unconfirmedAt !== null)
            session.lastConfirmMs = session.lastHeard - session.unconfirmedAt;
          if (session.lockPicture && !session.lockConfirmed && this.lock.pictureAllowed(session)) {
            session.lockConfirmed = true;
            this.lock.sync(session);
          }
          session.unconfirmed = null;
          session.unconfirmedAt = null;
          // A picture that is changing is looked at again now, not at the next timer.
          if (session.fastLooks > 0 && quickLooks(session)) this.lookSoon(session, 0);
        }
        return;
      }
      if (type === SCREEN_SHARE_RECORD.viewport) {
        const viewport = parseViewport(body);
        if (viewport === null) return this.end(session, "protocol_error");
        if (
          viewport.lockScreen &&
          !session.lockOptIn &&
          session.lockOffered &&
          this.lock.mode(session) === "on"
        ) {
          session.lockOptIn = true;
          this.lock.sync(session);
          if (session.showingLocked || this.lock.relock.armed(session)) this.refresh(session);
        }
        session.lastHeard = this.deps.now();
        // A window being dragged says its size many times; a few a second are enough. The
        // newest one over the limit is kept, so the last word is never lost.
        if (!takeViewportTurn(session.viewportTimes, session.lastHeard)) {
          session.pendingViewport = viewport;
          return;
        }
        session.pendingViewport = null;
        return this.applyViewport(session, viewport);
      }
      if (type === SCREEN_SHARE_RECORD.showDisplay && typeof body.displayId === "string") {
        session.lastHeard = this.deps.now();
        // A display removed as it was picked: the viewer gets the list as it is now.
        if (!session.displays.some((display) => display.id === body.displayId))
          return session.showingLocked ||
            !takeViewportTurn(session.viewportTimes, session.lastHeard)
            ? undefined
            : this.sendLive(session);
        if (session.displayId === body.displayId) return;
        // Keys held on one display are let go before the picture moves to another.
        this.releaseHeld(session);
        session.displayId = body.displayId;
        if (session.showingLocked) {
          this.lock.resetPicture(session);
          this.lock.sync(session);
        } else session.lastDigest = null;
        return this.sendLive(session);
      }
      // 1519 control: only from a viewer that saw `control` in this machine's live state.
      if (session.controlAvailable) {
        if (type === SCREEN_SHARE_RECORD.controlRequest) return this.requestControl(session);
        if (type === SCREEN_SHARE_RECORD.input) return this.input(session, body);
        if (type === SCREEN_SHARE_RECORD.action) return this.action(session, body);
        if (type === SCREEN_SHARE_RECORD.controlEnd) {
          session.lastHeard = this.deps.now();
          if (session.control.mode !== "off") void this.stopControl(session, "ended");
          return;
        }
      }
    }
    this.end(session, "protocol_error");
  }

  private goLive(session: Session): void {
    const { store, capture, banner, prompt } = this.deps;
    session.cancelStage?.();
    delete session.cancelStage;
    prompt.hide();
    const displays = capture.displays();
    if (displays.length === 0) return this.end(session, "no_permission");
    const view = this.bannerView(session, false);
    const { startedAt } = view;
    // The banner goes up first. If it cannot, nothing is shown to anyone. No look is taken until
    // its page said it is ready (`tick`).
    if (capture.lockState?.() === "locked") session.deferredBanner = true;
    else if (!banner.show(view)) return this.end(session, "banner_lost");
    this.bannerOf = session;
    // The list of sessions is the record of who saw this screen. One that cannot
    // be written is one that would not be on it, so it does not start.
    if (
      !audit(this.deps, {
        id: session.sid,
        device: session.device,
        outcome: session.outcome,
        startedAt,
      })
    ) {
      this.hideBanner(session);
      return this.end(session, "unsupported");
    }
    session.phase = "live";
    session.startedAt = startedAt;
    session.lastHeard = startedAt;
    session.displays = displays;
    session.displayId = (displays.find((display) => display.primary) ?? displays[0]!).id;
    const { thumbprint } = session.device;
    if (session.grantOnLive && !store.addGrant({ thumbprint, ...who(session.device) })) {
      // "Always allow" that could not be kept is an allow for this once, and the list says so.
      session.outcome = "allowed_once";
      audit(this.deps, {
        id: session.sid,
        device: session.device,
        outcome: session.outcome,
        startedAt,
      });
    } else if (session.outcome === "allowed_by_grant") store.touchGrant(thumbprint);
    // The lists show the name the device has now. A name is not a use: no date moves.
    store.refreshGrantNames(thumbprint, who(session.device));
    if (this.lock.mode(session) === "on") this.lock.reconnect(session);
    capture.keepAwake(true);
    session.cancelLimit = this.deps.after(SCREEN_SHARE_SESSION_MAX_MS, () =>
      this.end(session, "time_limit"),
    );
    this.sendLive(session);
    this.tick(session);
    this.deps.changed();
  }

  private sendLive(session: Session): void {
    const canControl = this.deps.control !== undefined;
    const features = liveFeatures({ controlAvailable: session.controlAvailable, canControl });
    const fields = this.lock.fields(session, features);
    const blocked = session.controlBlocked ?? null;
    this.sendState(session, {
      phase: "live",
      displays: session.displays,
      displayId: session.displayId,
      endsAt: session.startedAt! + SCREEN_SHARE_SESSION_MAX_MS,
      features,
      ...fields,
      ...(canControl && blocked !== null ? { controlBlocked: blocked } : {}),
      ...(this.deps.control?.list === undefined ? {} : { controlList: this.deps.control.list }),
    });
    if (session.showingLocked && !fields.lockScreen) this.sendState(session, { phase: "locked" });
  }

  private refresh(session: Session) {
    if (this.session !== session || session.phase !== "live") return;
    this.sendLive(session);
    if (session.control.mode === "on")
      this.sendControl(session, controllingStateOf(session.control));
    this.lookSoon(session, 0);
  }

  /**
   * Whether control could work now, asked at the start and every few seconds
   * while this session lasts: Accessibility turned on while a view is open
   * brings Request control in at once. A change is told to the viewer.
   */
  private checkControl(session: Session): void {
    const control = this.deps.control;
    if (control === undefined || this.session !== session) return;
    const next = () => {
      if (this.session !== session) return;
      session.cancelControlCheck = this.deps.after(SCREEN_SHARE_CONTROL_RECHECK_MS, () =>
        this.checkControl(session),
      );
    };
    void this.track(
      control.status().then(
        (blocked) => {
          if (this.session !== session) return;
          const offered = session.controlAvailable;
          const before = session.controlBlocked;
          session.controlBlocked = blocked;
          if (blocked === null) session.controlAvailable = true;
          const changed = before !== blocked || offered !== session.controlAvailable;
          // Control that can no longer work is not left asking or "controlling" with
          // every event dropped: the ask is withdrawn, or control ends, and the viewer hears why.
          if (blocked !== null && session.control.mode !== "off")
            this.stopControl(
              session,
              blocked === "accessibility" ? "no_permission" : "unavailable",
            );
          if (this.session !== session) return;
          // A view that went live before the answer hears of it now.
          const mode = this.lock.mode(session);
          const lockChanged =
            !!session.lockOffered !== (mode === "on") ||
            !!session.lockAvailable !== (mode === "available");
          if (session.phase === "live" && (changed || lockChanged)) {
            if (mode === "off" && session.lockAllowed) return this.end(session, "grant_removed");
            if (lockChanged) this.lock.sync(session);
            if (!session.showingLocked || mode !== "off" || lockChanged) this.sendLive(session);
          }
          next();
        },
        () => next(),
      ),
    );
  }

  private applyViewport(session: Session, viewport: Viewport): void {
    const before = session.viewport;
    session.viewport = viewport;
    // A new size needs nothing here: the digest carries the picture's size, so a picture
    // that comes out bigger or smaller differs on its own. A new choice keeps the size and
    // changes only the encoding, so the last one is not compared against.
    if (before === null || before.picture !== viewport.picture) session.lastDigest = null;
  }

  /** One turn of the frame loop, then the next one soon while the picture changes. */
  private tick(session: Session): void {
    if (this.session !== session || session.phase !== "live") return;
    if (this.deps.now() - session.lastHeard > SCREEN_SHARE_SILENCE_MS)
      return this.end(session, "viewer_silent");
    if (
      session.pendingViewport !== null &&
      takeViewportTurn(session.viewportTimes, this.deps.now())
    ) {
      this.applyViewport(session, session.pendingViewport);
      session.pendingViewport = null;
    }
    const now = this.deps.now();
    this.checkDisplays(session, now);
    // A viewer that turned to "classic" (or never said its viewport) after a quick look was
    // armed keeps slice 1's pace from the last look: the quick one does not run.
    const wait =
      !quickLooks(session) && session.lastLookAt !== undefined
        ? session.lastLookAt + SCREEN_SHARE_FRAME_MIN_MS - now
        : 0;
    const delay =
      wait > 0
        ? wait
        : nextLookDelay(
            session.fastLooks,
            session.viewport?.picture ?? null,
            session.control.mode === "on",
          );
    session.nextTickAt = now + delay;
    session.cancelTick = this.deps.after(delay, () => this.tick(session));
    // One frame on its way at a time: a slow viewer gets fewer frames, never a queue.
    if (session.deferredBanner && this.deps.capture.lockState?.() === "unlocked")
      this.restoreBanner(session, false);
    if (this.session !== session) return;
    if (wait > 0 || session.unconfirmed !== null || session.grabbing) return;
    void this.track(
      grabSessionFrame(session, this.deps, now, {
        current: () => this.session === session && session.phase === "live",
        allowLock: () => this.lock.pictureAllowed(session),
        locked: (picture) => this.showLocked(session, picture),
        desktop: () => {
          session.showingLocked = false;
          session.lastDigest = null;
          this.lock.sync(session);
          this.sendLive(session);
        },
        send: (frame, decide) => this.sendFrame(session, frame, decide),
      }),
    );
  }

  private showLocked(session: Session, picture = false) {
    const first = !session.showingLocked;
    const changed = !!session.lockPicture !== picture;
    if (first) {
      session.showingLocked = true;
      this.typingLocked(session);
      this.releaseHeld(session);
      delete session.control.lastInput;
    }
    if (!first && !changed) return;
    session.lockPicture = picture;
    session.lockConfirmed = false;
    session.lastDigest = null;
    this.lock.sync(session);
    if (this.lock.enabled(session) && session.lockGate !== "locked") this.sendLive(session);
    else this.sendState(session, { phase: "locked" });
  }

  private restoreBanner(session: Session, unlocked: boolean) {
    session.deferredBanner = false;
    session.cancelBanner?.();
    const view = this.bannerView(session, session.control.mode === "on");
    if (!this.deps.banner.show(unlocked ? { ...view, unlocked: true } : view))
      return this.end(session, "banner_lost");
    const lost = () => this.end(session, "banner_lost");
    const cancel = this.deps.after(2_000, lost);
    session.cancelBanner = cancel;
    const ready = (ok: boolean) => {
      if (this.session !== session || session.cancelBanner !== cancel) return;
      cancel();
      delete session.cancelBanner;
      if (!ok || !this.deps.banner.ready()) return lost();
      this.lookSoon(session, 0);
    };
    void this.deps.banner.whenReady().then(ready, () => ready(false));
  }

  // An obsolete picture must never leave the host. Preserve record order with a
  // state understood by every viewer, then publish the current state and redraw.
  private async sendFrame(session: Session, frame: Uint8Array, decide: () => FrameDecision) {
    const sealer = session.sealer;
    if (!sealer) return false;
    let lost = false;
    try {
      const { record, revoked } = await sealer.sealRevocable(
        SCREEN_SHARE_RECORD.frame,
        frame,
        () => {
          if (this.session !== session) return true;
          const decision = decide();
          lost = decision === "banner_lost";
          return decision !== "send";
        },
        {
          type: SCREEN_SHARE_RECORD.state,
          data: encoder.encode(
            JSON.stringify({ phase: "locked" } satisfies ScreenShareSessionState),
          ),
        },
      );
      if (this.session !== session || lost) {
        session.gap = true;
        if (lost) this.end(session, "banner_lost");
        return false;
      }
      this.deps.send(session.sid, wire(SCREEN_SHARE_WIRE.sealed, record));
      if (!revoked) return true;
      const state = this.deps.capture.lockState?.();
      if (session.lockPicture || (!session.showingLocked && state && state !== "unlocked"))
        this.showLocked(session, false);
      else this.sendLive(session);
      this.lookSoon(session, 0);
    } catch {
      session.gap = true;
      this.end(session, "protocol_error");
    }
    return false;
  }

  private sendState(session: Session, state: ScreenShareSessionState): void {
    this.sendSealed(session, SCREEN_SHARE_RECORD.state, encoder.encode(JSON.stringify(state)));
  }

  /**
   * Seals and sends one record. Sealing takes a moment, and the session can end
   * in it: what was sealed while live is then not sent, because the banner is
   * already down. `last` is the one record that follows the end.
   */
  private sendSealed(
    session: Session,
    type: number,
    data: Uint8Array,
    last = false,
  ): Promise<void> {
    const sealer = session.sealer;
    if (sealer === undefined) return Promise.resolve();
    return this.track(
      sealer.seal(type, data).then(
        (record) => {
          if (!last && this.session !== session) {
            session.gap = true;
            return;
          }
          // After a held-back record the viewer could not open this one: the plain close says why.
          if (last && session.gap) return;
          this.deps.send(session.sid, wire(SCREEN_SHARE_WIRE.sealed, record));
        },
        () => {
          // A record that could not be sealed spent its counter: nothing after it would open.
          if (this.session === session) this.end(session, "protocol_error");
        },
      ),
    );
  }

  /** Takes down this session's banner, and nothing that a newer session put up. */
  private hideBanner(session: Session): void {
    if (this.bannerOf !== session) return;
    this.bannerOf = null;
    this.deps.banner.hide();
  }

  private end(session: Session, reason: ScreenShareEndReason, leave = false): void {
    if (this.session !== session) return;
    this.session = null;
    const { store, capture, prompt } = this.deps;
    session.cancelStage?.();
    session.cancelLimit?.();
    session.cancelBanner?.();
    session.cancelTick?.();
    session.cancelControlCheck?.();
    const wasLive = session.phase === "live";
    // Control ends first: every key let go, computer use back, before the banner goes.
    const helperGone = this.endControl(session, reason, leave);
    // The view counts until its helpers are gone, like the barrier that keeps new sessions out.
    if (helperGone === null) session.releaseViewer();
    else void helperGone.then(session.releaseViewer, session.releaseViewer);
    // The receive queue is dropped, not opened.
    session.inboxQueue.length = 0;
    session.inboxBytes = 0;
    if (wasLive) {
      capture.keepAwake(false);
      // 1519 security review: the banner stays until the helper has exited. Its input was cut off
      // out of band, but an event it was posting as Stop came is still shown as control.
      // Not tracked by `idle()`: the wait is bounded by the link itself (`stop`), and a newer
      // session's work must not wait on it.
      if (helperGone === null) this.hideBanner(session);
      else void helperGone.then(() => this.hideBanner(session));
    } else {
      prompt.hide();
      // Counted only once the device proved its key and a person was made to look.
      const asked = session.phase !== "hello" && session.phase !== "proof";
      if (asked && STRIKES.has(reason)) store.addStrike(session.device.thumbprint);
    }
    audit(this.deps, {
      id: session.sid,
      device: session.device,
      outcome: wasLive ? session.outcome : "refused",
      reason,
      ...(session.startedAt === undefined ? {} : { startedAt: session.startedAt }),
      endedAt: this.deps.now(),
      frames: session.frames,
      ...controlAudit(session),
    });
    // The last word goes inside the sealed session; the plain close follows it.
    void this.track(
      this.sendSealed(
        session,
        SCREEN_SHARE_RECORD.state,
        encoder.encode(
          JSON.stringify({ phase: "ended", reason } satisfies ScreenShareSessionState),
        ),
        true,
      ).finally(() => this.deps.close(session.sid, reason)),
    );
    this.deps.changed();
  }

  // -------------------------------------------------------------------------
  // Control (1519).

  private sendControl(session: Session, state: ScreenShareControlState): void {
    // Only a viewer that asked reads this record; a slice-1 viewer never gets one.
    if (!session.control.requested) return;
    if (
      state.mode === "controlling" &&
      state.blocked === "locked" &&
      this.lock.pictureAllowed(session)
    ) {
      state = controllingStateOf({ ...session.control, blocked: null });
    }
    void this.sendSealed(
      session,
      SCREEN_SHARE_RECORD.control,
      encoder.encode(JSON.stringify(state)),
    );
  }

  private auditLive(session: Session): boolean {
    return audit(this.deps, {
      id: session.sid,
      device: session.device,
      outcome: session.outcome,
      ...(session.startedAt === undefined ? {} : { startedAt: session.startedAt }),
      ...controlAudit(session),
    });
  }

  private bannerView(session: Session, controlling: boolean): ScreenShareBannerView {
    const claimed = bannerClaimOf(session.device);
    return {
      ...who(session.device),
      ...(claimed === undefined ? {} : { claimedLabel: claimed }),
      startedAt: session.startedAt ?? this.deps.now(),
      ...(controlling ? { controlling: true } : {}),
    };
  }

  private requestControl(session: Session): void {
    const control = session.control;
    const now = this.deps.now();
    session.lastHeard = now;
    control.requested = true;
    // Asked again while asking or controlling: nothing new.
    if (control.mode !== "off") return;
    if (
      this.lock.relock.blocks(session) ||
      ((session.showingLocked || session.deferredBanner) &&
        (!this.lock.enabled(session) || session.lockGate === "locked"))
    )
      return this.sendControl(session, { mode: "viewing", reason: "unavailable" });
    // Nobody here is asked for what could not start: the viewer hears why at once.
    if (session.controlBlocked != null)
      return this.sendControl(session, {
        mode: "viewing",
        reason: session.controlBlocked === "accessibility" ? "no_permission" : "unavailable",
      });
    const { thumbprint } = session.device;
    if (this.deps.store.hasControlGrant(thumbprint))
      return void this.track(this.startControl(session, "allowed_by_grant"));
    // The prompt is a person's attention: a few times a session, never during a quiet time.
    this.consent.askControl(session, now);
  }

  /**
   * Control starts in this order, and stops at the first step that fails: the
   * banner says "is controlling", the list records it, the grant is kept,
   * computer use here holds off, then the helper starts. No event is posted
   * before all of them.
   */
  private async startControl(
    session: Session,
    outcome: ScreenShareAuditOutcome,
    unlock = false,
  ): Promise<void> {
    const control = session.control;
    const deps = this.deps.control;
    if (deps === undefined) return;
    // Round 3: an earlier helper still starting or on its way out may never confirm its exit.
    // This attempt is refused now rather than left waiting on it.
    if (this.teardowns.size > 0) return this.refuseWhileTearingDown(session);
    control.mode = "starting";
    control.attempt += 1;
    const attempt = control.attempt;
    const current = () =>
      this.session === session && control.mode === "starting" && control.attempt === attempt;
    /** A callback of this attempt's helper; nothing once a later attempt or an end replaced it. */
    const mine =
      <A extends Array<unknown>>(run: (...args: A) => void) =>
      (...args: A) => {
        if (control.attempt === attempt) run(...args);
      };
    const backToViewing = (reason: ScreenShareControlReason) => {
      control.mode = "off";
      if (!session.deferredBanner && !this.deps.banner.show(this.bannerView(session, false)))
        return this.end(session, "banner_lost");
      this.sendControl(session, { mode: "viewing", reason });
      this.deps.changed();
    };
    // A window cannot draw over loginwindow. Only an existing grant can start
    // here. No ordinary input is accepted until the controlling banner is ready.
    if (
      (session.showingLocked || session.deferredBanner) &&
      this.lock.enabled(session) &&
      outcome === "allowed_by_grant"
    ) {
      session.deferredBanner = true;
    } else {
      if (!this.deps.banner.show(this.bannerView(session, true)))
        return this.end(session, "banner_lost");
      const shown = await this.deps.banner.whenReady();
      if (!current()) return;
      if (!shown) return this.end(session, "banner_lost");
    }
    // An earlier helper that began starting or stopping meanwhile: refused, as above. Its banner
    // says "is controlling" until that helper is gone.
    if (this.teardowns.size > 0) return this.refuseWhileTearingDown(session);
    control.outcome = outcome;
    control.startedAt = this.deps.now();
    delete control.endedAt;
    if (!this.auditLive(session)) {
      delete control.outcome;
      delete control.startedAt;
      return backToViewing("unavailable");
    }
    const { thumbprint } = session.device;
    if (
      outcome === "allowed_always" &&
      !this.deps.store.addControlGrant({ thumbprint, ...who(session.device) })
    ) {
      // "Always allow control" that could not be kept is control for this session, and the list says so.
      control.outcome = "allowed_once";
      this.auditLive(session);
    }
    if (control.outcome === "allowed_always" && unlock) this.consent.grantWithControl(session);
    deps.controlled(true);
    // This start is part of the barrier until its helper is installed, or, when this attempt is
    // stale by then, until that helper was told to stop (whose exit then joins the barrier).
    let startupDone: () => void = () => {};
    this.teardown(
      new Promise<void>((resolve) => {
        startupDone = resolve;
      }),
    );
    try {
      await this.startHelper(session, current, mine, outcome, backToViewing);
    } finally {
      startupDone();
    }
  }

  /**
   * 1519 security review round 3: control asked for while an earlier helper is still starting or
   * on its way out. The viewer hears at once that it is unavailable. The barrier is untouched, and
   * the banner keeps saying "is controlling" until that helper is gone.
   */
  private refuseWhileTearingDown(session: Session): void {
    const control = session.control;
    control.mode = "off";
    this.sendControl(session, { mode: "viewing", reason: "unavailable" });
    this.deps.changed();
    this.viewingOnceGone(session);
  }

  /**
   * The viewing banner, once every helper is gone: one wait per session, shared by Stop and every
   * refused ask during that teardown (fixes rounds 4 and 5). Skipped when control came back
   * meanwhile; a banner that cannot be shown ends the session.
   */
  private viewingOnceGone(session: Session): void {
    if (this.restoreAfterTeardown === session) return;
    this.restoreAfterTeardown = session;
    void this.controlGone().then(() => {
      if (this.restoreAfterTeardown === session) this.restoreAfterTeardown = null;
      const mode = session.control.mode;
      if (this.session !== session || mode === "starting" || mode === "on") return;
      if (!session.deferredBanner && !this.deps.banner.show(this.bannerView(session, false)))
        this.end(session, "banner_lost");
    });
  }

  /** The helper start of one control attempt (`startControl`). */
  private async startHelper(
    session: Session,
    current: () => boolean,
    mine: <A extends Array<unknown>>(run: (...args: A) => void) => (...args: A) => void,
    outcome: ScreenShareAuditOutcome,
    backToViewing: (reason: ScreenShareControlReason) => void,
  ): Promise<void> {
    const control = session.control;
    const deps = this.deps.control!;
    const { thumbprint } = session.device;
    let started: ScreenControlStart;
    let installed: typeof control.link;
    try {
      started = await deps.start({
        onBlocked: mine((blocked) => this.controlBlocked(session, blocked)),
        onGate: mine((raw) => this.lock.gate(session, raw)),
        onExit: (info) => {
          if (installed) this.lock.relock.gone(installed);
          if (!installed || control.link !== installed || this.session !== session) return;
          if (info?.exitedArmed && session.unlocking) this.lock.relock.orphan(session.sid);
          this.helperGone(session);
        },
        onApps: mine((apps) => this.controlReply(session, SCREEN_SHARE_RECORD.apps, { apps })),
        onActionDone: mine((result) =>
          this.controlReply(session, SCREEN_SHARE_RECORD.actionResult, result),
        ),
        onInputSource: mine((source) => this.inputSourceChanged(session, source)),
        onInputDone: mine((id, ok, posted) =>
          this.sendTyped(session, control.typing.done(id, ok, posted)),
        ),
      });
    } catch {
      started = { kind: "unavailable" };
    }
    // Round 3: a helper that was spawned and did not come up is waited on until it is gone, on
    // every path below; this start is still in the barrier while that is registered.
    if (started.kind !== "ok" && started.exited !== undefined) this.teardown(started.exited);
    // Ended, control stopped, or a later attempt took over, while the helper was starting.
    if (!current()) {
      if (started.kind === "ok") this.teardown(started.link.stop());
      return;
    }
    if (started.kind !== "ok") {
      deps.controlled(false);
      control.endedAt = this.deps.now();
      this.auditLive(session);
      return backToViewing(started.kind === "no_permission" ? "no_permission" : "unavailable");
    }
    installed = started.link;
    control.link = started.link;
    control.mode = "on";
    // Only control that really started counts as use: a helper that keeps failing
    // does not keep an old grant alive.
    if (outcome === "allowed_by_grant") this.deps.store.touchControlGrant(thumbprint);
    if (this.lock.mode(session) === "on") {
      this.deps.store.touchUnlockGrant(thumbprint);
      this.lock.reconnect(session);
      this.lock.relock.replace(session, installed);
    }
    if (session.lockGate != null) this.showLocked(session);
    this.lock.sync(session);
    this.sendControl(session, controllingStateOf(control));
    if (session.lockOffered || installed.lockScreen) this.sendLive(session);
    this.deps.changed();
  }

  private input(session: Session, body: Record<string, unknown>): void {
    const control = session.control;
    // A viewer that never asked for control has nothing to send here.
    if (!control.requested) return this.end(session, "protocol_error");
    const record = parseInputRecord(body);
    if (record === null) return this.end(session, "protocol_error");
    const now = this.deps.now();
    session.lastHeard = now;
    // Events that crossed the end of control on the way are dropped, not an error.
    if (control.mode !== "on" || control.link === undefined) return;
    if (record.typing !== undefined)
      return isTypingEvents(record.events)
        ? this.typed(session, record, record.typing, now)
        : this.end(session, "protocol_error");
    const overRate = !takeInputTurn(control.inputTimes, now);
    if (record.displayId !== session.displayId) return;
    const bounds = this.deps.control?.bounds(record.displayId) ?? null;
    if (bounds === null) return;
    // The viewer says what is held: any record keeps it held, and the viewer lets go of what its
    // own events say is up. Only silence (the viewer gone) lets go here. Past the rate only what
    // lets go of something held goes: a dropped key-up would leave the key down.
    const all = toHelperEvents(bounds, record.events);
    // No banner ready (1519 security review): only what lets go of something held goes, as past the rate.
    const locked = session.showingLocked || session.lockGate != null;
    const onlyReleases = overRate || (!locked && !desktopReady(session, this.deps));
    const events = onlyReleases
      ? control.held.releasesIn(all)
      : locked
        ? this.lock.filter(session, all)
        : all;
    if ((onlyReleases || locked) && events.length === 0) return;
    control.held.note(events);
    // A ping (no events) only says the viewer is there: the helper's idle deadline is renewed.
    if (events.length > 0) control.link.post(events);
    else if (control.held.any) control.link.keep?.();
    if (!locked && record.n !== undefined) control.lastInput = record.n;
    // What the input changes is looked at soon, and the looks after it stay quick.
    if (quickLooks(session)) {
      session.fastLooks = SCREEN_SHARE_FAST_LOOKS;
      this.lookSoon(session, INPUT_LOOK_MS);
    }
    control.cancelHeld?.();
    delete control.cancelHeld;
    // A viewer that goes quiet with a key down does not leave it down.
    if (control.held.any)
      control.cancelHeld = this.deps.after(SCREEN_SHARE_HELD_SILENCE_MS, () =>
        this.releaseHeld(session),
      );
  }

  /**
   * 1519 `text`: one "Type text…" record, typed whole by the helper or refused, and the viewer is
   * told which. Never dropped in silence: past the rate it is refused, and its run stops.
   */
  private typed(
    session: Session,
    record: ScreenShareInputRecord,
    typing: ScreenShareTyping,
    now: number,
  ): void {
    const control = session.control;
    const link = control.link!;
    const bounds = this.deps.control?.bounds(record.displayId) ?? null;
    const allowed =
      takeInputTurn(control.inputTimes, now) &&
      !session.showingLocked &&
      control.blocked !== "locked" &&
      desktopReady(session, this.deps) &&
      record.displayId === session.displayId &&
      bounds !== null &&
      link.text === true &&
      // Its Return or Tab would let go of the same key held by other input: refused, not posted.
      control.held.releasesIn(toHelperEvents(bounds, record.events)).length === 0;
    const id = control.typing.admit(typing, allowed, record.events.length);
    if (id === null || bounds === null)
      return this.sendTyped(session, { ...typing, ok: false, posted: 0 });
    link.post(toHelperEvents(bounds, record.events), id);
    if (record.n !== undefined) control.lastInput = record.n;
    if (quickLooks(session)) {
      session.fastLooks = SCREEN_SHARE_FAST_LOOKS;
      this.lookSoon(session, INPUT_LOOK_MS);
    }
  }

  private sendTyped(session: Session, typed: ScreenShareTyped | null): void {
    if (typed === null || this.session !== session || session.control.mode !== "on") return;
    void this.sendSealed(session, SCREEN_SHARE_RECORD.typed, encoder.encode(JSON.stringify(typed)));
  }

  /** 1519 `actions`: one named action from a controlling viewer, run by the helper. */
  private action(session: Session, body: Record<string, unknown>): void {
    const control = session.control;
    if (!control.requested) return this.end(session, "protocol_error");
    // An action a newer viewer knows and this machine does not is ignored (AC-50).
    if (isUnknownActionName(body)) return;
    const action = parseAction(body);
    if (action === null) return this.end(session, "protocol_error");
    const now = this.deps.now();
    session.lastHeard = now;
    // Like input: dropped after control ended, while locked, or past the rate.
    if (control.mode !== "on" || control.link === undefined) return;
    if (!takeInputTurn(control.inputTimes, now)) return;
    control.actionsHeard = true;
    if (action.name === "release_keys") return this.releaseHeld(session);
    // Locked (the picture's lock or the helper's own reading, as for input), no banner ready, or a
    // helper built before actions (a mixed development build): not done.
    if (
      session.showingLocked ||
      control.blocked === "locked" ||
      !desktopReady(session, this.deps) ||
      control.link.actions !== true
    )
      return this.controlReply(session, SCREEN_SHARE_RECORD.actionResult, { ...action, ok: false });
    control.link.action(action);
    if (quickLooks(session)) {
      session.fastLooks = SCREEN_SHARE_FAST_LOOKS;
      this.lookSoon(session, INPUT_LOOK_MS);
    }
  }

  /** Apps and action results go only to a viewer that sent an action while in control. */
  private controlReply(session: Session, type: number, body: unknown): void {
    if (this.session !== session || session.control.mode !== "on") return;
    if (type === SCREEN_SHARE_RECORD.apps && (session.showingLocked || session.lockGate != null))
      return;
    if (session.control.actionsHeard !== true) return;
    void this.sendSealed(session, type, encoder.encode(JSON.stringify(body)));
  }

  /** A display connected or removed during the session reaches the viewer's picker (T-11). */
  private checkDisplays(session: Session, now: number): void {
    const checked = session.displaysCheckedAt;
    if (checked !== undefined && now - checked < DISPLAYS_CHECK_MS) return;
    session.displaysCheckedAt = now;
    const displays = this.deps.capture.displays();
    if (displays.length === 0 || sameDisplays(displays, session.displays)) return;
    session.displays = displays;
    if (!displays.some((display) => display.id === session.displayId)) {
      // The display shown went away: keys held on it are let go, and the main one is shown.
      this.releaseHeld(session);
      session.displayId = (displays.find((display) => display.primary) ?? displays[0]!).id;
      if (session.showingLocked) {
        this.lock.resetPicture(session);
        this.lock.sync(session);
      } else session.lastDigest = null;
    }
    // While locked the list is kept up to date; the viewer gets it with the picture on unlock.
    if (!session.showingLocked || this.lock.enabled(session)) this.sendLive(session);
  }

  /** Lets go of every key and button held, and stays in control. */
  private releaseHeld(session: Session): void {
    const control = session.control;
    control.cancelHeld?.();
    delete control.cancelHeld;
    if (control.mode !== "on" || control.link === undefined) return;
    // Nothing held: an empty command still drops an edge push's remaining moves in the helper.
    if (!control.held.any) return control.link.post([]);
    void this.track(control.link.release(control.held.take()));
  }

  private controlBlocked(session: Session, blocked: ScreenShareTypingBlock | null): void {
    if (this.session !== session) return;
    const control = session.control;
    if (control.blocked === blocked) return;
    control.blocked = blocked;
    // A "Type text…" run types nothing more once the machine locked, even after an unlock.
    if (blocked === "locked") this.typingLocked(session);
    if (control.mode === "on") this.sendControl(session, controllingStateOf(control));
  }

  /** 1519 `text`: the Mac locked; Type text records still with the helper are dropped there. */
  private typingLocked(session: Session): void {
    if (session.control.typing.locked()) session.control.link?.stopTyping?.();
  }

  /** 1519 `text`: the helper's input source, told to the viewer when it changed. */
  private inputSourceChanged(session: Session, source: ScreenShareInputSource): void {
    const control = session.control;
    if (this.session !== session || sameInputSource(control.inputSource, source)) return;
    control.inputSource = source;
    if (control.mode === "on") this.sendControl(session, controllingStateOf(control));
  }

  /** The next look in `ms` at the latest: sooner than its timer, never later. */
  private lookSoon(session: Session, ms: number): void {
    if (this.session !== session || session.phase !== "live") return;
    const at = this.deps.now() + ms;
    if (session.nextTickAt !== undefined && session.nextTickAt <= at) return;
    session.cancelTick?.();
    session.nextTickAt = at;
    session.cancelTick = this.deps.after(ms, () => this.tick(session));
  }

  /** The helper went away on its own: a fresh one lets go of what it held, and control ends. */
  private helperGone(session: Session): void {
    if (this.session !== session || session.control.mode !== "on") return;
    // A link that rescues (it heard every line acknowledged) already had a fresh helper let go of
    // all it could have left down; a second rescue here would only post stray key-ups.
    // Its link is kept: `endControl` then waits on its stop, which resolves only once that rescue
    // finished, so nothing new starts while key-ups are still on their way.
    if (session.control.link?.rescues === true) session.control.held.take();
    else {
      // An older link: its own rescue of releases it never answered may still be running, and
      // its stop resolves once that finished. That joins the barrier too (fixes round 4); the
      // session then lets go of what it holds itself.
      const link = session.control.link;
      delete session.control.link;
      if (link !== undefined) this.teardown(link.stop());
    }
    this.stopControl(session, "unavailable");
  }

  /** Back to viewing, and the viewer is told why. */
  private stopControl(session: Session, reason: ScreenShareControlReason): void {
    const control = session.control;
    if (control.mode === "off") return;
    if (control.mode === "asking" || control.mode === "authenticating")
      return this.consent.refuseControl(session, reason, false);
    const helperGone = this.endControl(session);
    // 1519 security review: "is controlling" stays until the helper has exited.
    // Skipped only when control came back meanwhile: a new ask still gets the viewing banner.
    if (helperGone !== null || session.deferredBanner) this.viewingOnceGone(session);
    else if (this.session === session && !this.deps.banner.show(this.bannerView(session, false)))
      this.end(session, "banner_lost");
    if (this.session !== session) return;
    this.auditLive(session);
    if (this.lock.enabled(session)) this.sendLive(session);
    this.sendControl(session, { mode: "viewing", reason });
    this.deps.changed();
  }

  /**
   * Ends control at once, saying nothing to anyone: every held key and button
   * let go, the helper gone, computer use here back. What it returns resolves once the helper
   * has exited; null when there was none to wait for.
   */
  private endControl(
    session: Session,
    reason: ScreenShareEndReason = "viewer_ended",
    leave = false,
  ): Promise<void> | null {
    const kept = this.lock.end(session, reason, leave);
    const control = session.control;
    control.cancelAsk?.();
    delete control.cancelAsk;
    control.cancelHeld?.();
    delete control.cancelHeld;
    // A helper still starting or on its way out is waited on by every later end too.
    if (control.mode === "asking" || control.mode === "authenticating") {
      control.mode = "off";
      this.deps.prompt.hide();
      return this.barrier();
    }
    if (control.mode === "off") return this.barrier();
    const link = control.link;
    delete control.link;
    const held = control.held.take();
    control.typing.clear();
    if (link !== undefined) {
      // The release goes down the pipe before it closes; the helper also lets go as it exits.
      void this.track(link.release(held));
      if (!kept) this.teardown(link.stop());
    } else if (this.deps.control && (held.keys.length > 0 || held.buttons.length > 0))
      // Round 3: an older helper's rescue is part of the barrier too, so no new helper presses a
      // key while a fresh one is still letting go of it.
      this.teardown(this.deps.control.releaseOrphaned(held));
    control.mode = "off";
    control.blocked = null;
    if (control.startedAt !== undefined && control.endedAt === undefined)
      control.endedAt = this.deps.now();
    this.deps.control?.controlled(false);
    return this.barrier();
  }
}
