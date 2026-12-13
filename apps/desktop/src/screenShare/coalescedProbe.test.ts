import { describe, expect, it } from "vite-plus/test";

import { coalescedProbe } from "./coalescedProbe.ts";

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describe("coalescedProbe", () => {
  it("runs one probe at a time and gives a read made meanwhile a later probe", async () => {
    const runs: Array<ReturnType<typeof deferred>> = [];
    let answer = "denied";
    const seen: Array<string> = [];
    const read = coalescedProbe(async () => {
      const run = deferred();
      runs.push(run);
      const reading = answer;
      await run.promise;
      seen.push(reading);
    });

    const first = read();
    answer = "granted";
    const second = read();
    const third = read();
    expect(runs).toHaveLength(1);
    expect(second).toBe(third);

    runs[0]!.resolve();
    await first;
    await Promise.resolve();
    expect(runs).toHaveLength(2);
    runs[1]!.resolve();
    await second;
    expect(seen).toEqual(["denied", "granted"]);
    expect(runs).toHaveLength(2);
  });

  it("keeps working after a probe fails", async () => {
    let calls = 0;
    const read = coalescedProbe(async () => {
      calls += 1;
      if (calls === 1) throw new Error("probe failed");
    });
    await read();
    await read();
    expect(calls).toBe(2);
  });
});
