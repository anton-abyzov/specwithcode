import { describe, expect, it } from "@effect/vitest";
import { DEVICE_SETUP_TARGETS } from "@specweave-studio/contracts";
import { HostProcessEnvironment, HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";

import * as ProcessRunner from "../processRunner.ts";
import { openableSetupTargets, openSetupTarget, setupTargetCommand } from "./deviceSetupTargets.ts";

const open = (
  target: string,
  platform: NodeJS.Platform,
  environment: NodeJS.ProcessEnv,
  code = 0,
) => {
  const runs: Array<{ command: string; args: ReadonlyArray<string> }> = [];
  return openSetupTarget(target).pipe(
    Effect.provideService(HostProcessPlatform, platform),
    Effect.provideService(HostProcessEnvironment, environment),
    Effect.provideService(ProcessRunner.ProcessRunner, {
      run: (input) =>
        Effect.sync(() => {
          runs.push({ command: input.command, args: input.args });
          return {
            stdout: "",
            stderr: "",
            code,
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            stdoutInvalidUtf8: false,
            stderrInvalidUtf8: false,
          } as never;
        }),
    } as ProcessRunner.ProcessRunner["Service"]),
    Effect.map((result) => ({ result, runs })),
  );
};

describe("device setup targets", () => {
  it.effect("refuses a target that is not on the list and starts nothing", () =>
    Effect.gen(function* () {
      for (const target of [
        "https://example.invalid/",
        "/Applications/Calculator.app",
        "xcode; rm -rf ~",
        "-a Terminal",
        "",
        "XCODE",
      ]) {
        const { result, runs } = yield* open(target, "darwin", {});
        expect(result).toEqual({ opened: false, refused: "unknown_target" });
        expect(runs).toEqual([]);
      }
    }),
  );

  it.effect("opens each named target on a Mac with a fixed command", () =>
    Effect.gen(function* () {
      const seen: Record<string, unknown> = {};
      for (const target of DEVICE_SETUP_TARGETS) {
        const { result, runs } = yield* open(target, "darwin", {});
        expect(result).toEqual({ opened: true });
        seen[target] = runs;
      }
      expect(seen).toEqual({
        xcode_app_store: [
          { command: "open", args: ["macappstore://apps.apple.com/app/xcode/id497799835"] },
        ],
        xcode: [{ command: "open", args: ["-a", "Xcode"] }],
        android_studio: [{ command: "open", args: ["-a", "Android Studio"] }],
        android_studio_download: [
          { command: "open", args: ["https://developer.android.com/studio"] },
        ],
      });
    }),
  );

  it.effect("says it cannot open on a machine without a desktop, and starts nothing", () =>
    Effect.gen(function* () {
      for (const target of DEVICE_SETUP_TARGETS) {
        const { result, runs } = yield* open(target, "linux", {});
        expect(result).toEqual({ opened: false, refused: "cannot_open" });
        expect(runs).toEqual([]);
      }
      expect(openableSetupTargets("linux", {})).toEqual([]);
    }),
  );

  it("offers only the download page off a Mac", () => {
    expect(openableSetupTargets("linux", { DISPLAY: ":0" })).toEqual(["android_studio_download"]);
    expect(openableSetupTargets("win32", {})).toEqual(["android_studio_download"]);
    expect(
      setupTargetCommand("android_studio_download", "linux", { WAYLAND_DISPLAY: "w" }),
    ).toEqual({ command: "xdg-open", args: ["https://developer.android.com/studio"] });
    expect(openableSetupTargets("darwin", {})).toEqual([...DEVICE_SETUP_TARGETS]);
  });

  it.effect("reports a failed start", () =>
    Effect.gen(function* () {
      const { result } = yield* open("xcode", "darwin", {}, 1);
      expect(result).toEqual({ opened: false, refused: "failed" });
    }),
  );
});
