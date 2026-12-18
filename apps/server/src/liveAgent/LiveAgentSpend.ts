/**
 * The Ask Persi spend meter. Before each paid call the worst case (a conservative image ceiling,
 * every input byte with template overhead, and the whole output cap) is reserved against the
 * session cap in one step, so parallel calls can never each see the same balance, and a call whose
 * worst case does not fit is never sent.
 *
 * The invariant, enforced here and nowhere else (`reserve` and `commit`): for each meter,
 * committed plus reserved never passes the cap; each lane (the planner turn, the risk check) has at
 * most one call in flight; a call that ends without usage is charged its whole reservation; and
 * once a call priced at the prices the person entered finishes without reporting its usage, or
 * reports more than its reservation, the meter sends nothing more. So the only bill this meter
 * cannot see is the gap between entered and real prices on calls it already charged in full, and
 * no second unverifiable planner call follows an unreported one. A risk check at a reviewed fixed
 * price is charged what it reports (OpenAI Decisions reports its input tokens); one that reports
 * none (Jev, or a Decisions call that ended early) is charged its reservation in full, a ceiling at
 * that price, and does not stop the meter.
 *
 * A grant that replaces another in the same panel session (a mode change) takes over its meter, so
 * the cap and the lanes hold for the whole panel session, and a call still running on the old
 * grant commits to the same meter. Sessions live in memory; the month's total is kept in
 * `<stateDir>/live-agent-spend.json` (0600). The meter is a local estimate, not a limit the
 * provider enforces: the docs say so.
 */
import type { LiveAgentPrices } from "@specweave-studio/shared/liveAgent/protocol";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

export const LIVE_AGENT_SPEND_FILE = "live-agent-spend.json";

/** USD for these token counts at these prices. */
export function costOf(prices: LiveAgentPrices, inputTokens: number, outputTokens: number): number {
  return (inputTokens * prices.inputPerM + outputTokens * prices.outputPerM) / 1_000_000;
}

/**
 * How many 512 px tiles a high-detail image becomes after the provider's own scaling: fit inside
 * 2048 px, then the shortest side set to 768 px (up or down, whichever bills more), and never
 * fewer than the tiles of the image as sent.
 */
export function highDetailTiles(width: number, height: number): number {
  const fit = Math.min(1, 2048 / Math.max(width, height));
  const w = width * fit;
  const h = height * fit;
  const toShort = 768 / Math.min(w, h);
  const scaled = Math.ceil((w * toShort) / 512) * Math.ceil((h * toShort) / 512);
  return Math.max(scaled, Math.ceil(width / 512) * Math.ceil(height / 512));
}

/**
 * A conservative ceiling on the tokens one image of this size can cost on any vision model this
 * feature may reach, with a quarter extra: the largest of high-detail 512 px tiles at the highest
 * published per-tile rate (5667 tokens per tile plus 2833, which a mini model bills at its lower
 * per-token price, round 3), 32 px patches at the highest published multiplier (2.5), one token
 * per 14 px patch (the finest patch open models use) and four 560 px tiles at 1601 tokens each.
 * A custom server or hand-entered prices do not prove which model bills, so no per-model rule makes
 * this bound smaller there. A provider that publishes a higher rate can still pass it: the docs say
 * so. A reviewed OpenAI preset at its published prices uses `patchImageTokens` instead.
 */
export function imageTokens(width: number, height: number): number {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const tiles = highDetailTiles(w, h) * 5667 + 2833;
  const patches = Math.ceil(w / 32) * Math.ceil(h / 32) * 2.5;
  const fine = Math.ceil(w / 14) * Math.ceil(h / 14);
  const fourTiles = 4 * 1601;
  return Math.ceil(Math.max(tiles, patches, fine, fourTiles) * 1.25);
}

/**
 * The highest multiplier the image guide lists for a 32 px patch model that is not deprecated
 * (`gpt-4.1-mini`, 1.62). Terra and Astra have no row of their own; the newest rows (`gpt-6-astra`,
 * the `gpt-5.6` family) bill 1.2, and the usage measured on December 16, 2026 matched 1.2.
 * https://developers.openai.com/api/docs/guides/images-vision (checked December 16, 2026).
 */
export const PATCH_IMAGE_MULTIPLIER = 1.62;

/**
 * The image tokens a reviewed patch-rule preset (`imageRule: "patch32"`) can bill at high detail:
 * one token per 32 px patch of the image as sent, at `PATCH_IMAGE_MULTIPLIER`. The provider only
 * shrinks an image to fit a patch budget, so the patches of the frame as sent are the most it
 * counts. Only for an OpenAI preset at its published prices; every other setup uses `imageTokens`,
 * and a reported bill above the reservation still stops the meter.
 */
