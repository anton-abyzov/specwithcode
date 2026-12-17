/**
 * The names the operating system shows for the desktop app, per platform.
 *
 * Every transition between names is carried out by the release being
 * replaced: the old swap script or Squirrel.Mac installs the new bundle at the
 * running path, the old NSIS uninstaller runs during a Windows update, and
 * the old Linux app relaunches its own path after a .deb upgrade. So only the
 * names those steps do not depend on change here:
 *
 * - macOS: the bundle, executable, Dock and menu bar name become Persi. An
 *   upgraded install keeps its old bundle path until the new release renames
 *   itself on first launch (apps/desktop/src/updates/macBundleName.ts).
 * - Windows: shortcuts, the Apps and Features entry, the installer title and
 *   the toast sender follow productName and become Persi. The executable
 *   keeps its name through `win.executableName`: the CLI shim, installed page
 *   shortcuts and taskbar pins point at it, and the 1.0.0 rename left
 *   shortcuts on a deleted executable.
 * - Linux: productName stays SpecWithCode, because the .deb installs to
 *   `/opt/<productName>` and the old app relaunches that path after an
 *   upgrade. The menu entry shows Persi through `linux.desktop.entry.Name`.
 *
 * This module only computes names; it does not read the build environment.
 */

import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";

export type DesktopNamingPlatform = "mac" | "win" | "linux";
export type DesktopNamingChannel = "latest" | "nightly";

/** The product name people see. Kept equal to apps/desktop/package.json `productName`. */
export const DESKTOP_PRODUCT_NAME = "Persi";

/**
 * The name installs before Persi were built under. It stays wherever an
 * installed path depends on it: the Windows executable and `/opt/SpecWithCode`.
 */
export const LEGACY_DESKTOP_PRODUCT_NAME = "SpecWithCode";

function withChannel(name: string, channel: DesktopNamingChannel): string {
  return channel === "nightly" ? `${name} (Nightly)` : name;
}

/** The name shown in menus, shortcuts, the Dock and installer titles. */
export function resolveDesktopDisplayName(channel: DesktopNamingChannel): string {
  return withChannel(DESKTOP_PRODUCT_NAME, channel);
}

/**
 * electron-builder's productName for one platform. On macOS it also names the
 * bundle and executable; on Windows the shortcut and Apps and Features entry;
 * on Linux the `/opt` folder, which must not move.
 */
export function resolveDesktopProductNameFor(
  platform: DesktopNamingPlatform,
  channel: DesktopNamingChannel,
): string {
  return platform === "linux"
    ? withChannel(LEGACY_DESKTOP_PRODUCT_NAME, channel)
    : resolveDesktopDisplayName(channel);
}

/**
 * The Windows executable file name without `.exe`, set as `win.executableName`.
 * electron-builder otherwise derives it from productName and would rename it.
 */
export function resolveWindowsExecutableName(channel: DesktopNamingChannel): string {
  return withChannel(LEGACY_DESKTOP_PRODUCT_NAME, channel);
}

/** `Name=` of the Linux menu entry; the desktop file name and WM class stay. */
export function resolveLinuxDesktopEntryName(channel: DesktopNamingChannel): string {
  return resolveDesktopDisplayName(channel);
}

/** The prompts macOS shows when the app first asks for a privacy permission. */
export const MAC_USAGE_DESCRIPTIONS = {
  NSScreenCaptureUsageDescription: `${DESKTOP_PRODUCT_NAME} captures the screen for the window capture shortcut, for computer use you allow, and for screen sharing with your own approved devices after you turn it on. While a ${LIVE_AGENT_NAME} session is on, it views the screen and sends a picture of it with each request to the model you chose.`,
  NSMicrophoneUsageDescription: `${DESKTOP_PRODUCT_NAME} listens when you start a voice call with the coordinator, turn on the microphone for Live Control, or start a ${LIVE_AGENT_NAME} session. Speech is recognized on this Mac. For ${LIVE_AGENT_NAME}, only the recognized text of a request goes to the model you chose.`,
  NSSpeechRecognitionUsageDescription: `${DESKTOP_PRODUCT_NAME} recognizes speech on this Mac for voice calls, Live Control commands and ${LIVE_AGENT_NAME}. For ${LIVE_AGENT_NAME}, the recognized text of a request goes to the model you chose.`,
} as const;

/**
 * The packaged app description: the Windows shortcut comment, the Apps and
 * Features comment and the .deb description.
 */
export const DESKTOP_APP_TAGLINE = "One SI for all your work.";
export const DESKTOP_APP_DESCRIPTION = `${DESKTOP_APP_TAGLINE} ${DESKTOP_PRODUCT_NAME} is a desktop app for coding agents. Work with your existing agent subscriptions, review code changes, and run commands in your projects. Connect from desktop, web, or mobile to continue working remotely.`;

/** The .deb `Maintainer` field, required by the control file. */
export const LINUX_DEB_MAINTAINER = `${DESKTOP_PRODUCT_NAME} <hello@studio.invalid>`;

/**
 * The first word of every release asset file name from the Persi rename on:
 * `Persi-<version>-<arch>.<ext>` for the dmg, zip, exe, AppImage and deb and
 * their blockmaps. The update manifests (latest-mac.yml and the rest) keep
 * their names and simply name these files.
 */
export const DESKTOP_ASSET_PREFIX = DESKTOP_PRODUCT_NAME;

/**
 * The asset prefix before the rename. Older releases carry it, so every reader
 * accepts both, and the version-free copies (`SpecWithCode-arm64.dmg` and
 * the rest) keep being published under it, because links already shared point
 * at `releases/latest/download/SpecWithCode-<arch>.<ext>`.
 */
export const LEGACY_DESKTOP_ASSET_PREFIX = LEGACY_DESKTOP_PRODUCT_NAME;

/** electron-builder's `artifactName` template for every platform and target. */
export const DESKTOP_ARTIFACT_NAME_TEMPLATE = `${DESKTOP_ASSET_PREFIX}-\${version}-\${arch}.\${ext}`;

/** The file electron-builder writes for one version, arch and extension. */
export function resolveDesktopArtifactFileName(version: string, arch: string, ext: string): string {
  return `${DESKTOP_ASSET_PREFIX}-${version}-${arch}.${ext}`;
}

/**
 * The DMG again under names without the version, so a link to
 * `releases/latest/download/<name>` always fetches the newest installer:
 * `Persi-<arch>.dmg`, and `SpecWithCode-<arch>.dmg` for links already shared.
 * Updaters never read them: they follow the zip named in latest-mac.yml.
 * Only a plain X.Y.Z build gets them; nightly, preview, PR and dev builds are
 * never Latest and their publish steps expect exactly one DMG.
 */
export function resolveStableDmgAssetNames(version: string, arch: string): string[] {
  return /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/.test(version)
    ? [`${DESKTOP_ASSET_PREFIX}-${arch}.dmg`, `${LEGACY_DESKTOP_ASSET_PREFIX}-${arch}.dmg`]
    : [];
}
