import { EnvironmentId } from "@specweave-studio/contracts";
import type { ServerUpdateState } from "@specweave-studio/client-runtime/state/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

// Pinned so the direction cases below read as fixed versions instead of
// arithmetic on whatever version this checkout happens to be at.
const branding = vi.hoisted(() => ({ APP_VERSION: "0.0.34" }));
vi.mock("./branding", () => branding);

import { APP_VERSION } from "./branding";
import {
  appendVersionMismatchHint,
  buildVersionMismatchDismissalKey,
  dismissServerUpdateFailure,
  dismissVersionMismatch,
  isServerUpdateFailureDismissed,
  isVersionMismatchDismissed,
  localBuildCommit,
  newerRelease,
  offerableRelease,
  outdatedServerTargetVersion,
  resolveServerConfigVersionMismatch,
  resolveVersionMismatch,
  supportsDesktopAppUpdate,
} from "./versionSkew";

const MISMATCH_HINT =
  "Version mismatch. Try syncing the client and server to the same Persi version.";

describe("versionSkew", () => {
  beforeEach(() => {
    branding.APP_VERSION = "0.0.34";
  });

  it("dismisses only the current failed attempt without clearing its retry state", () => {
    const failure = {
      status: "failed",
      stage: "downloading",
      fromVersion: "0.0.33",
      targetVersion: "0.0.34",
      message: "Download failed.",
    } as const satisfies ServerUpdateState;
    const retryFailure = { ...failure };
    const otherEnvironmentFailure = { ...failure };

    dismissServerUpdateFailure(failure);

    expect(isServerUpdateFailureDismissed(failure)).toBe(true);
    expect(failure.status).toBe("failed");
    expect(failure.message).toBe("Download failed.");
    expect(isServerUpdateFailureDismissed(retryFailure)).toBe(false);
    expect(isServerUpdateFailureDismissed(otherEnvironmentFailure)).toBe(false);
  });

  it("does not dismiss an update that is still running", () => {
    const running = {
      status: "running",
      stage: "resuming",
      fromVersion: "0.0.33",
      targetVersion: "0.0.34",
    } as const satisfies ServerUpdateState;

    dismissServerUpdateFailure(running);

    expect(isServerUpdateFailureDismissed(running)).toBe(false);
  });

  it("returns a mismatch when the server is behind the client", () => {
    expect(resolveVersionMismatch("0.0.33")).toEqual({
      clientVersion: "0.0.34",
      serverVersion: "0.0.33",
      targetVersion: "0.0.34",
      hint: MISMATCH_HINT,
    });
  });

  it("targets the newest release the feed has seen when it is newer than the app", () => {
    expect(resolveVersionMismatch("0.0.33", null, "0.0.40")).toEqual({
      clientVersion: "0.0.34",
      serverVersion: "0.0.33",
      targetVersion: "0.0.40",
      hint: MISMATCH_HINT,
    });
    // On this app's version, but behind the newest release.
    expect(resolveVersionMismatch("0.0.34", null, "0.0.40")?.targetVersion).toBe("0.0.40");
    // Already on the newest release, ahead of it, or a nightly of it.
    expect(resolveVersionMismatch("0.0.40", null, "0.0.40")).toBeNull();
    expect(resolveVersionMismatch("0.0.41", null, "0.0.40")).toBeNull();
    expect(resolveVersionMismatch("0.0.40-nightly.20260818.1124", null, "0.0.40")).toBeNull();
  });

  it("ignores a feed version that is a prerelease, not newer or unknown", () => {
    expect(newerRelease("0.0.34", "0.0.40-nightly.20260818.1124")).toBeNull();
    expect(newerRelease("0.0.34", "0.0.34")).toBeNull();
    expect(newerRelease("0.0.34", "0.0.30")).toBeNull();
    expect(newerRelease("0.0.34", null)).toBeNull();
    expect(resolveVersionMismatch("0.0.33", null, "0.0.30")?.targetVersion).toBe("0.0.34");
  });

  it("offers a listed pre-release only to a machine that opted in", () => {
    const off = { prereleaseVersions: ["0.0.40"], targetIncludesPrereleases: false };
    const on = { ...off, targetIncludesPrereleases: true };
    expect(offerableRelease("0.0.40", off)).toBeNull();
    expect(offerableRelease("0.0.40", on)).toBe("0.0.40");
    // Promoted, or not listed by the feed: offered as before.
    expect(offerableRelease("0.0.39", off)).toBe("0.0.39");
    expect(offerableRelease(null, on)).toBeNull();
  });

  it("asks a host too old to connect for a promoted release while this app runs a pre-release", () => {
    const off = {
      prereleaseVersions: ["0.0.40"],
      targetIncludesPrereleases: false,
      latestPromotedVersion: "0.0.39",
    };
    expect(outdatedServerTargetVersion("0.0.40", "0.0.30", off)).toBe("0.0.39");
    // Opted in, or this app's version is promoted: this app's own version, as before.
    expect(
      outdatedServerTargetVersion("0.0.40", "0.0.30", { ...off, targetIncludesPrereleases: true }),
    ).toBe("0.0.40");
    expect(outdatedServerTargetVersion("0.0.39", "0.0.30", off)).toBe("0.0.39");
    // No promoted release above the host's own, or none known: no version is offered.
    expect(outdatedServerTargetVersion("0.0.40", "0.0.39", off)).toBeNull();
    expect(outdatedServerTargetVersion("0.0.40", undefined, off)).toBeNull();
    expect(
      outdatedServerTargetVersion("0.0.40", "0.0.30", { ...off, latestPromotedVersion: null }),
    ).toBeNull();
  });

  it("does not hand a machine that has pre-releases off the one this app's feed found", () => {
    const off = { prereleaseVersions: ["0.0.40"], targetIncludesPrereleases: false };
    // Behind this app's own promoted version still: offered that, not 0.0.40.
    expect(resolveVersionMismatch("0.0.33", null, "0.0.40", off)?.targetVersion).toBe("0.0.34");
    // On this app's version: not behind because of a pre-release.
    expect(resolveVersionMismatch("0.0.34", null, "0.0.40", off)).toBeNull();
    expect(
      resolveVersionMismatch("0.0.34", null, "0.0.40", { ...off, targetIncludesPrereleases: true })
        ?.targetVersion,
    ).toBe("0.0.40");
  });

  it("does not call a machine behind a pre-release this app runs unless it opted in", () => {
    const off = { prereleaseVersions: ["0.0.34"], targetIncludesPrereleases: false };
    expect(resolveVersionMismatch("0.0.33", null, null, off)).toBeNull();
    expect(
      resolveVersionMismatch("0.0.33", null, null, { ...off, targetIncludesPrereleases: true })
        ?.targetVersion,
    ).toBe("0.0.34");
    // A promoted release above it is still offered.
    expect(resolveVersionMismatch("0.0.33", null, "0.0.35", off)?.targetVersion).toBe("0.0.35");
  });

  it("still calls a machine behind a promoted release below the pre-release this app runs", () => {
    const off = { prereleaseVersions: ["0.0.34"], targetIncludesPrereleases: false };
    // 0.0.33 is promoted and running somewhere: a machine on 0.0.30 is behind it.
    expect(resolveVersionMismatch("0.0.30", null, "0.0.33", off)?.targetVersion).toBe("0.0.33");
    expect(resolveVersionMismatch("0.0.33", null, "0.0.33", off)).toBeNull();
    // A pre-release the feed lists is never that floor.
    expect(
      resolveVersionMismatch("0.0.30", null, "0.0.33", {
        ...off,
        prereleaseVersions: ["0.0.34", "0.0.33"],
      }),
    ).toBeNull();
  });

  it("offers the newest promoted release while this app runs a pre-release", () => {
    // This app runs 0.0.34, a pre-release; the feed's newest promoted release is 0.0.33.
    const off = {
      prereleaseVersions: ["0.0.34"],
      targetIncludesPrereleases: false,
      latestPromotedVersion: "0.0.33",
    };
    expect(resolveVersionMismatch("0.0.32", null, null, off)?.targetVersion).toBe("0.0.33");
    expect(resolveVersionMismatch("0.0.33", null, null, off)).toBeNull();
    // Never one at or below what the machine runs, never a pre-release.
    expect(
      resolveVersionMismatch("0.0.33", null, null, { ...off, latestPromotedVersion: "0.0.32" }),
    ).toBeNull();
    expect(
      resolveVersionMismatch("0.0.32", null, null, {
        ...off,
        latestPromotedVersion: "0.0.33-rc.1",
      }),
    ).toBeNull();
    // An opted-in machine is still offered this app's pre-release.
    expect(
      resolveVersionMismatch("0.0.32", null, null, { ...off, targetIncludesPrereleases: true })
        ?.targetVersion,
    ).toBe("0.0.34");
    const config = {
      environment: { serverVersion: "0.0.32" } as never,
      settings: { includePrereleases: false },
    };
    expect(
      resolveServerConfigVersionMismatch(config, null, ["0.0.34"], "0.0.33")?.targetVersion,
    ).toBe("0.0.33");
    expect(resolveServerConfigVersionMismatch(config, null, ["0.0.34"])).toBeNull();
  });

  it("reads the target's own setting from its config", () => {
    const config = (includePrereleases?: boolean) => ({
      environment: { serverVersion: "0.0.33" } as never,
      ...(includePrereleases === undefined ? {} : { settings: { includePrereleases } }),
    });
    expect(
      resolveServerConfigVersionMismatch(config(false), "0.0.40", ["0.0.40"])?.targetVersion,
    ).toBe("0.0.34");
    expect(resolveServerConfigVersionMismatch(config(), "0.0.40", ["0.0.40"])?.targetVersion).toBe(
      "0.0.34",
    );
    expect(
      resolveServerConfigVersionMismatch(config(true), "0.0.40", ["0.0.40"])?.targetVersion,
    ).toBe("0.0.40");
    // Without the feed's list, nothing changes from before.
    expect(resolveServerConfigVersionMismatch(config(false), "0.0.40")?.targetVersion).toBe(
      "0.0.40",
    );
  });

  it("does not warn when the server is ahead of the client", () => {
    expect(resolveVersionMismatch("0.0.35")).toBeNull();
    expect(resolveVersionMismatch("9.9.9")).toBeNull();
  });

  it("does not warn when a nightly and a stable build share a core version", () => {
    expect(resolveVersionMismatch("0.0.34-nightly.20260818.1124")).toBeNull();

    branding.APP_VERSION = "0.0.34-nightly.20260818.1124";
    expect(resolveVersionMismatch("0.0.34")).toBeNull();
  });

  it.each(["0.0.34-nightly.20260823.1124", "0.0.34-nightly.20260824.1124"])(
    "warns when nightly server %s is behind a nightly client on the same release",
    (serverVersion) => {
      branding.APP_VERSION = "0.0.34-nightly.20260824.1125";

      expect(resolveVersionMismatch(serverVersion)).toEqual({
        clientVersion: "0.0.34-nightly.20260824.1125",
        serverVersion,
        targetVersion: "0.0.34-nightly.20260824.1125",
        hint: MISMATCH_HINT,
      });
    },
  );

  it("does not warn when a nightly server is ahead on the same release", () => {
    branding.APP_VERSION = "0.0.34-nightly.20260824.1125";

    expect(resolveVersionMismatch("0.0.34-nightly.20260824.1126")).toBeNull();
  });

  it("still warns when a nightly client outruns the server by a release", () => {
    branding.APP_VERSION = "0.0.35-nightly.20260818.1124";

    expect(resolveVersionMismatch("0.0.34")).toEqual({
      clientVersion: "0.0.35-nightly.20260818.1124",
      serverVersion: "0.0.34",
      targetVersion: "0.0.35-nightly.20260818.1124",
      hint: MISMATCH_HINT,
    });
  });

  it("shows no update when the server was bundled from the desktop build's commit", () => {
    branding.APP_VERSION = "0.2.1-dev.20261010.gfb8ab7f";
    const commit = "fb8ab7f8a0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5";

    expect(localBuildCommit(APP_VERSION)).toBe("fb8ab7f");
    expect(resolveVersionMismatch("0.2.0", commit)).toBeNull();
    expect(
      resolveVersionMismatch("0.2.0", "0123456789abcdef0123456789abcdef01234567"),
    ).toMatchObject({ serverVersion: "0.2.0", clientVersion: "0.2.1-dev.20261010.gfb8ab7f" });
    expect(resolveVersionMismatch("0.2.0")).toMatchObject({ serverVersion: "0.2.0" });
  });

  it("only reads a commit from local dev builds", () => {
    expect(localBuildCommit("0.2.0")).toBeNull();
    expect(localBuildCommit("0.0.35-nightly.20260818.1124")).toBeNull();
    expect(localBuildCommit("0.2.1-dev.20261010")).toBeNull();
    expect(localBuildCommit("0.2.1-dev.20261010.gABCDEF0")).toBe("abcdef0");
  });

  it("falls back to string inequality when a version is not semver", () => {
    expect(resolveVersionMismatch("dev")).toEqual({
      clientVersion: "0.0.34",
      serverVersion: "dev",
      targetVersion: "0.0.34",
      hint: MISMATCH_HINT,
    });

    branding.APP_VERSION = "dev";
    expect(resolveVersionMismatch("dev")).toBeNull();
    expect(resolveVersionMismatch("0.0.34")).toMatchObject({ serverVersion: "0.0.34" });
  });

  it("keys dismissals by environment, client version, and server version", () => {
    const environmentId = EnvironmentId.make("environment-dismissal");
    const key = buildVersionMismatchDismissalKey(environmentId, {
      clientVersion: APP_VERSION,
      serverVersion: "9.9.9",
    });

    expect(key).toBe(`${environmentId}:${APP_VERSION}:9.9.9`);
    expect(isVersionMismatchDismissed(key)).toBe(false);

    dismissVersionMismatch(key);

    expect(isVersionMismatchDismissed(key)).toBe(true);
    expect(
      isVersionMismatchDismissed(
        buildVersionMismatchDismissalKey(environmentId, {
          clientVersion: APP_VERSION,
          serverVersion: "9.9.10",
        }),
      ),
    ).toBe(false);
  });

  it("appends a hint to connection errors when the server is behind", () => {
    const mismatch = resolveVersionMismatch("0.0.33");

    expect(appendVersionMismatchHint("Socket closed.", mismatch)).toBe(
      `Socket closed. Hint: ${MISMATCH_HINT}`,
    );
  });

  it("detects remote desktop-app update support from config descriptors", () => {
    const descriptor = (desktopAppUpdate?: boolean) => ({
      environment: {
        environmentId: EnvironmentId.make("environment-desktop"),
        label: "Desktop",
        platform: { os: "darwin", arch: "arm64" } as const,
        serverVersion: "9.9.9",
        capabilities: {
          repositoryIdentity: true,
          serverSelfUpdate: "desktop-managed" as const,
          ...(desktopAppUpdate === undefined ? {} : { desktopAppUpdate }),
        },
      },
    });

    expect(supportsDesktopAppUpdate(descriptor(true))).toBe(true);
    expect(supportsDesktopAppUpdate(descriptor(false))).toBe(false);
    expect(supportsDesktopAppUpdate(descriptor())).toBe(false);
    expect(supportsDesktopAppUpdate(null)).toBe(false);
  });
});