export function patchImageTokens(width: number, height: number): number {
  const patches = Math.ceil(Math.max(1, width) / 32) * Math.ceil(Math.max(1, height) / 32);
  return Math.ceil(patches * PATCH_IMAGE_MULTIPLIER);
}

/** Tokens a chat template may add around each message (role markers, separators). */
export const MESSAGE_OVERHEAD_TOKENS = 64;

/**
 * A byte-level tokenizer never makes more tokens than UTF-8 bytes; each part is one message, so
 * its template overhead is added too.
 */
export function textTokens(...parts: readonly string[]): number {
  let bytes = 0;
  for (const part of parts)
    bytes += new TextEncoder().encode(part).length + MESSAGE_OVERHEAD_TOKENS;
  return bytes;
}

/**
 * The width and height a baseline or progressive JPEG declares in its first frame header, or null
 * when the bytes are not a JPEG this reader can follow. Only the header is decoded.
 */
export function jpegSize(base64: string): { width: number; height: number } | null {
  let bytes: Uint8Array;
  try {
    // The first 64 KiB: a multiple of four base64 characters, so the slice stays valid.
    bytes = Uint8Array.from(atob(base64.slice(0, 87_384)), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
    if (length < 2) return null;
    // SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (at + 9 > bytes.length) return null;
      const height = (bytes[at + 5]! << 8) | bytes[at + 6]!;
      const width = (bytes[at + 7]! << 8) | bytes[at + 8]!;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (marker === 0xda || marker === 0xd9) return null;
    at += 2 + length;
  }
  return null;
}

/**
 * The planner turn, the risk check that runs beside it while its lines are carried out, or the
 * GPT-Live voice session (1953), whose time counts toward the same session cap.
 */
export type SpendLane = "turn" | "check" | "voice";
/**
 * `entered`: priced at the person's entered prices, so its usage must be reported to be trusted.
 * `reviewed`: priced at a reviewed fixed price that already bounds the bill (no usage expected).
 */
export type SpendBasis = "entered" | "reviewed";

export interface Reservation {
  readonly session: string;
  readonly worstUsd: number;
  readonly lane: SpendLane;
  readonly basis: SpendBasis;
}

/**
 * How a reserved call ended: its reported cost in USD; `unreported` when the provider finished the
 * call and reported no usage; null when it ended early (aborted, broken, timed out).
 */
export type SpendOutcome = number | "unreported" | null;

interface SessionSpend {
  capUsd: number;
  committedUsd: number;
  reservedUsd: number;
  /** The lanes with a call in flight on this meter. */
  readonly busy: Set<SpendLane>;
  /**
   * A call was billed above its reservation, or an entered-price call finished without usage: the
   * estimate cannot be trusted, so nothing more is sent on this meter.
   */
  stopped: boolean;
}

export class LiveAgentSpend extends Context.Service<
  LiveAgentSpend,
  {
    /** `carry`: an open session whose committed and reserved spend this one takes over. */
    readonly open: (session: string, capUsd: number, carry?: string) => Effect.Effect<void>;
    readonly close: (session: string) => Effect.Effect<void>;
    /**
     * Null when the worst case would pass the session cap, the lane already has a call in flight,
     * or the meter stopped. Defaults: the turn lane at entered prices.
     */
    readonly reserve: (
      session: string,
      worstUsd: number,
      lane?: SpendLane,
      basis?: SpendBasis,
    ) => Effect.Effect<Reservation | null>;
    /**
     * Grows an open reservation by `moreUsd` in one step, for a call billed by the second (GPT-Live
     * voice) that reserves ahead in slices. Null when the session closed, the meter stopped, or the
     * larger worst case would pass the cap; the old reservation then stays as it was. The old one is
     * spent: commit the one this answers.
     */
    readonly extend: (
      reservation: Reservation,
      moreUsd: number,
    ) => Effect.Effect<Reservation | null>;
    /** Frees the lane and charges the outcome; a second commit of one reservation does nothing. */
    readonly commit: (reservation: Reservation, outcome: SpendOutcome) => Effect.Effect<void>;
    /** Committed plus still reserved for this session; 0 when it is not open. */
    readonly spent: (session: string) => Effect.Effect<number>;
    readonly month: Effect.Effect<{ readonly month: string; readonly usd: number }>;
  }
>()("specweave-studio/liveAgent/LiveAgentSpend") {}

const monthOf = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms)).slice(0, 7);

