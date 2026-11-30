import type { DesktopUpdateChannel } from "@specweave-studio/contracts";

const NIGHTLY_VERSION_PATTERN = /^[^-+]+-nightly\.\d{8}\.\d+$/;
// Preview builds are the maintainers' test train, cut by hand from unreleased
// branches to exercise the release flow. They share nightly's branding but
// are packaged without an update feed (see
// isDesktopPreviewVersion in scripts/build-desktop-artifact.ts), so the
// channel a preview install reports is cosmetic: it never checks for updates
// and no updater feed ever lists a preview release.
const PRERELEASE_VERSION_PATTERN = /^[^-+]+-(?:nightly|preview)\.\d{8}\.\d+$/;

export function isNightlyDesktopVersion(version: string): boolean {
  return PRERELEASE_VERSION_PATTERN.test(version);
}

export function resolveDefaultDesktopUpdateChannel(appVersion: string): DesktopUpdateChannel {
  return NIGHTLY_VERSION_PATTERN.test(appVersion) ? "nightly" : "latest";
}

/**
 * The channel a build may run on. There is one release channel: a plain X.Y.Z build is always on
 * `latest`, so an Insiders choice saved before the track was retired (`nightly`) reads as Stable.
 * Only a `-nightly` developer build can still be on `nightly`.
 */
export function resolveDesktopUpdateChannel(
  appVersion: string,
  requested: DesktopUpdateChannel,
): DesktopUpdateChannel {
  return requested === "nightly" && resolveDefaultDesktopUpdateChannel(appVersion) === "nightly"
    ? "nightly"
    : "latest";
}
