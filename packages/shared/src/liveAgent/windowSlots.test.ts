import { describe, expect, it } from "vite-plus/test";
import { checkPlacement, readSlot, slotRect, type PlaceTarget } from "./windowSlots.ts";

const area = { x: 0, y: 25, w: 1511, h: 919 };

describe("window slots", () => {
  it("tiles a display exactly, an odd point going right or down", () => {
    const thirds = (["left-third", "middle-third", "right-third"] as const).map((s) =>
      slotRect(s, area),
    );
    expect(thirds.map((r) => r.x)).toEqual([0, 503, 1007]);
    expect(thirds.reduce((w, r) => w + r.w, 0)).toBe(area.w);
    const [l, r] = [slotRect("left", area), slotRect("right", area)];
    expect(l.x + l.w).toBe(r.x);
    expect(r.x + r.w).toBe(area.w);
    const [t, b] = [slotRect("top", area), slotRect("bottom", area)];
    expect(t.y + t.h).toBe(b.y);
    expect(b.y + b.h).toBe(area.y + area.h);
    expect(slotRect({ x: 25, y: 0, w: 50, h: 100 }, area)).toEqual({
      x: 377,
      y: 25,
      w: 756,
      h: 919,
    });
  });

  it("reads names, spoken forms and percentages, each side at least 10 percent", () => {
    expect(readSlot("upper left")).toBe("top-left");
    expect(readSlot("left two thirds")).toBe("left-two-thirds");
    expect(readSlot("10% 0% 80% 100%")).toEqual({ x: 10, y: 0, w: 80, h: 100 });
    expect(readSlot("0% 0% 5% 100%")).toBeNull();
    expect(readSlot("60% 0% 50% 100%")).toBeNull();
  });

  it("checks several windows whole: no overlaps, no window twice", () => {
    const t = (
      bundleId: string,
      slot: PlaceTarget["slot"],
      title: string | null = null,
    ): PlaceTarget => ({
      bundleId,
      title,
      slot,
      display: "same",
    });
    expect(checkPlacement([t("a", "top-left"), t("b", "bottom-left"), t("c", "right")])).toBeNull();
    expect(checkPlacement([t("a", "left"), t("b", "top-left")])).toBe("two windows would overlap");
    expect(checkPlacement([t("a", "left"), t("a", "right")])).toMatch(/named twice/);
    expect(checkPlacement([t("a", "left", "Chess"), t("a", "right", "Runner")])).toBeNull();
    expect(checkPlacement([t("a", "left"), { ...t("b", "left"), display: "other" }])).toBeNull();
    expect(checkPlacement([t("a", "same")])).toMatch(/another display/);
    expect(
      checkPlacement(
        ["a", "b", "c", "d", "e"].map((id, i) => t(id, { x: i * 20, y: 0, w: 20, h: 100 })),
      ),
    ).toMatch(/1 to 4/);
  });
});
