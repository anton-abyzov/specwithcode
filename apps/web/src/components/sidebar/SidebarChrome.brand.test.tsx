// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { PERSI_MARK_ASPECT } from "../PersiMark";
import { SidebarBrandMark } from "./SidebarChrome";

function render(onBackdrop: boolean) {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<SidebarBrandMark onBackdrop={onBackdrop} />);
  const lockup = host.querySelector("[data-sidebar-brand-lockup]");
  if (!lockup) throw new Error("no brand lockup");
  return lockup;
}

describe("SidebarBrandMark", () => {
  it("shows persi.dev's lockup: the decorative mark, then the named wordmark, at one height", () => {
    const lockup = render(false);
    const [mark, wordmark] = [...lockup.children];
    expect(mark?.hasAttribute("data-persi-mark")).toBe(true);
    expect(mark?.getAttribute("aria-hidden")).toBe("true");
    expect(mark?.getAttribute("focusable")).toBe("false");
    expect(wordmark?.hasAttribute("data-persi-wordmark")).toBe(true);
    expect(wordmark?.getAttribute("aria-label")).toBe("Persi");
    expect(mark?.getAttribute("class")).toContain("h-4");
    expect(wordmark?.getAttribute("class")).toContain("h-4");
    expect(PERSI_MARK_ASPECT).toBeCloseTo(1.46, 2);
  });

  it("draws the official mark by theme, the planet gold on both grounds", () => {
    const themed = render(false).querySelector("[data-persi-mark]");
    expect(themed?.hasAttribute("fill")).toBe(false);
    const light = themed?.querySelector('[data-persi-mark-ground="light"]');
    const dark = themed?.querySelector('[data-persi-mark-ground="dark"]');
    expect(light?.getAttribute("class")).toBe("dark:hidden");
    expect(dark?.getAttribute("class")).toBe("hidden dark:block");
    const fills = (ground: Element | null | undefined) =>
      [...(ground?.querySelectorAll("path") ?? [])].map((path) => path.getAttribute("fill"));
    expect(fills(light)).toEqual(["#6D4FB5", "#2C1170", "#6D4FB5", "#9A6200", "#FFC24D"]);
    expect(fills(dark)).toEqual(["#A88CF6", "#F4F0FF", "#A88CF6", "#FFC24D"]);
  });

  it("is white with the gold planet, like the wordmark, on stage artwork", () => {
    const onArtwork = render(true).querySelector("[data-persi-mark]");
    expect(onArtwork?.getAttribute("class")).toContain("text-white");
    expect(
      [...(onArtwork?.querySelectorAll("path") ?? [])].map((p) => p.getAttribute("fill")),
    ).toEqual(["currentColor", "currentColor", "currentColor", "#FFC24D"]);
  });
});
