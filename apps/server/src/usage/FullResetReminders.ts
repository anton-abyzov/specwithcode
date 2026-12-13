/**
 * FullResetReminders — reminds the owner's phones before a banked full reset
 * expires unused: two days before and one day before, each once.
 *
 * Runs on the server so it needs no open window: it follows this machine's
 * provider snapshots and checks once a minute. What was sent is kept in
 * `<stateDir>/full-reset-reminders.json`, so a restart never repeats a
 * reminder. The relay sends each reminder once per phone, so machines that
 * share an account buzz the phone once. The desktop notification comes from
 * the app (`apps/web/.../alerts/resetExpiry.ts`) with the same wording.
 * Nothing here redeems a reset.
 *
 * @module usage/FullResetReminders
 */
import type { ServerProvider } from "@specweave-studio/contracts";
import type { RelayNotice } from "@specweave-studio/contracts/relay";
import {
  dueFullResetReminders,
  fullResetReminderKey,
  fullResetReminderText,
  fullResetWeekly,
} from "@specweave-studio/shared/fullResetReminders";
import { limitAccountKey } from "@specweave-studio/shared/usageLimits";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { writeFileStringAtomically } from "../atomicWrite.ts";
import * as ServerConfig from "../config.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as RelayNoticePublisher from "../relay/RelayNoticePublisher.ts";
import * as ServerSettings from "../serverSettings.ts";

export const FULL_RESET_REMINDERS_FILE = "full-reset-reminders.json";
const DAY = 24 * 60 * 60_000;
/** A reading older than this may miss a reset used elsewhere, so it waits for a fresh one. */
export const FULL_RESET_READING_MAX_AGE_MS = 6 * 60 * 60_000;
/** A failed send is tried again after this long. */
const RETRY_AFTER_MS = 15 * 60_000;
/** Sent records outlive their credit: a reset expires 30 days after it is granted. */
const KEEP_MS = 40 * DAY;

export interface PlannedFullResetReminder {
  readonly key: string;
  readonly title: string;
  readonly body: string;
}

const safeLabel = (provider: ServerProvider) => {
  const name = provider.displayName?.trim();
  if (name && !name.includes("@")) return name;
  return provider.driver.charAt(0).toUpperCase() + provider.driver.slice(1);
};

/**
 * The reminders due now that were not sent yet, one per account, credit and
 * stage, never naming the account's email.
 */
export function planFullResetReminders(
  providers: ReadonlyArray<ServerProvider>,
  now: number,
  timeZone?: string,
): PlannedFullResetReminder[] {
  const planned = new Map<string, PlannedFullResetReminder>();
  for (const provider of providers) {
    const limits = provider.usageLimits;
    if (!limits?.resetCredits || limits.unavailable) continue;
    const checkedAt = Date.parse(limits.checkedAt);
    if (!(now - checkedAt <= FULL_RESET_READING_MAX_AGE_MS)) continue;
    const accountKey = limitAccountKey(provider.driver, provider.auth.email, limits);
    if (accountKey === null) continue;
    const weekly = fullResetWeekly(limits.windows, now);
    for (const reminder of dueFullResetReminders(limits.resetCredits, now)) {
      const key = fullResetReminderKey(accountKey, reminder);
      if (planned.has(key)) continue;
      const text = fullResetReminderText(reminder, weekly, {
        label: safeLabel(provider),
        ...(timeZone ? { timeZone } : {}),
      });
      planned.set(key, { key, ...text });
    }
  }
  return [...planned.values()];
}

export function decodeSentFile(text: string): Map<string, number> {
  try {
    const parsed: unknown = JSON.parse(text);
    const sent = (parsed as { sent?: unknown })?.sent;
    if (sent === null || typeof sent !== "object" || Array.isArray(sent)) return new Map();
    return new Map(
      Object.entries(sent).filter(
        (entry): entry is [string, number] =>
          typeof entry[1] === "number" && Number.isFinite(entry[1]),
      ),
    );
  } catch {
    return new Map();
  }
}

export function encodeSentFile(sent: ReadonlyMap<string, number>, now: number): string {
  const kept = [...sent].filter(([, at]) => now - at < KEEP_MS);
  return `${JSON.stringify({ version: 1, sent: Object.fromEntries(kept) }, null, 2)}\n`;
}

export class FullResetReminders extends Context.Service<
  FullResetReminders,
  { readonly runOnce: Effect.Effect<void> }
>()("specweave-studio/usage/FullResetReminders") {}

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const crypto = yield* Crypto.Crypto;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const publisher = yield* RelayNoticePublisher.RelayNoticePublisher;
  const filePath = path.join(config.stateDir, FULL_RESET_REMINDERS_FILE);

  const sent = decodeSentFile(
    yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => "")),
  );
  const failedAt = new Map<string, number>();

  const save = (now: number) =>
    writeFileStringAtomically({ filePath, contents: encodeSentFile(sent, now) }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.catchCause((cause) =>
        Effect.logWarning("could not save full-reset reminders", { cause }),
      ),
    );

  const noticeId = (key: string) =>
    crypto.digest("SHA-256", new TextEncoder().encode(key)).pipe(
      Effect.map((digest) =>
        [...digest]
          .slice(0, 20)
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join(""),
      ),
    );

  const run = (current: ReadonlyArray<ServerProvider>) =>
    Effect.gen(function* () {
      const enabled = yield* settings.getSettings.pipe(
        Effect.map((value) => value.quotaAlertsEnabled),
        Effect.orElseSucceed(() => true),
      );
      if (!enabled) return;
      const now = yield* Clock.currentTimeMillis;
      let changed = false;
      for (const reminder of planFullResetReminders(current, now)) {
        // The record and the relay see only a hash: the account key holds an email.
        const id = `full-reset-${yield* noticeId(reminder.key)}`;
        if (sent.has(id) || now - (failedAt.get(id) ?? -Infinity) < RETRY_AFTER_MS) continue;
        const notice: RelayNotice = {
          noticeId: id,
          kind: "full_reset_expiry",
          title: reminder.title,
          body: reminder.body.slice(0, 240),
        };
        const outcome = yield* publisher.publish(notice);
        // Off (no Connect link, or phone alerts off) costs no request, so the stage stays
        // open and a phone paired or Connect restored later in the window still gets it.
        if (outcome === "off") continue;
        if (outcome === "failed") {
          failedAt.set(id, now);
          continue;
        }
        failedAt.delete(id);
        sent.set(id, now);
        changed = true;
      }
      if (changed) yield* save(now);
    });

  // One pass at a time: a snapshot change and the minute tick never send twice.
  const lock = yield* Semaphore.make(1);
  const runSafely = (current: ReadonlyArray<ServerProvider>) =>
    lock.withPermits(1)(
      run(current).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("full-reset reminder pass failed", { cause }),
        ),
      ),
    );
  const runOnce = providers.getProviders.pipe(Effect.flatMap(runSafely));

  yield* providers.streamChanges.pipe(
    Stream.runForEach(runSafely),
    Effect.ignoreCause({ log: true }),
    Effect.forkScoped,
  );
  yield* Effect.forever(runOnce.pipe(Effect.andThen(Effect.sleep("60 seconds")))).pipe(
    Effect.ignoreCause({ log: true }),
    Effect.forkScoped,
  );

  return FullResetReminders.of({ runOnce });
});

export const layer = Layer.effect(FullResetReminders, make).pipe(
  Layer.provideMerge(RelayNoticePublisher.layer),
);
