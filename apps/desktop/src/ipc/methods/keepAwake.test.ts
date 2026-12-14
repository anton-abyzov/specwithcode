import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("electron", () => ({}));

import { linuxPower, makeKeepAwakeController, makeRendererReports } from "./keepAwake.ts";

const fakeBlocker = () => {
  let next = 1;
  return { start: vi.fn(() => next++), stop: vi.fn() };
};

describe("makeKeepAwakeController", () => {
  it("holds one blocker while any window reports work", () => {
    const blocker = fakeBlocker();
    const controller = makeKeepAwakeController(blocker);
    controller.set(1, true);
    controller.set(2, true);
    expect(blocker.start).toHaveBeenCalledTimes(1);
    controller.set(1, false);
    expect(controller.isBlocking()).toBe(true);
    controller.set(2, false);
    expect(blocker.stop).toHaveBeenCalledWith(1);
    expect(controller.isBlocking()).toBe(false);
  });

  it("lets go when the reporting window closes", () => {
    const blocker = fakeBlocker();
    const controller = makeKeepAwakeController(blocker);
    controller.set(7, true);
    controller.release(7);
    expect(blocker.stop).toHaveBeenCalledTimes(1);
    controller.set(8, false);
    expect(blocker.start).toHaveBeenCalledTimes(1);
  });
});

describe("makeKeepAwakeController on battery (1457)", () => {
  const power = (onBattery: boolean) => {
    const state = { onBattery };
    return { state, read: () => state.onBattery };
  };

  it("releases on unplug by default and holds again on plug-in", () => {
    const blocker = fakeBlocker();
    const source = power(false);
    const controller = makeKeepAwakeController(blocker, source.read);
    expect(controller.set(1, { active: true })).toEqual({ holding: true, onBattery: false });
    source.state.onBattery = true;
    controller.resync();
    expect(controller.isBlocking()).toBe(false);
    expect(blocker.stop).toHaveBeenCalledTimes(1);
    source.state.onBattery = false;
    controller.resync();
    expect(controller.isBlocking()).toBe(true);
    expect(blocker.start).toHaveBeenCalledTimes(2);
  });

  it("treats an old report without a choice as Only on power adapter", () => {
    const controller = makeKeepAwakeController(fakeBlocker(), power(true).read);
    expect(controller.set(1, true)).toEqual({ holding: false, onBattery: true });
  });

  it("holds above the floor and lets go at it", () => {
    const controller = makeKeepAwakeController(fakeBlocker(), power(true).read);
    const report = { active: true, onBattery: "until-low", batteryFloorPercent: 30 } as const;
    expect(controller.set(1, { ...report, batteryLevel: 0.6 }).holding).toBe(true);
    expect(controller.set(1, { ...report, batteryLevel: 0.3 }).holding).toBe(false);
    expect(controller.set(1, { ...report, batteryLevel: null }).holding).toBe(false);
  });

  it("holds when any window's choice allows it", () => {
    const controller = makeKeepAwakeController(fakeBlocker(), power(true).read);
    controller.set(1, { active: true });
    expect(controller.set(2, { active: true, onBattery: "always" }).holding).toBe(true);
    controller.release(2);
    expect(controller.isBlocking()).toBe(false);
  });

  it("keeps one blocker across re-sent reports and reports the real power source", () => {
    const blocker = fakeBlocker();
    const source = power(true);
    const controller = makeKeepAwakeController(blocker, source.read);
    const report = { active: true, onBattery: "until-low", batteryFloorPercent: 30 } as const;
    controller.set(1, { ...report, batteryLevel: 0.8 });
    controller.set(1, { ...report, batteryLevel: 0.79 });
    expect(blocker.start).toHaveBeenCalledTimes(1);
    expect(blocker.stop).not.toHaveBeenCalled();
    expect(controller.state()).toEqual({ holding: true, onBattery: true });
  });
});

describe("Linux system power", () => {
  const battery = "POWER_SUPPLY_TYPE=Battery\nPOWER_SUPPLY_STATUS=Discharging";
  const mouse = battery + "\nPOWER_SUPPLY_SCOPE=Device\nPOWER_SUPPLY_CAPACITY=5";
  const adapter = "POWER_SUPPLY_TYPE=Mains\nPOWER_SUPPLY_ONLINE=1";
  it("ignores peripherals and absent packs and recognizes AC", () => {
    expect(linuxPower([mouse, battery + "\nPOWER_SUPPLY_PRESENT=0"])).toBeNull();
    expect(linuxPower([battery + "\nPOWER_SUPPLY_CAPACITY=70", mouse, adapter])).toEqual({
      onBattery: false,
      level: 0.7,
    });
    expect(linuxPower([battery, mouse])).toEqual({ onBattery: true, level: null });
  });
  it("combines dual battery packs by energy and falls back to mean capacity", () => {
    const empty = battery + "\nPOWER_SUPPLY_CAPACITY=0";
    const full = battery + "\nPOWER_SUPPLY_CAPACITY=100";
    expect(linuxPower([empty, full])?.level).toBe(0.5);
    expect(
      linuxPower([
        empty + "\nPOWER_SUPPLY_ENERGY_FULL=20000",
        full + "\nPOWER_SUPPLY_ENERGY_FULL=60000",
      ])?.level,
    ).toBe(0.75);
    expect(linuxPower([battery, full])?.level).toBeNull();
  });

  it("resyncs the blocker on unplug and floor changes even with a stale full renderer reading", () => {
    let reading = linuxPower([adapter, battery]);
    const controller = makeKeepAwakeController(
      fakeBlocker(),
      () => false,
      () => reading,
    );
    expect(controller.set(1, true).holding).toBe(true);
    reading = linuxPower([battery + "\nPOWER_SUPPLY_CAPACITY=65"]);
    controller.resync();
    expect(controller.state()).toEqual({ holding: false, onBattery: true });
    expect(
      controller.set(1, {
        active: true,
        onBattery: "until-low",
        batteryFloorPercent: 30,
        batteryLevel: 1,
      }).holding,
    ).toBe(true);
    for (const suffix of ["30", "0", "unknown", "101"]) {
      reading = linuxPower([battery + "\nPOWER_SUPPLY_CAPACITY=" + suffix]);
      controller.resync();
      expect(controller.isBlocking()).toBe(false);
    }
    expect(controller.set(1, { active: true, onBattery: "always" }).holding).toBe(true);
  });
});

it("drops a delayed report after renderer loss even if the window id gets reused", () => {
  const controller = makeKeepAwakeController(fakeBlocker());
  const prepare = makeRendererReports(controller);
  let crash = () => {};
  const pending = prepare(7, { active: true }, (forget) => {
    crash = forget;
    return true;
  });
  crash();
  expect(pending().holding).toBe(false);
  expect(prepare(7, { active: true }, () => false)().holding).toBe(false);
  const reloaded = prepare(7, { active: false }, () => true);
  expect(reloaded().holding).toBe(false);
  expect(pending().holding).toBe(false);
  expect(prepare(7, { active: true }, () => true)().holding).toBe(true);
  crash();
  expect(controller.isBlocking()).toBe(true);
});
