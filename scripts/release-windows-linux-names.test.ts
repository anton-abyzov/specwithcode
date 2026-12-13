// @effect-diagnostics nodeBuiltinImport:off - Drives the helper's command line against real files.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

import {
  assetPrefixOf,
  assetSetProblems,
  INSTALL_PS1,
  linuxPackagesToSign,
  planUpload,
  requiredAssetNames,
  versionFreeAssetCopies,
  versionFreeAssetNames,
  versionFreeAssets,
  WINDOWS_LINUX_SUMS,
} from "./release-windows-linux.ts";

// The Persi rename: installers are Persi-<v>-<arch>.<ext> from then on, and this file still runs
// against older tags and releases named SpecWithCode-<v>-<arch>.<ext>.
const VERSION = "1.0.63";
const SCRIPT = NodeURL.fileURLToPath(new URL("./release-windows-linux.ts", import.meta.url));

const uploadSet = (prefix: "Persi" | "SpecWithCode") => [
  ...(["win", "linux"] as const).flatMap((platform) =>
    (["x64", "arm64"] as const).flatMap((arch) =>
      requiredAssetNames(platform, VERSION, arch, prefix),
    ),
  ),
  ...versionFreeAssets(prefix),
  INSTALL_PS1,
  WINDOWS_LINUX_SUMS,
];
const unique = (names: ReadonlyArray<string>) => [...new Set(names)];

describe("asset names across the Persi rename", () => {
  it("tells a build's prefix from its versioned installers", () => {
    expect(assetPrefixOf([`Persi-${VERSION}-x64.exe`, "latest.yml"], VERSION)).toBe("Persi");
    expect(assetPrefixOf([`SpecWithCode-${VERSION}-x64.exe`], VERSION)).toBe("SpecWithCode");
    // Version-free copies and other versions say nothing; with nothing to go on, the new name.
    expect(assetPrefixOf(["SpecWithCode-x64.exe", "SpecWithCode-1.0.62-x64.exe"], VERSION)).toBe(
      "Persi",
    );
  });

  it("names one per Windows build and two per Linux build, under each name", () => {
    expect(versionFreeAssetNames("win", "arm64")).toEqual([
      "Persi-arm64.exe",
      "SpecWithCode-arm64.exe",
    ]);
    expect(versionFreeAssetNames("linux")).toEqual([
      "Persi-x86_64.AppImage",
      "Persi-amd64.deb",
      "SpecWithCode-x86_64.AppImage",
      "SpecWithCode-amd64.deb",
    ]);
    expect(versionFreeAssetNames("linux", "x64", "SpecWithCode")).toEqual([
      "SpecWithCode-x86_64.AppImage",
      "SpecWithCode-amd64.deb",
    ]);
  });

  it("keeps a release or tag from before the rename whole under its old names", () => {
    const old = unique(uploadSet("SpecWithCode"));
    expect(old.some((name) => name.startsWith("Persi-"))).toBe(false);
    expect(assetSetProblems(old, VERSION)).toEqual([]);
    expect(
      planUpload({ version: VERSION, localNames: old, existingNames: [], replace: false }),
    ).toMatchObject({ problems: [] });
    expect(versionFreeAssetCopies(`SpecWithCode-${VERSION}-amd64.deb`, VERSION)).toEqual([
      "SpecWithCode-amd64.deb",
    ]);
    expect(linuxPackagesToSign(old, VERSION)).toContain("SpecWithCode-amd64.deb");
  });

  it("publishes a Persi release with its version-free copies under both names", () => {
    const persi = unique(uploadSet("Persi"));
    expect(
      planUpload({ version: VERSION, localNames: persi, existingNames: [], replace: false }),
    ).toMatchObject({ problems: [] });
    const withoutOld = persi.filter((name) => name !== "SpecWithCode-amd64.deb");
    expect(
      planUpload({ version: VERSION, localNames: withoutOld, existingNames: [], replace: false })
        .problems,
    ).toEqual(["SpecWithCode-amd64.deb is missing"]);
    expect(linuxPackagesToSign(persi, VERSION)).toEqual(
      expect.arrayContaining([
        "Persi-amd64.deb",
        "SpecWithCode-amd64.deb",
        `Persi-${VERSION}-amd64.deb`,
      ]),
    );
  });

  it("refuses versioned installers under both names in one release", () => {
    const mixed = [...uploadSet("Persi"), `SpecWithCode-${VERSION}-x64.exe`];
    expect(assetSetProblems(mixed, VERSION)).toEqual([
      `SpecWithCode-${VERSION}-x64.exe does not belong beside Persi-${VERSION}-* installers`,
    ]);
  });

  it("collects a Windows build of a tag from before the rename with its old copy only", () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "release-windows-linux-names-"));
    try {
      const desktop = NodePath.join(root, "release");
      NodeFS.mkdirSync(desktop);
      const exe = `SpecWithCode-${VERSION}-x64.exe`;
      const sha512 = NodeCrypto.createHash("sha512").update("exe!").digest("base64");
      NodeFS.writeFileSync(NodePath.join(desktop, exe), "exe!");
      NodeFS.writeFileSync(NodePath.join(desktop, `${exe}.blockmap`), "map");
      NodeFS.writeFileSync(NodePath.join(desktop, `studio-${VERSION}-win32-x64.zip`), "zip");
      NodeFS.writeFileSync(
        NodePath.join(desktop, "latest.yml"),
        `version: ${VERSION}\nfiles:\n  - url: ${exe}\n    sha512: ${sha512}\n    size: 4\npath: ${exe}\n`,
      );
      const out = NodePath.join(root, "out");
      NodeChildProcess.execFileSync(
        process.execPath,
        [
          SCRIPT,
          "collect",
          "--platform",
          "win",
          "--version",
          VERSION,
          "--from",
          desktop,
          "--out",
          out,
        ],
        { stdio: "pipe" },
      );
      expect(NodeFS.readdirSync(out).sort()).toEqual(
        [
          ...requiredAssetNames("win", VERSION, "x64", "SpecWithCode"),
          "SpecWithCode-x64.exe",
        ].sort(),
      );
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });
});
