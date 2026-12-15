// @effect-diagnostics nodeBuiltinImport:off -- Own the native helper's stdin and keep its lifetime outside renderer IPC.
// @effect-diagnostics globalTimers:off -- Electron must terminate a hung native child even during Effect runtime shutdown.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";
import * as Electron from "electron";

import {
  MAC_LIVE_CONTROL_NAME,
  MAC_LIVE_CONTROL_SOURCES,
} from "../../../../scripts/lib/mac-live-control.ts";
import type { DesktopEnvironment } from "../app/DesktopEnvironment.ts";
import { isDesktopOffscreenTest } from "../electron/DesktopOffscreen.ts";
import { screenControlled } from "../screenShare/screenControl.logic.ts";
import { screenViewing } from "../screenShare/screenViewing.logic.ts";
import { liveControlGate } from "./liveControlGate.ts";
import { attachSelectionPipe, type SelectControl } from "./LiveSelectionPipe.ts";

type Host = Pick<
  DesktopEnvironment["Service"],
  "platform" | "isPackaged" | "resourcesPath" | "rootDir"
>;

// Only an unpackaged checkout needs a compiler. Never fall back to checkout code in a release.
async function developmentHelper(root: string, signal: AbortSignal): Promise<string> {
  const directory = NodePath.join(root, "apps/desktop/build/native");
  const executable = NodePath.join(directory, MAC_LIVE_CONTROL_NAME);
  const sources = MAC_LIVE_CONTROL_SOURCES.map((file) => NodePath.join(root, file));
  const built = await NodeFSP.stat(executable).catch(() => null);
  const inputs = await Promise.all(sources.map((source) => NodeFSP.stat(source)));
  if (built && inputs.every((source) => source.mtimeMs <= built.mtimeMs)) return executable;
  await NodeFSP.mkdir(directory, { recursive: true });
  // An aborted compile must never become the cached executable.
  const staging = await NodeFSP.mkdtemp(NodePath.join(directory, "live-build-"));
  const output = NodePath.join(staging, MAC_LIVE_CONTROL_NAME);
  try {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      NodeChildProcess.execFile(
        "/usr/bin/xcrun",
        ["--sdk", "macosx", "swiftc", "-swift-version", "5", "-o", output, ...sources],
        { timeout: 180_000, signal },
        (error) => (error ? reject(error) : resolve()),
      );
    });
    signal.throwIfAborted();
    await NodeFSP.rename(output, executable);
  } finally {
    await NodeFSP.rm(staging, { recursive: true, force: true });
  }
  return executable;
}

function unavailable(): string | null {
  let state: string;
  try {
    state = Electron.powerMonitor.getSystemIdleState(1);
  } catch {
    return "Couldn’t verify that this Mac is unlocked. Try again.";
  }
  if (state !== "active" && state !== "idle") return "Unlock this Mac and try again.";
  if (screenControlled.active || screenViewing.active())
    return "End remote screen control or viewing first.";
  return null;
}

const failed = "Couldn’t open Live Control. Check your Persi installation and try again.";

/** Called only by the File menu. Stdin never carries input or commands. */
export async function openLiveControl(
  host: Host,
  notify: (reason: string) => void,
  ask?: SelectControl,
  askProject?: () => void,
): Promise<void> {
  return openOverlay(host, notify, { kind: "controls", ask, askProject });
}

interface CallDisplay {
  signal: AbortSignal;
  attach: (socket: NodeStream.Duplex) => void;
  closed: () => void;
}

export function openCallDisplay(host: Host, display: CallDisplay) {
  return openOverlay(host, display.closed, { kind: "display", ...display });
}

