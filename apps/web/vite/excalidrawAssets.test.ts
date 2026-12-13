import { describe, expect, it } from "vite-plus/test";

import { WHITEBOARD_FRAME_CSP } from "./excalidrawAssets";

// A board can now arrive from Finder or a link (1728), so what the frame may load is pinned:
// a board file is data from outside the app and must not reach the network or frame a page.
describe("the whiteboard frame's content policy", () => {
  const policy = new Map(
    WHITEBOARD_FRAME_CSP.split("; ").map((directive) => {
      const [name, ...sources] = directive.split(" ");
      return [name, sources] as const;
    }),
  );

  it("loads scripts and data from the app only", () => {
    expect(policy.get("default-src")).toEqual(["'self'"]);
    expect(policy.get("script-src")).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(policy.get("connect-src")).toEqual(["'self'", "data:", "blob:"]);
  });

  it("frames nothing, embeds nothing and posts nowhere", () => {
    expect(policy.get("frame-src")).toEqual(["'none'"]);
    expect(policy.get("object-src")).toEqual(["'none'"]);
    expect(policy.get("form-action")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'none'"]);
  });

  it("names no host on the network", () => {
    expect(WHITEBOARD_FRAME_CSP).not.toMatch(/https?:|wss?:|\*/);
  });
});
