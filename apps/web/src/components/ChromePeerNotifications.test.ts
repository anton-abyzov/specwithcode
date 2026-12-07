import { describe, expect, it } from "vite-plus/test";
import type { BrowserExtensionPeer } from "@specweave-studio/contracts";

import {
  chromePeerNotificationText,
  pendingChromePeers,
} from "./ChromePeerNotifications";

describe("Chrome peer attention", () => {
  it("only raises pending peers", () => {
    const peers: BrowserExtensionPeer[] = [
      {
        id: "s1",
        machine: "M1",
        label: "SpecWithCode workers",
        state: "pending",
        requestedAt: "2026-12-06T10:00:00Z",
      },
      {
        id: "s2",
        machine: "Mini",
        label: "SpecWithCode workers",
        state: "allowed",
        requestedAt: "2026-12-06T09:00:00Z",
      },
    ];
    expect(pendingChromePeers(peers).map((peer) => peer.id)).toEqual(["s1"]);
  });

  it("names machines without exposing an internal id", () => {
    expect(chromePeerNotificationText("M1", "M4")).toBe(
      "M1 wants to use Chrome on M4.",
    );
  });
});
