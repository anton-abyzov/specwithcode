import {
  DEFAULT_KEEP_AWAKE_BATTERY_FLOOR_PERCENT,
  DEFAULT_KEEP_AWAKE_ON_BATTERY,
  KeepAwakeBatteryFloorPercent,
  KeepAwakeOnBattery,
  keepAwakeAllowedOnPower,
  type DesktopKeepAwakeState,
} from "@specweave-studio/contracts";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Schema from "effect/Schema";

import * as DesktopIpc from "../DesktopIpc.ts";
import { SET_KEEP_AWAKE_CHANNEL } from "../channels.ts";

const KeepAwakeReport = Schema.Struct({
  active: Schema.Boolean,
  onBattery: Schema.optional(KeepAwakeOnBattery),
  batteryFloorPercent: Schema.optional(KeepAwakeBatteryFloorPercent),
  batteryLevel: Schema.optional(Schema.NullOr(Schema.Number)),
  charging: Schema.optional(Schema.NullOr(Schema.Boolean)),
});
const KeepAwakeState = Schema.Struct({ holding: Schema.Boolean, onBattery: Schema.Boolean });

export interface PowerBlocker {
  readonly start: () => number;
  readonly stop: (id: number) => void;
}

export interface KeepAwakeSenderReport {
  readonly active: boolean;
  readonly onBattery?: KeepAwakeOnBattery | undefined;
  readonly batteryFloorPercent?: number | undefined;
  readonly batteryLevel?: number | null | undefined;
}

interface LinuxPower {
  readonly onBattery: boolean;
  readonly level: number | null;
}

// Linux exposes system supplies and peripheral batteries together. Only
// system batteries count. A missing capacity must not look like a full pack.
export function linuxPower(supplies: readonly string[]): LinuxPower | null {
  const rows = supplies.map((text) =>
    Object.fromEntries(text.split("\n").map((line) => line.split("=", 2))),
  );
  const system = rows.filter(
    (row) => row.POWER_SUPPLY_SCOPE !== "Device" && row.POWER_SUPPLY_PRESENT !== "0",
  );
  const batteries = system.filter((row) => row.POWER_SUPPLY_TYPE === "Battery");
  if (!batteries.length) return null;
  const adapter = system.some(
    (row) => row.POWER_SUPPLY_TYPE !== "Battery" && row.POWER_SUPPLY_ONLINE === "1",
  );
  const charging = batteries.some((row) => row.POWER_SUPPLY_STATUS === "Charging");
  const discharging = batteries.some((row) => row.POWER_SUPPLY_STATUS === "Discharging");
  const levels = batteries.map((row) => {
    const value = row.POWER_SUPPLY_CAPACITY;
    return value && /^\d{1,3}$/.test(value) ? Number(value) : NaN;
  });
  // Combine packs by their present full energy when available. On machines
  // exposing only percentages each present pack contributes equally.
  const full = batteries.map((row) => Number(row.POWER_SUPPLY_ENERGY_FULL));
  const weights = full.every((value) => Number.isFinite(value) && value > 0)
    ? full
    : full.map(() => 1);
  const percent =
    levels.reduce((total, level, index) => total + level * weights[index]!, 0) /
    weights.reduce((a, b) => a + b, 0);
  return {
    onBattery: !adapter && (discharging || !charging),
    level: levels.every((level) => level <= 100) ? percent / 100 : null,
  };
}

const readLinuxPower = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = "/sys/class/power_supply";
  const names = yield* fs.readDirectory(root);
  const supplies = yield* Effect.forEach(names, (name) =>
    fs.readFileString(`${root}/${name}/uevent`).pipe(Effect.orElseSucceed(() => "")),
  );
  return linuxPower(supplies);
}).pipe(Effect.orElseSucceed(() => null));

/**
 * One idle-sleep blocker for the whole app, held while any window reports
 * working sessions and its battery choice allows it (1457). A window that
 * closes or crashes stops counting, so a stale report never keeps the machine
 * awake. The power source is this process's own reading, never the window's,
 * so unplugging releases the hold even when the window says nothing new.
 */
