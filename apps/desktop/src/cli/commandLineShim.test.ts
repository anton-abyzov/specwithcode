// @effect-diagnostics globalDate:off -- Measures that the launcher and runner return promptly.
// @effect-diagnostics nodeBuiltinImport:off - Runs the shipped shell shim against a throwaway bundle layout.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { renderAppImageLauncher, SHIM_MARKER } from "./commandLineTool.ts";
import { makeNodeCommandLineToolHost } from "./commandLineToolHost.ts";

const IS_WINDOWS = HostProcessPlatform.defaultValue() === "win32";
const SHIM_DIR = NodePath.resolve(import.meta.dirname, "../../resources/cli");
const POSIX_SHIM = NodePath.join(SHIM_DIR, "specwithcode");
const WINDOWS_SHIM = NodePath.join(SHIM_DIR, "specwithcode.cmd");
const POSIX_PERSI_SHIM = NodePath.join(SHIM_DIR, "persi");
const WINDOWS_PERSI_SHIM = NodePath.join(SHIM_DIR, "persi.cmd");

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});

/** A bundle whose "executable" prints what it was started with. */
const fakeBundle = (
  layout: "mac" | "linux",
  executable: string,
  shim: string = POSIX_SHIM,
  extraExecutables: ReadonlyArray<string> = [],
) => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swc-shim-"));
  scratch.push(root);
  const bundle =
    layout === "mac" ? NodePath.join(root, "App.app", "Contents") : NodePath.join(root, "opt");
  const resources = NodePath.join(bundle, layout === "mac" ? "Resources" : "resources");
  NodeFS.mkdirSync(NodePath.join(resources, "cli"), { recursive: true });
  const exeDir = layout === "mac" ? NodePath.join(bundle, "MacOS") : bundle;
  NodeFS.mkdirSync(exeDir, { recursive: true });
  for (const name of [executable, ...extraExecutables])
    NodeFS.writeFileSync(
      NodePath.join(exeDir, name),
      `#!/bin/sh\nprintf "%s|" "${name}" "$ELECTRON_RUN_AS_NODE" "$STUDIO_CLI_NAME" "$@"\nexit 7\n`,
      { mode: 0o755 },
    );
  NodeFS.copyFileSync(shim, NodePath.join(resources, "cli", "specwithcode"));
  NodeFS.chmodSync(NodePath.join(resources, "cli", "specwithcode"), 0o755);
  // ~/.local/bin/specwithcode -> a relative link -> the shim, as a user might chain them.
  const bin = NodePath.join(root, "home", ".local", "bin");
  NodeFS.mkdirSync(bin, { recursive: true });
  NodeFS.symlinkSync(NodePath.join(resources, "cli", "specwithcode"), NodePath.join(bin, "inner"));
  NodeFS.symlinkSync("inner", NodePath.join(bin, "specwithcode"));
  return { command: NodePath.join(bin, "specwithcode"), resources: NodeFS.realpathSync(resources) };
};

const run = (command: string, args: string[]) =>
  NodeChildProcess.spawnSync(command, args, { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });

describe.skipIf(IS_WINDOWS)("POSIX shim", () => {
  it("runs the macOS bundle's executable on its own CLI through links, passing arguments and the exit code", () => {
    const { command, resources } = fakeBundle("mac", "SpecWithCode");
    const result = run(command, ["fleet", "invite", "a b"]);
    expect(result.status).toBe(7);
    expect(result.stdout).toBe(
      `SpecWithCode|1|specwithcode|${resources}/app.asar/apps/server/dist/bin.mjs|fleet|invite|a b|`,
    );
  });

  it("runs the Persi executable first, also inside a bundle an update has not renamed yet", () => {
    const { command } = fakeBundle("mac", "Persi", POSIX_SHIM, ["SpecWithCode"]);
    expect(run(command, ["--version"]).stdout).toMatch(/^Persi\|1\|specwithcode\|/);
    expect(run(fakeBundle("mac", "Persi (Nightly)").command, []).stdout).toMatch(
      /^Persi \(Nightly\)\|1\|specwithcode\|/,
    );
  });

  it("the persi shim runs the same executable and answers as persi", () => {
    const { command, resources } = fakeBundle("mac", "Persi", POSIX_PERSI_SHIM);
    expect(run(command, ["--version"]).stdout).toBe(
      `Persi|1|persi|${resources}/app.asar/apps/server/dist/bin.mjs|--version|`,
    );
    const linux = fakeBundle("linux", "specweave-studio-desktop", POSIX_PERSI_SHIM);
    expect(run(linux.command, []).stdout).toMatch(/^specweave-studio-desktop\|1\|persi\|/);
  });

  it("finds the Nightly executable", () => {
    const { command } = fakeBundle("mac", "SpecWithCode (Nightly)");
    expect(run(command, ["--version"]).stdout).toContain("--version|");
  });

  it("runs the Linux executable", () => {
    const { command, resources } = fakeBundle("linux", "specweave-studio-desktop");
    expect(run(command, ["--version"]).stdout).toBe(
      `specweave-studio-desktop|1|specwithcode|${resources}/app.asar/apps/server/dist/bin.mjs|--version|`,
    );
  });

  it("explains an incomplete app instead of failing silently", () => {
    const { command } = fakeBundle("linux", "something-else");
    const result = run(command, []);
    expect(result.status).toBe(127);
    expect(result.stderr).toContain("is incomplete");
  });
});

