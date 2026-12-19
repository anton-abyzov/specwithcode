// @effect-diagnostics nodeBuiltinImport:off -- the test keeps its report in a scratch folder on disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";
import { afterEach } from "vite-plus/test";

import {
  auditTailscaleServeOwnership,
  formatPortOwnershipLines,
  readPortOwnershipReport,
  serveOffCommand,
  serveRouteLocalPort,
  startStoredTunnelIfPortIsOwn,
  tunnelPortIsOwn,
  updatePortOwnershipReport,
} from "./tailscalePublish.ts";
import { storedPortTakenAtStart } from "./cli/config.ts";
import { connectionOwnerUid, otherListenerUids } from "./studio/switchListenerOwner.ts";

const encoder = new TextEncoder();

function handle(result: { readonly stdout?: string; readonly code?: number }) {
  return ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(result.code ?? 0)),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    unref: Effect.succeed(Effect.void),
    stdin: Sink.drain,
    stdout: Stream.make(encoder.encode(result.stdout ?? "")),
    stderr: Stream.empty,
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
  });
}

const serveStatus = (mappings: Record<string, string>) =>
  JSON.stringify({
    Web: Object.fromEntries(
      Object.entries(mappings).map(([hostPort, proxy]) => [
        hostPort,
        { Handlers: { "/": { Proxy: proxy } } },
      ]),
    ),
  });

/** A fake `tailscale` that lists `mappings` and answers `serve ... off` with `offCode`. */
function fakeTailscale(input: {
  readonly mappings?: Record<string, string>;
  readonly offCode?: number;
  readonly missing?: boolean;
}) {
  const calls: Array<ReadonlyArray<string>> = [];
  const spawner = ChildProcessSpawner.make((command) => {
    const args = (command as unknown as { readonly args: ReadonlyArray<string> }).args;
    calls.push(args);
    if (input.missing) {
      // A missing executable can surface as a defect; the runner maps it to a spawn error.
      return Effect.die("spawn tailscale ENOENT");
    }
    if (args.includes("status")) {
      return Effect.succeed(handle({ stdout: serveStatus(input.mappings ?? {}) }));
    }
    return Effect.succeed(handle({ code: args.includes("off") ? (input.offCode ?? 0) : 0 }));
  });
  return {
    calls,
    layer: Layer.merge(
      Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
      Layer.succeed(HostProcessPlatform, "linux"),
    ),
  };
}

const HOST = "box.tail0000.ts.net";