async function openOverlay(
  host: Host,
  notify: (reason: string) => void,
  mode:
    | { kind: "controls"; ask: SelectControl | undefined; askProject: (() => void) | undefined }
    | ({ kind: "display" } & CallDisplay),
): Promise<void> {
  const display = mode.kind === "display" ? mode : undefined;
  const ask = mode.kind === "controls" ? mode.ask : undefined;
  if (host.platform !== "darwin" || isDesktopOffscreenTest() || display?.signal.aborted) {
    display?.closed();
    return;
  }
  const blocked = unavailable();
  if (blocked) return notify(blocked);
  if (!liveControlGate.begin()) {
    return notify(
      liveControlGate.active
        ? "Live Control is already open."
        : "Wait for computer control to finish and try again.",
    );
  }

  let stopped = false;
  let ownsEscape = false;
  const build = new AbortController();
  let forceExit: ReturnType<typeof setTimeout> | undefined;
  let child: NodeChildProcess.ChildProcess | undefined;
  let detach: (() => void) | undefined;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    detach?.();
    build.abort();
    child?.stdin?.end();
    const process = child;
    if (!process?.pid || process.exitCode !== null || process.signalCode !== null) return;
    // Cover a helper stuck during startup before the pipe reader exists.
    forceExit = setTimeout(() => {
      if (process.exitCode === null && process.signalCode === null) process.kill("SIGKILL");
    }, 1_000);
    process.kill("SIGTERM");
  };
  const release = () => {
    detach?.();
    clearTimeout(forceExit);
    Electron.powerMonitor.removeListener("lock-screen", stop);
    Electron.powerMonitor.removeListener("suspend", stop);
    Electron.powerMonitor.removeListener("user-did-resign-active", stop);
    Electron.app.removeListener("before-quit", stop);
    if (ownsEscape) Electron.globalShortcut.unregister("Escape");
    liveControlGate.end();
    display?.signal.removeEventListener("abort", stop);
    display?.closed();
  };
  display?.signal.addEventListener("abort", stop, { once: true });
  Electron.powerMonitor.on("lock-screen", stop);
  Electron.powerMonitor.on("suspend", stop);
  Electron.powerMonitor.on("user-did-resign-active", stop);
  Electron.app.on("before-quit", stop);
  try {
    const path = host.isPackaged
      ? NodePath.join(host.resourcesPath, "voice", MAC_LIVE_CONTROL_NAME)
      : await developmentHelper(host.rootDir, build.signal);
    // A development compile can span a lock, user switch or new remote view.
    const reason = unavailable();
    if (stopped || reason) {
      release();
      if (!stopped && reason) notify(reason);
      return;
    }
    // Limit the shortcut to this call. Never unregister a shortcut we did not acquire.
    if (display) {
      ownsEscape = Electron.globalShortcut.register("Escape", stop);
      if (!ownsEscape) {
        release();
        return;
      }
    }
    child = NodeChildProcess.spawn(path, display ? ["--project-call"] : [], {
      stdio: display
        ? ["pipe", "ignore", "ignore", "ignore", "pipe"]
        : ["pipe", "ignore", "ignore", ask ? "pipe" : "ignore"],
      env: {
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        LANG: process.env.LANG,
        ...(ask ? { PERSI_SELECTION_PIPE: "3" } : {}),
      },
    });
    // Node can report a failed spawn with no stdin stream.
    child.stdin?.on("error", stop);
    child.on("error", () => {
      if (!stopped) notify(failed);
      stop();
    });
    // Even after EOF or a spawn error, Node reports close last. Releasing on the
    // stop request would let a new controller in before the old process exits.
    child.once("close", (code) => {
      release();
      if (mode.kind === "controls" && code === 42 && !stopped && mode.askProject) mode.askProject();
      else if (code !== 0 && !stopped && !display) notify(failed);
    });
    if (display) {
      const status = child.stdio?.[4];
      if (!(status instanceof NodeStream.Duplex)) return stop();
      status.on("error", stop);
      status.on("end", stop);
      display.attach(status);
      return;
    }
    const channel = child.stdio?.[3];
    if (ask && channel instanceof NodeStream.Duplex) detach = attachSelectionPipe(channel, ask);
  } catch {
    release();
    if (!stopped) notify(failed);
  }
}
