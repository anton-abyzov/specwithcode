import type { DesktopUpdateActionResult, DesktopUpdateState } from "@specweave-studio/contracts";

export type DesktopUpdateButtonAction = "download" | "install" | "none";

const DESKTOP_RELEASE_HISTORY_URL = "https://github.com/anton-abyzov/persi/releases";
const DESKTOP_RELEASE_TAG_URL = `${DESKTOP_RELEASE_HISTORY_URL}/tag`;

/**
 * The main process fills `downloadedVersion` from the updater's `update-downloaded`
 * event, which is dispatched on its own fiber. A download RPC can therefore resolve
 * before that write lands, so fall back to the version the download was started for.
 */
export function getDesktopUpdateDownloadedVersion(state: DesktopUpdateState): string | null {
  return state.downloadedVersion ?? state.availableVersion;
}

/** Release notes for an exact downloaded build; nightly suffixes are part of the tag. */
export function getDesktopUpdateReleaseUrl(version: string | null): string | null {
  const normalizedVersion = version?.trim();
  if (!normalizedVersion) return null;
  return `${DESKTOP_RELEASE_TAG_URL}/v${encodeURIComponent(normalizedVersion)}`;
}

export function getDesktopUpdateReleaseHistoryUrl(): string {
  return DESKTOP_RELEASE_HISTORY_URL;
}

export function resolveDesktopUpdateButtonAction(
  state: DesktopUpdateState,
): DesktopUpdateButtonAction {
  if (
    state.downloadedVersion &&
    (state.status === "downloaded" ||
      (state.status === "error" &&
        (state.errorContext === null || state.errorContext === "install")))
  ) {
    return "install";
  }
  if (state.status === "available") {
    return "download";
  }
  if (state.status === "error") {
    if (state.errorContext === "download" && state.availableVersion) {
      return "download";
    }
  }
  return "none";
}

export function shouldShowArm64IntelBuildWarning(state: DesktopUpdateState | null): boolean {
  return state?.hostArch === "arm64" && state.appArch === "x64";
}

export function isDesktopUpdateButtonDisabled(state: DesktopUpdateState | null): boolean {
  return state?.status === "downloading";
}

export function getArm64IntelBuildWarningDescription(state: DesktopUpdateState): string {
  if (!shouldShowArm64IntelBuildWarning(state)) {
    return "This install is using the correct architecture.";
  }

  const action = resolveDesktopUpdateButtonAction(state);
  if (action === "download") {
    return "This Mac has Apple Silicon, but Persi is still running the Intel build under Rosetta. Download the available update to switch to the native Apple Silicon build.";
  }
  if (action === "install") {
    return "This Mac has Apple Silicon, but Persi is still running the Intel build under Rosetta. Restart to install the downloaded Apple Silicon build.";
  }
  return "This Mac has Apple Silicon, but Persi is still running the Intel build under Rosetta. The next app update will replace it with the native Apple Silicon build.";
}

export function getDesktopUpdateButtonTooltip(state: DesktopUpdateState): string {
  if (state.status === "available") {
    return `Update ${state.availableVersion ?? "available"} ready to download`;
  }
  if (state.status === "downloading") {
    return `${describeDesktopUpdateDownload(state)}. Restart to update appears when it finishes.`;
  }
  if (state.status === "downloaded") {
    return `Update ${state.downloadedVersion ?? state.availableVersion ?? "ready"} downloaded. Click to restart and install.`;
  }
  if (state.status === "error") {
    if (state.errorContext === "download" && state.availableVersion) {
      return `Download failed for ${state.availableVersion}. Click to retry.`;
    }
    if (state.errorContext === "install" && state.downloadedVersion) {
      return `Install failed for ${state.downloadedVersion}. Click to retry.`;
    }
    if (state.downloadedVersion) {
      return `Update ${state.downloadedVersion} downloaded. Click to restart and install.`;
    }
    return state.message ?? "Update failed";
  }
  return "Up to date";
}

function describeDesktopUpdateDownload(state: DesktopUpdateState): string {
  const version = state.availableVersion ? ` ${state.availableVersion}` : "";
  const progress =
    typeof state.downloadPercent === "number" ? ` (${Math.floor(state.downloadPercent)}%)` : "";
  return `Downloading update${version}${progress}`;
}

const DOWNLOAD_FOLLOW_UP =
  "You can keep working. Restart to update appears at the bottom of the sidebar when the download finishes.";

export interface DesktopUpdateBusyNotice {
  readonly title: string;
  readonly description: string;
}

/**
 * What a press on the sidebar update button says while it cannot act, so a
 * download, a check or an update-less build never looks like a dead button.
 */
