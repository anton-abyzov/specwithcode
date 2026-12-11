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

  it("colours the mark by theme on the sidebar and white, like the wordmark, on stage artwork", () => {
    const themed = render(false).querySelector("[data-persi-mark]");
    expect(themed?.getAttribute("class")).toContain("dark:fill-[#A88CF6]");
    expect(themed?.hasAttribute("fill")).toBe(false);

    const onArtwork = render(true).querySelector("[data-persi-mark]");
    expect(onArtwork?.getAttribute("fill")).toBe("currentColor");
    expect(onArtwork?.getAttribute("class")).toContain("text-white");
    expect(onArtwork?.getAttribute("class")).not.toContain("dark:fill");
  });
});
