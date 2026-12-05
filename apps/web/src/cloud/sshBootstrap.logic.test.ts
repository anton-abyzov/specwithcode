// @effect-diagnostics-next-line nodeBuiltinImport:off - bash checks the commands parse.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vite-plus/test";

import {
  CLAUDE_KEY_HELPER_STEPS,
  keyOverSshCommand,
  keyTransferPrompt,
  supportsSshBootstrap,
} from "./sshBootstrap.logic";
import { SNAPSHOT } from "./cloudEnvironments.testkit";

describe("Connect via SSH logic (1647)", () => {
  it("offers SSH only on a server that lists SSH hosts", () => {
    expect(supportsSshBootstrap(SNAPSHOT)).toBe(false);
    expect(supportsSshBootstrap({ ...SNAPSHOT, sshHosts: [] })).toBe(true);
    expect(supportsSshBootstrap(null)).toBe(false);
  });

  it("sends the key sealed with studio_file_transfer, never in the message", () => {
    const prompt = keyTransferPrompt("Hetzner VPS");
    expect(prompt).toContain("studio_file_transfer");
    expect(prompt).toContain('"/home/swc/.config/specwithcode/anthropic.key"');
    expect(prompt).toContain("Never read or print the key");
  });

  it("types the key at a hidden prompt over SSH with umask 077, as the worker user", () => {
    const command = keyOverSshCommand("root@vps.example.com:2222");
    expect(command.startsWith("ssh -t -p 2222 root@vps.example.com '")).toBe(true);
    const remote = command.slice(command.indexOf("'") + 1, -1);
    expect(remote).toContain("sudo -u swc bash -c");
    expect(remote).toContain("umask 077");
    expect(remote).toContain("read -rs K");
    // The remote shell parses it, and so does the inner one.
    expect(spawnSync("bash", ["-n"], { input: remote, encoding: "utf8" }).status).toBe(0);
    const inner = /bash -c "(.*)"$/.exec(remote)![1]!.replace(/\\(["$])/g, "$1");
    expect(spawnSync("bash", ["-n"], { input: inner, encoding: "utf8" }).status).toBe(0);
    expect(inner).toContain('printf "%s\\n" "$K" > ~/.config/specwithcode/anthropic.key');
    expect(keyOverSshCommand("my-alias")).toMatch(/^ssh -t my-alias '/);
    expect(keyOverSshCommand("root@[2001:db8::1]:2222")).toMatch(
      /^ssh -t -p 2222 root@2001:db8::1 '/,
    );
    expect(keyOverSshCommand("root@[2001:db8::1]")).toMatch(/^ssh -t root@2001:db8::1 '/);
  });

  it("points Claude Code at the key file with apiKeyHelper, so nothing is signed in", () => {
    expect(CLAUDE_KEY_HELPER_STEPS).toContain('"apiKeyHelper"');
    expect(CLAUDE_KEY_HELPER_STEPS).not.toMatch(/claude (auth )?login/);
    const afterSudo = CLAUDE_KEY_HELPER_STEPS.split("\n").slice(1).join("\n");
    expect(spawnSync("bash", ["-n"], { input: afterSudo, encoding: "utf8" }).status).toBe(0);
  });
});
