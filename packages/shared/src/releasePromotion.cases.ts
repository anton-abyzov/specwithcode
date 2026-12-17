/**
 * The promotion rule as a table, shared by the TypeScript rule's test and the
 * service agent's (scripts/studio-fleet/test-update-agent-prereleases.py reads
 * releasePromotion.cases.json, which this file imports). `stable` is the
 * answer with "Include pre-releases" off, `optedIn` with it on.
 */
import cases from "./releasePromotion.cases.json" with { type: "json" };

export interface PromotionCase {
  readonly name: string;
  readonly version: string;
  readonly draft: boolean;
  readonly prerelease: boolean;
  readonly held: boolean;
  readonly stable: boolean;
  readonly optedIn: boolean;
  /** False for a version the plain-`X.Y.Z`-only service agent never reads. */
  readonly agent: boolean;
}

export const PROMOTION_CASES: ReadonlyArray<PromotionCase> = cases;
