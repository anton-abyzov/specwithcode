import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "vite-plus/test";

import {
  macBundleExecutable,
  makeDevelopmentEnvironmentScript,
  resolveMacBundleInfoPlistStrings,
  writeDevelopmentLauncherScript,
} from "./electron-launcher.mjs";

// oxlint-disable-next-line studio/no-global-process-runtime -- Launcher tests run outside Effect and depend on the actual host.
const hostPlatform = process.platform;

describe("electron development launcher", () => {
  it("names the microphone and speech recognition in the development app (1884 M-08)", () => {
    const strings = resolveMacBundleInfoPlistStrings("Persi Dev");
    // macOS ends a process that asks for either without its usage string.
    assert.match(strings.NSMicrophoneUsageDescription ?? "", /Persi Hands/);
    assert.match(strings.NSSpeechRecognitionUsageDescription ?? "", /on this Mac/);
  });

  it("uses captured values only as fallbacks for a live runner environment", () => {
    const environmentScript = makeDevelopmentEnvironmentScript({
      VITE_DEV_SERVER_URL: "http://127.0.0.1:8526",
      STUDIO_PORT: "16566",
      STUDIO_HOME: "/tmp/studio",
      STUDIO_OTLP_PROTOCOL: "http/protobuf",
    });

    assert.include(
      environmentScript,
      "if [ -z \"${VITE_DEV_SERVER_URL:-}\" ]; then export VITE_DEV_SERVER_URL='http://127.0.0.1:8526'; fi",
    );
    assert.include(
      environmentScript,
      "if [ -z \"${STUDIO_OTLP_PROTOCOL:-}\" ]; then export STUDIO_OTLP_PROTOCOL='http/protobuf'; fi",
    );
    assert.notInclude(environmentScript, "\nexport VITE_DEV_SERVER_URL=");
  });

  // The launcher is a macOS shell script; Windows has no execute mode bits.
  it.skipIf(hostPlatform === "win32")(
    "restores execute permissions on an unchanged launcher",
    () => {
      const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-launcher-"));
      const launcherPath = NodePath.join(directory, "launcher");
      try {
        writeDevelopmentLauncherScript(launcherPath, "/runtime/Electron");
        NodeFS.chmodSync(launcherPath, 0o644);

        assert.isFalse(writeDevelopmentLauncherScript(launcherPath, "/runtime/Electron"));
        assert.equal(NodeFS.statSync(launcherPath).mode & 0o777, 0o755);
      } finally {
        NodeFS.rmSync(directory, { recursive: true, force: true });
      }
    },
  );
});

it("binds preview permissions to the native host and preserves the ordinary protocol launcher", () => {
  assert.equal(macBundleExecutable("Launcher", true, true), "Electron");
  assert.equal(macBundleExecutable("Launcher", true, false), "Launcher");
  assert.equal(macBundleExecutable("Launcher", false, false), "Electron");
});
