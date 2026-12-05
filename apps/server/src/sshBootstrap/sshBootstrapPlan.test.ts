// @effect-diagnostics-next-line nodeBuiltinImport:off - bash checks the script's syntax.
import * as NodeChildProcess from "node:child_process";
import { describe, expect, it } from "@effect/vitest";

import {
  ENROLMENT_PLACEHOLDER,
  parseSshTarget,
  redactCode,
  REMOTE_COMMAND,
  sshArguments,
  sshBootstrapPlan,
  sshBootstrapScript,
  sshRunOutcome,
} from "./sshBootstrapPlan.ts";

const context = {
  version: "1.1.43",
  brokerAddress: "https://m5.connect.test",
  coordinatorEnvironmentId: "env-m5",
  machineLabel: "M5",
};
const input = { host: "vps.example.com", user: "deploy", port: 2222, label: "Hetzner VPS" };

describe("Connect via SSH plan (1647)", () => {
  it("is the same every time for the same input, and holds no code", () => {
    const first = sshBootstrapPlan(input, context);
    const second = sshBootstrapPlan(input, context);
    expect(second).toEqual(first);
    expect(first.destination).toBe("deploy@vps.example.com:2222");
    expect(first.script).toContain(`ENROLMENT='${ENROLMENT_PLACEHOLDER}'`);
    expect(first.script).toContain('install.sh\\" --standalone --version $VERSION');
    expect(first.script).toContain("specwithcode provision --standalone --no-tailscale");
    expect(first.script).toContain('fleet invite --coordinator \\"$COORDINATOR\\" --via connect');
    expect(first.steps.map((step) => step.title)).toContain(
      "Install SpecWithCode, checked against the release's SHA256SUMS",
    );
    expect(first.notes.join(" ")).toContain("Allow workers stays off");
  });

  it("runs ssh without passwords, without a terminal and with strict host keys", () => {
    const args = sshArguments(parseSshTarget(input));
    expect(args).toEqual(
      expect.arrayContaining([
        "BatchMode=yes",
        "PasswordAuthentication=no",
        "KbdInteractiveAuthentication=no",
        "NumberOfPasswordPrompts=0",
        "StrictHostKeyChecking=yes",
      ]),
    );
    expect(args).not.toContain("-t");
    // Options end before the destination; the script itself never appears in the arguments.
    expect(args.slice(-3)).toEqual(["--", "vps.example.com", REMOTE_COMMAND]);
    expect(REMOTE_COMMAND).toContain("sudo -n");
  });

  it("refuses anything that could read as an ssh option or a second command", () => {
    for (const host of ["-oProxyCommand=sh", "a b", "host;rm", "$(id)", ""])
      expect(() => parseSshTarget({ host })).toThrow();
    expect(() => parseSshTarget({ host: "vps", user: "-l root" })).toThrow();
    expect(() => parseSshTarget({ host: "vps", port: 70000 })).toThrow();
    expect(parseSshTarget({ host: "my-alias" }).destination).toBe("my-alias");
    expect(parseSshTarget({ host: "[2001:db8::1]", user: "root" }).destination).toBe(
      "root@[2001:db8::1]",
    );
    // ssh takes an IPv6 address bare; the destination keeps brackets so a port reads apart.
    const v6 = parseSshTarget({ host: "2001:db8::1", port: 2222 });
    expect(v6.destination).toBe("[2001:db8::1]:2222");
    expect(sshArguments(v6).slice(-2, -1)).toEqual(["2001:db8::1"]);
    expect(sshArguments(parseSshTarget({ host: "[2001:db8::1]" })).at(-2)).toBe("2001:db8::1");
  });

  it("is safe to run again: it skips the install and joins again", () => {
    const script = sshBootstrapScript(
      { key: "ssh-1a2b3c4d", label: "VPS", enrolmentCode: "code-0123456789abcdef" },
      context,
    );
    expect(script).toContain("if ! as_user 'command -v specwithcode >/dev/null'; then");
    expect(script).toContain('if [ "$WAKE" = "0" ]; then');
    expect(script).not.toContain('[ ! -f "$MARKER" ]');
    // Read whole before it runs, so apt-get or curl can never eat the rest of the script.
    expect(script.trimEnd().endsWith("main </dev/null")).toBe(true);
    // It grants no worker access: the only fleet step is the invitation line.
    expect(script).not.toMatch(/allow[- ]?workers|workers? (?:grant|allow|start)/i);
    expect(script).not.toMatch(/password/i);
    // A host already linked keeps its link (it may be another account's): the run stops and says why.
    expect(script).toContain("SPECWITHCODE_UNSUPPORTED: this host is already linked");
    expect(script).not.toContain("RELINK");
    expect(script.indexOf("already linked")).toBeLessThan(script.indexOf("connect broker"));
    // The code never goes in a command line on the host, and the installer sits in a private folder.
    expect(script).toContain("--data-binary @-");
    expect(script).not.toContain('--data "$BODY"');
    expect(script).toContain("mktemp -d");
    expect(script).not.toContain("/tmp/specwithcode-install.sh");
    const dashed = sshBootstrapScript(
      { key: "ssh-1a2b3c4d", label: "--rm box", enrolmentCode: "code-0123456789abcdef" },
      context,
    );
    expect(dashed).toContain("LABEL='rm box'");
    // bash parses it without running anything.
    const parsed = NodeChildProcess.spawnSync("bash", ["-n"], { input: script, encoding: "utf8" });
    expect(parsed.stderr).toBe("");
    expect(parsed.status).toBe(0);
  });

  it("removes the code from anything shown or logged", () => {
    expect(redactCode("code=abc123 again abc123", "abc123")).toBe(
      `code=${ENROLMENT_PLACEHOLDER} again ${ENROLMENT_PLACEHOLDER}`,
    );
  });

  it("explains each way a run can stop", () => {
    expect(sshRunOutcome(0, "...\nSPECWITHCODE_READY\n")).toEqual({ kind: "ready" });
    expect(sshRunOutcome(0, "no marker")).toMatchObject({ kind: "failed" });
    expect(sshRunOutcome(1, "sudo: a password is required\n")).toMatchObject({
      detail: expect.stringContaining("the app never types one"),
    });
    expect(sshRunOutcome(255, "Host key verification failed.\n")).toMatchObject({
      detail: expect.stringContaining("Connect to it once in Terminal"),
    });
    expect(sshRunOutcome(255, "deploy@vps: Permission denied (publickey).\n")).toMatchObject({
      detail: expect.stringContaining("refused your SSH key"),
    });
    expect(
      sshRunOutcome(3, "SPECWITHCODE_UNSUPPORTED: this host has no apt-get. Use Debian.\n"),
    ).toMatchObject({ detail: "this host has no apt-get. Use Debian." });
  });
});
