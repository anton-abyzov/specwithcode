// @effect-diagnostics nodeBuiltinImport:off - Reads the installer script the names must match.
import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import desktopPackageJson from "../apps/desktop/package.json" with { type: "json" };
import {
  DESKTOP_ARTIFACT_NAME_TEMPLATE,
  DESKTOP_PRODUCT_NAME,
  LEGACY_DESKTOP_PRODUCT_NAME,
  MAC_USAGE_DESCRIPTIONS,
  resolveDesktopArtifactFileName,
  resolveDesktopDisplayName,
  resolveDesktopProductNameFor,
  resolveLinuxDesktopEntryName,
  resolveStableDmgAssetNames,
  resolveWindowsExecutableName,
} from "./desktop-naming.ts";

const resource = (path: string) =>
  NodeFS.readFileSync(new URL(`../apps/desktop/resources/${path}`, import.meta.url), "utf8");

describe("desktop naming", () => {
  it("keeps the desktop package's productName in step with the shown name", () => {
    expect(desktopPackageJson.productName).toBe(DESKTOP_PRODUCT_NAME);
    expect(DESKTOP_PRODUCT_NAME).toBe("Persi");
    expect(LEGACY_DESKTOP_PRODUCT_NAME).toBe("SpecWithCode");
  });

  it("shows Persi on every platform and channel", () => {
    expect(resolveDesktopDisplayName("latest")).toBe("Persi");
    expect(resolveDesktopDisplayName("nightly")).toBe("Persi (Nightly)");
    expect(resolveLinuxDesktopEntryName("latest")).toBe("Persi");
    expect(resolveLinuxDesktopEntryName("nightly")).toBe("Persi (Nightly)");
  });

  it("names the macOS bundle and the Windows shortcuts Persi", () => {
    for (const platform of ["mac", "win"] as const) {
      expect(resolveDesktopProductNameFor(platform, "latest")).toBe("Persi");
      expect(resolveDesktopProductNameFor(platform, "nightly")).toBe("Persi (Nightly)");
    }
  });

  // An upgraded Linux app relaunches /opt/<productName>/specweave-studio-desktop
  // after the .deb upgrade, and Windows shortcuts, pins and the CLI shim point at
  // the executable, so both keep the name the current release installed.
  it("keeps the names an installed copy depends on", () => {
    expect(resolveDesktopProductNameFor("linux", "latest")).toBe("SpecWithCode");
    expect(resolveDesktopProductNameFor("linux", "nightly")).toBe("SpecWithCode (Nightly)");
    expect(resolveWindowsExecutableName("latest")).toBe("SpecWithCode");
    expect(resolveWindowsExecutableName("nightly")).toBe("SpecWithCode (Nightly)");
  });

  it("names Persi in the macOS privacy prompts", () => {
    for (const text of Object.values(MAC_USAGE_DESCRIPTIONS)) {
      expect(text.startsWith("Persi ")).toBe(true);
      expect(text).not.toContain("SpecWithCode");
    }
  });

  // An update renames SpecWithCode.lnk to Persi.lnk; a full uninstall must still
  // find links under every earlier name, and an update must not leave one beside Persi.lnk.
  it("lets the Windows installer repair and remove shortcuts under every name", () => {
    const nsh = resource("windows/installer.nsh");
    for (const name of [
      "SpecWeave Studio",
      "SpecWeave Studio (Nightly)",
      "SpecWithCode",
      "SpecWithCode (Nightly)",
      "Persi",
      "Persi (Nightly)",
    ]) {
      expect(nsh).toContain(
        `!insertmacro specwithcodeRepairShortcut "\${DIR}" "${name}" "\${MAY_REMOVE}"`,
      );
      expect(nsh).toContain(`Delete "\${DIR}\\${name}.lnk"`);
    }
  });

  // Release assets are Persi-<version>-<arch>.<ext>; the version-free DMG is also published under
  // its old name, because shared links point at releases/latest/download/SpecWithCode-arm64.dmg.
  it("names release assets Persi and keeps the old version-free DMG name", () => {
    expect(DESKTOP_ARTIFACT_NAME_TEMPLATE).toBe("Persi-${version}-${arch}.${ext}");
    expect(resolveDesktopArtifactFileName("1.2.3", "arm64", "dmg")).toBe("Persi-1.2.3-arm64.dmg");
    expect(resolveStableDmgAssetNames("1.0.0", "arm64")).toEqual([
      "Persi-arm64.dmg",
      "SpecWithCode-arm64.dmg",
    ]);
    expect(resolveStableDmgAssetNames("1.2.10", "x64")).toEqual([
      "Persi-x64.dmg",
      "SpecWithCode-x64.dmg",
    ]);
    for (const version of [
      "1.0.1-nightly.20261012.1",
      "1.0.1-preview.20261012.3",
      "1.0.0-pr.123.abcdef0",
      "1.0.1-dev.20261012.gabcdef0",
      "1.0.0-rc.1",
    ]) {
      expect(resolveStableDmgAssetNames(version, "arm64")).toEqual([]);
    }
  });
});
