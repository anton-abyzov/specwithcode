/**
 * The places device setup can open on this machine: Xcode, its App Store
 * page, Android Studio and its download page. The list is fixed here; a
 * request names a target and never carries a web address or a path.
 */
import {
  DEVICE_SETUP_TARGET_LINKS,
  DEVICE_SETUP_TARGETS,
  isDeviceSetupTarget,
  type DeviceOpenSetupTargetResult,
  type DeviceSetupTarget,
} from "@specweave-studio/contracts";
import { HostProcessEnvironment, HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import * as ProcessRunner from "../processRunner.ts";

export interface SetupTargetCommand {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
}

const hasDesktop = (platform: NodeJS.Platform, environment: NodeJS.ProcessEnv) =>
  platform === "darwin" ||
  platform === "win32" ||
  Boolean(environment.DISPLAY?.trim() || environment.WAYLAND_DISPLAY?.trim());

const openLink = (platform: NodeJS.Platform, link: string): SetupTargetCommand =>
  platform === "darwin"
    ? { command: "open", args: [link] }
    : platform === "win32"
      ? { command: "rundll32", args: ["url.dll,FileProtocolHandler", link] }
      : { command: "xdg-open", args: [link] };

/** The command that opens a target here, or null when this machine cannot open it. */
export function setupTargetCommand(
  target: DeviceSetupTarget,
  platform: NodeJS.Platform,
  environment: NodeJS.ProcessEnv,
): SetupTargetCommand | null {
  if (!hasDesktop(platform, environment)) return null;
  switch (target) {
    case "xcode_app_store":
      // The App Store and Xcode exist only on a Mac.
      return platform === "darwin"
        ? { command: "open", args: ["macappstore://apps.apple.com/app/xcode/id497799835"] }
        : null;
    case "xcode":
      return platform === "darwin" ? { command: "open", args: ["-a", "Xcode"] } : null;
    case "android_studio":
      // Elsewhere Android Studio has no one known place to start it from.
      return platform === "darwin" ? { command: "open", args: ["-a", "Android Studio"] } : null;
    case "android_studio_download":
      return openLink(platform, DEVICE_SETUP_TARGET_LINKS.android_studio_download!);
  }
}

/** The targets this machine can open, for the state a client reads. */
export const openableSetupTargets = (
  platform: NodeJS.Platform,
  environment: NodeJS.ProcessEnv,
): ReadonlyArray<DeviceSetupTarget> =>
  DEVICE_SETUP_TARGETS.filter(
    (target) => setupTargetCommand(target, platform, environment) !== null,
  );

/** Opens a named target. A name off the list starts nothing. */
export const openSetupTarget = Effect.fn("deviceSetupTargets.openSetupTarget")(function* (
  target: string,
): Effect.fn.Return<DeviceOpenSetupTargetResult, never, ProcessRunner.ProcessRunner> {
  if (!isDeviceSetupTarget(target)) return { opened: false, refused: "unknown_target" };
  const command = setupTargetCommand(
    target,
    yield* HostProcessPlatform,
    yield* HostProcessEnvironment,
  );
  if (!command) return { opened: false, refused: "cannot_open" };
  const runner = yield* ProcessRunner.ProcessRunner;
  const result = yield* runner
    .run({
      command: command.command,
      args: command.args,
      timeout: Duration.seconds(10),
      timeoutBehavior: "timedOutResult",
      maxOutputBytes: 4096,
      outputMode: "truncate",
    })
    .pipe(Effect.option);
  return result._tag === "Some" && !result.value.timedOut && result.value.code === 0
    ? { opened: true }
    : { opened: false, refused: "failed" };
});
