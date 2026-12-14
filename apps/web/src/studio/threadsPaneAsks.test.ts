import { describe, expect, it } from "vite-plus/test";

import { paneAsks, remoteAsksShown, shortAskTitle, workerAsks } from "./threadsPaneAsks";

const root = (
  id: string,
  over: Partial<{ coordinator: boolean; asks: number; raised: boolean; machine: string }> = {},
) => ({
  id,
  coordinator: over.coordinator ?? false,
  actions: Array.from({ length: over.asks ?? 1 }, () => ({})),
  raised: over.raised,
  machine: over.machine ?? "m1",
});

describe("workerAsks", () => {
  it("offers each asking worker, never the coordinator or a quiet worker", () => {
    const { shown, more } = workerAsks(
      [root("coord", { coordinator: true }), root("quiet", { asks: 0 }), root("w1"), root("w2")],
      (r) => r.machine,
      null,
    );
    expect(shown.map((r) => r.id)).toEqual(["w1", "w2"]);
    expect(more).toBe(0);
  });

  it("skips items another machine's app raises, as the count does", () => {
    const { shown } = workerAsks(
      [root("w1", { raised: false }), root("w2")],
      (r) => r.machine,
      null,
    );
    expect(shown.map((r) => r.id)).toEqual(["w2"]);
  });

  it("keeps to the filtered machine and folds the rest into a count past the limit", () => {
    const roots = [
      root("a"),
      root("b", { machine: "m2" }),
      root("c"),
      root("d"),
      root("e"),
      root("f"),
    ];
    const { shown, more } = workerAsks(roots, (r) => r.machine, "m1");
    expect(shown.map((r) => r.id)).toEqual(["a", "c", "d"]);
    expect(more).toBe(2);
  });
});

describe("shortAskTitle", () => {
  it("keeps a short title and shortens a long one with an ellipsis", () => {
    expect(shortAskTitle("  Fix login  ")).toBe("Fix login");
    const long = shortAskTitle("x".repeat(60));
    expect(long).toHaveLength(40);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("remoteAsksShown", () => {
  it("keeps the asks this window raises, on the filtered machine", () => {
    const asks = [
      { id: "a", environmentId: "m4" },
      { id: "b", environmentId: "m5" },
      { id: "c", environmentId: "m4", raised: false },
    ];
    expect(remoteAsksShown(asks, null).map((ask) => ask.id)).toEqual(["a", "b"]);
    expect(remoteAsksShown(asks, "m4").map((ask) => ask.id)).toEqual(["a"]);
    expect(remoteAsksShown(undefined, null)).toEqual([]);
  });
});

describe("paneAsks", () => {
  const roots = [root("a"), root("b", { machine: "m5" }), root("c", { coordinator: true })];
  const coordinators = [{ machineId: "m4" }, { machineId: "m5" }];
  const remoteAsks = [{ id: "r", environmentId: "m5" }];
  it("lists every worker, the filtered coordinators and the remote asks", () => {
    const all = paneAsks({ roots, remoteAsks }, coordinators, (r) => r.machine, null);
    expect(all.workers.map((r) => r.id)).toEqual(["a", "b"]);
    expect([all.coordinators.length, all.remote.length]).toEqual([2, 1]);
    const m5 = paneAsks({ roots, remoteAsks }, coordinators, (r) => r.machine, "m5");
    expect(m5.workers.map((r) => r.id)).toEqual(["b"]);
    expect([m5.coordinators.length, m5.remote.length]).toEqual([1, 1]);
  });
  it("offers no worker or remote ask without attention, only the coordinator's own", () => {
    const none = paneAsks(undefined, coordinators, () => "m4", null);
    expect([none.workers.length, none.remote.length, none.coordinators.length]).toEqual([0, 0, 2]);
  });
});
