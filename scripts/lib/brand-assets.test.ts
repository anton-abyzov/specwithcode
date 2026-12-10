// @effect-diagnostics nodeBuiltinImport:off - Tests check the shipped icon files on disk directly.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  BRAND_ASSET_PATHS,
  LINUX_ICON_SIZES,
  linuxIconFileName,
  resolveWebAssetBrandForChannel,
  resolveWebAssetBrandForPackageVersion,
  resolveWebIconOverrides,
} from "./brand-assets.ts";
import { readPngDimensions } from "./icon-export.ts";

describe("brand-assets", () => {
  it("maps production web assets into the server package", () => {
    expect(resolveWebIconOverrides("production", "dist/client")).toEqual([
      {
        sourceRelativePath: BRAND_ASSET_PATHS.productionWebFaviconIco,
        targetRelativePath: "dist/client/favicon.ico",
      },
      {
        sourceRelativePath: BRAND_ASSET_PATHS.productionWebFavicon16Png,
        targetRelativePath: "dist/client/favicon-16x16.png",
      },
      {
        sourceRelativePath: BRAND_ASSET_PATHS.productionWebFavicon32Png,
        targetRelativePath: "dist/client/favicon-32x32.png",
      },
      {
        sourceRelativePath: BRAND_ASSET_PATHS.productionWebAppleTouchIconPng,
        targetRelativePath: "dist/client/apple-touch-icon.png",
      },
    ]);
  });

  it("maps hosted release channels to web asset brands", () => {
    expect(resolveWebAssetBrandForChannel("latest")).toBe("production");
    expect(resolveWebAssetBrandForChannel("nightly")).toBe("nightly");
  });

  it("maps package versions to web asset brands", () => {
    expect(resolveWebAssetBrandForPackageVersion("0.0.29")).toBe("production");
    expect(resolveWebAssetBrandForPackageVersion("0.0.29-nightly.20260723.882")).toBe("nightly");
    expect(resolveWebAssetBrandForPackageVersion("0.0.29-preview.20260723.882")).toBe("nightly");
  });

  // The Linux release build copies these instead of resizing; a missing or
  // wrong-sized file would fail or blur the shipped icon.
  it("ships a production Linux icon of every size the desktop build stages", () => {
    const directory = NodePath.join(
      import.meta.dirname,
      "../..",
      BRAND_ASSET_PATHS.productionLinuxFittedIconDir,
    );
    for (const size of LINUX_ICON_SIZES) {
      const contents = NodeFS.readFileSync(NodePath.join(directory, linuxIconFileName(size)));
      expect(readPngDimensions(contents), `${size}px`).toEqual({ width: size, height: size });
    }
  });
});