export function getDesktopUpdateBusyNotice(
  state: DesktopUpdateState | null,
  pendingAction: "check" | "download" | null,
): DesktopUpdateBusyNotice {
  if (!state) {
    return {
      title: "Update status is loading",
      description: "Try again in a moment.",
    };
  }
  if (state.status === "downloading") {
    return {
      title: describeDesktopUpdateDownload(state),
      description: DOWNLOAD_FOLLOW_UP,
    };
  }
  if (pendingAction === "download") {
    return {
      title: `Starting the download${state.availableVersion ? ` of ${state.availableVersion}` : ""}`,
      description: "Progress shows on this button.",
    };
  }
  if (!state.enabled || state.status === "disabled") {
    return {
      title: "Automatic updates are off",
      description: state.message ?? "This build does not update itself.",
    };
  }
  return {
    title: "Checking for updates",
    description: "The result appears in a moment.",
  };
}

export interface DesktopUpdateCheckNotice {
  readonly type: "success" | "info" | "error";
  readonly title: string;
  readonly description: string;
}

/**
 * What a manual check found, for the toast that answers the press. Null while
 * the updater is still checking (the state event that follows carries the
 * answer) and for a state that says nothing yet. A found release is named, so
 * it is never silent until its download ends.
 */
export function getDesktopUpdateCheckNotice(
  state: DesktopUpdateState,
): DesktopUpdateCheckNotice | null {
  const found = state.availableVersion;
  switch (state.status) {
    case "checking":
    case "idle":
      return null;
    case "up-to-date":
      return {
        type: "success",
        title: "No newer update available",
        description: `Persi ${state.currentVersion} is installed.`,
      };
    case "available":
      return {
        type: "info",
        title: found ? `Update ${found} found` : "Update available",
        description:
          "If the download doesn’t start automatically, click the update button again to download it.",
      };
    case "downloading":
      return {
        type: "info",
        title: describeDesktopUpdateDownload(state),
        description: DOWNLOAD_FOLLOW_UP,
      };
    case "downloaded":
      // DesktopUpdateDownloadedToast announces this once per version.
      return null;
    case "disabled":
      return {
        type: "info",
        title: "Automatic updates are off",
        description: state.message ?? "This build does not update itself.",
      };
    case "error": {
      const reason = state.message?.trim();
      if (state.errorContext === "download") {
        return {
          type: "error",
          title: `Could not download update${state.availableVersion ? ` ${state.availableVersion}` : ""}`,
          description: `${reason ? `${reason} ` : ""}Press the update button to retry.`,
        };
      }
      if (state.errorContext === "install") {
        return {
          type: "error",
          title: `Could not install update${state.downloadedVersion ? ` ${state.downloadedVersion}` : ""}`,
          description: `${reason ? `${reason} ` : ""}Press the update button to retry.`,
        };
      }
      return {
        type: "error",
        title: "Could not check for updates",
        description: reason || "Update check failed.",
      };
    }
  }
}

export function getDesktopUpdateInstallConfirmationMessage(
  state: Pick<DesktopUpdateState, "availableVersion" | "downloadedVersion">,
): string {
  const version = state.downloadedVersion ?? state.availableVersion;
  return `Install update${version ? ` ${version}` : ""} and restart Persi?\n\nAny running tasks will be interrupted. Make sure you're ready before continuing.`;
}

export function getDesktopUpdateActionError(result: DesktopUpdateActionResult): string | null {
  if (!result.accepted || result.completed) return null;
  if (typeof result.state.message !== "string") return null;
  const message = result.state.message.trim();
  return message.length > 0 ? message : null;
}

export function shouldToastDesktopUpdateActionResult(result: DesktopUpdateActionResult): boolean {
  return getDesktopUpdateActionError(result) !== null;
}

export function canCheckForUpdate(state: DesktopUpdateState | null): boolean {
  if (!state || !state.enabled) return false;
  return (
    state.status !== "checking" && state.status !== "downloading" && state.status !== "disabled"
  );
}

/**
 * Settings > App > General > About line for the app version: what the updater has and when it
 * last looked. `lastChecked` is a ready relative label such as "5m ago".
 */
export function describeDesktopUpdateStatus(
  state: DesktopUpdateState | null,
  lastChecked: string | null,
): string {
  if (!state || !state.enabled) return "Current version of the application.";
  const checked = lastChecked ? `Last checked ${lastChecked}.` : "Not checked yet.";
  const named = (version: string | null) => (version ? `Update ${version}` : "An update");
  const action = resolveDesktopUpdateButtonAction(state);
  if (action === "install" || (state.status === "checking" && state.downloadedVersion)) {
    return `${named(state.downloadedVersion ?? state.availableVersion)} is downloaded. ${checked}`;
  }
  if (state.status === "downloading") {
    return `${named(state.availableVersion)} is downloading. ${checked}`;
  }
  if (action === "download") {
    return `${named(state.availableVersion)} is available. ${checked}`;
  }
  if (state.status === "checking") return "Checking for updates…";
  if (state.status === "error") {
    const reason = state.message?.trim();
    return `The last update check failed${reason ? `: ${reason}` : "."} ${checked}`;
  }
  if (state.status !== "up-to-date") return `Current version of the application. ${checked}`;
  return `Up to date. ${checked}`;
}
