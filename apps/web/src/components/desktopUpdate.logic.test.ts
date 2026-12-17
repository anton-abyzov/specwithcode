import { describe, expect, it } from "vite-plus/test";
import type { DesktopUpdateActionResult, DesktopUpdateState } from "@specweave-studio/contracts";

import {
  canCheckForUpdate,
  describeDesktopUpdateStatus,
  getDesktopUpdateActionError,
  getDesktopUpdateBusyNotice,
  getDesktopUpdateCheckNotice,
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateReleaseUrl,
  isDesktopUpdateButtonDisabled,
  resolveDesktopUpdateButtonAction,
  shouldToastDesktopUpdateActionResult,
} from "./desktopUpdate.logic";

const baseState: DesktopUpdateState = {
  enabled: true,
  status: "idle",
  channel: "latest",
  currentVersion: "1.0.0",
  hostArch: "x64",
  appArch: "x64",
  runningUnderArm64Translation: false,
  availableVersion: null,
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};

describe("desktop update button state", () => {
  it("shows a download action when an update is available", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "available",
      availableVersion: "1.1.0",
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("download");
  });

  it("keeps retry action available after a download error", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "error",
      availableVersion: "1.1.0",
      message: "network timeout",
      errorContext: "download",
      canRetry: true,
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("download");
    expect(getDesktopUpdateButtonTooltip(state)).toContain("Click to retry");
  });

  it("keeps install action available after an install error", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "error",
      downloadedVersion: "1.1.0",
      availableVersion: "1.1.0",
      message: "shutdown timeout",
      errorContext: "install",
      canRetry: true,
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("install");
    expect(getDesktopUpdateButtonTooltip(state)).toContain("Click to retry");
  });

  it("keeps install action available after a background updater error", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "error",
      downloadedVersion: "1.1.0",
      availableVersion: "1.1.0",
      message: "background updater error",
      errorContext: null,
      canRetry: true,
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("install");
    expect(getDesktopUpdateButtonTooltip(state)).toContain("Click to restart and install");
  });

  it("prefers a newly available release over a stale downloaded version", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "available",
      availableVersion: "1.2.0",
      downloadedVersion: "1.1.0",
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("download");
  });

  it("hides the install action while checking for a newer release", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "checking",
      availableVersion: "1.1.0",
      downloadedVersion: "1.1.0",
      downloadPercent: 100,
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("none");
  });

  it("has no action for non-actionable check errors", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "error",
      message: "network unavailable",
      errorContext: "check",
      canRetry: true,
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("none");
  });

  it("disables the button while downloading", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "downloading",
      availableVersion: "1.1.0",
      downloadPercent: 42.5,
    };
    expect(isDesktopUpdateButtonDisabled(state)).toBe(true);
    expect(getDesktopUpdateButtonTooltip(state)).toContain("42%");
  });
});

describe("getDesktopUpdateActionError", () => {
  it("returns user-visible message for accepted failed attempts", () => {
    const result: DesktopUpdateActionResult = {
      accepted: true,
      completed: false,
      state: {
        ...baseState,
        status: "available",
        availableVersion: "1.1.0",
        message: "checksum mismatch",
        errorContext: "download",
        canRetry: true,
      },
    };
    expect(getDesktopUpdateActionError(result)).toBe("checksum mismatch");
  });

  it("ignores messages for non-accepted attempts", () => {
    const result: DesktopUpdateActionResult = {
      accepted: false,
      completed: false,
      state: {
        ...baseState,
        status: "error",
        message: "background failure",
        errorContext: "check",
        canRetry: false,
      },
    };
    expect(getDesktopUpdateActionError(result)).toBeNull();
  });

  it("ignores messages for successful attempts", () => {
    const result: DesktopUpdateActionResult = {
      accepted: true,
      completed: true,
      state: {
        ...baseState,
        status: "downloaded",
        downloadedVersion: "1.1.0",
        availableVersion: "1.1.0",
        message: null,
        errorContext: null,
        canRetry: true,
      },
    };
    expect(getDesktopUpdateActionError(result)).toBeNull();
  });
});

describe("desktop update UI helpers", () => {
  it("builds the nightly release URL without dropping its version suffix", () => {
    expect(getDesktopUpdateReleaseUrl("0.0.30-nightly.20260728.931")).toBe(
      "https://github.com/anton-abyzov/persi/releases/tag/v0.0.30-nightly.20260728.931",
    );
  });

  it("omits the release URL when the updater does not report a version", () => {
    expect(getDesktopUpdateReleaseUrl(null)).toBeNull();
    expect(getDesktopUpdateReleaseUrl("  ")).toBeNull();
  });

  it("toasts only for actionable updater errors", () => {
    expect(
      shouldToastDesktopUpdateActionResult({
        accepted: true,
        completed: false,
        state: { ...baseState, message: "checksum mismatch" },
      }),
    ).toBe(true);
    expect(
      shouldToastDesktopUpdateActionResult({
        accepted: true,
        completed: false,
        state: { ...baseState, message: null },
      }),
    ).toBe(false);
    expect(
      shouldToastDesktopUpdateActionResult({
        accepted: true,
        completed: true,
        state: { ...baseState, message: "checksum mismatch" },
      }),
    ).toBe(false);
  });
});

