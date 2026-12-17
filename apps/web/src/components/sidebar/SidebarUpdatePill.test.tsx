import type { DesktopUpdateState, StudioServiceUpdateState } from "@specweave-studio/contracts";
import type { ReactElement, ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  app: null as DesktopUpdateState | null,
  service: null as StudioServiceUpdateState | null,
  addToast: vi.fn(),
  closeToast: vi.fn(),
  announceDownload: vi.fn(),
  confirm: vi.fn(async () => true),
  requestRestart: vi.fn(() => true),
}));

vi.mock("../../env", () => ({ isElectron: true }));
vi.mock("../../state/desktopUpdate", () => ({ useDesktopUpdateState: () => state.app }));
vi.mock("../../state/serviceUpdate", () => ({
  useStudioServiceUpdateState: () => state.service,
}));
vi.mock("../../hooks/useMediaQuery", () => ({ useMediaQuery: () => true }));
vi.mock("../../localApi", () => ({
  ensureLocalApi: () => ({ dialogs: { confirm: state.confirm } }),
}));
vi.mock("../ui/toast", () => ({
  toastManager: { add: state.addToast, close: state.closeToast },
  stackedThreadToast: (toast: unknown) => toast,
}));
vi.mock("../desktopUpdate.toast", () => ({
  showDesktopUpdateDownloadedToast: state.announceDownload,
}));
vi.mock("./restartToUpdateRequests", () => ({
  requestRestartToUpdate: state.requestRestart,
}));
vi.mock("../ui/sidebar", () => ({
  SidebarMenuItem: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => children,
  TooltipTrigger: ({ render }: { render: ReactElement }) => render,
  TooltipPopup: () => null,
}));
vi.mock("../ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => children,
  PopoverCreateHandle: () => ({ close: vi.fn(), open: vi.fn() }),
  PopoverTrigger: ({ render }: { render: ReactElement }) => render,
  PopoverPopup: () => null,
}));

import { SidebarUpdatePill, shouldUseSidebarUpdateReleaseNotesPopover } from "./SidebarUpdatePill";

const nightlyState: DesktopUpdateState = {
  enabled: true,
  status: "available",
  channel: "nightly",
  currentVersion: "0.0.35",
  hostArch: "arm64",
  appArch: "arm64",
  runningUnderArm64Translation: false,
  availableVersion: "0.0.36-nightly.3",
  downloadedVersion: null,
  releaseNotes: [{ version: "0.0.36-nightly.3", items: ["Newest change"], totalItems: 1 }],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};

describe("sidebar update release notes popover", () => {
  it("uses the popover only for visible nightly release notes", () => {
    expect(shouldUseSidebarUpdateReleaseNotesPopover(true, nightlyState)).toBe(true);
    expect(shouldUseSidebarUpdateReleaseNotesPopover(false, nightlyState)).toBe(false);
    expect(
      shouldUseSidebarUpdateReleaseNotesPopover(true, {
        ...nightlyState,
        channel: "latest",
      }),
    ).toBe(false);
    expect(
      shouldUseSidebarUpdateReleaseNotesPopover(true, {
        ...nightlyState,
        releaseNotes: [],
      }),
    ).toBe(false);
  });
});

