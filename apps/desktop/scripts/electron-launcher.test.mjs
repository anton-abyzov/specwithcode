import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeVM from "node:vm";
import { assert, describe, it, vi } from "vite-plus/test";

import {
  macBundleExecutable,
  previewEnvironment,
  retireMacPreview,
  takePreviewRestart,
  watchPreviewRestarts,
  writePreviewEntry,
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
    assert.match(strings.NSMicrophoneUsageDescription ?? "", /Persi Jarvis/);
    assert.match(strings.NSScreenCaptureUsageDescription ?? "", /Persi Jarvis/);
    for (const text of Object.values(strings)) assert.notMatch(String(text), /Ask Persi/);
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

it("restarts a preview reopened by macOS once and retires only that launch", async () => {
  const env = {
    STUDIO_HOME: NodeOS.tmpdir(),
    VITE_DEV_SERVER_URL: "http://127.0.0.1:7013",
    STUDIO_PORT: "5099",
    UNRELATED: "do not copy",
  };
  const environment = previewEnvironment(env);
  assert.equal(environment.STUDIO_HOME, env.STUDIO_HOME);
  assert.notProperty(environment, "UNRELATED");
  assert.throws(() => previewEnvironment({ ...env, STUDIO_HOME: "" }));
  assert.throws(() => previewEnvironment({ ...env, VITE_DEV_SERVER_URL: "https://example.org/" }));
  const tmp = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "hands-entry-"));
  try {
    const envPath = NodePath.join(tmp, "preview.json");
    writePreviewEntry(tmp, tmp, envPath);
    const files = NodePath.join(tmp, "Contents", "Resources", "app");
    const { main } = JSON.parse(NodeFS.readFileSync(NodePath.join(files, "package.json"), "utf8"));
    const entry = NodeFS.readFileSync(NodePath.join(files, main), "utf8");
    assert.include(entry, JSON.stringify(envPath));
    assert.include(entry, "dist-electron/main.cjs");
    assert.notInclude(entry, "do not copy");

    // No open -W child survives a system reopen. Run the actual bootstrap
    // with a fake Electron app, then request the in-app restart.
    const quit = vi.fn();
    let onQuit, checkOwner;
    const app = {
      exit: vi.fn(),
      setAppPath: vi.fn(),
      quit,
      on(event, callback) {
        if (event === "quit") onQuit = callback;
      },
    };
    const save = (launch) =>
      NodeFS.writeFileSync(envPath, JSON.stringify({ runner: 42, launch, environment }));
    save("first");
    const sandbox = {
      require(name) {
        if (name === "node:fs") return NodeFS;
        if (name === "electron") return { app };
        assert.equal(name, tmp + "/dist-electron/main.cjs");
      },
      process: { kill: vi.fn(), chdir: vi.fn(), env: {} },
      setInterval(callback) {
        checkOwner = callback;
        return { unref() {} };
      },
      clearInterval: vi.fn(),
    };
    NodeVM.runInNewContext(entry, sandbox);
    assert.equal(sandbox.process.env.STUDIO_HOME, env.STUDIO_HOME);
    checkOwner();
    assert.equal(quit.mock.calls.length, 0);
    const restart = vi.fn();
    // The marker can exist before the watcher takes its initial stat, and
    // open -W can detach after the write without any further file changes.
    onQuit({}, 75);
    let detached = false;
    vi.useFakeTimers();
    const watcher = watchPreviewRestarts(() => detached, restart, envPath, "first");
    try {
      await vi.advanceTimersByTimeAsync(500);
      assert.equal(restart.mock.calls.length, 0);
      detached = true;
      await vi.advanceTimersByTimeAsync(750);
      assert.equal(restart.mock.calls.length, 1);
      assert.isFalse(takePreviewRestart(envPath, "first"));
      // A stale preview cannot consume the current runner's restart or
      // keep running after the runner hands off to the next launch.
      NodeVM.runInNewContext(entry, { ...sandbox });
      save("second");
      checkOwner();
      assert.equal(quit.mock.calls.length, 1);
      onQuit({}, 75);
      assert.isFalse(NodeFS.existsSync(envPath + ".restart"));
      NodeFS.writeFileSync(envPath + ".restart", "second");
      assert.isFalse(takePreviewRestart(envPath, "first"));
      assert.isTrue(takePreviewRestart(envPath, "second"));
      // LaunchServices may reopen the app during the gap between builds.
      NodeFS.writeFileSync(envPath, "{}");
      const loads = app.setAppPath.mock.calls.length;
      NodeVM.runInNewContext(entry, { ...sandbox });
      NodeFS.writeFileSync(envPath, "null");
      NodeVM.runInNewContext(entry, { ...sandbox });
      assert.deepEqual(app.exit.mock.calls, [[0], [0]]);
      assert.equal(app.setAppPath.mock.calls.length, loads);
    } finally {
      watcher.close();
      vi.useRealTimers();
    }
  } finally {
    NodeFS.rmSync(tmp, { recursive: true, force: true });
  }
});

it("revokes the previous preview before waiting for both the app and its backend", async () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "preview-exit-"));
  try {
    const envPath = NodePath.join(root, "preview.json");
    const executable = NodePath.join(root, "Persi (Dev).app/Contents/MacOS/Electron");
    // A live owner of the preview keeps its launch. Use the test process
    // parent for the read-only liveness check, never a made-up PID.
    const active = JSON.stringify({ launch: "owned", runner: process.ppid });
    NodeFS.writeFileSync(envPath, active);
    assert.isFalse(
      await retireMacPreview({ envPath, executable, list: () => "other", timeoutMs: 0 }),
    );
    assert.equal(NodeFS.readFileSync(envPath, "utf8"), active);
    NodeFS.writeFileSync(envPath, JSON.stringify({ launch: "old", runner: process.pid }));
    const processes = [executable + "\n" + executable, executable, executable + " Helper"];
    const list = vi.fn(() => {
      assert.isUndefined(JSON.parse(NodeFS.readFileSync(envPath, "utf8")).launch);
      return processes.shift();
    });
    assert.isTrue(await retireMacPreview({ envPath, executable, list, pause: async () => {} }));
    assert.equal(list.mock.calls.length, 3);
    assert.isFalse(
      await retireMacPreview({ envPath, executable, list: () => executable, timeoutMs: 0 }),
    );
    assert.isFalse(
      await retireMacPreview({
        envPath,
        executable,
        list: () => {
          throw new Error("unavailable");
        },
        timeoutMs: 0,
      }),
    );
  } finally {
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
});
