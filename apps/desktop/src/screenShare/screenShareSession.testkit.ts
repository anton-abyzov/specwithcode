// @effect-diagnostics globalDate:off -- Test fixtures format a fixed clock.
/**
 * A machine's session rules with everything around them faked (1490, 1519):
 * the store in memory, a clock that moves only when told, windows that record
 * what they were asked to show, and a viewer that runs the real handshake.
 */
import {
  SCREEN_CONTROL_LOCK,
  decodeScreenShareFrame,
  SCREEN_SHARE_RECORD,
  SCREEN_SHARE_WIRE,
  type ScreenShareControlBlock,
  type ScreenShareControlState,
  type ScreenShareSessionState,
  type ScreenShareAction,
  type ScreenShareDisplay,
  type ScreenShareActionResult,
  type ScreenShareApp,
  type ScreenShareInputSource,
  type ScreenShareTyped,
  type ScreenShareTypingBlock,
  type ScreenShareViewerDevice,
} from "@specweave-studio/contracts";
import { computeDpopJwkThumbprint, type DpopPublicJwk } from "@specweave-studio/shared/dpop";
import {
  answerScreenShareChallenge,
  makeScreenShareOpener,
  makeScreenShareSealer,
  startScreenShareViewer,
} from "@specweave-studio/shared/screenShareChannel";

import type {
  HelperEvent,
  ScreenControlStart,
  ScreenControlGate,
  ScreenControlConfig,
  ScreenControlUnlockResult,
  ScreenControlLockState,
} from "./screenControl.logic.ts";
import {
  ScreenShareSessions,
  type ScreenShareBannerView,
  type ScreenShareGrab,
  type ScreenShareLook,
  type ScreenSharePromptView,
  type ScreenShareSessionDeps,
} from "./screenShareSession.logic.ts";
import { ScreenShareStore, type ScreenShareStoreIo } from "./ScreenShareStore.ts";

export const ENV = "env-target";
export const SID = "0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9";
export const SID2 = "1f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9";
export const START = Date.parse("2026-11-25T12:00:00Z");
export const encoder = new TextEncoder();
export const decoder = new TextDecoder();

export async function makeDevice(label = "Work laptop") {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const jwk = { kty: "EC", crv: "P-256", x: exported.x!, y: exported.y! } as DpopPublicJwk;
  const thumbprint = computeDpopJwkThumbprint(jwk);
  const device: ScreenShareViewerDevice = { thumbprint, label, shortId: "7F3A", kind: "connect" };
  const sign = async (data: Uint8Array<ArrayBuffer>) =>
    new Uint8Array(
      await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, data),
    );
  return { jwk, device, sign };
}

export const frame = (digest: string): ScreenShareGrab => ({
  kind: "frame",
  jpeg: encoder.encode(`jpeg:${digest}`),
  width: 1920,
  height: 1200,
  pointer: { x: 10, y: 20 },
  digest,
});