export function makeKeepAwakeController(
  blocker: PowerBlocker,
  isOnBattery: () => boolean = () => false,
  systemPower: () => LinuxPower | null = () => null,
) {
  const reports = new Map<number, KeepAwakeSenderReport>();
  let blockerId: number | null = null;
  const wanted = () => {
    const power = systemPower();
    const onBattery = power?.onBattery ?? isOnBattery();
    for (const report of reports.values()) {
      if (!report.active) continue;
      const allowed = keepAwakeAllowedOnPower(
        report.onBattery ?? DEFAULT_KEEP_AWAKE_ON_BATTERY,
        report.batteryFloorPercent ?? DEFAULT_KEEP_AWAKE_BATTERY_FLOOR_PERCENT,
        { onBattery, level: power ? power.level : (report.batteryLevel ?? null) },
      );
      if (allowed) return true;
    }
    return false;
  };
  const sync = () => {
    const hold = wanted();
    if (hold && blockerId === null) {
      blockerId = blocker.start();
    } else if (!hold && blockerId !== null) {
      blocker.stop(blockerId);
      blockerId = null;
    }
  };
  const state = (): DesktopKeepAwakeState => ({
    holding: blockerId !== null,
    onBattery: systemPower()?.onBattery ?? isOnBattery(),
  });
  return {
    set: (sender: number, report: KeepAwakeSenderReport | boolean): DesktopKeepAwakeState => {
      const next = typeof report === "boolean" ? { active: report } : report;
      if (next.active) reports.set(sender, next);
      else reports.delete(sender);
      sync();
      return state();
    },
    release: (sender: number) => {
      reports.delete(sender);
      sync();
    },
    releaseAll: () => {
      reports.clear();
      sync();
    },
    /** Re-reads the power source, for on-battery and on-ac. */
    resync: sync,
    state,
    isBlocking: () => blockerId !== null,
  };
}

// Bind an incoming report to the current renderer before waiting for a power
// read. A reloaded window can reuse its WebContents id after a crash.
export function makeRendererReports(controller: ReturnType<typeof makeKeepAwakeController>) {
  const renderers = new Map<number, object>();
  return (id: number, report: KeepAwakeSenderReport, watch: (forget: () => void) => boolean) => {
    const generation = renderers.get(id) ?? {};
    if (!renderers.has(id)) {
      const forget = () => {
        if (renderers.get(id) !== generation) return;
        renderers.delete(id);
        controller.release(id);
      };
      if (watch(forget)) renderers.set(id, generation);
    }
    return () =>
      renderers.get(id) === generation ? controller.set(id, report) : controller.state();
  };
}

export const installKeepAwake = Effect.fn("desktop.ipc.installKeepAwake")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  // "prevent-app-suspension" keeps the system from idle sleep but lets the
  // display sleep; lid close still sleeps, which is the user's call.
  const linux = (yield* HostProcessPlatform) === "linux";
  const fileSystem = yield* FileSystem.FileSystem;
  const readPower = readLinuxPower.pipe(Effect.provideService(FileSystem.FileSystem, fileSystem));
  const lock = yield* Semaphore.make(1);
  let power: LinuxPower | null = null;
  const controller = makeKeepAwakeController(
    {
      start: () => Electron.powerSaveBlocker.start("prevent-app-suspension"),
      stop: (id) => {
        if (Electron.powerSaveBlocker.isStarted(id)) Electron.powerSaveBlocker.stop(id);
      },
    },
    () => Electron.powerMonitor.isOnBatteryPower(),
    () => power,
  );
  // Serialize reads with incoming reports so a slow poll cannot overwrite a
  // newer result. The timer also covers systems that emit no power events.
  const refresh = linux
    ? Effect.map(readPower, (next) => {
        power = next;
      })
    : Effect.void;
  const update = lock.withPermits(1)(Effect.andThen(refresh, Effect.sync(controller.resync)));
  if (linux) {
    yield* update.pipe(Effect.repeat(Schedule.spaced("15 seconds")), Effect.forkScoped);
  }
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const resync = () => {
    if (linux) runFork(update);
    else controller.resync();
  };
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      Electron.powerMonitor.on("on-battery", resync);
      Electron.powerMonitor.on("on-ac", resync);
    }),
    () =>
      Effect.sync(() => {
        Electron.powerMonitor.removeListener("on-battery", resync);
        Electron.powerMonitor.removeListener("on-ac", resync);
      }),
  );
  const prepareReport = makeRendererReports(controller);
  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SET_KEEP_AWAKE_CHANNEL,
      payload: KeepAwakeReport,
      result: KeepAwakeState,
      handler: (report, event) =>
        Effect.suspend(() => {
          if (event === undefined) return Effect.sync(controller.state);
          const id = event.sender.id;
          const apply = prepareReport(id, report, (forget) => {
            const contents = Electron.webContents.fromId(id);
            if (!contents || contents.isDestroyed() || contents.isCrashed()) return false;
            const release = () => {
              contents.removeListener("destroyed", release);
              contents.removeListener("render-process-gone", release);
              forget();
            };
            contents.once("destroyed", release);
            contents.once("render-process-gone", release);
            return true;
          });
          return lock.withPermits(1)(Effect.andThen(refresh, Effect.sync(apply)));
        }),
    }),
  );
  yield* Effect.addFinalizer(() => Effect.sync(controller.releaseAll));
});
