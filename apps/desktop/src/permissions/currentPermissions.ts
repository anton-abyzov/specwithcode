// @effect-diagnostics nodeBuiltinImport:off -- The grant is read in a child process of the app.
/**
 * This Mac's current Screen Recording and Accessibility grants, shared by computer use and the
 * screen-share host so neither imports the other (1490 AC-10).
 */
import type { ComputerUsePermissions } from "@specweave-studio/contracts";
import * as NodeChildProcess from "node:child_process";
import * as Electron from "electron";

// The main process reads Screen Recording once at launch (CGPreflightScreenCaptureAccess
// caches it), so a grant made later reads as missing until the app reopens. A new child
// process has the app's identity and reads the current grant; screencapture and osascript,
// which perform the actions, are such children too.
const PERMISSION_PROBE_SCRIPT = `
ObjC.import("CoreGraphics");
ObjC.import("ApplicationServices");
ObjC.bindFunction("CGPreflightScreenCaptureAccess", ["bool", []]);
ObjC.bindFunction("AXIsProcessTrusted", ["bool", []]);
JSON.stringify({ screenRecording: $.CGPreflightScreenCaptureAccess(), accessibility: $.AXIsProcessTrusted() });`;

const PROBE_TIMEOUT_MS = 5_000;

function launchPermissions(): ComputerUsePermissions {
  return {
    screenRecording: Electron.systemPreferences.getMediaAccessStatus("screen") === "granted",
    accessibility: Electron.systemPreferences.isTrustedAccessibilityClient(false),
  };
}

const probe = () =>
  new Promise<string>((resolve, reject) => {
    NodeChildProcess.execFile(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", PERMISSION_PROBE_SCRIPT],
      { timeout: PROBE_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });

/** The app's current grants, including ones made after it launched. */
export async function currentPermissions(): Promise<ComputerUsePermissions> {
  const known = launchPermissions();
  if (known.screenRecording && known.accessibility) return known;
  try {
    const probed = JSON.parse((await probe()).trim()) as Partial<ComputerUsePermissions>;
    return {
      screenRecording: known.screenRecording || probed.screenRecording === true,
      accessibility: known.accessibility || probed.accessibility === true,
    };
  } catch {
    return known;
  }
}
