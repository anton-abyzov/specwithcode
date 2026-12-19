/**
 * The viewing device's end of a screen sharing session (1490): opens the view
 * socket on the machine's own server, runs the handshake with this device's
 * key, and passes what arrives through the rules in `screenViewer.logic.ts`.
 *
 * Nothing of the browser is in here (`screenShareBrowser.ts` has that), so a
 * test runs it against the machine's half of the real handshake.
 *
 * The server in between sees only sealed bytes. Nothing is sent as text: the
 * server ends a session on any text from a viewer. Everything this device
 * says after the handshake is a small sealed record.
 */
import {
  SCREEN_SHARE_MAX_VIEWER_RECORD_BYTES,
  SCREEN_SHARE_RECORD,
  SCREEN_SHARE_WIRE,
  isScreenShareSessionId,
  readScreenShareUnlock,
  type ScreenShareFrameHeader,
  type ScreenShareInputEvent,
  type ScreenShareAction,
} from "@specweave-studio/contracts";
import type { DpopPublicJwk } from "@specweave-studio/shared/dpop";
import {
  ScreenShareHandshakeError,
  answerScreenShareChallenge,
  makeScreenShareKnock,
  makeScreenShareOpener,
  makeScreenShareSealer,
  startScreenShareViewer,
  type ScreenShareOpener,
  type ScreenShareSealer,
  type ScreenShareViewerStart,
} from "@specweave-studio/shared/screenShareChannel";

import {
  SCREEN_VIEWER_INBOUND_MAX_BYTES,
  initialScreenViewer,
  reduceScreenViewer,
  type ScreenViewerEffect,
  type ScreenViewerEvent,
  type ScreenViewerModel,
  type ScreenViewerViewport,
  screenViewerTextReady,
} from "./screenViewer.logic";
import type { TypeTextOutcome } from "./screenViewerText.logic";
import {
  screenViewerCanUnlock,
  screenViewerLockScreen,
  screenViewerRelease,
} from "./screenViewerLock.logic";

/** A WebSocket, as little of one as a view needs. Binary only on the way out. */
export interface ScreenViewerSocket {
  /** False when the bytes were not taken (the socket is not open). */
  readonly send: (bytes: Uint8Array<ArrayBuffer>) => boolean | void;
  readonly close: () => void;
  onText: ((text: string) => void) | null;
  onBinary: ((bytes: Uint8Array) => void) | null;
  onClose: ((code: number, reason: string) => void) | null;
}

export interface ScreenViewerDeviceKey {
  readonly publicJwk: DpopPublicJwk;
  /** ES256 over `data`, as the 64 bytes r then s. */
  readonly sign: (data: Uint8Array<ArrayBuffer>) => Promise<Uint8Array>;
}

export interface ScreenViewerDeps {
  readonly environmentId: string;
  /** Opens the view socket; null when no way to the machine could be found. */
  readonly open: () => Promise<ScreenViewerSocket | null>;
  /** This device's approved key; null when it has none. */
  readonly deviceKey: () => Promise<ScreenViewerDeviceKey | null>;
  /**
   * Tells the machine which of the owner's machines this window is on, so it
   * can name the device from its own records. Best effort and bounded by the
   * one who gives it; the view opens the same whether or not it worked.
   */
  readonly announce?: () => Promise<unknown>;
  /** The machine keys this device saved, by environment. They are public keys. */
  readonly pins: {
    readonly read: (environmentId: string) => string | undefined;
    readonly write: (environmentId: string, machineKey: string) => void;
  };
  readonly now: () => number;
  /** Runs `run` every `ms`; the result stops it. */
  readonly every: (ms: number, run: () => void) => () => void;
  readonly onModel: (model: ScreenViewerModel) => void;
  /** Puts a frame on screen. The frame is confirmed to the machine once this resolves. */
  readonly draw: (header: ScreenShareFrameHeader, jpeg: Uint8Array) => Promise<void>;
  readonly clear: () => void;
  /** Tests only: the inbound limit in place of `SCREEN_VIEWER_INBOUND_MAX_BYTES`. */
  readonly inboundMaxBytes?: number;
}

const encoder = new TextEncoder();