export function rig(options?: {
  readonly enabled?: boolean;
  readonly supported?: boolean;
  /** 1519: the machine can be controlled (helper here, Accessibility on). */
  readonly control?: boolean;
  readonly lockScreen?: boolean;
  /**
   * 1519: starts the helper another way, such as the real helper adapter with a fake process,
   * in place of the fake link below.
   */
  readonly helper?: (
    events: Parameters<NonNullable<ScreenShareSessionDeps["control"]>["start"]>[0],
  ) => Promise<ScreenControlStart>;
  /** 1884: whether Ask Persi holds the screen, as the main process's gate says. */
  readonly viewerBusy?: () => boolean;
}) {
  let now = START;
  const timers: Array<{ at: number; run: () => void; live: boolean }> = [];
  const file: {
    bytes: Uint8Array | null;
    failWrites: boolean;
    /** Fails only the writes whose content this says yes to. */
    failWhen: ((stored: { readonly grants: ReadonlyArray<unknown> }) => boolean) | null;
  } = {
    bytes: null,
    failWrites: false,
    failWhen: null,
  };
  const io: ScreenShareStoreIo = {
    read: () => file.bytes,
    write: (bytes) => {
      if (file.failWrites) throw new Error("disk full");
      if (file.failWhen?.(JSON.parse(decoder.decode(bytes))) === true) throw new Error("disk full");
      file.bytes = bytes;
    },
    canSeal: () => true,
    seal: (text) => encoder.encode(text),
    unseal: (bytes) => decoder.decode(bytes),
    now: () => now,
  };
  const store = new ScreenShareStore(io);
  if (options?.enabled !== false) store.setEnabled(true);

  const events: Array<string> = [];
  const sent: Array<Uint8Array> = [];
  const closes: Array<{ sid: string; reason: string }> = [];
  const prompts: Array<ScreenSharePromptView> = [];
  const banners: Array<ScreenShareBannerView> = [];
  const authReasons: Array<string> = [];
  const state = {
    screenRecording: true,
    bannerShows: true,
    auth: (() => Promise.resolve(true)) as () => Promise<boolean>,
    grabs: [] as Array<ScreenShareGrab>,
    /** When set, the next look at the screen waits on this. */
    heldGrab: null as Promise<ScreenShareGrab> | null,
    grabbed: [] as Array<string>,
    looks: [] as Array<ScreenShareLook | undefined>,
    awake: false,
    promptVisible: false,
    bannerVisible: false,
    /** 1519 security review: the banner's page said it is drawn with a working Stop. */
    bannerReady: true,
    lockState: "unlocked" as "unlocked" | "locked" | "unknown",
    /** When set, also asked each time readiness is read (a test that flips it at a given read). */
    readyHook: null as (() => boolean) | null,
    /** When set, the next wait for a banner to be ready waits on this. */
    heldBannerReady: null as Promise<boolean> | null,
    displays: [
      { id: "1", label: "Built-in display", primary: true },
      { id: "2", label: "Studio Display", primary: false },
    ] as Array<ScreenShareDisplay>,
  };
  const control = {
    available: options?.control === true,
    /** Why control cannot work while `available` is false. */
    blockedBy: "accessibility" as ScreenShareControlBlock,
    statusChecks: 0,
    startResult: "ok" as ScreenControlStart["kind"],
    /** When set, the helper's start waits on this. */
    heldStart: null as Promise<void> | null,
    controlled: false,
    starts: 0,
    configs: [] as ScreenControlConfig[],
    onGate: null as ((gate: ScreenControlGate) => void) | null,
    unlocks: [] as Uint8Array[],
    result: { ok: false, reason: "still_locked" } as ScreenControlUnlockResult,
    heldUnlock: null as Promise<ScreenControlUnlockResult> | null,
    heldProbe: null as Promise<ScreenControlLockState | null> | null,
    probes: 0,
    relocks: 0,
    leaves: 0,
    orphans: 0,
    helperGate3: options?.lockScreen === true,
    posted: [] as Array<ReadonlyArray<HelperEvent>>,
    keeps: 0,
    releases: [] as Array<{
      readonly keys: ReadonlyArray<string>;
      readonly buttons: ReadonlyArray<string>;
    }>,
    orphaned: [] as Array<{
      readonly keys: ReadonlyArray<string>;
      readonly buttons: ReadonlyArray<string>;
    }>,
    stops: 0,
    /** The link has a fresh helper let go of what it could have left down (it hears acks). */
    helperRescues: false,
    /** A failed start's process is still on its way out until this settles. */
    startExited: null as Promise<void> | null,
    /** When set, the fresh helper letting go of an older helper's keys finishes on this. */
    heldOrphanRelease: null as Promise<boolean> | null,
    /** When set, the fake helper's exit after `stop` waits on this. */
    heldExit: null as Promise<void> | null,
    onBlocked: null as ((blocked: ScreenShareTypingBlock | null) => void) | null,
    onExit: null as (() => void) | null,
    actions: [] as Array<ScreenShareAction>,
    /** The helper's ready line said it runs actions (false: one built before them). */
    helperActions: true,
    onApps: null as ((apps: ReadonlyArray<ScreenShareApp>) => void) | null,
    onActionDone: null as ((result: ScreenShareActionResult) => void) | null,
    /** 1519 `text`: the helper tells its input source. */
    onInputSource: null as ((source: ScreenShareInputSource) => void) | null,
    /** 1519 `text`: the helper's ready line said it posts text (false: one built before it). */
    helperText: true,
    /** The numbers "Type text…" records went to the helper with, in order. */
    typedIds: [] as Array<number>,
    onInputDone: null as ((id: number, ok: boolean, posted?: number) => void) | null,
    /** Times the session told the helper to drop the Type text records it still has. */
    typingStops: 0,
  };
  /** Every busy flag the host would publish to the relay, in order (the relay keeps the last). */
  const published: Array<boolean> = [];
  const sessions: ScreenShareSessions = new ScreenShareSessions({
    store,
    platformSupported: options?.supported !== false,
    screenRecording: () => state.screenRecording,
    now: () => now,
    after: (ms, run) => {
      const timer = { at: now + ms, run, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    send: (_sid, payload) => {
      events.push(payload[0] === SCREEN_SHARE_WIRE.sealed ? "sealed" : "handshake");
      sent.push(payload);
    },
    close: (sid, reason) => {
      events.push(`close:${reason}`);
      closes.push({ sid, reason });
    },
    authenticate: (reason) => {
      authReasons.push(reason);
      return state.auth();
    },
    prompt: {
      show: (view) => {
        prompts.push(view);
        state.promptVisible = true;
      },
      hide: () => {
        state.promptVisible = false;
      },
    },
    banner: {
      show: (view) => {
        if (!state.bannerShows) return false;
        events.push("banner");
        banners.push(view);
        state.bannerVisible = true;
        return true;
      },
      hide: () => {
        state.bannerVisible = false;
      },
      ready: () => state.bannerVisible && state.bannerReady && (state.readyHook?.() ?? true),
      whenReady: () => {
        const held = state.heldBannerReady;
        state.heldBannerReady = null;
        return held ?? Promise.resolve(state.bannerReady);
      },
    },
    capture: {
      lockState: () => state.lockState,
      displays: () => state.displays,
      grab: (displayId, look) => {
        state.grabbed.push(displayId);
        state.looks.push(look);
        const held = state.heldGrab;
        state.heldGrab = null;
        return held ?? Promise.resolve(state.grabs.shift() ?? { kind: "none" });
      },
      keepAwake: (on) => {
        state.awake = on;
      },
    },
    changed: () => {
      published.push(sessions.status().busy);
    },
    ...(options?.viewerBusy === undefined ? {} : { viewerBusy: options.viewerBusy }),
    ...(options?.control === undefined
      ? {}
      : {
          control: {
            list: "device_control",
            lockScreen: options.lockScreen === true,
            status: () => {
              control.statusChecks += 1;
              return Promise.resolve(control.available ? null : control.blockedBy);
            },
            start: async (events) => {
              control.starts += 1;
              control.onBlocked = events.onBlocked;
              control.onGate = events.onGate ?? null;
              control.onExit = events.onExit;
              control.onApps = events.onApps ?? null;
              control.onActionDone = events.onActionDone ?? null;
              control.onInputSource = events.onInputSource ?? null;
              control.onInputDone = events.onInputDone ?? null;
              if (options.helper !== undefined) return options.helper(events);
              if (control.heldStart !== null) await control.heldStart;
              if (control.startResult !== "ok")
                return {
                  kind: control.startResult,
                  ...(control.startExited === null ? {} : { exited: control.startExited }),
                } as ScreenControlStart;
              if (control.helperGate3) {
                const locked = state.lockState === "locked";
                events.onGate?.(
                  locked
                    ? SCREEN_CONTROL_LOCK.gate
                    : state.lockState === "unknown"
                      ? "locked"
                      : null,
                );
                events.onBlocked(state.lockState === "unlocked" ? null : "locked");
              }
              return {
                kind: "ok",
                link: {
                  post: (posted, id) => {
                    control.posted.push([...posted]);
                    if (id !== undefined) control.typedIds.push(id);
                  },
                  keep: () => {
                    control.keeps += 1;
                  },
                  release: (held) => {
                    control.releases.push(held);
                    return Promise.resolve(true);
                  },
                  action: (action) => {
                    control.actions.push(action);
                  },
                  actions: control.helperActions,
                  rescues: control.helperRescues,
                  text: control.helperText,
                  stopTyping: () => {
                    control.typingStops += 1;
                  },
                  // 1958: a helper from before gate 3 by default: no lock screen, no Unlock.
                  lockScreen: control.helperGate3,
                  configure: (config) => {
                    control.configs.push(config);
                  },
                  unlock: (unlockRecord) => {
                    control.unlocks.push(unlockRecord);
                    unlockRecord.fill(0);
                    if (control.heldUnlock) return control.heldUnlock;
                    if (control.result.ok) state.lockState = "unlocked";
                    return Promise.resolve(control.result);
                  },
                  relock: () => {
                    control.relocks++;
                    return Promise.resolve(true);
                  },
                  leaveUnlocked: () => {
                    control.leaves++;
                    return Promise.resolve(true);
                  },
                  lockState: () => {
                    control.probes++;
                    const held = control.heldProbe;
                    control.heldProbe = null;
                    return (
                      held ??
                      Promise.resolve(
                        control.helperGate3
                          ? {
                              screenLocked:
                                state.lockState === "unknown" ? null : state.lockState === "locked",
                              lockScreen: state.lockState === "locked",
                            }
                          : null,
                      )
                    );
                  },
                  keepAlive: () => {
                    control.keeps++;
                  },
                  stop: () => {
                    control.stops += 1;
                    const held = control.heldExit;
                    control.heldExit = null;
                    return held ?? Promise.resolve();
                  },
                },
              };
            },
            bounds: (displayId) =>
              displayId === "1"
                ? { x: 0, y: 0, width: 1512, height: 982 }
                : displayId === "2"
                  ? { x: 1512, y: 0, width: 2560, height: 1440 }
                  : null,
            releaseOrphaned: (held) => {
              control.orphaned.push(held);
              return control.heldOrphanRelease ?? Promise.resolve(true);
            },
            relockOrphaned: () => {
              control.orphans++;
              return Promise.resolve(state.lockState === "locked");
            },
            controlled: (on) => {
              control.controlled = on;
            },
          },
        }),
  });
  /** Moves the clock, running each timer that comes due, in order. */
  const advance = async (ms: number) => {
    const target = now + ms;
    for (;;) {
      const due = timers
        .filter((timer) => timer.live && timer.at <= target)
        .sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      due.live = false;
      now = Math.max(now, due.at);
      due.run();
      await sessions.idle();
    }
    now = target;
  };
  return {
    sessions,
    published,
    store,
    file,
    state,
    control,
    sent,
    closes,
    prompts,
    banners,
    events,
    authReasons,
    advance,
    now: () => now,
  };
}

/** Waits for the real cryptography under way to finish; nothing here waits on a clock. */
export const settle = (r: { readonly sessions: ScreenShareSessions }) => r.sessions.idle();

export type Rig = ReturnType<typeof rig>;
export type Device = Awaited<ReturnType<typeof makeDevice>>;

/** A viewer that runs the real handshake against the rig and reads what comes back. */
export async function connect(
  r: Rig,
  device: Device,
  options?: {
    readonly knowsMachine?: boolean;
    readonly sid?: string;
    /** Whether the machine has this device on record as having typed its code. Default: as `knowsMachine`. */
    readonly onRecord?: boolean;
  },
) {
  const sid = options?.sid ?? SID;
  const knowsMachine = options?.knowsMachine ?? true;
  if (options?.onRecord ?? knowsMachine) r.store.rememberDevice(device.device.thumbprint);
  const from = r.sent.length;
  r.sessions.opened(sid, ENV, device.device);
  const start = startScreenShareViewer({ mode: "view", deviceJwk: device.jwk, knowsMachine });
  const wire = (type: number, body: Uint8Array) => new Uint8Array([type, ...body]);
  r.sessions.received(
    sid,
    wire(SCREEN_SHARE_WIRE.hello, encoder.encode(JSON.stringify(start.hello))),
  );
  await settle(r);
  const challenge = r.sent[from];
  if (challenge === undefined) return null;
  const answer = await answerScreenShareChallenge({
    start,
    challenge: JSON.parse(decoder.decode(challenge.subarray(1))),
    environmentId: ENV,
    sessionId: sid,
    pinnedMachineKey: knowsMachine ? r.store.machineKey.publicKey : undefined,
    nowEpochSeconds: Math.floor(r.now() / 1000),
    sign: device.sign,
  });
  r.sessions.received(
    sid,
    wire(SCREEN_SHARE_WIRE.proof, encoder.encode(JSON.stringify(answer.proof))),
  );
  await settle(r);
  const opener = makeScreenShareOpener(answer.keys.toViewer, sid);
  const sealer = makeScreenShareSealer(answer.keys.toTarget, sid);
  let read = from + 1;
  const states: Array<ScreenShareSessionState> = [];
  const controls: Array<ScreenShareControlState> = [];
  const frames: Array<ReturnType<typeof decodeScreenShareFrame>> = [];
  /** 1519 `actions`: apps and action results, as sent. */
  const replies: Array<{ readonly type: number; readonly body: unknown }> = [];
  /** 1519 `text`: how each "Type text…" record went, as the machine said. */
  const typed: Array<ScreenShareTyped> = [];
  /** Opens everything the machine sent since the last call. */
  const drain = async () => {
    await settle(r);
    for (; read < r.sent.length; read += 1) {
      const record = await opener.open(r.sent[read]!.subarray(1));
      if (record.type === SCREEN_SHARE_RECORD.state)
        states.push(JSON.parse(decoder.decode(record.data)) as ScreenShareSessionState);
      else if (record.type === SCREEN_SHARE_RECORD.frame)
        frames.push(decodeScreenShareFrame(record.data));
      else if (record.type === SCREEN_SHARE_RECORD.control)
        controls.push(JSON.parse(decoder.decode(record.data)) as ScreenShareControlState);
      else if (
        record.type === SCREEN_SHARE_RECORD.apps ||
        record.type === SCREEN_SHARE_RECORD.actionResult
      )
        replies.push({ type: record.type, body: JSON.parse(decoder.decode(record.data)) });
      else if (record.type === SCREEN_SHARE_RECORD.typed)
        typed.push(JSON.parse(decoder.decode(record.data)) as ScreenShareTyped);
      else throw new Error(`record ${record.type} a viewer does not read`);
    }
  };
  const tellBytes = async (type: number, bytes: Uint8Array<ArrayBuffer>) => {
    const record = await sealer.seal(type, bytes);
    r.sessions.received(sid, wire(SCREEN_SHARE_WIRE.sealed, record));
    await drain();
  };
  const tell = (type: number, body: unknown) =>
    tellBytes(type, encoder.encode(JSON.stringify(body)));
  await drain();
  return {
    code: answer.code,
    states,
    frames,
    controls,
    replies,
    typed,
    drain,
    tell,
    tellBytes,
    sealer,
    sid,
  };
}

/** A viewer that already knows the machine, allowed once by a person who authenticated. */
export async function live(r: Rig, device: Device) {
  const viewer = (await connect(r, device))!;
  await r.sessions.answerPrompt(SID, "once");
  await viewer.drain();
  return viewer;
}