describe("canCheckForUpdate", () => {
  it("returns false for null state", () => {
    expect(canCheckForUpdate(null)).toBe(false);
  });

  it("returns false when updates are disabled", () => {
    expect(canCheckForUpdate({ ...baseState, enabled: false, status: "disabled" })).toBe(false);
  });

  it("returns false while checking", () => {
    expect(canCheckForUpdate({ ...baseState, status: "checking" })).toBe(false);
  });

  it("returns false while downloading", () => {
    expect(canCheckForUpdate({ ...baseState, status: "downloading", downloadPercent: 50 })).toBe(
      false,
    );
  });

  it("returns true once an update has been downloaded so newer releases can be found", () => {
    expect(
      canCheckForUpdate({
        ...baseState,
        status: "downloaded",
        availableVersion: "1.1.0",
        downloadedVersion: "1.1.0",
      }),
    ).toBe(true);
  });

  it("returns true on error so the user can retry", () => {
    expect(
      canCheckForUpdate({
        ...baseState,
        status: "error",
        errorContext: "check",
        message: "network",
      }),
    ).toBe(true);
  });
});

describe("describeDesktopUpdateStatus", () => {
  it("names a failed check instead of calling the app up to date", () => {
    const failed: DesktopUpdateState = {
      ...baseState,
      status: "error",
      errorContext: "check",
      message: "net::ERR_INTERNET_DISCONNECTED",
    };
    expect(describeDesktopUpdateStatus(failed, "just now")).toBe(
      "The last update check failed: net::ERR_INTERNET_DISCONNECTED Last checked just now.",
    );
  });

  it("says a check is running unless a download is already on disk", () => {
    expect(
      describeDesktopUpdateStatus(
        { ...baseState, status: "checking", availableVersion: "1.1.0" },
        null,
      ),
    ).toBe("Checking for updates…");
    expect(
      describeDesktopUpdateStatus(
        { ...baseState, status: "checking", availableVersion: "1.1.0", downloadedVersion: "1.1.0" },
        "1h ago",
      ),
    ).toBe("Update 1.1.0 is downloaded. Last checked 1h ago.");
  });
});

describe("getDesktopUpdateBusyNotice", () => {
  it("names the version and progress of a running download", () => {
    expect(
      getDesktopUpdateBusyNotice(
        { ...baseState, status: "downloading", availableVersion: "1.0.36", downloadPercent: 64.9 },
        null,
      ).title,
    ).toBe("Downloading update 1.0.36 (64%)");
  });
});

describe("getDesktopUpdateCheckNotice", () => {
  it("waits for the state event while the updater is still checking", () => {
    expect(getDesktopUpdateCheckNotice({ ...baseState, status: "checking" })).toBeNull();
  });

  it("names a found release whether or not its download has started", () => {
    expect(
      getDesktopUpdateCheckNotice({ ...baseState, status: "available", availableVersion: "1.3.0" }),
    ).toMatchObject({ type: "info", title: "Update 1.3.0 found" });
    expect(
      getDesktopUpdateCheckNotice({
        ...baseState,
        status: "downloading",
        availableVersion: "1.3.0",
        downloadPercent: 20.4,
      }),
    ).toMatchObject({ type: "info", title: "Downloading update 1.3.0 (20%)" });
    expect(
      getDesktopUpdateCheckNotice({
        ...baseState,
        status: "downloaded",
        availableVersion: "1.3.0",
        downloadedVersion: "1.3.0",
      }),
    ).toBeNull();
  });

  it("tells a failed download from a failed check", () => {
    expect(
      getDesktopUpdateCheckNotice({
        ...baseState,
        status: "available",
        errorContext: "download",
        availableVersion: "1.3.0",
        message: "The download was interrupted.",
      }),
    ).toEqual({
      type: "error",
      title: "Could not download update 1.3.0",
      description: "The download was interrupted. Press the update button to retry.",
    });
    expect(
      getDesktopUpdateCheckNotice({ ...baseState, status: "error", errorContext: "check" }),
    ).toEqual({
      type: "error",
      title: "Could not check for updates",
      description: "Update check failed.",
    });
  });
});