/** A "Type text…" record's run, when the body is one. */
const typingOf = (body: Record<string, unknown>): { readonly run: number } | null => {
  const typing = body.typing as { readonly run?: unknown } | undefined;
  return typeof typing === "object" && typing !== null && typeof typing.run === "number"
    ? { run: typing.run }
    : null;
};
const decoder = new TextDecoder("utf-8", { fatal: true });

const wire = (type: number, body: Uint8Array): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(1 + body.length);
  out[0] = type;
  out.set(body, 1);
  return out;
};

/** One view of one machine's screen, from opening the socket to its end. */
export class ScreenViewerSession {
  private current: ScreenViewerModel;
  private socket: ScreenViewerSocket | null = null;
  private opened = false;
  private sid: string | null = null;
  private start_: ScreenShareViewerStart | null = null;
  private key: ScreenViewerDeviceKey | null = null;
  private pin: string | undefined;
  private sealer: ScreenShareSealer | null = null;
  private opener: ScreenShareOpener | null = null;
  private stopTicks: (() => void) | null = null;
  private disposed = false;
  /** The server's nonce was answered with this device's key. Once. */
  private knocked = false;
  /** The surface is gone: nothing is drawn or reported any more. */
  private quiet = false;
  /** Everything happens one after another, in the order it came. */
  private queue: Promise<void> = Promise.resolve();
  /** Records from the machine handed over and not yet through the queue. */
  private inboundWaiting = 0;
  /** Their bytes: past `SCREEN_VIEWER_INBOUND_MAX_BYTES` the view ends (sealed order is kept). */
  private inboundBytes = 0;
  private inboundOverflow = false;
  /**
   * The newest frame opened while more records waited behind it. It is drawn once nothing waits,
   * or before the next record that is not a frame; a newer frame replaces it, confirmed undrawn.
   */
  private heldFrame: Extract<ScreenViewerEvent, { readonly t: "record" }> | null = null;
  /** Input records handed over and not yet through the queue (1519): the sender waits on these. */
  private inputWaiting = 0;
  /** One owned buffer. It is never an event, effect, model property, or JSON string. */
  private pendingUnlock: Uint8Array | null = null;
  /** 1519 `text`: the last "Type text…" run started; runs up to `typingStopped` send nothing more. */
  private typingRun = 0;
  private typingStopped = 0;
  /** Records sent and not yet answered, by `run:seq`. */
  private readonly typingWaiting = new Map<
    string,
    (outcome: TypeTextOutcome, posted?: number) => void
  >();
  /** Whether the socket took the last record sent. */
  private lastSendTaken = false;
  /** 1519 `text`: the last "Type text…" record was taken back as it was sealed (Stop, Close). */
  private lastSendRevoked = false;
  private readonly deps: ScreenViewerDeps;

  constructor(deps: ScreenViewerDeps) {
    this.deps = deps;
    this.current = initialScreenViewer(deps.now());
  }

  get model(): ScreenViewerModel {
    return this.current;
  }

  /** Resolves once everything already under way has finished. */
  idle(): Promise<void> {
    return this.queue;
  }

  start(): void {
    this.enqueue(async () => {
      this.key = await this.deps.deviceKey().catch(() => null);
      if (this.key === null) return this.apply({ t: "no_device_key" });
      this.pin = this.deps.pins.read(this.deps.environmentId);
      // Before the socket: the machine names this device when the view opens.
      const link = await this.deps.announce?.().catch(() => undefined);
      if (
        link !== null &&
        typeof link === "object" &&
        "outcome" in link &&
        link.outcome === "linked"
      )
        this.current = { ...this.current, installedApp: true };
      // Closed while that was out: no socket is opened for a view that is gone.
      if (this.quiet) return;
      const socket = await this.deps.open().catch(() => null);
      if (this.disposed) return socket?.close();
      if (socket === null)
        return this.apply({ t: "closed", code: 1006, reason: "", opened: false });
      this.socket = socket;
      socket.onText = (text) => this.enqueue(() => this.heardText(text));
      socket.onBinary = (bytes) => this.heard(bytes);
      socket.onClose = (code, reason) => {
        this.cancelUnlock();
        this.enqueue(() => this.apply({ t: "closed", code, reason, opened: this.opened }));
      };
      this.stopTicks = this.deps.every(1000, () =>
        this.enqueue(() => this.apply({ t: "tick", now: this.deps.now() })),
      );
    });
  }

