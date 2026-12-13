import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { makeSshBootstrap, type SshRunner } from "../sshBootstrap/SshBootstrap.ts";
import { ENROLMENT_PLACEHOLDER } from "../sshBootstrap/sshBootstrapPlan.ts";
import { makeCloudEnvironmentCore } from "./cloudEnvironmentCore.ts";
import {
  EMPTY_STORE,
  type CloudEnvironmentPorts,
  type CloudEnvironmentStoreFile,
  type RelayAnswer,
} from "./cloudEnvironmentPorts.ts";

/**
 * Connect via SSH (1647) through the 1648 core: the host links through the same
 * broker with the same single-use code, and nothing ever reaches a cloud provider.
 */
const setup = (
  options: { readonly maxTunnels?: number; readonly brokerAddress?: string | null } = {},
) =>
  Effect.gen(function* () {
    let file: CloudEnvironmentStoreFile = EMPTY_STORE;
    let clock = Date.parse("2026-12-05T10:00:00Z");
    const linked = new Set<string>(["laptop-env"]);
    const fleetAdds: Array<{ line: string; expected: string }> = [];
    const fleetRemoves: string[] = [];
    const unlinks: string[] = [];
    let codes = 0;
    let keys = 0;
    const ports: CloudEnvironmentPorts = {
      store: {
        read: Effect.sync(() => file),
        write: (next) =>
          Effect.sync(() => {
            file = next;
          }),
      },
      // No Hetzner token at all: an SSH host needs none.
      token: { get: Effect.succeed(null), set: () => Effect.void, clear: Effect.void },
      provider: () => Effect.die("a cloud provider was called for an SSH host"),
      broker: Effect.succeed({
        address:
          options.brokerAddress === undefined ? "https://m5.connect.test" : options.brokerAddress,
        environmentId: "laptop-env",
        machineLabel: "M5",
      }),
      relay: {
        serverBearer: Effect.succeed("server-bearer"),
        challenge: () => Effect.succeed({ status: 200, body: { challenge: "c-1" } }),
        link: (_bearer, payload) =>
          Effect.sync((): RelayAnswer => {
            const environmentId = (payload as { host: string }).host;
            const max = options.maxTunnels ?? 3;
            if (!linked.has(environmentId) && linked.size >= max)
              return { status: 403, body: { code: "environment_link_limit_exceeded" } };
            linked.add(environmentId);
            return { status: 200, body: { environmentId } };
          }),
        unlink: (_bearer, environmentId) =>
          Effect.sync(() => {
            unlinks.push(environmentId);
            return linked.delete(environmentId) || true;
          }),
        slots: () => Effect.sync(() => ({ used: linked.size, max: options.maxTunnels ?? 3 })),
      },
      fleet: {
        add: (line, _label, expected) =>
          Effect.sync(() => {
            fleetAdds.push({ line, expected });
            return `fleet-${fleetAdds.length}`;
          }),
        remove: (id) =>
          Effect.sync(() => {
            fleetRemoves.push(id);
          }),
        // An SSH host is the owner's choice: never allowed by the broker.
        allowWorkers: () => Effect.die(new Error("an SSH host must not be auto-allowed")),
        activity: () => Effect.succeed({ activeRuns: 0, quiet: true }),
      },
      userData: () => {
        throw new Error("no cloud-init for an SSH host");
      },
      randomCode: Effect.sync(() => `ssh-enrolment-code-${++codes}-abcdefghijklmnop`),
      randomKey: Effect.sync(() => (keys++ === 0 ? "env-1a2b3c4d" : `env-${keys}a2b3c4d`)),
    };
    const core = yield* makeCloudEnvironmentCore(ports, { now: () => clock });
    const runs: Array<{ args: ReadonlyArray<string>; stdin: string }> = [];
    /** The host's side: what the script does, driven through the real broker steps. */
    const hostRunner = (host: "joins" | "sudo-password"): SshRunner => ({
      run: ({ args, stdin, onOutput }) =>
        Effect.gen(function* () {
          runs.push({ args, stdin });
          if (host === "sudo-password") {
            onOutput("sudo: a password is required\n");
            return { exitCode: 1 };
          }
          const code = /ENROLMENT='([^']+)'/.exec(stdin)![1]!;
          onOutput(`installing...\nenrolment ${code}\n`);
          yield* core.brokerChallenge(code, {});
          yield* core.brokerLink(code, { host: "vps-env" });
          yield* core.brokerFleet(code, "swc-machine-line-for-vps-env");
          onOutput("== ready\nSPECWITHCODE_READY\n");
          return { exitCode: 0 };
        }),
    });
    const bootstrap = (runner: SshRunner) =>
      makeSshBootstrap({
        core,
        broker: ports.broker,
        version: "1.1.43",
        runner,
        auditDir: null,
        // Run in place, so the test reads the outcome right after.
        background: (effect) => Effect.as(effect, null),
      });
    return {
      core,
      runs,
      linked,
      fleetAdds,
      fleetRemoves,
      unlinks,
      hostRunner,
      bootstrap,
      file: () => file,
      advance: (ms: number) => {
        clock += ms;
      },
    };
  });