describe("manual sidebar update checks", () => {
  const current: DesktopUpdateState = {
    ...nightlyState,
    status: "up-to-date",
    channel: "latest",
    currentVersion: "1.0.10",
    availableVersion: null,
    releaseNotes: [],
    checkedAt: "2026-10-13T19:24:59.000Z",
  };
  const bridge = {
    checkForUpdate: vi.fn(),
    downloadUpdate: vi.fn(),
    installUpdate: vi.fn(),
  };
  let renderer: ReactTestRenderer | null = null;
  const checking = {
    onClose: expect.any(Function),
    type: "loading",
    title: "Checking for updates",
    description: "The result appears here in a moment.",
    timeout: 0,
    data: { hideCopyButton: true },
  };

  /** The press opened the checking toast, then replaced it with exactly this result. */
  function expectCheckResult(result: unknown) {
    expect(state.addToast.mock.calls).toEqual([[checking], [result]]);
    expect(state.closeToast).toHaveBeenCalledExactlyOnceWith("checking-1");
  }

  function render() {
    act(() => {
      renderer = create(<SidebarUpdatePill />);
    });
  }

  async function click() {
    await act(async () => {
      renderer!.root.findByType("button").props.onClick();
    });
  }

  function update(app: DesktopUpdateState) {
    state.app = app;
    act(() => renderer!.update(<SidebarUpdatePill />));
  }

  beforeEach(() => {
    state.app = current;
    state.service = null;
    state.addToast.mockReset();
    state.addToast.mockReturnValueOnce("checking-1");
    state.closeToast.mockReset();
    state.announceDownload.mockReset();
    state.confirm.mockClear();
    state.requestRestart.mockReset();
    state.requestRestart.mockReturnValue(true);
    bridge.checkForUpdate.mockReset();
    bridge.downloadUpdate.mockReset();
    bridge.installUpdate.mockReset();
    vi.stubGlobal("window", { desktopBridge: bridge });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  });

  afterEach(() => {
    act(() => renderer?.unmount());
    renderer = null;
    vi.unstubAllGlobals();
  });

  it("reports the installed version when no newer release is available", async () => {
    bridge.checkForUpdate.mockResolvedValue({ checked: true, state: current });
    render();

    await click();

    expect(bridge.checkForUpdate).toHaveBeenCalledOnce();
    expectCheckResult({
      type: "success",
      title: "No newer update available",
      description: "Persi 1.0.10 is installed.",
    });
  });

  it("says the check started before the feed answers", async () => {
    let answer!: (result: unknown) => void;
    bridge.checkForUpdate.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render();

    await click();
    expect(state.addToast).toHaveBeenCalledExactlyOnceWith(checking);
    expect(state.closeToast).not.toHaveBeenCalled();

    // A second press adds no second notice and no second check.
    await click();
    expect(state.addToast).toHaveBeenCalledOnce();
    expect(bridge.checkForUpdate).toHaveBeenCalledOnce();

    await act(async () => answer({ checked: true, state: current }));
    expectCheckResult({
      type: "success",
      title: "No newer update available",
      description: "Persi 1.0.10 is installed.",
    });
  });

  it("names a found release instead of staying silent until it is downloaded", async () => {
    bridge.checkForUpdate.mockResolvedValue({
      checked: true,
      state: { ...current, status: "available", availableVersion: "1.0.11" },
    });
    render();

    await click();

    expectCheckResult({
      type: "info",
      title: "Update 1.0.11 found",
      description:
        "If the download doesn’t start automatically, click the update button again to download it.",
    });
  });

  it("restores a dismissed checking notice without starting another check", async () => {
    bridge.checkForUpdate.mockReturnValue(new Promise(() => undefined));
    render();
    await click();
    state.addToast.mock.calls[0]![0].onClose();
    await click();
    expect(bridge.checkForUpdate).toHaveBeenCalledOnce();
    expect(state.addToast.mock.calls).toEqual([[checking], [checking]]);
  });

  it("closes a pending check when updates become disabled with no timestamp", async () => {
    bridge.checkForUpdate.mockResolvedValue({
      checked: true,
      state: { ...current, status: "checking", checkedAt: "2026-10-13T19:25:00.000Z" },
    });
    render();
    await click();
    update({ ...current, status: "disabled", checkedAt: null });
    expect(state.closeToast).toHaveBeenCalledWith("checking-1");
    expect(state.addToast).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: "Automatic updates are off" }),
    );
  });

  it("closes the checking toast when the button goes away", async () => {
    bridge.checkForUpdate.mockReturnValue(new Promise(() => undefined));
    render();
    await click();

    act(() => renderer!.unmount());
    renderer = null;

    expect(state.closeToast).toHaveBeenCalledExactlyOnceWith("checking-1");
  });

  it("reports a handled check failure even when checked is true", async () => {
    bridge.checkForUpdate.mockResolvedValue({
      checked: true,
      state: { ...current, status: "error", message: "The release feed is unavailable." },
    });
    render();

    await click();

    expectCheckResult({
      type: "error",
      title: "Could not check for updates",
      description: "The release feed is unavailable.",
    });
  });

  it("keeps rejected checks and bridge failures visible", async () => {
    bridge.checkForUpdate.mockResolvedValue({
      checked: false,
      state: { ...current, message: "Updates are disabled in this build." },
    });
    render();
    await click();
    expect(state.addToast).toHaveBeenLastCalledWith({
      type: "error",
      title: "Could not check for updates",
      description: "Updates are disabled in this build.",
    });

    bridge.checkForUpdate.mockRejectedValue(new Error("The update service disconnected."));
    await click();
    expect(state.addToast).toHaveBeenLastCalledWith({
      type: "error",
      title: "Could not check for updates",
      description: "The update service disconnected.",
    });
  });

  it("waits for the matching state event when the RPC finishes before the check event", async () => {
    const checkedAt = "2026-10-13T19:25:00.000Z";
    bridge.checkForUpdate.mockResolvedValue({
      checked: true,
      state: { ...current, status: "checking", checkedAt },
    });
    render();
    await click();
    expect(state.addToast).toHaveBeenCalledExactlyOnceWith(checking);
    expect(state.closeToast).not.toHaveBeenCalled();

    update({ ...current, checkedAt: "2026-10-13T19:25:00.432Z" });
    expectCheckResult({
      type: "success",
      title: "No newer update available",
      description: "Persi 1.0.10 is installed.",
    });
    expect(renderer!.root.findByType("button").props["aria-disabled"]).toBeUndefined();
  });

  it("reports a delayed failure and allows another manual check", async () => {
    bridge.checkForUpdate.mockResolvedValue({
      checked: true,
      state: { ...current, status: "checking", checkedAt: "2026-10-13T19:25:00.000Z" },
    });
    render();
    await click();

    update({
      ...current,
      status: "error",
      errorContext: "check",
      checkedAt: "2026-10-13T19:25:00.432Z",
      message: "The release feed is unavailable.",
    });

    expectCheckResult({
      type: "error",
      title: "Could not check for updates",
      description: "The release feed is unavailable.",
    });
    expect(renderer!.root.findByType("button").props["aria-disabled"]).toBeUndefined();
  });

  it("keeps background checks quiet", () => {
    render();
    update({ ...current, status: "checking" });
    update(current);
    update({ ...current, status: "error", message: "Background check failed." });

    expect(state.addToast).not.toHaveBeenCalled();
    expect(bridge.checkForUpdate).not.toHaveBeenCalled();
  });

  it("preserves the download action after a newer release is offered", async () => {
    const available: DesktopUpdateState = {
      ...current,
      status: "available",
      availableVersion: "1.0.11",
    };
    bridge.checkForUpdate.mockResolvedValue({ checked: true, state: available });
    bridge.downloadUpdate.mockResolvedValue({
      accepted: true,
      completed: true,
      failed: false,
      state: { ...available, status: "downloaded", downloadedVersion: "1.0.11" },
    });
    render();
    await click();
    expectCheckResult(expect.objectContaining({ title: "Update 1.0.11 found" }));

    update(available);
    expect(renderer!.root.findByType("button").props["aria-label"]).toBe(
      "Update 1.0.11 ready to download",
    );
    await click();
    expect(bridge.checkForUpdate).toHaveBeenCalledOnce();
    expect(bridge.downloadUpdate).toHaveBeenCalledOnce();
    // The footer Restart to update button is the only announcement.
    expect(state.announceDownload).not.toHaveBeenCalled();
  });

  it("shows a downloaded update and installs it through Restart to update", async () => {
    state.app = {
      ...current,
      status: "downloaded",
      availableVersion: "1.0.11",
      downloadedVersion: "1.0.11",
    };
    render();
    const button = renderer!.root.findByType("button");
    expect(button.props["aria-label"]).toBe(
      "Update 1.0.11 downloaded. Click to restart and install.",
    );

    await click();

    expect(state.requestRestart).toHaveBeenCalledOnce();
    expect(bridge.checkForUpdate).not.toHaveBeenCalled();
    expect(bridge.installUpdate).not.toHaveBeenCalled();
    expect(state.addToast).not.toHaveBeenCalled();
  });

  it("offers no install while an Update now run goes on", async () => {
    state.app = {
      ...current,
      status: "downloaded",
      availableVersion: "1.0.11",
      downloadedVersion: "1.0.11",
    };
    state.service = {
      status: "installing",
      run: { runId: "run-1", terminal: false, phase: "installing" },
    } as unknown as StudioServiceUpdateState;
    render();
    const button = renderer!.root.findByType("button");
    expect(button.props["aria-label"]).not.toContain("Click to restart and install");
    await click();
    expect(state.requestRestart).not.toHaveBeenCalled();
    expect(bridge.installUpdate).not.toHaveBeenCalled();
    expect(bridge.checkForUpdate).not.toHaveBeenCalled();
    expect(state.addToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Update in progress" }),
    );
  });

  it("says how to install when no Restart to update button can take the click", async () => {
    state.app = {
      ...current,
      status: "downloaded",
      availableVersion: "1.0.11",
      downloadedVersion: "1.0.11",
    };
    state.requestRestart.mockReturnValue(false);
    render();

    await click();

    expect(state.addToast).toHaveBeenCalledExactlyOnceWith({
      type: "info",
      title: "Update downloaded",
      description: "Quit and reopen Persi to install it.",
    });
    expect(bridge.checkForUpdate).not.toHaveBeenCalled();
  });

  it("reports an automatic download failure as a download failure, not a failed check", async () => {
    const failedDownload: DesktopUpdateState = {
      ...current,
      status: "available",
      errorContext: "download",
      availableVersion: "1.0.11",
      message: "The download was interrupted.",
    };
    bridge.checkForUpdate.mockResolvedValue({ checked: true, state: failedDownload });
    render();
    await click();
    update(failedDownload);

    expectCheckResult({
      type: "error",
      title: "Could not download update 1.0.11",
      description: "The download was interrupted. Press the update button to retry.",
    });
    expect(renderer!.root.findByType("button").props["aria-label"]).toBe(
      "Download failed for 1.0.11. Click to retry.",
    );
  });
  it("explains a press during a download instead of ignoring it", async () => {
    state.app = {
      ...current,
      status: "downloading",
      availableVersion: "1.0.36",
      downloadPercent: 20.4,
    };
    state.addToast.mockReset();
    state.addToast.mockReturnValueOnce("notice-1").mockReturnValueOnce("notice-2");
    render();
    const button = renderer!.root.findByType("button");
    expect(button.props["aria-disabled"]).toBeUndefined();
    expect(button.props["aria-busy"]).toBe(true);

    await click();
    expect(state.addToast).toHaveBeenCalledTimes(1);

    await click();
    expect(state.closeToast).toHaveBeenCalledExactlyOnceWith("notice-1");
    expect(state.addToast).toHaveBeenCalledTimes(2);
    expect(bridge.downloadUpdate).not.toHaveBeenCalled();
    expect(bridge.checkForUpdate).not.toHaveBeenCalled();
  });

  it("says why a build without automatic updates cannot check", async () => {
    state.app = {
      ...current,
      enabled: false,
      status: "disabled",
      message: "Automatic updates are not available in this build.",
    };
    render();
    expect(renderer!.root.findByType("button").props["aria-label"]).toBe(
      "Automatic updates are not available in this build.",
    );

    await click();
    expect(state.addToast).toHaveBeenCalledExactlyOnceWith({
      type: "info",
      title: "Automatic updates are off",
      description: "Automatic updates are not available in this build.",
    });
    expect(bridge.checkForUpdate).not.toHaveBeenCalled();
  });
});
