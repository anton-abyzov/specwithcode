// @effect-diagnostics-next-line nodeBuiltinImport:off - the system ssh runs as a child process, its audit log is a private file.
import * as NodeChildProcess from "node:child_process";
// @effect-diagnostics-next-line nodeBuiltinImport:off - the audit log is a private file.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off - the audit log path.
import * as NodePath from "node:path";

import {
  CloudEnvironmentError,
  type CloudEnvironmentsSnapshot,
  type SshBootstrapInput,
  type SshBootstrapPlan,
  type SshHost,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import type { CloudEnvironmentCore } from "../cloudEnvironments/cloudEnvironmentCore.ts";
import {
  parseSshTarget,
  redactCode,
  sshArguments,
  sshBootstrapPlan,
  sshBootstrapScript,
  sshRunOutcome,
  SshTargetError,
} from "./sshBootstrapPlan.ts";

/**
 * Connect via SSH (1647) on this machine's server: shows the plan, then runs it
 * over the owner's SSH session in the background. The host joins through the
 * cloud environments' broker (`sshOpen`), so the record, link and fleet step are
 * the 1648 ones. Each run writes an audit log (`<stateDir>/ssh-bootstrap/<id>.log`,
 * owner-only) of the command, the script and the output, with the code removed.
 */
export interface SshRunner {
  /** Runs `ssh` with these arguments and the script on stdin; reports output as it comes. */
  readonly run: (input: {
    readonly args: ReadonlyArray<string>;
    readonly stdin: string;
    readonly onOutput: (text: string) => void;
  }) => Effect.Effect<{ readonly exitCode: number | null }>;
}

export interface SshBootstrapDeps {
  readonly core: CloudEnvironmentCore;
  readonly broker: Effect.Effect<{
    readonly address: string | null;
    readonly environmentId: string;
    readonly machineLabel: string;
  }>;
  readonly version: string;
  readonly runner: SshRunner;
  /** Where audit logs go; null keeps none (tests). */
  readonly auditDir: string | null;
  /** Starts the run after the call returns; its fiber, so Remove can stop it (null when run in place). */
  readonly background: (
    effect: Effect.Effect<void>,
  ) => Effect.Effect<Fiber.Fiber<unknown, unknown> | null>;
  readonly releaseBaseUrl?: string;
}

const LOG_TAIL = 8000;
const OUTPUT_MAX = 512 * 1024;
/** Output with no line end yet is flushed past this, keeping a tail no code could straddle. */
const PENDING_MAX = 64 * 1024;
const PENDING_KEEP = 512;

const invalid = (error: unknown) =>
  new CloudEnvironmentError({
    code: "invalid_state",
    reason: error instanceof SshTargetError ? error.message : "That SSH host cannot be used.",
  });

export function makeSshBootstrap(deps: SshBootstrapDeps) {
  /** Each host's output, code removed, while this server runs. */
  const outputs = new Map<string, string>();
  /** Runs in flight, so Remove stops the `ssh` process too. */
  const running = new Map<string, Fiber.Fiber<unknown, unknown>>();

  const context = Effect.gen(function* () {
    const broker = yield* deps.broker;
    if (broker.address === null)
      return yield* new CloudEnvironmentError({
        code: "no_broker",
        reason: `The host links through ${broker.machineLabel}, so turn on SpecWithCode Connect here first (Settings > Connect).`,
      });
    return {
      version: deps.version,
      brokerAddress: broker.address,
      coordinatorEnvironmentId: broker.environmentId,
      machineLabel: broker.machineLabel,
      ...(deps.releaseBaseUrl === undefined ? {} : { releaseBaseUrl: deps.releaseBaseUrl }),
    };
  });

  const plan = (input: SshBootstrapInput): Effect.Effect<SshBootstrapPlan, CloudEnvironmentError> =>
    Effect.gen(function* () {
      const ctx = yield* context;
      return yield* Effect.try({ try: () => sshBootstrapPlan(input, ctx), catch: invalid });
    });

  const audit = (id: string, text: string) =>
    deps.auditDir === null
      ? Effect.void
      : // A failed write is a failure the run ignores, never a defect that stops it.
        Effect.tryPromise(async () => {
          await NodeFSP.mkdir(deps.auditDir!, { recursive: true, mode: 0o700 });
          await NodeFSP.appendFile(NodePath.join(deps.auditDir!, `${id}.log`), text, {
            mode: 0o600,
          });
        }).pipe(Effect.ignore);

  const run = (input: SshBootstrapInput): Effect.Effect<SshHost, CloudEnvironmentError> =>
    Effect.gen(function* () {
      const target = yield* Effect.try({ try: () => parseSshTarget(input), catch: invalid });
      const ctx = yield* context;
      const label = input.label.trim() || target.host;
      const opened = yield* deps.core.sshOpen({ label, destination: target.destination });
      const code = opened.enrolmentCode;
      const id = opened.host.id;
      const script = sshBootstrapScript({ key: id, label, enrolmentCode: code }, ctx);
      const args = sshArguments(target);
      yield* audit(
        id,
        redactCode(
          [
            `== Connect via SSH ${id} (${label}) to ${target.destination}`,
            `$ ssh ${args.join(" ")}`,
            "== script (sent over standard input)",
            script,
            "== output",
            "",
          ].join("\n"),
          code,
        ),
      );
      outputs.set(id, "");
      let pending = "";
      // One write after another, so the log keeps the output's order.
      let written: Promise<void> = Promise.resolve();
      const take = (text: string) => {
        // Whole lines only, so a code is never split across two writes.
        pending += text;
        let end = pending.lastIndexOf("\n") + 1;
        if (end === 0 && pending.length > PENDING_MAX) end = pending.length - PENDING_KEEP;
        if (end === 0) return;
        const lines = redactCode(pending.slice(0, end), code);
        pending = pending.slice(end);
        outputs.set(id, ((outputs.get(id) ?? "") + lines).slice(-OUTPUT_MAX));
        written = written.then(() => Effect.runPromise(audit(id, lines))).catch(() => undefined);
      };
      const session = Effect.gen(function* () {
        const { exitCode } = yield* deps.runner.run({ args, stdin: script, onOutput: take });
        take("\n");
        yield* Effect.promise(() => written);
        const output = outputs.get(id) ?? "";
        const outcome = sshRunOutcome(exitCode, output);
        yield* audit(id, `== exit ${exitCode ?? "none"}: ${outcome.kind}\n`);
        yield* deps.core.sshRunEnded(id, {
          ok: outcome.kind === "ready",
          detail: outcome.kind === "failed" ? outcome.detail : null,
        });
      });
      const fiber = yield* deps.background(
        session.pipe(Effect.ensuring(Effect.sync(() => running.delete(id)))),
      );
      if (fiber !== null) running.set(id, fiber);
      return opened.host;
    });

  const withLogs = (snapshot: CloudEnvironmentsSnapshot): CloudEnvironmentsSnapshot =>
    snapshot.sshHosts === undefined
      ? snapshot
      : {
          ...snapshot,
          sshHosts: snapshot.sshHosts.map((host) => {
            const output = outputs.get(host.id);
            return output === undefined ? host : { ...host, logTail: output.slice(-LOG_TAIL) };
          }),
        };

  return {
    sshPlan: plan,
    sshRun: run,
    snapshot: Effect.map(deps.core.snapshot, withLogs),
    sshRemove: (id: string) =>
      Effect.gen(function* () {
        // Stops a setup still running there: its `ssh` process ends with it.
        const fiber = running.get(id);
        if (fiber !== undefined) yield* Fiber.interrupt(fiber);
        const snapshot = yield* deps.core.sshRemove(id);
        outputs.delete(id);
        return withLogs(snapshot);
      }),
  };
}

export type SshBootstrapMethods = ReturnType<typeof makeSshBootstrap>;

/** How long one setup may take: the host waits up to 32 minutes to link. */
const SSH_RUN_TIMEOUT_MS = 40 * 60_000;

/** The agent socket a launchd-started server does not inherit, from the login session. */
const agentSocket = (): string | undefined => {
  if (process.env.SSH_AUTH_SOCK) return process.env.SSH_AUTH_SOCK;
  if (process.platform !== "darwin") return undefined;
  try {
    const value = NodeChildProcess.execFileSync("launchctl", ["getenv", "SSH_AUTH_SOCK"], {
      encoding: "utf8",
      timeout: 5_000,
    }).trim();
    return value.length > 0 ? value : undefined;
  } catch {
    return undefined;
  }
};

/** The system `ssh`, with no terminal: it can never show a password prompt. */
export const nodeSshRunner: SshRunner = {
  run: ({ args, stdin, onOutput }) =>
    Effect.callback<{ readonly exitCode: number | null }>((resume) => {
      const socket = agentSocket();
      const child = NodeChildProcess.spawn("ssh", [...args], {
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          ...process.env,
          ...(socket === undefined ? {} : { SSH_AUTH_SOCK: socket }),
          // Never a helper that could ask for a password.
          SSH_ASKPASS: "",
          SSH_ASKPASS_REQUIRE: "never",
          DISPLAY: "",
        },
        detached: false,
      });
      // @effect-diagnostics-next-line globalTimersInEffect:off - the child process's own deadline.
      const timer = setTimeout(() => child.kill("SIGTERM"), SSH_RUN_TIMEOUT_MS);
      child.stdout.setEncoding("utf8").on("data", onOutput);
      child.stderr.setEncoding("utf8").on("data", onOutput);
      child.on("error", (error) => {
        onOutput(`ssh could not start: ${error.message}\n`);
      });
      child.on("close", (exitCode) => {
        clearTimeout(timer);
        resume(Effect.succeed({ exitCode }));
      });
      child.stdin.on("error", () => undefined);
      child.stdin.end(stdin);
      return Effect.sync(() => {
        clearTimeout(timer);
        child.kill("SIGTERM");
      });
    }),
};