  typedCode(text: string): void {
    this.enqueue(() => this.apply({ t: "typed_code", text }));
  }

  chooseDisplay(displayId: string): void {
    this.enqueue(() => this.apply({ t: "choose_display", displayId }));
  }

  /** The picture area's size in device pixels and the picture choice; sent once the machine reads it. */
  setViewport(viewport: ScreenViewerViewport): void {
    this.enqueue(() => this.apply({ t: "viewport", viewport }));
  }

  /** 1519: asks the machine for control, or goes back to viewing. */
  requestControl(): void {
    this.enqueue(() => this.apply({ t: "request_control" }));
  }

  stopControl(): void {
    this.cancelUnlock();
    this.enqueue(() => this.apply({ t: "stop_control" }));
  }

  /** Takes ownership immediately, even on refusal or while a drawing is stalled. */
  unlock(record: Uint8Array): void {
    if (
      this.quiet ||
      this.inboundOverflow ||
      this.pendingUnlock !== null ||
      !screenViewerCanUnlock(this.current, this.deps.now()) ||
      readScreenShareUnlock(record) === null
    ) {
      record.fill(0);
      return;
    }
    this.pendingUnlock = record;
    this.enqueue(async () => {
      try {
        if (this.pendingUnlock === record)
          await this.apply({ t: "submit_unlock", now: this.deps.now() });
      } finally {
        record.fill(0);
        if (this.pendingUnlock === record) this.pendingUnlock = null;
      }
    });
  }

  private cancelUnlock(): void {
    this.pendingUnlock?.fill(0);
    this.pendingUnlock = null;
  }

  /**
   * Pointer, scroll and key events while controlling; dropped otherwise.
   * `n`: the record's number in this view (1519), for timing input to picture.
   * `dropped`: told when the record was not sent (control, the lock or the display changed).
   */
  sendInput(
    displayId: string,
    events: ReadonlyArray<ScreenShareInputEvent>,
    n?: number,
    dropped?: () => void,
  ): void {
    this.inputWaiting += 1;
    const atLock = screenViewerLockScreen(this.current) !== null;
    this.enqueue(async () => {
      try {
        // Do not deliver pending lock-screen keys into a newly unlocked app,
        // or a desktop click into the login window.
        const crossed = atLock !== (screenViewerLockScreen(this.current) !== null);
        const input = crossed ? events.filter(screenViewerRelease) : events;
        if (crossed && input.length === 0) return dropped?.();
        const effects = await this.step({
          t: "input",
          displayId,
          events: input,
          ...(n === undefined || crossed ? {} : { n }),
        });
        const sent = effects.some(
          (effect) => effect.t === "send" && effect.type === SCREEN_SHARE_RECORD.input,
        );
        if (!sent) dropped?.();
      } finally {
        this.inputWaiting -= 1;
      }
    });
  }

  /** 1519 `text`: starts a "Type text…" run; its number. */
  startTyping(): number {
    this.typingRun += 1;
    return this.typingRun;
  }

  /**
   * Stops a run at once, not in turn: a record of it still waiting here (behind a picture being
   * drawn) is not sent. An answer for one already sent still comes.
   */
  stopTyping(run: number): void {
    this.typingStopped = Math.max(this.typingStopped, run);
  }

  /**
   * 1519 `text`: one "Type text…" record, through the same queue and wait as other input. `done`
   * is told once: typed or refused as the machine says, or unsent. Nothing of a stopped run goes,
   * and a run stops for good as the Mac locks or control ends, whatever the dialog saw yet.
   */
  typeText(
    displayId: string,
    events: ReadonlyArray<ScreenShareInputEvent>,
    n: number | undefined,
    typing: { readonly run: number; readonly seq: number },
    /** `posted`, with `refused`: how many of its events the machine posted before refusing. */
    done: (outcome: TypeTextOutcome, posted?: number) => void,
  ): void {
    this.inputWaiting += 1;
    this.enqueue(async () => {
      try {
        if (typing.run <= this.typingStopped) return done("unsent");
        this.lastSendTaken = false;
        this.lastSendRevoked = false;
        const effects = await this.step({
          t: "input",
          displayId,
          events,
          typing,
          ...(n === undefined ? {} : { n }),
        });
        const sent =
          this.lastSendTaken &&
          !this.lastSendRevoked &&
          effects.some(
            (effect) => effect.t === "send" && effect.type === SCREEN_SHARE_RECORD.input,
          );
        if (!sent) {
          this.typingStopped = Math.max(this.typingStopped, typing.run);
          return done("unsent");
        }
        this.typingWaiting.set(`${typing.run}:${typing.seq}`, done);
      } finally {
        this.inputWaiting -= 1;
      }
    });
  }