describe("shim files", () => {
  it("carry the marker the installer looks for", () => {
    for (const shim of [POSIX_SHIM, POSIX_PERSI_SHIM])
      expect(NodeFS.readFileSync(shim, "utf8")).toContain(`# ${SHIM_MARKER}\n`);
    for (const shim of [WINDOWS_SHIM, WINDOWS_PERSI_SHIM])
      expect(NodeFS.readFileSync(shim, "utf8")).toContain(`rem ${SHIM_MARKER}\r\n`);
  });

  it("the persi shims differ from the specwithcode ones only in the name they answer to", () => {
    const named = (file: string) =>
      NodeFS.readFileSync(file, "utf8").replaceAll("persi", "specwithcode");
    expect(named(POSIX_PERSI_SHIM)).toBe(NodeFS.readFileSync(POSIX_SHIM, "utf8"));
    expect(named(WINDOWS_PERSI_SHIM)).toBe(NodeFS.readFileSync(WINDOWS_SHIM, "utf8"));
    expect(NodeFS.readFileSync(WINDOWS_PERSI_SHIM, "utf8")).toContain(
      'set "STUDIO_CLI_NAME=persi"',
    );
    // Persi first, the earlier names after it.
    expect(NodeFS.readFileSync(WINDOWS_SHIM, "utf8")).toMatch(
      /Persi\.exe"\r\n.*Persi \(Nightly\)\.exe"\r\n.*SpecWithCode\.exe"\r\n.*SpecWithCode \(Nightly\)\.exe"/s,
    );
  });

  it.each([WINDOWS_SHIM, WINDOWS_PERSI_SHIM])(
    "the Windows shim %s uses CRLF, keeps its variables local and passes every argument",
    (shim) => {
      const text = NodeFS.readFileSync(shim, "utf8");
      expect(text.split("\r\n").every((line) => !line.includes("\n"))).toBe(true);
      expect(text).toContain("\r\nsetlocal\r\n");
      expect(text).toContain('set "STUDIO_DESKTOP_CLI_LAUNCHER=1"');
      expect(text).toContain(
        '"%SWC_EXE%" "%SWC_RESOURCES%\\server.asar\\apps\\server\\dist\\bin.mjs" %*',
      );
      // No parenthesised block: an install folder such as "Program Files (x86)" would end it early.
      expect(text).not.toMatch(/\(\r\n/);
    },
  );

  it.skipIf(IS_WINDOWS)("the POSIX shims are executable", () => {
    expect(NodeFS.statSync(POSIX_SHIM).mode & 0o111).not.toBe(0);
    expect(NodeFS.statSync(POSIX_PERSI_SHIM).mode & 0o111).not.toBe(0);
  });
});

describe.skipIf(IS_WINDOWS)("AppImage launcher", () => {
  /** A fake AppImage: `--appimage-mount` runs `mount` (a shell snippet) instead of FUSE. */
  const fakeAppImage = (mount: string) => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swc-appimage-"));
    scratch.push(root);
    const mounted = NodePath.join(root, "mounted");
    NodeFS.mkdirSync(NodePath.join(mounted, "resources", "cli"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(mounted, "resources", "cli", "specwithcode"),
      '#!/bin/sh\nprintf "%s|" "$@"\nexit 7\n',
      { mode: 0o755 },
    );
    const appImage = NodePath.join(root, "Spec With Code.AppImage");
    NodeFS.writeFileSync(
      appImage,
      `#!/bin/sh\n[ "$1" = --appimage-mount ] || exit 2\nMOUNTED='${mounted}'\n${mount}\n`,
      { mode: 0o755 },
    );
    const launcher = NodePath.join(root, "specwithcode");
    NodeFS.writeFileSync(launcher, renderAppImageLauncher(appImage), { mode: 0o755 });
    return { root, launcher };
  };
  const runLauncher = (launcher: string, args: string[]) =>
    NodeChildProcess.spawnSync(launcher, args, {
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin", SPECWITHCODE_MOUNT_WAIT: "20" },
      timeout: 20_000,
    });

  it("mounts, runs the shim inside with every argument and returns its exit code", () => {
    const { launcher } = fakeAppImage('echo "$MOUNTED"\nexec sleep 30');
    // Waiting on the mount would hit the 20 s spawn timeout and leave no exit status.
    const result = runLauncher(launcher, ["fleet", "a b", ""]);
    expect(result.status).toBe(7);
    expect(result.stdout).toBe("fleet|a b||");
  });

  it("gives up on a mount that never answers, with the FUSE hint", () => {
    const { launcher } = fakeAppImage("exec sleep 30");
    // Never giving up would hit the 20 s spawn timeout and leave no exit status.
    const result = runLauncher(launcher, ["--version"]);
    expect(result.status).toBe(127);
    expect(result.stderr).toContain("AppImages need FUSE");
  });
});

describe.skipIf(IS_WINDOWS)("running programs", () => {
  const host = makeNodeCommandLineToolHost({
    platform: HostProcessPlatform.defaultValue(),
    homeDirectory: NodeOS.tmpdir(),
    appVersion: "0.0.0",
    isPackaged: false,
    resourcesPath: NodeOS.tmpdir(),
  })!;

  it("answers when the program exits even if something it started holds the output open", async () => {
    // Waiting for the open output would end at the time limit with null, not this result.
    const result = await host.run("/bin/sh", ["-c", "printf hi; sleep 30 &"], {
      timeoutMs: 10_000,
    });
    expect(result).toMatchObject({ code: 0, stdout: "hi" });
  });

  it("stops at the time limit", async () => {
    // Ignoring the limit would wait out the 30 s sleep, past the project test timeout.
    expect(await host.run("/bin/sh", ["-c", "sleep 30"], { timeoutMs: 300 })).toBeNull();
  });
});
