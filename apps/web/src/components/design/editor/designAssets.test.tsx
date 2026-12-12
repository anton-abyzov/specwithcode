import { parseAssetCollectionKey } from "@specweave-studio/client-runtime/state/assets";
import type { DesignAddress, EnvironmentId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";
import { designAssetResource } from "./designAssets";

const environmentId = "env-test" as EnvironmentId;
const ASSET = `${"ab".repeat(32)}.png`;
const address = { owner: { kind: "playground" }, designId: "d_assets" } as DesignAddress;

describe("design image assets", () => {
  it("never hands useAssetUrls a resource the AssetResource union rejects", () => {
    const raw = { _tag: "design-asset", ...address, asset: ASSET };
    const decodes = (() => {
      try {
        parseAssetCollectionKey(JSON.stringify([environmentId, [raw]]));
        return true;
      } catch {
        return false;
      }
    })();
    // Whatever the contract says, the resolver only returns what decodes.
    expect(designAssetResource(address, ASSET) !== null).toBe(decodes);
  });
});