  /**
   * Whether an input record is still waiting behind other work here (a picture being drawn).
   * The sender holds the next one until it has gone, so records leave at the pace they were
   * let go and never reach the machine in a burst past its rate (1519).
   */
  get inputBusy(): boolean {
    return this.inputWaiting > 0;
  }

  /** 1519 `actions`: a named action for the machine; dropped unless controlling a machine that reads them. */
  action(action: ScreenShareAction): void {
    this.enqueue(() => this.apply({ t: "action", action }));
  }

  end(leaveUnlocked = false): void {
    this.cancelUnlock();
    this.enqueue(() =>
      this.apply(leaveUnlocked ? { t: "end_here", leaveUnlocked: true } : { t: "end_here" }),
    );
  }

  /** The surface is gone: end it, stop everything, say nothing more to anyone. */
  dispose(): void {
    this.quiet = true;
    this.typingStopped = this.typingRun;
    this.end();
    this.enqueue(async () => {
      this.disposed = true;
      this.failTyping();
      this.stopTicks?.();
      this.stopTicks = null;
      this.socket?.close();
    });
  }

  private enqueue(work: () => Promise<void> | void): void {
    this.queue = this.queue.then(work).catch(() => this.fail("unexpected"));
  }

  private fail(failure: string): Promise<void> {
    return this.apply({ t: "handshake_failed", failure }).catch(() => undefined);
  }

  private async apply(event: ScreenViewerEvent): Promise<void> {
    await this.step(event);
  }

  /** Runs one event through the rules; answers the effects it ran. */
  private async step(event: ScreenViewerEvent): Promise<ReadonlyArray<ScreenViewerEffect>> {
    if (this.disposed) return [];
    const step = reduceScreenViewer(this.current, event);
    const changed = step.model !== this.current;
    const firstLockFrame =
      !this.current.hasPicture &&
      step.model.hasPicture &&
      screenViewerLockScreen(step.model) !== null;
    this.current = step.model;
    if (
      this.pendingUnlock &&
      event.t !== "submit_unlock" &&
      !screenViewerCanUnlock(step.model, this.deps.now())
    )
      this.cancelUnlock();
    this.latchTyping(step.model);
    if (changed && !this.quiet && !firstLockFrame) this.deps.onModel(step.model);
    for (const effect of step.effects) await this.run(effect);
    // Don't expose a clickable canvas until the first lock frame was drawn and acknowledged.
    if (firstLockFrame && !this.quiet && this.current === step.model) this.deps.onModel(step.model);
    return step.effects;
  }

  /**
   * 1519 `text`: the Mac locked, or text can no longer go: the run in progress sends nothing
   * more, even after an unlock. Control or the view ended: no answer will come either.
   */
  private latchTyping(model: ScreenViewerModel): void {
    const controlling = model.phase.kind === "live" && model.control.mode === "controlling";
    if (controlling && screenViewerTextReady(model) && model.control.blocked !== "locked") return;
    this.typingStopped = this.typingRun;
    if (!controlling) this.failTyping();
  }

  private failTyping(): void {
    const waiting = [...this.typingWaiting.values()];
    this.typingWaiting.clear();
    for (const done of waiting) done("unsent");
  }

