// @effect-diagnostics nodeBuiltinImport:off - Reads the installer script the names must match.
import * as NodeFS from "node:fs";

import { describe, expect, it } from "vite-plus/test";

import desktopPackageJson from "../apps/desktop/package.json" with { type: "json" };
import {
  DESKTOP_PRODUCT_NAME,
  LEGACY_DESKTOP_PRODUCT_NAME,
  MAC_USAGE_DESCRIPTIONS,
  resolveDesktopDisplayName,
  resolveDesktopProductNameFor,
  resolveLinuxDesktopEntryName,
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
});
