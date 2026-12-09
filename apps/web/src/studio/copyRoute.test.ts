import type { FolderCopyOfferInput, FolderCopyStatus } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { syncOfferInput } from "../components/studio/useSyncOffer";
import { copyRouteOf } from "./copyProgress";

const transport = (path: "lan" | "connect" | "mixed", bytesLan: number, bytesConnect: number) =>
  ({ transport: { path, bytesLan, bytesConnect } }) as Pick<FolderCopyStatus, "transport">;

describe("the route a copy took", () => {
  it("says nothing until file contents have moved, and on a machine that reports no route", () => {
    expect(copyRouteOf({})).toBeNull();
    expect(copyRouteOf(transport("connect", 0, 0))).toBeNull();
  });
});

describe("the Sync dialog's offer", () => {
  const input = { mode: "copy-only" } as FolderCopyOfferInput;

  it("names its purpose for a measured copy and never for a move", () => {
    expect(syncOfferInput(input).lanPurpose).toBe("sync-measured");
    const move = { ...input, mode: "copy-and-move" } as FolderCopyOfferInput;
    expect(syncOfferInput(move)).toBe(move);
  });
});