describe("Tailscale Serve ownership at start", () => {
  it.effect("turns off a mapping to this instance's port that another uid holds", () =>
    Effect.gen(function* () {
      const tailscale = fakeTailscale({
        mappings: {
          [`${HOST}:443`]: "http://127.0.0.1:3773",
          [`${HOST}:8443`]: "http://127.0.0.1:4000",
        },
      });
      const foreign = yield* auditTailscaleServeOwnership({
        ownPorts: [3773, 41234],
        uid: 1000,
        otherHolders: () => Promise.resolve([1001]),
      }).pipe(Effect.provide(tailscale.layer));
      // Port 4000 is not this instance's, so it is that user's own business.
      expect(foreign).toEqual([
        { servePort: 443, targetPort: 3773, heldBy: [1001], turnedOff: true },
      ]);
      expect(tailscale.calls).toContainEqual(["serve", "--https=443", "off"]);
      expect(tailscale.calls.some((args) => args.includes("--https=8443"))).toBe(false);
    }),
  );

  it.effect("reports a mapping it may not turn off, with the administrator command", () =>
    Effect.gen(function* () {
      const tailscale = fakeTailscale({
        mappings: { [`${HOST}:443`]: "http://localhost:3773" },
        offCode: 1,
      });
      const foreign = yield* auditTailscaleServeOwnership({
        ownPorts: [3773],
        uid: 1000,
        otherHolders: () => Promise.resolve([1001]),
      }).pipe(Effect.provide(tailscale.layer));
      expect(foreign).toEqual([
        { servePort: 443, targetPort: 3773, heldBy: [1001], turnedOff: false },
      ]);
      const lines = formatPortOwnershipLines({ serveMappings: foreign });
      expect(lines.join("\n")).toContain("held by uid 1001");
      expect(lines.join("\n")).toContain(serveOffCommand(443));
    }),
  );

  it.effect("leaves a mapping alone when the port is free or only this uid's", () =>
    Effect.gen(function* () {
      const tailscale = fakeTailscale({ mappings: { [`${HOST}:443`]: "http://127.0.0.1:3773" } });
      const foreign = yield* auditTailscaleServeOwnership({
        ownPorts: [3773],
        uid: 1000,
        otherHolders: () => Promise.resolve([]),
      }).pipe(Effect.provide(tailscale.layer));
      expect(foreign).toEqual([]);
      expect(tailscale.calls.some((args) => args.includes("off"))).toBe(false);
    }),
  );

  it.effect("never turns off a mapping when the socket tables cannot be read", () =>
    Effect.gen(function* () {
      const tailscale = fakeTailscale({ mappings: { [`${HOST}:443`]: "http://127.0.0.1:3773" } });
      const foreign = yield* auditTailscaleServeOwnership({
        ownPorts: [3773],
        uid: 1000,
        otherHolders: () => Promise.resolve(null),
      }).pipe(Effect.provide(tailscale.layer));
      // Unknown is not proof of another user; the start logs it and moves on.
      expect(foreign).toEqual([]);
      expect(tailscale.calls.some((args) => args.includes("off"))).toBe(false);
    }),
  );

  it.effect("has nothing to check where the tailscale command does not exist", () =>
    Effect.gen(function* () {
      const tailscale = fakeTailscale({ missing: true });
      const foreign = yield* auditTailscaleServeOwnership({
        ownPorts: [3773],
        uid: 1000,
        otherHolders: () => Promise.resolve([1001]),
      }).pipe(Effect.provide(tailscale.layer));
      expect(foreign).toEqual([]);
    }),
  );

  it("reads the local port of loopback and wildcard targets only", () => {
    const route = (proxy: string) => ({ host: HOST, servePort: 443, proxy });
    expect(serveRouteLocalPort(route("http://127.0.0.1:3773"))).toBe(3773);
    expect(serveRouteLocalPort(route("localhost:3773"))).toBe(3773);
    expect(serveRouteLocalPort(route("http://[::1]:3773"))).toBe(3773);
    expect(serveRouteLocalPort(route("http://0.0.0.0:3773"))).toBe(3773);
    expect(serveRouteLocalPort(route("http://192.168.1.5:3773"))).toBeNull();
  });
});

describe("the Connect tunnel's port", () => {
  it.effect("does not start the stored tunnel when another uid shares the port", () =>
    Effect.gen(function* () {
      let starts = 0;
      const start = Effect.sync(() => {
        starts += 1;
        return true;
      });
      const run = (owned: boolean) =>
        startStoredTunnelIfPortIsOwn({
          port: 3773,
          platform: "linux",
          uid: 1000,
          heldOnlyBy: () => Promise.resolve(owned),
          start,
        });
      expect(yield* run(false)).toBe(false);
      expect(starts).toBe(0);
      expect(yield* run(true)).toBe(true);
      expect(starts).toBe(1);
    }),
  );

  it.effect("points only at a port this uid alone holds, on Linux", () =>
    Effect.gen(function* () {
      const check = (owned: boolean, platform: NodeJS.Platform = "linux") =>
        tunnelPortIsOwn({
          port: 3773,
          platform,
          uid: 1000,
          heldOnlyBy: () => Promise.resolve(owned),
        });
      expect(yield* check(true)).toBe(true);
      expect(yield* check(false)).toBe(false);
      expect(yield* check(false, "darwin")).toBe(true);
      expect(yield* tunnelPortIsOwn({ port: 3773, platform: "linux", uid: undefined })).toBe(false);
    }),
  );
});