  private async run(effect: ScreenViewerEffect): Promise<void> {
    // After an inbound overflow only answers to "Type text…" still reach their callers.
    if (this.inboundOverflow && effect.t !== "typed") return;
    switch (effect.t) {
      case "send_unlock": {
        const bytes = this.pendingUnlock;
        if (bytes === null || this.sealer === null || this.socket === null) return;
        // End or Stop while sealing cancels the request without skipping a counter.
        const sealed = await this.sealer.sealRevocable(
          SCREEN_SHARE_RECORD.unlock,
          bytes,
          () => this.pendingUnlock !== bytes,
          {
            type: SCREEN_SHARE_RECORD.frameReceived,
            data: encoder.encode(JSON.stringify({ seq: this.current.lastSeq })),
          },
        );
        if (this.inboundOverflow) return;
        if (this.socket.send(wire(SCREEN_SHARE_WIRE.sealed, sealed.record)) === false)
          return this.apply({ t: "send_failed" });
        return;
      }
      case "typed": {
        const key = `${effect.typed.run}:${effect.typed.seq}`;
        const done = this.typingWaiting.get(key);
        this.typingWaiting.delete(key);
        if (!effect.typed.ok) this.typingStopped = Math.max(this.typingStopped, effect.typed.run);
        return done?.(effect.typed.ok ? "typed" : "refused", effect.typed.posted);
      }
      case "draw":
        // A picture that cannot be drawn is not confirmed as seen.
        return this.quiet ? undefined : this.deps.draw(effect.header, effect.jpeg);
      case "clear_picture":
        return this.quiet ? undefined : this.deps.clear();
      case "save_machine_key":
        return this.deps.pins.write(this.deps.environmentId, effect.machineKey);
      case "close":
        this.stopTicks?.();
        this.stopTicks = null;
        return this.socket?.close();
      case "send": {
        if (this.sealer === null || this.socket === null) return;
        const typing = typingOf(effect.body);
        let record: Uint8Array<ArrayBuffer>;
        if (typing === null)
          record = await this.sealer.seal(effect.type, encoder.encode(JSON.stringify(effect.body)));
        else {
          // 1519 `text`: Stop or Close while this record is being sealed takes it back: an empty
          // input record (a ping the machine only reads as "still here") goes under its counter
          // instead, so the records stay in order. It is sent in the same task as that answer.
          const sealed = await this.sealer.sealRevocable(
            effect.type,
            encoder.encode(JSON.stringify(effect.body)),
            () => typing.run <= this.typingStopped,
            {
              type: effect.type,
              data: encoder.encode(
                JSON.stringify({ displayId: effect.body.displayId, events: [] }),
              ),
            },
          );
          record = sealed.record;
          this.lastSendRevoked = sealed.revoked;
        }
        const message = wire(SCREEN_SHARE_WIRE.sealed, record);
        // The server ends a session on a larger one; nothing this device says is that long.
        if (message.length <= SCREEN_SHARE_MAX_VIEWER_RECORD_BYTES)
          this.lastSendTaken = this.socket.send(message) !== false;
      }
    }
  }

  private async heardText(text: string): Promise<void> {
    // The server says two things in text, once each and in this order: sign this
    // nonce with the device's key, then which session this is.
    if (this.sid !== null || this.key === null || this.socket === null) return;
    let opened: Record<string, unknown>;
    try {
      opened = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return this.fail("malformed");
    }
    const { sid, environmentId } = opened;
    if (opened.t === "prove" && !this.knocked) {
      this.knocked = true;
      // Signed for the machine that was asked for, and no other.
      if (typeof opened.nonce !== "string" || typeof environmentId !== "string")
        return this.fail("malformed");
      if (environmentId !== this.deps.environmentId) return this.fail("wrong_machine");
      try {
        const knock = await makeScreenShareKnock({
          deviceJwk: this.key.publicJwk,
          environmentId: this.deps.environmentId,
          nonce: opened.nonce,
          nowEpochSeconds: Math.floor(this.deps.now() / 1000),
          sign: this.key.sign,
        });
        this.socket?.send(wire(SCREEN_SHARE_WIRE.knock, encoder.encode(knock)));
      } catch {
        return this.fail("malformed");
      }
      return;
    }
    if (
      opened.t !== "open" ||
      // A session nobody knocked for is not this device's.
      !this.knocked ||
      typeof sid !== "string" ||
      !isScreenShareSessionId(sid) ||
      typeof environmentId !== "string"
    )
      return this.fail("malformed");
    // The session is signed for the machine that was asked for, and no other.
    if (environmentId !== this.deps.environmentId) return this.fail("wrong_machine");
    this.sid = sid;
    this.opened = true;
    this.start_ = startScreenShareViewer({
      mode: "view",
      deviceJwk: this.key.publicJwk,
      knowsMachine: this.pin !== undefined,
    });
    this.socket.send(
      wire(SCREEN_SHARE_WIRE.hello, encoder.encode(JSON.stringify(this.start_.hello))),
    );
  }

