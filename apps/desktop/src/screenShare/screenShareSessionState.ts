// @effect-diagnostics globalDate:off -- Dates only format the supplied clock.
import {
  SCREEN_SHARE_CODE_TRIES,
  type ScreenShareAuditEntry,
  type ScreenShareAuditOutcome,
  type ScreenShareControlBlock,
  type ScreenShareDisplay,
  type ScreenShareEndReason,
  type ScreenShareInputSource,
  type ScreenShareTypingBlock,
  type ScreenShareViewerDevice,
} from "@specweave-studio/contracts";
import type {
  ScreenShareOpener,
  ScreenShareSealer,
  ScreenShareTargetStart,
} from "@specweave-studio/shared/screenShareChannel";
import {
  HeldInput,
  type ScreenControlGate,
  type ScreenControlLink,
} from "./screenControl.logic.ts";
import { HostTyping } from "./screenShareTyping.logic.ts";
import type { Viewport } from "./screenSharePicture.logic.ts";
import type { ScreenShareSessionDeps } from "./screenShareSession.deps.ts";
import { namedViewerOf as who } from "./screenShareViewerName.logic.ts";

type ControlMode = "off" | "asking" | "authenticating" | "starting" | "on";

interface Control {
  mode: ControlMode;
  /** The viewer asked at least once, so it reads control records. */
  requested: boolean;
  /** Times this session put the control prompt up. */
  asks: number;
  /** System dialogs for this control prompt that ended without a person. */
  authTries: number;
  outcome?: ScreenShareAuditOutcome;
  grantOnStart: boolean;
  startedAt?: number;
  endedAt?: number;
  link?: ScreenControlLink;
  held: HeldInput;
  inputTimes: Array<number>;
  blocked: ScreenShareTypingBlock | null;
  /** 1519: the number of the last input record read, when the viewer numbers them. */
  lastInput?: number;
  /** 1519 `actions`: the viewer sent an action, so it reads apps and action results. */
  actionsHeard?: boolean;
  /** 1519 `text`: the input source the helper last told; in every controlling state. */
  inputSource?: ScreenShareInputSource;
  /** 1519 `text`: the "Type text…" runs. */
  typing: HostTyping;
  cancelAsk?: () => void;
  cancelHeld?: () => void;
  /**
   * 1519 security review round 2: each start of control is one attempt. Its waits, its helper and
   * the helper's callbacks count only while it is still the latest; a cancelled one stops there.
   */
  attempt: number;
}

type Phase = "hello" | "proof" | "prompt" | "authenticating" | "code" | "live";

export interface Session {
  readonly sid: string;
  readonly environmentId: string;
  readonly device: ScreenShareViewerDevice;
  readonly openedAt: number;
  phase: Phase;
  start?: ScreenShareTargetStart;
  code?: string;
  firstUse: boolean;
  sealer?: ScreenShareSealer;
  opener?: ScreenShareOpener;
  outcome: ScreenShareAuditOutcome;
  grantOnLive: boolean;
  codeTriesLeft: number;
  /** System dialogs for this prompt that ended without a person. */
  authTries: number;
  startedAt?: number;
  displays: ReadonlyArray<ScreenShareDisplay>;
  displayId: string;
  seq: number;
  unconfirmed: number | null;
  grabbing: boolean;
  lastDigest: string | null;
  showingLocked: boolean;
  /** A real lock can hide all app windows. No desktop input or picture until a new banner is ready. */
  deferredBanner?: boolean;
  cancelBanner?: () => void;
  lockOptIn?: boolean;
  lockOffered?: boolean;
  lockAvailable?: boolean;
  lockPicture?: boolean;
  lockConfirmed?: boolean;
  lockEpoch?: number;
  lockGate?: ScreenControlGate;
  lockAllowed?: boolean;
  unlocking?: boolean;
  stillLocked?: boolean;
  relockFailed?: boolean;
  cancelPause?: () => void;
  /** When the displays were last compared with what the viewer was told (1519 T-11). */
  displaysCheckedAt?: number;
  frames: number;
  lastHeard: number;
  /** 1519: the viewer's window and picture choice, once it said them. */
  viewport: Viewport | null;
  viewportTimes: Array<number>;
  /** The newest viewport that came over the rate limit: applied once the limit allows. */
  pendingViewport: Viewport | null;
  /** Looks left at the fast pace after the last change. */
  fastLooks: number;
  /** When the capture of the frame now unconfirmed started. */
  unconfirmedAt: number | null;
  /** From the start of the last confirmed frame's capture to its "frame received". */
  lastConfirmMs?: number;
  /**
   * 1519: this machine announced `control` in this session. It stays on once
   * announced, so a viewer that saw it is never cut off for asking: a request
   * while blocked is answered with why.
   */
  controlAvailable: boolean;
  /** Why control cannot work now, as last checked; undefined before the first answer. */
  controlBlocked?: ScreenShareControlBlock | null;
  cancelControlCheck?: () => void;
  control: Control;
  /** A sealed record was held back after the end, so nothing sealed after it would open. */
  gap?: true;
  /** Cancels for the timers this session holds: the stage's deadline, the time limit, the next frame. */
  cancelStage?: () => void;
  cancelLimit?: () => void;
  cancelTick?: () => void;
  /** When the next look is due, on `now()`'s clock. */
  nextTickAt?: number;
  /** When the last look began, on `now()`'s clock. */
  lastLookAt?: number;
  /** Viewer records are handled one after another, in the order they came. */
  inbox: Promise<void>;
  /** Viewer records waiting their turn, and their bytes; bounded (`INBOX_RECORDS`, `INBOX_BYTES`). */
  inboxQueue: Array<Uint8Array>;
  inboxBytes: number;
  inboxRunning: boolean;
  /** Gives back the viewer admission; called once, after teardown. */
  releaseViewer: () => void;
}

