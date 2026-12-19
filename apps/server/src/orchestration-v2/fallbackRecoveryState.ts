import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { writeFileStringAtomically } from "../atomicWrite.ts";
import { ServerConfig } from "../config.ts";
import { stringifyJson } from "../json.ts";
import { API_CREDIT_RETURN_COOLDOWN_MS } from "./limitFallbackReturn.ts";
import type { LimitSourceHolds } from "./limitSourceHolds.ts";
import { UNOPENABLE_HOLD_MS } from "./unopenableFallback.ts";

const times = Schema.Array(Schema.Tuple([Schema.String, Schema.Number]));
const retry = Schema.Struct({
  next: Schema.Number,
  failures: Schema.Number,
  lastFailureAt: Schema.Number,
});
const decode = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      held: Schema.Array(
        Schema.Tuple([
          Schema.String,
          Schema.Struct({ until: Schema.Number, stoppedAt: Schema.Number }),
        ]),
      ),
      recoveredAt: times,
      unreported: times,
      since: times,
      unopenable: times,
      retries: Schema.Array(Schema.Tuple([Schema.String, retry])),
    }),
  ),
);

export function restoreRecovery(raw: string, now: number) {
  const data = Option.getOrUndefined(decode(raw));
  const unreported = new Map(data?.unreported.filter(([, until]) => until > now));
  return {
    held: new Map(data?.held.filter(([, hold]) => hold.until > now)),
    recoveredAt: new Map(data?.recoveredAt.slice(-256)),
    unreported,
    since: new Map(data?.since.filter(([id]) => unreported.has(id))),
    unopenable: new Map(data?.unopenable.filter(([, at]) => now - at < UNOPENABLE_HOLD_MS)),
    retries: new Map(
      data?.retries.filter(([, r]) => now - r.lastFailureAt < API_CREDIT_RETURN_COOLDOWN_MS),
    ),
  };
}

interface RecoverySnapshot extends LimitSourceHolds {
  readonly unreported: ReadonlyMap<string, number>;
  readonly since: ReadonlyMap<string, number>;
  readonly unopenable: ReadonlyMap<string, number>;
  readonly retries: ReadonlyMap<string, typeof retry.Type>;
}

// Only refusal evidence and retry counters live here. A completed return or
// a person's later pick is part of the thread's own durable selection event.
export const makeRecoveryStore = Effect.gen(function* () {
  const fs = yield* Effect.serviceOption(FileSystem.FileSystem);
  const path = yield* Effect.serviceOption(Path.Path);
  const config = yield* Effect.serviceOption(ServerConfig);
  const now = DateTime.toEpochMillis(yield* DateTime.now);
  if (Option.isNone(fs) || Option.isNone(path) || Option.isNone(config))
    return {
      initial: restoreRecovery("", now),
      save: (_read: Effect.Effect<RecoverySnapshot>) => Effect.void,
    };
  const filePath = path.value.join(config.value.stateDir, "model-limit-recovery.json");
  const lock = yield* Semaphore.make(1);
  let previous = yield* fs.value.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));
  if (previous && Option.isNone(decode(previous)))
    yield* Effect.logWarning("Ignoring unreadable model recovery cache");
  const initial = restoreRecovery(previous, now);
  const save = (read: Effect.Effect<RecoverySnapshot>) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const current = yield* read;
          const at = DateTime.toEpochMillis(yield* DateTime.now);
          const contents = stringifyJson({
            held: [...current.held],
            recoveredAt: [...current.recoveredAt].slice(-256),
            unreported: [...current.unreported],
            since: [...current.since],
            unopenable: [...current.unopenable],
            retries: [...current.retries]
              .filter(([, r]) => at - r.lastFailureAt < API_CREDIT_RETURN_COOLDOWN_MS)
              .slice(-1024),
          });
          if (contents === previous) return;
          yield* writeFileStringAtomically({ filePath, contents }).pipe(
            Effect.provideService(FileSystem.FileSystem, fs.value),
            Effect.provideService(Path.Path, path.value),
          );
          previous = contents;
        }),
      )
      .pipe(Effect.catchCause(() => Effect.logWarning("Could not save model recovery cache")));
  return { initial, save };
});
