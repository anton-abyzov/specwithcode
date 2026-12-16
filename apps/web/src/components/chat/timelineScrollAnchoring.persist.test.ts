import { afterEach, describe, expect, it, vi } from "vite-plus/test";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

/** A fresh module, as after a reload or an app restart. */
async function freshModule() {
  vi.resetModules();
  return import("./timelineScrollAnchoring");
}

describe("timeline reading position across reloads", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("returns the reader to the same row after a reload", async () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    const before = await freshModule();
    before.rememberTimelinePosition("env:thread-a", {
      rowId: "row-42",
      offsetWithinRow: 18,
      atEnd: false,
    });
    vi.advanceTimersByTime(500);

    const after = await freshModule();
    expect(after.readTimelinePosition("env:thread-a")).toEqual({
      rowId: "row-42",
      offsetWithinRow: 18,
      atEnd: false,
    });
    expect(after.readTimelinePosition("env:thread-b")).toBeUndefined();
  });

  it("writes a pending position when the page goes away", async () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    const module = await freshModule();
    module.rememberTimelinePosition("env:thread-a", {
      rowId: "row-7",
      offsetWithinRow: 0,
      atEnd: true,
    });
    expect(storage.values.size).toBe(0);
    module.flushTimelinePositions();
    expect(JSON.parse(storage.values.get("studio:timeline-positions:v1") ?? "[]")).toEqual([
      ["env:thread-a", { rowId: "row-7", offsetWithinRow: 0, atEnd: true }],
    ]);
  });

  it("ignores a corrupt entry and keeps at most 100 threads", async () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    storage.setItem("studio:timeline-positions:v1", "{not json");
    vi.stubGlobal("localStorage", storage);
    const module = await freshModule();
    expect(module.readTimelinePosition("env:any")).toBeUndefined();
    for (let index = 0; index < 120; index++)
      module.rememberTimelinePosition(`env:thread-${index}`, {
        rowId: `row-${index}`,
        offsetWithinRow: index,
        atEnd: false,
      });
    module.flushTimelinePositions();
    const saved = JSON.parse(storage.values.get("studio:timeline-positions:v1") ?? "[]");
    expect(saved).toHaveLength(100);
    expect(saved[0][0]).toBe("env:thread-20");
  });

  it("keeps another window's positions when writing", async () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);
    const first = await freshModule();
    const second = await freshModule();
    // Both windows have read the store before either writes.
    expect(first.readTimelinePosition("env:x")).toBeUndefined();
    expect(second.readTimelinePosition("env:x")).toBeUndefined();
    first.rememberTimelinePosition("env:thread-a", {
      rowId: "a",
      offsetWithinRow: 1,
      atEnd: false,
    });
    first.flushTimelinePositions();
    second.rememberTimelinePosition("env:thread-b", {
      rowId: "b",
      offsetWithinRow: 2,
      atEnd: false,
    });
    second.flushTimelinePositions();
    const saved = JSON.parse(storage.values.get("studio:timeline-positions:v1") ?? "[]");
    expect(saved.map((entry: [string, unknown]) => entry[0])).toEqual([
      "env:thread-a",
      "env:thread-b",
    ]);
  });

  it("keeps working when storage throws", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {},
    });
    const module = await freshModule();
    module.rememberTimelinePosition("env:thread-a", {
      rowId: "r",
      offsetWithinRow: 1,
      atEnd: false,
    });
    expect(() => module.flushTimelinePositions()).not.toThrow();
    expect(module.readTimelinePosition("env:thread-a")?.rowId).toBe("r");
  });
});
