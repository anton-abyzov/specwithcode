/**
 * Connect via SSH (1647): what this machine runs to turn a Linux host the owner
 * reaches over SSH into a fleet worker. Pure, so the plan the person reads is the
 * plan that runs, and the same input always gives the same plan.
 *
 * - The system `ssh` runs with `BatchMode=yes`, password and keyboard prompts off
 *   and strict host keys: the owner's own keys, agent or `~/.ssh/config` sign in,
 *   no password is ever asked for or kept, and an unknown host key is refused.
 * - The script and its single-use enrolment code go over standard input, never in
 *   the command line, and every log and plan shows the code as a placeholder.
 * - The script is the 1648 first-boot script in its `ssh` form: it installs the
 *   release (checked against its SHA256SUMS by the installer), runs
 *   `specwithcode provision`, links through this machine with the enrolment code
 *   and runs `fleet invite --coordinator <this machine>`. It grants no worker
 *   access: Allow workers stays the owner's choice in Settings > Machines.
 */
import type { SshBootstrapInput, SshBootstrapPlan } from "@specweave-studio/contracts";

import { buildCloudInit, type CloudInitInput } from "../cloudEnvironments/cloudInit.ts";

/** Shown wherever the real single-use code would be. */
export const ENROLMENT_PLACEHOLDER = "SINGLE-USE-CODE-MADE-WHEN-YOU-RUN-IT";
/** The key the plan shows; the run uses its host's own record key. */
const PLAN_KEY = "ssh-host";

const HOST =
  /^(?:[A-Za-z0-9_](?:[A-Za-z0-9_.-]{0,252})|\[[0-9A-Fa-f:.]{2,45}\]|[0-9A-Fa-f:]{2,45})$/;
const USER = /^[A-Za-z_][A-Za-z0-9_.-]{0,63}$/;

export class SshTargetError extends Error {}

export interface SshTarget {
  /** As `ssh` takes it: an IPv6 address without brackets. */
  readonly host: string;
  readonly user: string | null;
  readonly port: number | null;
  /** `user@host:port` as the person reads it. */
  readonly destination: string;
}

/** Checks the host, user and port; nothing that could read as an ssh option gets through. */
export function parseSshTarget(
  input: Pick<SshBootstrapInput, "host" | "user" | "port">,
): SshTarget {
  const host = input.host.trim();
  const user = input.user?.trim() || null;
  if (!HOST.test(host) || host.startsWith("-"))
    throw new SshTargetError(
      "Give a host name, an address or an alias from ~/.ssh/config, with no spaces or options.",
    );
  if (user !== null && !USER.test(user))
    throw new SshTargetError("Give a user name of letters, digits, dots, dashes or underscores.");
  const port = input.port ?? null;
  if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535))
    throw new SshTargetError("Give a port between 1 and 65535.");
  // `ssh` takes an IPv6 address bare; the person reads it in brackets, so a port reads apart.
  const bare = host.replace(/^\[(.*)\]$/, "$1");
  const shown = bare.includes(":") ? `[${bare}]` : bare;
  const where = user === null ? shown : `${user}@${shown}`;
  return {
    host: bare,
    user,
    port,
    destination: port === null || port === 22 ? where : `${where}:${port}`,
  };
}

/**
 * The remote command: root runs the script itself; any other user through `sudo -n`,
 * which fails rather than ask for a password.
 */
export const REMOTE_COMMAND =
  'if [ "$(id -u)" -eq 0 ]; then exec bash -s; else exec sudo -n bash -s; fi';

/** The arguments for the system `ssh`, destination last; the script goes over stdin. */
export function sshArguments(target: SshTarget): string[] {
  return [
    "-o",
    "BatchMode=yes",
    "-o",
    "PasswordAuthentication=no",
    "-o",
    "KbdInteractiveAuthentication=no",
    "-o",
    "NumberOfPasswordPrompts=0",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "ConnectTimeout=15",
    "-o",
    "ServerAliveInterval=30",
    ...(target.port === null ? [] : ["-p", String(target.port)]),
    ...(target.user === null ? [] : ["-l", target.user]),
    "--",
    target.host,
    REMOTE_COMMAND,
  ];
}

export interface SshScriptContext {
  readonly version: string;
  readonly brokerAddress: string;
  readonly coordinatorEnvironmentId: string;
  readonly releaseBaseUrl?: string;
}