const input = { host: "vps.example.com", user: "root", label: "Hetzner VPS" };

describe("Connect via SSH through the cloud environment broker (1647)", () => {
  it.effect("installs over SSH, links with a single-use code and joins the fleet", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      const ssh = t.bootstrap(t.hostRunner("joins"));
      const started = yield* ssh.sshRun(input);
      expect(started).toMatchObject({ id: "ssh-1a2b3c4d", state: "installing" });
      const snapshot = yield* ssh.snapshot;
      const host = snapshot.sshHosts![0]!;
      expect(host).toMatchObject({
        state: "running",
        destination: "root@vps.example.com",
        environmentId: "vps-env",
        fleetMachineId: "fleet-1",
        slotHeld: true,
      });
      expect(host.detail).toContain("Allow workers");
      // The fleet step was the only thing done here, for the host that linked with this code.
      expect(t.fleetAdds).toEqual([{ line: "swc-machine-line-for-vps-env", expected: "vps-env" }]);
      // The code went over standard input only, and never shows in the output kept here.
      const run = t.runs[0]!;
      expect(run.args.join(" ")).not.toContain("ssh-enrolment-code");
      expect(run.stdin).toContain("ssh-enrolment-code-1");
      expect(host.logTail).toContain(`enrolment ${ENROLMENT_PLACEHOLDER}`);
      expect(host.logTail).not.toContain("ssh-enrolment-code");
      // SSH hosts never show among the cloud VMs, which older clients list.
      expect(snapshot.environments).toEqual([]);
      // The code is spent: a second try with it is refused.
      const again = yield* t.core.brokerLink(/ENROLMENT='([^']+)'/.exec(run.stdin)![1]!, {});
      expect(again.status).toBe(401);
    }),
  );

  it.effect("fails with the reason when sudo wants a password, and closes the code", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      const ssh = t.bootstrap(t.hostRunner("sudo-password"));
      yield* ssh.sshRun({ ...input, user: "deploy" });
      const host = (yield* ssh.snapshot).sshHosts![0]!;
      expect(host.state).toBe("failed");
      expect(host.detail).toContain("the app never types one");
      const code = /ENROLMENT='([^']+)'/.exec(t.runs[0]!.stdin)![1]!;
      expect((yield* t.core.brokerChallenge(code, {})).status).toBe(401);
    }),
  );

  it.effect("refuses before anything runs when the Connect slots are full or Connect is off", () =>
    Effect.gen(function* () {
      const full = yield* setup({ maxTunnels: 1 });
      const refused = yield* full
        .bootstrap(full.hostRunner("joins"))
        .sshRun(input)
        .pipe(Effect.flip);
      expect(refused.code).toBe("busy");
      expect(full.runs).toEqual([]);
      const off = yield* setup({ brokerAddress: null });
      const noBroker = yield* off
        .bootstrap(off.hostRunner("joins"))
        .sshPlan(input)
        .pipe(Effect.flip);
      expect(noBroker.code).toBe("no_broker");
    }),
  );

  it.effect("marks a host that never linked within 30 minutes failed, with no provider call", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      yield* t.core.sshOpen({ label: "Slow box", destination: "root@slow" });
      t.advance(31 * 60_000);
      yield* t.core.idleSweep;
      const host = (yield* t.core.snapshot).sshHosts![0]!;
      expect(host.state).toBe("failed");
      expect(host.detail).toContain("did not link within 30 minutes");
    }),
  );

  it.effect("refuses a second link with the same code by another machine, and undoes it", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      const opened = yield* t.core.sshOpen({ label: "VPS", destination: "root@vps" });
      const code = opened.enrolmentCode;
      expect((yield* t.core.brokerLink(code, { host: "vps-env" })).status).toBe(200);
      const replay = yield* t.core.brokerLink(code, { host: "intruder-env" });
      expect(replay).toEqual({ status: 409, body: { error: "identity_mismatch" } });
      expect(t.unlinks).toEqual(["intruder-env"]);
      expect((yield* t.core.snapshot).sshHosts![0]!.environmentId).toBe("vps-env");
    }),
  );

  it.effect("a second run on a host that was unlinked replaces its older record", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      const ssh = t.bootstrap(t.hostRunner("joins"));
      yield* ssh.sshRun(input);
      yield* ssh.sshRun(input);
      const hosts = (yield* ssh.snapshot).sshHosts!;
      expect(hosts).toHaveLength(1);
      expect(hosts[0]).toMatchObject({ state: "running", environmentId: "vps-env" });
      // Its slot and fleet entry stay: nothing was unlinked or removed.
      expect(t.unlinks).toEqual([]);
      expect(t.fleetRemoves).toEqual([]);
    }),
  );

  it.effect("remove keeps the slot and fleet entry another record of the same machine holds", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      const ssh = t.bootstrap(t.hostRunner("joins"));
      const host = yield* ssh.sshRun(input);
      // A later run that linked the same machine but did not finish its fleet step.
      const retry = yield* t.core.sshOpen({ label: "VPS again", destination: "root@vps" });
      yield* t.core.brokerLink(retry.enrolmentCode, { host: "vps-env" });
      yield* ssh.sshRemove(retry.host.id);
      expect(t.unlinks).toEqual([]);
      expect(t.fleetRemoves).toEqual([]);
      expect((yield* ssh.snapshot).sshHosts!.map((entry) => entry.id)).toEqual([host.id]);
    }),
  );

  it.effect("a fleet step after remove adds nothing", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      const opened = yield* t.core.sshOpen({ label: "VPS", destination: "root@vps" });
      yield* t.core.brokerLink(opened.enrolmentCode, { host: "vps-env" });
      yield* t.core.sshRemove(opened.host.id);
      const late = yield* t.core.brokerFleet(opened.enrolmentCode, "swc-machine-late");
      expect(late.status).toBe(401);
      expect(t.fleetAdds).toEqual([]);
    }),
  );

  it.effect("an audit log that cannot be written never stops the run", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      const ssh = makeSshBootstrap({
        core: t.core,
        broker: Effect.succeed({
          address: "https://m5.connect.test",
          environmentId: "laptop-env",
          machineLabel: "M5",
        }),
        version: "1.1.43",
        runner: t.hostRunner("joins"),
        // A path under a file: every write fails.
        auditDir: "/dev/null/ssh-bootstrap",
        background: (effect) => Effect.as(effect, null),
      });
      yield* ssh.sshRun(input);
      expect((yield* ssh.snapshot).sshHosts![0]!.state).toBe("running");
    }),
  );

  it.effect("remove stops a setup still running there", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      let stopped = false;
      const hanging: SshRunner = {
        run: () =>
          Effect.never.pipe(
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                stopped = true;
              }),
            ),
          ),
      };
      const ssh = makeSshBootstrap({
        core: t.core,
        broker: Effect.succeed({
          address: "https://m5.connect.test",
          environmentId: "laptop-env",
          machineLabel: "M5",
        }),
        version: "1.1.43",
        runner: hanging,
        auditDir: null,
        background: (effect) => Effect.forkDetach(effect),
      });
      const host = yield* ssh.sshRun(input);
      yield* Effect.yieldNow;
      const after = yield* ssh.sshRemove(host.id);
      expect(stopped).toBe(true);
      expect(after.sshHosts).toEqual([]);
    }),
  );

  it.effect("remove takes the host out of the fleet and frees its slot; the host stays", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      const ssh = t.bootstrap(t.hostRunner("joins"));
      const host = yield* ssh.sshRun(input);
      const after = yield* ssh.sshRemove(host.id);
      expect(after.sshHosts).toEqual([]);
      expect(t.fleetRemoves).toEqual(["fleet-1"]);
      expect(t.unlinks).toEqual(["vps-env"]);
    }),
  );
});
