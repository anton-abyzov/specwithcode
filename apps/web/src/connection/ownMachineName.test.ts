import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  currentOwnMachineName,
  OWN_MACHINE_NAME_WAIT_MS,
  rememberOwnMachineName,
  whenOwnMachineNameKnown,
} from "./ownMachineName";

afterEach(() => rememberOwnMachineName(undefined));

/** A clock the test fires by hand. */
function clock() {
  const timers: Array<{ ms: number; run: () => void }> = [];
  return { timers, after: (ms: number, run: () => void) => void timers.push({ ms, run }) };
}
const settled = async (wait: Promise<void>) => {
  let done = false;
  void wait.then(() => {
    done = true;
  });
  for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  return done;
};

describe("waiting for this computer's name before the first sign-in", () => {
  it("does not wait when the name is already known", async () => {
    rememberOwnMachineName("Office Mac");
    const { timers, after } = clock();
    expect(await settled(whenOwnMachineNameKnown(2_000, after))).toBe(true);
    expect(timers).toEqual([]);
  });

  it("goes on as soon as the name arrives", async () => {
    const { timers, after } = clock();
    const wait = whenOwnMachineNameKnown(OWN_MACHINE_NAME_WAIT_MS, after);
    expect(await settled(wait)).toBe(false);
    expect(timers.map((timer) => timer.ms)).toEqual([2_000]);
    // A blank name is no name: the sign-in keeps waiting for a real one.
    rememberOwnMachineName("   ");
    expect(await settled(wait)).toBe(false);
    rememberOwnMachineName("  Office Mac ");
    expect(await settled(wait)).toBe(true);
    expect(currentOwnMachineName()).toBe("Office Mac");
    // The clock running out afterwards does nothing more.
    timers[0]!.run();
  });

  it("goes on without the name after about two seconds", async () => {
    const { timers, after } = clock();
    const first = whenOwnMachineNameKnown(OWN_MACHINE_NAME_WAIT_MS, after);
    const second = whenOwnMachineNameKnown(OWN_MACHINE_NAME_WAIT_MS, after);
    expect(await settled(first)).toBe(false);
    for (const timer of timers) timer.run();
    expect(await settled(first)).toBe(true);
    expect(await settled(second)).toBe(true);
    expect(currentOwnMachineName()).toBeUndefined();
    expect(OWN_MACHINE_NAME_WAIT_MS).toBeLessThanOrEqual(2_000);
  });
});
