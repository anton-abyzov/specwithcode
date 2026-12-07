import { describe, expect, it } from "vite-plus/test";

import { REVIEW_ROUND_CAPS, isDocsPath, isHighRiskPath, reviewRiskTier } from "./reviewRisk.ts";

describe("reviewRiskTier", () => {
  it("is docs only when every changed file is documentation, copy or increment files", () => {
    expect(
      reviewRiskTier([
        "README.md",
        "docs/studio/releasing.md",
        "docs/assets/thread-picker.png",
        ".specweave/increments/1620-readme/spec.md",
      ]),
    ).toBe("docs");
    expect(reviewRiskTier(["README.md", "apps/web/src/components/Sidebar.tsx"])).toBe("standard");
  });

  it("is high when any changed code is auth, security, fleet sync or a migration", () => {
    for (const path of [
      "apps/server/src/auth/RpcAuthorization.ts",
      "apps/server/src/connect/dpopReplayStore.ts",
      "apps/server/src/fleet/folderTransfer/pullWorker.ts",
      "apps/server/src/persistence/Migrations/042_add_review.ts",
      "apps/server/src/project/personMemorySync.ts",
      "packages/shared/src/machineGrants.ts",
    ])
      expect(reviewRiskTier(["apps/web/src/App.tsx", path]), path).toBe("high");
  });

  it("does not take a word inside another, or documentation about a risky area, as risk", () => {
    expect(isHighRiskPath("apps/server/src/review/reviewAuthorLabel.ts")).toBe(false);
    expect(isHighRiskPath("apps/web/src/asyncQueue.ts")).toBe(false);
    expect(isHighRiskPath("docs/operations/auth.md")).toBe(false);
    expect(isDocsPath("docs/operations/auth.md")).toBe(true);
    expect(reviewRiskTier(["docs/operations/auth.md"])).toBe("docs");
  });

  it("never takes code, scripts or dependency lists for documentation", () => {
    for (const path of [
      "apps/web/src/components/Notice.tsx",
      "docs/benchmarks/harness/bench.mjs",
      ".specweave/scripts/sync.sh",
      "requirements.txt",
      "native/CMakeLists.txt",
    ])
      expect(isDocsPath(path), path).toBe(false);
    // A file named like a standing document is still code, and risky code is high.
    expect(reviewRiskTier(["apps/server/src/auth/License.ts"])).toBe("high");
    expect(reviewRiskTier(["README.md", "docs/benchmarks/harness/bench.mjs"])).toBe("standard");
    for (const path of [
      "LICENSE",
      "NOTICE.md",
      "docs/guide.md",
      ".specweave/increments/1/ledger.jsonl",
    ])
      expect(isDocsPath(path), path).toBe(true);
  });

  it("treats a change it could not read as standard, never as docs", () => {
    expect(reviewRiskTier([])).toBe("standard");
    expect(reviewRiskTier(["", "  "])).toBe("standard");
  });

  it("caps automatic rounds at 2, 3 and 4", () => {
    expect(REVIEW_ROUND_CAPS).toEqual({
      docs: { usual: 1, ceiling: 4 },
      standard: { usual: 2, ceiling: 6 },
      high: { usual: 4, ceiling: 8 },
    });
  });
});