/** The script for one run, holding that run's single-use code. */
export function sshBootstrapScript(
  input: { readonly key: string; readonly label: string; readonly enrolmentCode: string },
  context: SshScriptContext,
): string {
  const options: CloudInitInput = {
    environmentKey: input.key,
    brokerAddress: context.brokerAddress,
    enrolmentCode: input.enrolmentCode,
    coordinatorEnvironmentId: context.coordinatorEnvironmentId,
    label: input.label,
    wake: false,
    version: context.version,
    origin: "ssh",
    ...(context.releaseBaseUrl === undefined ? {} : { releaseBaseUrl: context.releaseBaseUrl }),
  };
  return buildCloudInit(options);
}

/** Removes a code from text that leaves this machine's memory (logs, answers). */
export function redactCode(text: string, code: string): string {
  return code.length === 0 ? text : text.split(code).join(ENROLMENT_PLACEHOLDER);
}

/** The plan for the person to read before anything runs. */
export function sshBootstrapPlan(
  input: SshBootstrapInput,
  context: SshScriptContext & { readonly machineLabel: string },
): SshBootstrapPlan {
  const target = parseSshTarget(input);
  const label = input.label.trim() || target.host;
  // Built with the placeholder itself, so the plan never holds a code and is the same each time.
  const script = sshBootstrapScript(
    { key: PLAN_KEY, label, enrolmentCode: ENROLMENT_PLACEHOLDER },
    context,
  );
  return {
    destination: target.destination,
    sshCommand: ["ssh", ...sshArguments(target)],
    steps: [
      {
        title: "Sign in with your own SSH key",
        command: `ssh ${target.destination} (BatchMode: no password prompt; an unknown host key is refused)`,
      },
      {
        title: "Check the host",
        command: "Ubuntu or Debian with systemd; root, or sudo without a password",
      },
      {
        title: "Install SpecWithCode, checked against the release's SHA256SUMS",
        command: `install.sh --standalone --version ${context.version} (as the user swc)`,
      },
      {
        title: "Install the worker tools",
        command: "specwithcode provision --standalone --no-tailscale",
      },
      {
        title: `Link through ${context.machineLabel} with a single-use code (30 minutes)`,
        command:
          "specwithcode connect broker --url <this machine's Connect address> --code-file <file only swc reads>",
      },
      {
        title: `Join ${context.machineLabel}'s fleet`,
        command: `specwithcode fleet invite --coordinator ${context.coordinatorEnvironmentId} --via connect`,
      },
    ],
    script,
    version: context.version,
    notes: [
      "No password is asked for or kept: your SSH key, agent or ~/.ssh/config signs in. Connect to the host once in Terminal first if its key is new to this machine.",
      "Allow workers stays off. Turn it on for this machine in Settings > Machines when you want work to run there.",
      "On a rented server, give the agents API keys rather than subscription sign-ins (docs/user/linux-worker.md).",
      "Running it again repairs a setup that stopped before it linked: the install is skipped. A host already linked to SpecWithCode Connect is left as it is, with what to do.",
    ],
  };
}

export type SshRunOutcome =
  | { readonly kind: "ready" }
  | { readonly kind: "failed"; readonly detail: string };

/** What a finished SSH run means, from its exit code and output. */
export function sshRunOutcome(exitCode: number | null, output: string): SshRunOutcome {
  if (exitCode === 0 && output.includes("SPECWITHCODE_READY")) return { kind: "ready" };
  const unsupported = /SPECWITHCODE_UNSUPPORTED: (.+)/.exec(output);
  if (unsupported) return { kind: "failed", detail: unsupported[1]!.trim() };
  if (/sudo: (?:a password is required|a terminal is required)/.test(output))
    return {
      kind: "failed",
      detail:
        "sudo on the host needs a password, and the app never types one. Connect as root, or allow this user sudo without a password, then run it again.",
    };
  if (/Host key verification failed|REMOTE HOST IDENTIFICATION HAS CHANGED/.test(output))
    return {
      kind: "failed",
      detail:
        "The host's key is not known to this machine (or it changed). Connect to it once in Terminal with ssh and check the key, then run it again.",
    };
  if (/Permission denied \(/.test(output))
    return {
      kind: "failed",
      detail:
        "The host refused your SSH key. Add your public key to the host's ~/.ssh/authorized_keys, or name the key for this host in ~/.ssh/config.",
    };
  if (
    /Could not resolve hostname|Connection refused|Connection timed out|No route to host/.test(
      output,
    )
  )
    return { kind: "failed", detail: "This machine could not reach the host over SSH." };
  return {
    kind: "failed",
    detail: `The setup stopped (exit ${exitCode ?? "none"}). Its output is below and in /var/log/specwithcode-ssh.log on the host.`,
  };
}