export function newSession(
  sid: string,
  environmentId: string,
  device: ScreenShareViewerDevice,
  now: number,
  releaseViewer: () => void,
): Session {
  return {
    sid,
    environmentId,
    device,
    openedAt: now,
    phase: "hello",
    firstUse: true,
    outcome: "refused",
    grantOnLive: false,
    codeTriesLeft: SCREEN_SHARE_CODE_TRIES,
    authTries: 0,
    displays: [],
    displayId: "",
    seq: 0,
    unconfirmed: null,
    grabbing: false,
    lastDigest: null,
    showingLocked: false,
    frames: 0,
    lastHeard: now,
    viewport: null,
    viewportTimes: [],
    pendingViewport: null,
    fastLooks: 0,
    unconfirmedAt: null,
    controlAvailable: false,
    control: {
      mode: "off",
      requested: false,
      asks: 0,
      authTries: 0,
      grantOnStart: false,
      held: new HeldInput(),
      inputTimes: [],
      blocked: null,
      typing: new HostTyping(),
      attempt: 0,
    },
    inbox: Promise.resolve(),
    inboxQueue: [],
    inboxBytes: 0,
    inboxRunning: false,
    releaseViewer,
  };
}

export function controlAudit(session: Session): {
  readonly control?: ScreenShareAuditEntry["control"];
} {
  const { control } = session;
  if (control.outcome === undefined) return {};
  const iso = (at: number) => new Date(at).toISOString();
  return {
    control: {
      outcome: control.outcome,
      ...(control.startedAt === undefined ? {} : { startedAt: iso(control.startedAt) }),
      ...(control.endedAt === undefined ? {} : { endedAt: iso(control.endedAt) }),
    },
  };
}

export function audit(
  deps: ScreenShareSessionDeps,
  input: {
    readonly id: string;
    readonly device: ScreenShareViewerDevice;
    readonly outcome: ScreenShareAuditOutcome;
    readonly reason?: ScreenShareEndReason;
    readonly startedAt?: number;
    readonly endedAt?: number;
    readonly frames?: number;
    readonly control?: ScreenShareAuditEntry["control"];
  },
): boolean {
  const iso = (at: number) => new Date(at).toISOString();
  const previous = deps.store.audit.find((entry) => entry.id === input.id);
  const entry: ScreenShareAuditEntry = {
    id: input.id,
    at: previous?.at ?? iso(deps.now()),
    ...who(input.device),
    mode: "view",
    outcome: input.outcome,
    ...(input.startedAt === undefined ? {} : { startedAt: iso(input.startedAt) }),
    ...(input.endedAt === undefined ? {} : { endedAt: iso(input.endedAt) }),
    ...(input.reason === undefined ? {} : { reason: input.reason }),
    ...(input.frames === undefined ? {} : { frames: input.frames }),
    ...(input.control === undefined ? {} : { control: input.control }),
  };
  return deps.store.recordAudit(entry);
}
