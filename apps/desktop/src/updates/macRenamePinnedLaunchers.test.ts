// @effect-diagnostics-next-line nodeBuiltinImport:off -- Real files in a temporary folder, like macSelfInstall.test.ts.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Real files in a temporary folder, like macSelfInstall.test.ts.
import * as NodePath from "node:path";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  repairPinnedLaunchersAfterRename,
  staleLauncherTarget,
} from "./macRenamePinnedLaunchers.ts";

// What releases up to 1.1.x wrote when the service was installed from the bundled command.
const launcher = (program: string) =>
  [
    "#!/bin/sh",
    "# specwithcode-install launcher: runs this release with the Node.js the installer chose.",
    'STUDIO_CLI_NAME="${0##*/}"',
    "export STUDIO_CLI_NAME",
    "ELECTRON_RUN_AS_NODE=1",
    "export ELECTRON_RUN_AS_NODE",
    'STUDIO_BUNDLE_DIR="$(dirname -- "$(readlink -f -- "$0")")"',
    `exec '${program}' "$STUDIO_BUNDLE_DIR/bin.mjs" "$@"`,
    "",
  ].join("\n");

const OLD = "/Applications/SpecWithCode.app/Contents/MacOS/SpecWithCode";
const current = "/Applications/Persi.app";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) NodeFS.rmSync(root, { recursive: true, force: true });
});

describe("pinned service launchers after the rename", () => {
  it("finds a launcher whose program was this app under its earlier name", () => {
    const gone = () => false;
    expect(staleLauncherTarget({ script: launcher(OLD), current, exists: gone })).toBe(OLD);
    // Updated in place and not renamed yet: the bundle keeps its name, the executable does not.
    expect(
      staleLauncherTarget({
        script: launcher(OLD),
        current: "/Applications/SpecWithCode.app",
        exists: gone,
      }),
    ).toBe(OLD);
  });

  it("leaves a working program, a system Node.js and other apps alone", () => {
    const gone = () => false;
    expect(staleLauncherTarget({ script: launcher(OLD), current, exists: () => true })).toBeNull();
    for (const program of [
      "/usr/local/bin/node",
      "/Applications/Other.app/Contents/MacOS/Other",
      "/Users/me/Applications/SpecWithCode.app/Contents/MacOS/SpecWithCode",
      "/Applications/SpecWithCode (Nightly).app/Contents/MacOS/SpecWithCode (Nightly)",
    ]) {
      expect(staleLauncherTarget({ script: launcher(program), current, exists: gone })).toBeNull();
    }
    expect(
      staleLauncherTarget({ script: `#!/bin/sh\nexec '${OLD}' "$@"\n`, current, exists: gone }),
    ).toBeNull();
  });

  // A macOS launcher with POSIX modes; Windows has neither.
  it.skipIf(HostProcessPlatform.defaultValue() === "win32")(
    "rewrites only the stale launcher and keeps it executable",
    () => {
      const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "pinned-launchers-"));
      roots.push(root);
      const apps = NodePath.join(root, "Applications");
      const execPath = NodePath.join(apps, "Persi.app", "Contents", "MacOS", "Persi");
      const stale = NodePath.join(apps, "SpecWithCode.app", "Contents", "MacOS", "SpecWithCode");
      const write = (version: string, program: string) => {
        const dir = NodePath.join(root, "home", "runtime", "versions", version);
        NodeFS.mkdirSync(dir, { recursive: true });
        const file = NodePath.join(dir, "specweave-studio");
        NodeFS.writeFileSync(file, launcher(program));
        NodeFS.chmodSync(file, 0o755);
        return file;
      };
      const fromApp = write("1.1.66", stale);
      const fromNode = write("1.1.65", "/usr/local/bin/node");
      const input = {
        platform: "darwin" as const,
        isPackaged: true,
        execPath,
        baseDir: NodePath.join(root, "home"),
      };

      expect(repairPinnedLaunchersAfterRename(input)).toEqual([fromApp]);
      expect(NodeFS.readFileSync(fromApp, "utf8")).toBe(launcher(execPath));
      expect(NodeFS.statSync(fromApp).mode & 0o777).toBe(0o755);
      expect(NodeFS.readFileSync(fromNode, "utf8")).toBe(launcher("/usr/local/bin/node"));
      // The next launch has nothing left to do, and other platforms never look.
      NodeFS.mkdirSync(NodePath.dirname(execPath), { recursive: true });
      NodeFS.writeFileSync(execPath, "");
      expect(repairPinnedLaunchersAfterRename(input)).toEqual([]);
      expect(repairPinnedLaunchersAfterRename({ ...input, platform: "linux" })).toEqual([]);
    },
  );
});