function parseMonth(text: string, month: string): { month: string; usd: number } {
  try {
    const value = JSON.parse(text) as { month?: unknown; usd?: unknown };
    if (
      value.month === month &&
      typeof value.usd === "number" &&
      Number.isFinite(value.usd) &&
      value.usd >= 0
    )
      return { month, usd: value.usd };
  } catch {
    // A damaged file starts the month again; the session caps still hold.
  }
  return { month, usd: 0 };
}

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const file = path.join(stateDir, LIVE_AGENT_SPEND_FILE);
  const sessions = new Map<string, SessionSpend>();
  /** The meter each open reservation was taken on, also after its session closed. */
  const meters = new WeakMap<Reservation, SessionSpend>();
  const lock = yield* Semaphore.make(1);
  let monthly: { month: string; usd: number } | null = null;

  const loadMonth = Effect.gen(function* () {
    const now = monthOf(yield* Clock.currentTimeMillis);
    if (monthly === null) {
      const text = yield* fs.readFileString(file).pipe(Effect.option);
      monthly = Option.isSome(text) ? parseMonth(text.value, now) : { month: now, usd: 0 };
    }
    if (monthly.month !== now) monthly = { month: now, usd: 0 };
    return monthly;
  });

  const addToMonth = (usd: number) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const current = yield* loadMonth;
          current.usd += usd;
          yield* fs.makeDirectory(stateDir, { recursive: true, mode: 0o700 });
          const temp = `${file}.${yield* crypto.randomUUIDv4}.tmp`;
          yield* Effect.scoped(
            Effect.gen(function* () {
              const handle = yield* fs.open(temp, { flag: "wx", mode: 0o600 });
              yield* handle.writeAll(encode(current));
            }),
          );
          yield* fs.chmod(temp, 0o600);
          yield* fs
            .rename(temp, file)
            .pipe(Effect.tapError(() => fs.remove(temp).pipe(Effect.ignore)));
        }),
      )
      .pipe(Effect.ignore);

  return LiveAgentSpend.of({
    open: (session, capUsd, carry) =>
      Effect.sync(() => {
        const previous = carry === undefined ? undefined : sessions.get(carry);
        if (previous === undefined) {
          sessions.set(session, {
            capUsd,
            committedUsd: 0,
            reservedUsd: 0,
            busy: new Set(),
            stopped: false,
          });
          return;
        }
        previous.capUsd = capUsd;
        sessions.set(session, previous);
      }),
    close: (session) =>
      Effect.sync(() => {
        sessions.delete(session);
      }),
    // Synchronous check and add: no other fiber can run between them.
    reserve: (session, worstUsd, lane = "turn", basis = "entered") =>
      Effect.sync(() => {
        const spend = sessions.get(session);
        if (spend === undefined || spend.stopped || !Number.isFinite(worstUsd) || worstUsd < 0)
          return null;
        if (spend.busy.has(lane)) return null;
        if (spend.committedUsd + spend.reservedUsd + worstUsd > spend.capUsd) return null;
        spend.reservedUsd += worstUsd;
        spend.busy.add(lane);
        const reservation: Reservation = { session, worstUsd, lane, basis };
        meters.set(reservation, spend);
        return reservation;
      }),
    extend: (reservation, moreUsd) =>
      Effect.sync(() => {
        const spend = meters.get(reservation);
        if (
          spend === undefined ||
          sessions.get(reservation.session) !== spend ||
          spend.stopped ||
          !Number.isFinite(moreUsd) ||
          moreUsd < 0
        )
          return null;
        if (spend.committedUsd + spend.reservedUsd + moreUsd > spend.capUsd) return null;
        spend.reservedUsd += moreUsd;
        const grown: Reservation = { ...reservation, worstUsd: reservation.worstUsd + moreUsd };
        meters.delete(reservation);
        meters.set(grown, spend);
        return grown;
      }),
    commit: (reservation, outcome) =>
      Effect.gen(function* () {
        // Only an open reservation commits, once: its meter is forgotten as it is charged.
        const spend = meters.get(reservation);
        if (spend === undefined) return;
        meters.delete(reservation);
        const reported = typeof outcome === "number" && Number.isFinite(outcome) && outcome >= 0;
        // Unknown usage is charged the whole worst case, never assumed smaller.
        const charged = reported ? outcome : reservation.worstUsd;
        spend.reservedUsd = Math.max(0, spend.reservedUsd - reservation.worstUsd);
        spend.committedUsd += charged;
        spend.busy.delete(reservation.lane);
        // The real bill is always recorded; one above the worst case means the estimate for this
        // model is wrong. A paid call at entered prices that finished without usage can never be
        // checked. Either way the session sends no more paid calls.
        if (charged > reservation.worstUsd * (1 + 1e-9)) spend.stopped = true;
        const unverifiable =
          outcome === "unreported"
            ? reservation.basis === "entered"
            : outcome !== null && !reported;
        if (unverifiable && reservation.worstUsd > 0) spend.stopped = true;
        if (charged > 0) yield* addToMonth(charged);
      }),
    spent: (session) =>
      Effect.sync(() => {
        const spend = sessions.get(session);
        return spend === undefined ? 0 : spend.committedUsd + spend.reservedUsd;
      }),
    month: lock.withPermits(1)(Effect.map(loadMonth, (m) => ({ ...m }))),
  });
});

export const layer = Layer.effect(LiveAgentSpend, make);
