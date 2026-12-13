// @effect-diagnostics-next-line nodeBuiltinImport:off -- The guard script is run for real against temporary bundles.
import * as NodeChildProcess from "node:child_process";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The guard script is run for real against temporary bundles.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The guard script is run for real against temporary bundles.
import * as NodePath from "node:path";

import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import { describe, expect, it } from "vite-plus/test";

import {
  planRelaunchGuard,
  RELAUNCH_GUARD_SCRIPT,
  relaunchCandidates,
  startUpdateRelaunchGuard,
} from "./macUpdateRelaunchGuard.ts";

describe("relaunch candidates after a Squirrel.Mac install", () => {
  it("tries the new name first when an update renames SpecWithCode.app", () => {
    expect(relaunchCandidates("/Applications/SpecWithCode.app")).toEqual([
      "/Applications/Persi.app",
      "/Applications/SpecWithCode.app",
    ]);
  });

  it("keeps the nightly channel to its own names", () => {
    expect(relaunchCandidates("/Applications/SpecWithCode (Nightly).app")).toEqual([
      "/Applications/Persi (Nightly).app",
      "/Applications/SpecWithCode (Nightly).app",
    ]);
  });

  it("covers an update that carries an earlier name back over Persi.app", () => {
    expect(relaunchCandidates("/Applications/Persi.app")).toEqual([
      "/Applications/Persi.app",
      "/Applications/SpecWeave Studio (Alpha).app",
      "/Applications/SpecWithCode.app",
    ]);
  });

  it("leaves a name the user chose as the only candidate", () => {
    expect(relaunchCandidates("/Users/me/Apps/My Persi.app")).toEqual([
      "/Users/me/Apps/My Persi.app",
    ]);
  });
});

describe("planRelaunchGuard", () => {
  const base = {
    platform: "darwin" as const,
    isPackaged: true,
    execPath: "/Applications/SpecWithCode.app/Contents/MacOS/SpecWithCode",
    isForceRunAfter: true,
  };

  it("guards a packaged macOS install that asked for a relaunch", () => {
    expect(planRelaunchGuard(base)).toEqual({
      kind: "guard",
      current: "/Applications/SpecWithCode.app",
      candidates: ["/Applications/Persi.app", "/Applications/SpecWithCode.app"],
    });
  });

  it("does nothing elsewhere, in development, or when no relaunch was asked", () => {
    expect(planRelaunchGuard({ ...base, platform: "linux" }).kind).toBe("skip");
    expect(planRelaunchGuard({ ...base, isPackaged: false }).kind).toBe("skip");
    expect(planRelaunchGuard({ ...base, isForceRunAfter: false }).kind).toBe("skip");
    expect(planRelaunchGuard({ ...base, execPath: "/usr/local/bin/node" }).kind).toBe("skip");
  });

  it("starts the guard detached with the pid, grace and candidates", () => {
    const workDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "relaunch-guard-"));
    const calls: Array<{ args: ReadonlyArray<string>; detached: unknown }> = [];
    const spawn = ((
      _command: string,
      args: ReadonlyArray<string>,
      options: { detached?: unknown },
    ) => {
      calls.push({ args, detached: options.detached });
      return { unref: () => undefined };
    }) as unknown as typeof NodeChildProcess.spawn;
    try {
      startUpdateRelaunchGuard({
        ...base,
        pid: 4242,
        workDir,
        spawn,
        bundleId: "com.specweave.studio",
      });
      expect(calls).toHaveLength(1);
      expect(calls[0]?.detached).toBe(true);
      expect(calls[0]?.args.slice(1)).toEqual([
        "4242",
        "180",
        "600",
        "/usr/bin/open",
        "com.specweave.studio",
        "/Applications/Persi.app",
        "/Applications/SpecWithCode.app",
      ]);
      expect(NodeFS.readFileSync(calls[0]?.args[0] ?? "", "utf8")).toBe(RELAUNCH_GUARD_SCRIPT);
    } finally {
      NodeFS.rmSync(workDir, { recursive: true, force: true });
    }
  });
});

describe.skipIf(HostProcessPlatform.defaultValue() === "win32")("RELAUNCH_GUARD_SCRIPT", () => {
  const exitedPid = (): number => {
    const child = NodeChildProcess.spawnSync("/bin/sh", ["-c", "echo $$"], { encoding: "utf8" });
    return Number(child.stdout.trim());
  };

  /** Runs the guard against bundles in a temporary folder, with no grace and no ShipIt wait. */
  const runGuard = (input: { readonly existing: ReadonlyArray<string>; readonly pid?: number }) => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "relaunch-guard-run-"));
    for (const name of input.existing) NodeFS.mkdirSync(NodePath.join(dir, name));
    const script = NodePath.join(dir, "guard.sh");
    const opener = NodePath.join(dir, "open.sh");
    const opened = NodePath.join(dir, "opened");
    NodeFS.writeFileSync(script, RELAUNCH_GUARD_SCRIPT, { mode: 0o700 });
    NodeFS.writeFileSync(opener, `#!/bin/sh\necho "$@" > '${opened}'\n`, { mode: 0o700 });
    const result = NodeChildProcess.spawnSync("/bin/sh", [
      script,
      String(input.pid ?? exitedPid()),
      "0",
      "0",
      opener,
      "",
      NodePath.join(dir, "Persi.app"),
      NodePath.join(dir, "SpecWithCode.app"),
    ]);
    const openedPath = NodeFS.existsSync(opened)
      ? NodeFS.readFileSync(opened, "utf8").trim()
      : null;
    NodeFS.rmSync(dir, { recursive: true, force: true });
    return { dir, status: result.status, openedPath };
  };

  it("opens the renamed bundle when Squirrel.Mac did not relaunch it", () => {
    const run = runGuard({ existing: ["Persi.app"] });
    expect(run.status).toBe(0);
    expect(run.openedPath).toBe(NodePath.join(run.dir, "Persi.app"));
  });

  it("falls back to the old path when the install left the bundle there", () => {
    const run = runGuard({ existing: ["SpecWithCode.app"] });
    expect(run.status).toBe(0);
    expect(run.openedPath).toBe(NodePath.join(run.dir, "SpecWithCode.app"));
  });

  it("opens nothing when no bundle exists", () => {
    const run = runGuard({ existing: [] });
    expect(run.status).toBe(1);
    expect(run.openedPath).toBeNull();
  });
});
