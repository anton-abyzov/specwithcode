import { describe, expect, it } from "vite-plus/test";
import { MAX_COORDINATOR_PAGES, needsOlderRows } from "./conciseCoordinatorHistory";

describe("coordinator paging budget", () => {
  const rows = (...ids: string[]) => ids.map((id) => ({ message: { id } }));
  const batch = { first: "anchor", wanted: 2, cursors: new Set(["first"]) };
  it("counts prepends, not live replies, and rejects missing anchors", () => {
    expect(needsOlderRows(batch, rows("one", "anchor", "live", "live2"), "next")).toBe(true);
    expect(needsOlderRows(batch, rows("two", "one", "anchor"), "next")).toBe(false);
    expect(needsOlderRows(batch, rows("replacement"), "next")).toBe(false);
  });
  it("stops at cursor cycles and caps even unique nonproductive pages", () => {
    expect(needsOlderRows(batch, rows("anchor"), "first")).toBe(false);
    const cursors = new Set(Array.from({ length: MAX_COORDINATOR_PAGES }, (_, i) => String(i)));
    expect(needsOlderRows({ ...batch, cursors }, rows("anchor"), "next")).toBe(false);
  });
});