  /**
   * A record from the machine joins the queue. Every one is opened in the order it came (the
   * seal refuses any other), and none but a frame replaced by a newer one is skipped. A backlog
   * past `SCREEN_VIEWER_INBOUND_MAX_BYTES` ends the view instead of growing without end.
   */
  private heard(bytes: Uint8Array): void {
    if (this.inboundOverflow) return;
    this.inboundWaiting += 1;
    this.inboundBytes += bytes.byteLength;
    if (this.inboundBytes > (this.deps.inboundMaxBytes ?? SCREEN_VIEWER_INBOUND_MAX_BYTES)) {
      this.inboundOverflow = true;
      this.heldFrame = null;
      this.stopTicks?.();
      this.stopTicks = null;
      this.socket?.close();
      // Ended now, not behind the queue: a picture whose drawing never finishes cannot keep the
      // view live. What waits in the queue then finds it over, and nothing more is drawn or sent.
      void this.step({ t: "closed", code: 1006, reason: "", opened: this.opened }).catch(
        () => undefined,
      );
      return;
    }
    this.enqueue(async () => {
      this.inboundWaiting -= 1;
      this.inboundBytes -= bytes.byteLength;
      if (this.inboundOverflow) return;
      await this.heardBinary(bytes);
    });
  }

  /** A record opened: frames that a newer one replaced while the queue caught up are not drawn. */
  private async heardRecord(
    event: Extract<ScreenViewerEvent, { readonly t: "record" }>,
  ): Promise<void> {
    const older = this.heldFrame;
    if (event.type === SCREEN_SHARE_RECORD.frame) {
      this.heldFrame = null;
      if (older !== null) await this.apply({ ...older, stale: true });
      if (this.inboundWaiting > 0) {
        this.heldFrame = event;
        return;
      }
      return this.apply(event);
    }
    // Nothing passes a frame that came before it.
    this.heldFrame = null;
    if (older !== null) await this.apply(older);
    return this.apply(event);
  }

  private async heardBinary(bytes: Uint8Array): Promise<void> {
    const type = bytes[0];
    const body = bytes.subarray(1);
    if (this.sid === null || this.start_ === null || this.key === null || this.socket === null)
      return this.fail("malformed");
    if (type === SCREEN_SHARE_WIRE.challenge && this.opener === null) {
      let challenge: unknown;
      try {
        challenge = JSON.parse(decoder.decode(body));
      } catch {
        return this.fail("malformed");
      }
      try {
        const answer = await answerScreenShareChallenge({
          start: this.start_,
          challenge,
          environmentId: this.deps.environmentId,
          sessionId: this.sid,
          pinnedMachineKey: this.pin,
          nowEpochSeconds: Math.floor(this.deps.now() / 1000),
          sign: this.key.sign,
        });
        this.sealer = makeScreenShareSealer(answer.keys.toTarget, this.sid);
        this.opener = makeScreenShareOpener(answer.keys.toViewer, this.sid);
        this.socket.send(
          wire(SCREEN_SHARE_WIRE.proof, encoder.encode(JSON.stringify(answer.proof))),
        );
        return await this.apply({
          t: "handshake",
          code: answer.code,
          machineKey: answer.machineKey,
          pinned: this.pin !== undefined,
        });
      } catch (error) {
        return this.fail(error instanceof ScreenShareHandshakeError ? error.reason : "malformed");
      }
    }
    if (type === SCREEN_SHARE_WIRE.sealed && this.opener !== null) {
      let record: Awaited<ReturnType<ScreenShareOpener["open"]>>;
      try {
        record = await this.opener.open(body);
      } catch {
        // Changed on the way, replayed or out of order: the session is not trusted further.
        return this.fail("malformed");
      }
      return this.heardRecord({
        t: "record",
        type: record.type,
        data: record.data,
        now: this.deps.now(),
      });
    }
    return this.fail("malformed");
  }
}
