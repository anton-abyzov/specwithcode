/**
 * The Persi Hands spend meter. Before each paid call the worst case (a conservative image ceiling,
 * every input byte with template overhead, and the whole output cap) is reserved against the
 * session cap in one step, so parallel calls can never each see the same balance, and a call whose
 * worst case does not fit is never sent. A finished call commits its reported usage; a call that
 * ends without usage (aborted, broken) keeps its whole reservation. The cap holds as long as the
 * entered prices are the provider's: a call billed above its reservation is recorded in full and
 * ends paid calls for the session, since its prices cannot be trusted. A grant that replaces another in the same
 * panel session (a mode change) takes over its meter, so the cap holds for the whole panel
 * session, and a call still running on the old grant commits to the same meter. Sessions live in
 * memory; the month's total is kept in `<stateDir>/live-agent-spend.json` (0600).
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
 * The model is not trusted to be the one that was priced, so no per-model rule makes the bound
 * smaller. A provider that publishes a higher rate than these can still pass it: the docs say so.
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

export interface Reservation {
  readonly session: string;
  readonly worstUsd: number;
}

interface SessionSpend {
  capUsd: number;
  committedUsd: number;
  reservedUsd: number;
  /** A call was billed above its reservation: the estimate is wrong, so nothing more is sent. */
  overrun: boolean;
}

export class LiveAgentSpend extends Context.Service<
  LiveAgentSpend,
  {
    /** `carry`: an open session whose committed and reserved spend this one takes over. */
    readonly open: (session: string, capUsd: number, carry?: string) => Effect.Effect<void>;
    readonly close: (session: string) => Effect.Effect<void>;
    /** Null when the worst case would pass the session cap, or a call was billed above its own. */
    readonly reserve: (session: string, worstUsd: number) => Effect.Effect<Reservation | null>;
    /** `actualUsd` null: the call ended without usage, so the reservation stays spent. */
    readonly commit: (reservation: Reservation, actualUsd: number | null) => Effect.Effect<void>;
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
  /** The meter each reservation was taken on, also after its session closed. */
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
          sessions.set(session, { capUsd, committedUsd: 0, reservedUsd: 0, overrun: false });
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
    reserve: (session, worstUsd) =>
      Effect.sync(() => {
        const spend = sessions.get(session);
        if (spend === undefined || spend.overrun || !Number.isFinite(worstUsd) || worstUsd < 0)
          return null;
        if (spend.committedUsd + spend.reservedUsd + worstUsd > spend.capUsd) return null;
        spend.reservedUsd += worstUsd;
        const reservation: Reservation = { session, worstUsd };
        meters.set(reservation, spend);
        return reservation;
      }),
    commit: (reservation, actualUsd) =>
      Effect.gen(function* () {
        const charged =
          actualUsd === null || !Number.isFinite(actualUsd) || actualUsd < 0
            ? reservation.worstUsd
            : actualUsd;
        const spend = meters.get(reservation) ?? sessions.get(reservation.session);
        if (spend !== undefined) {
          spend.reservedUsd = Math.max(0, spend.reservedUsd - reservation.worstUsd);
          spend.committedUsd += charged;
          // The real bill is always recorded; one above the worst case means the estimate for
          // this model is wrong, so the session sends no more paid calls.
          if (charged > reservation.worstUsd * (1 + 1e-9)) spend.overrun = true;
        }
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
