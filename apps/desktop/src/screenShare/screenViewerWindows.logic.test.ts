import { describe, expect, it } from "vite-plus/test";

import {
  isScreenViewerNavigationAllowed,
  isScreenViewerRouteKept,
  placeViewerWindow,
  screenViewerWindowUrl,
} from "./screenViewerWindows.logic.ts";

describe("screen viewer window", () => {
  it("opens on the viewer route for one machine", () => {
    expect(screenViewerWindowUrl("studio://app/", "env one", "studio-mac & co")).toBe(
      "studio://app/#/screen/env%20one?name=studio-mac%20%26%20co",
    );
  });

  it("follows no other address", () => {
    const own = "studio://app/#/screen/studio-mac";
    expect(isScreenViewerNavigationAllowed(own, own)).toBe(true);
    expect(isScreenViewerNavigationAllowed(own, "studio://app/#/settings")).toBe(false);
    expect(isScreenViewerNavigationAllowed(own, "https://example.com/")).toBe(false);
    expect(isScreenViewerNavigationAllowed(own, "not a url")).toBe(false);
  });

  it("stays on its own machine's route inside the page", () => {
    const own = "studio://app/#/screen/studio-mac?name=Work%20Mac";
    expect(isScreenViewerRouteKept(own, "studio://app/#/screen/studio-mac?name=Other")).toBe(true);
    expect(isScreenViewerRouteKept(own, "studio://app/#/screen/other-mac?name=Work%20Mac")).toBe(
      false,
    );
    expect(isScreenViewerRouteKept(own, "studio://app/#/settings")).toBe(false);
    expect(isScreenViewerRouteKept(own, "not a url")).toBe(false);
  });

  it("puts a window back where it was only when it is still on a display", () => {
    const workAreas = [{ x: 0, y: 0, width: 1512, height: 944 }];
    const saved = { x: 100, y: 100, width: 900, height: 600 };
    expect(placeViewerWindow({ saved, workAreas, openCount: 0 })).toEqual(saved);
    const gone = { x: 5000, y: 100, width: 900, height: 600 };
    const placed = placeViewerWindow({ saved: gone, workAreas, openCount: 1 });
    expect(placed).toMatchObject({ width: 1280, height: 840 });
    const second = placeViewerWindow({ saved: undefined, workAreas, openCount: 2 });
    expect("x" in placed && "x" in second && second.x - placed.x).toBe(28);
  });
});