describe("socket tables", () => {
  const header =
    "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode";
  const tcp = [
    header,
    // 127.0.0.1:3773 LISTEN by uid 1001; wildcard 0.0.0.0:3773 LISTEN by uid 1000.
    "   0: 0100007F:0EBD 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1001        0 1",
    "   1: 00000000:0EBD 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 2",
    // A client on port 50000 connected to 127.0.0.1:4000, opened by uid 1002.
    "   2: 0100007F:C350 0100007F:0FA0 01 00000000:00000000 00:00000000 00000000  1002        0 3",
  ].join("\n");
  const read = (path: string) => Promise.resolve(path.endsWith("tcp6") ? header : tcp);

  it("names the other uids on a port and the owner of a connection", async () => {
    expect(await otherListenerUids(3773, 1000, read)).toEqual([1001]);
    expect(await otherListenerUids(3773, 1001, read)).toEqual([1000]);
    expect(await otherListenerUids(5000, 1000, read)).toEqual([]);
    const loopback = (port: number) => ({ address: "127.0.0.1", port });
    expect(await connectionOwnerUid(loopback(50000), loopback(4000), read)).toBe(1002);
    expect(await connectionOwnerUid(loopback(50001), loopback(4000), read)).toBeNull();
    expect(
      await otherListenerUids(3773, 1000, () => Promise.reject(new Error("EACCES"))),
    ).toBeNull();
  });
});

describe("the stored port at start", () => {
  it.effect("names other uids on Linux, so the server moves to a temporary port", () =>
    Effect.gen(function* () {
      const uid = process.getuid?.();
      if (uid === undefined) return;
      const other = uid + 1;
      const table = [
        "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid",
        `   0: 0100007F:0EBD 00000000:0000 0A 00000000:00000000 00:00000000 00000000 ${other} 0 1`,
      ].join("\n");
      const read = () => Promise.resolve(table);
      const bindable = (free: boolean) => () => Effect.succeed(free);
      const onLinux = (port: number, free = true) =>
        storedPortTakenAtStart(port, { read, canBind: bindable(free) }).pipe(
          Effect.provideService(HostProcessPlatform, "linux"),
        );
      expect(yield* onLinux(3773)).toEqual([other]);
      expect(yield* onLinux(3774)).toBeNull();
      // Bound but not listening: no table lists it, so the bind probe decides.
      expect(yield* onLinux(3774, false)).toEqual([]);
      expect(
        yield* storedPortTakenAtStart(3773, { read, canBind: bindable(false) }).pipe(
          Effect.provideService(HostProcessPlatform, "darwin"),
        ),
      ).toBeNull();
    }),
  );
});

describe("the port ownership report", () => {
  const scratch: string[] = [];
  afterEach(() => {
    for (const folder of scratch.splice(0)) NodeFS.rmSync(folder, { recursive: true, force: true });
  });

  it.effect("keeps each part until a later start clears it", () =>
    Effect.gen(function* () {
      const baseDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "port-ownership-"));
      scratch.push(baseDir);
      yield* updatePortOwnershipReport(baseDir, {
        storedPortTaken: { port: 3773, heldBy: [1001], temporaryPort: 41234 },
      });
      yield* updatePortOwnershipReport(baseDir, {
        serveMappings: [{ servePort: 443, targetPort: 3773, heldBy: [1001], turnedOff: false }],
      });
      const both = yield* readPortOwnershipReport(baseDir);
      expect(formatPortOwnershipLines(both)).toHaveLength(2);
      expect(formatPortOwnershipLines(both)[0]).toContain("temporary port 41234");
      expect(formatPortOwnershipLines(both)[0]).toContain("uid 1001");

      yield* updatePortOwnershipReport(baseDir, { storedPortTaken: undefined });
      const left = yield* readPortOwnershipReport(baseDir);
      expect(left.storedPortTaken).toBeUndefined();
      expect(left.serveMappings).toHaveLength(1);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
