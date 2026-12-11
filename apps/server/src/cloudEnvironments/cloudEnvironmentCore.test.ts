import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { HttpClient } from "effect/http";
import { buildCloudInit } from "./cloudInit.ts";
import { makeCloudEnvironmentCore, OWN_ROUTE_ADVICE } from "./cloudEnvironmentCore.ts";
import {
  EMPTY_STORE,
  type CloudEnvironmentPorts,
  type CloudEnvironmentStoreFile,
  type RelayAnswer,
} from "./cloudEnvironmentPorts.ts";
import { makeFakeHetzner, type FakeHetznerOptions } from "./hetzner/fakeHetzner.testkit.ts";
import { makeHetznerProvider } from "./hetzner/HetznerCloudProvider.ts";

const HETZNER_TOKEN = "hetzner-token-0123456789abcdef";

/** The relay, as far as the broker sees it: per-account slots, links and unlinks. */
const makeFakeRelay = (maxTunnels: number | null) => {
  const linked = new Set<string>(["laptop-env"]);
  const calls: Array<{ step: string; bearer: string }> = [];
  return {
    linked,
    calls,
    challenge: (bearer: string, _payload: unknown) =>
      Effect.sync((): RelayAnswer => {
        calls.push({ step: "challenge", bearer });
        return { status: 200, body: { challenge: "c-1" } };
      }),
    link: (bearer: string, payload: unknown) =>
      Effect.sync((): RelayAnswer => {
        calls.push({ step: "link", bearer });
        const environmentId = (payload as { vm: string }).vm;
        // The relay's own atomic reserve: a relink of a linked environment takes no new slot.
        if (!linked.has(environmentId) && maxTunnels !== null && linked.size >= maxTunnels) {
          return {
            status: 403,
            body: {
              _tag: "RelayEnvironmentLinkLimitExceededError",
              code: "environment_link_limit_exceeded",
              maxTunnels,
            },
          };
        }
        linked.add(environmentId);
        return { status: 200, body: { environmentId, environmentCredential: "cred" } };
      }),
    unlink: (bearer: string, environmentId: string) =>
      Effect.sync(() => {
        calls.push({ step: "unlink", bearer });
        return linked.delete(environmentId) || true;
      }),
    slots: (_bearer: string) => Effect.succeed({ used: linked.size, max: maxTunnels }),
  };
};

interface Options {
  readonly serverBearer?: string | null;
  readonly maxTunnels?: number | null;
  readonly brokerAddress?: string | null;
  readonly hetzner?: FakeHetznerOptions;
  /** What allowWorkers answers, in order; the last repeats. Default: always allowed. */
  readonly allowAnswers?: ReadonlyArray<"allowed" | "later" | { readonly fail: string }>;
}

const setup = (options: Options = {}) =>
  Effect.gen(function* () {
    const hetzner = makeFakeHetzner({ token: HETZNER_TOKEN, ...options.hetzner });
    const relay = makeFakeRelay(options.maxTunnels === undefined ? 3 : options.maxTunnels);
    let file: CloudEnvironmentStoreFile = EMPTY_STORE;
    let token: string | null = HETZNER_TOKEN;
    let clock = Date.parse("2026-12-05T10:00:00Z");
    const activity = new Map<string, { activeRuns: number; quiet: boolean } | null>();
    const fleet: string[] = [];
    const removed: string[] = [];
    const allowed: string[] = [];
    const userData: Array<{ wake: boolean; enrolmentCode: string; text: string }> = [];
    let codes = 0;
    const ports: CloudEnvironmentPorts = {
      store: {
        read: Effect.sync(() => file),
        write: (next) =>
          Effect.sync(() => {
            file = next;
          }),
      },
      token: {
        get: Effect.sync(() => token),
        set: (next) =>
          Effect.sync(() => {
            token = next;
          }),
        clear: Effect.sync(() => {
          token = null;
        }),
      },
      provider: (value) =>
        makeHetznerProvider({
          token: value,
          baseUrl: "https://api.test/v1",
          pollInterval: "1 millis",
          snapshotTimeout: "2 seconds",
        }).pipe(Effect.provideService(HttpClient.HttpClient, hetzner.layer)),
      broker: Effect.succeed({
        address:
          options.brokerAddress === undefined ? "https://m5.connect.test" : options.brokerAddress,
        environmentId: "laptop-env",
        machineLabel: "M5",
      }),
      relay: {
        serverBearer: Effect.succeed(
          options.serverBearer === undefined ? "server-bearer" : options.serverBearer,
        ),
        challenge: relay.challenge,
        link: relay.link,
        unlink: relay.unlink,
        slots: relay.slots,
      },
      fleet: {
        add: (line, _label, _expected) =>
          Effect.sync(() => {
            fleet.push(line);
            return `vm-${fleet.length}`;
          }),
        remove: (id) =>
          Effect.sync(() => {
            removed.push(id);
          }),
        allowWorkers: (id) =>
          Effect.suspend(() => {
            allowed.push(id);
            const answers = options.allowAnswers ?? ["allowed"];
            const answer = answers[Math.min(allowed.length, answers.length) - 1]!;
            return typeof answer === "string" ? Effect.succeed(answer) : Effect.fail(answer.fail);
          }),
        activity: (id) =>
          Effect.sync(() =>
            activity.has(id) ? activity.get(id)! : { activeRuns: 0, quiet: true },
          ),
      },
      userData: (input) => {
        const text = buildCloudInit({ ...input, version: "1.1.38" });
        userData.push({ wake: input.wake, enrolmentCode: input.enrolmentCode, text });
        return text;
      },
      randomCode: Effect.sync(() => `enrolment-code-${++codes}-abcdefghijklmnop`),
      randomKey: Effect.succeed("env-abc123"),
    };
    const core = yield* makeCloudEnvironmentCore(ports, { now: () => clock });
    return {
      core,
      hetzner,
      relay,
      activity,
      fleet,
      removed,
      allowed,
      userData,
      file: () => file,
      setFile: (next: CloudEnvironmentStoreFile) => {
        file = next;
      },
      advance: (ms: number) => {
        clock += ms;
      },
    };
  });

/** What the VM does after boot: challenge and link through the broker, then join the fleet. */
const enrolVm = (
  t: Effect.Success<ReturnType<typeof setup>>,
  options: { readonly vm?: string; readonly fleet?: boolean } = {},
) =>
  Effect.gen(function* () {
    const code = t.userData.at(-1)!.enrolmentCode;
    const challenge = yield* t.core.brokerChallenge(code, { managedTunnelsEnabled: true });
    expect(challenge.status).toBe(200);
    const link = yield* t.core.brokerLink(code, { vm: options.vm ?? "vm-env" });
    if (link.status !== 200 || options.fleet === false) return link;
    yield* t.core.brokerFleet(code, "swc-machine-line");
    return link;
  });

describe("cloud environment lifecycle (mocked Hetzner)", () => {
  it.live("create labels the server and its user-data holds only a single-use code", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      const created = yield* t.core.create({
        label: "Build box",
        sizeId: "cpx22",
        location: "hel1",
      });
      expect(created.state).toBe("creating");
      expect(created.cost).toMatchObject({
        currency: "EUR",
        monthlyNet: 16.99,
        ipv4MonthlyNet: 0.5,
      });
      const server = t.hetzner.servers.get(created.serverId!)!;
      expect(server.labels).toEqual({
        "managed-by": "specwithcode",
        "specwithcode-environment": "env-abc123",
      });
      expect(server.name).toBe("swc-env-abc123");
      expect(server.userData).toContain("enrolment-code-1");
      expect(server.userData).not.toContain(HETZNER_TOKEN);
      expect(server.userData).not.toContain("server-bearer");
      // The stored record keeps only the code's hash.
      expect(JSON.stringify(t.file())).not.toContain("enrolment-code-1");
    }),
  );

  it.live(
    "the invite links under the owner's account, counts against the limit, then joins the fleet",
    () =>
      Effect.gen(function* () {
        const t = yield* setup();
        yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
        yield* enrolVm(t);
        expect(t.relay.calls.map((call) => `${call.step}:${call.bearer}`)).toEqual([
          "challenge:server-bearer",
          "link:server-bearer",
        ]);
        expect(t.relay.linked.has("vm-env")).toBe(true);
        expect(t.fleet).toEqual(["swc-machine-line"]);
        const [environment] = (yield* t.core.snapshot).environments;
        expect(environment).toMatchObject({
          state: "running",
          environmentId: "vm-env",
          fleetMachineId: "vm-1",
          slotHeld: true,
        });
        // The code is spent: a second use is refused.
        const again = yield* t.core.brokerChallenge(t.userData[0]!.enrolmentCode, {});
        expect(again.status).toBe(401);
      }),
  );

  it.live(
    "at the free limit create refuses before any server exists and offers the own route",
    () =>
      Effect.gen(function* () {
        const t = yield* setup({ maxTunnels: 1 });
        const error = yield* Effect.flip(
          t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" }),
        );
        expect(error.reason).toBe(OWN_ROUTE_ADVICE);
        expect(t.hetzner.billable()).toEqual({ servers: 0, snapshots: 0, primaryIps: 0 });
      }),
  );

  it.live("a relay refusal at link time removes the new server so nothing bills", () =>
    Effect.gen(function* () {
      // No bearer at create time, so the slot is only counted by the relay at link time.
      const t = yield* setup({ serverBearer: null, maxTunnels: 1 });
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* t.core.linkStep({ id: "env-abc123", clerkToken: "window-token" });
      const link = yield* enrolVm(t);
      expect(link.status).toBe(403);
      expect(t.hetzner.billable()).toEqual({ servers: 0, snapshots: 0, primaryIps: 0 });
      expect((yield* t.core.snapshot).environments[0]).toMatchObject({
        state: "failed",
        detail: OWN_ROUTE_ADVICE,
      });
    }),
  );

  it.live("without a server sign-in the VM waits, and a window's token links it", () =>
    Effect.gen(function* () {
      const t = yield* setup({ serverBearer: null });
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* t.core.linkStep({ id: "env-abc123", clerkToken: "window-token" });
      yield* enrolVm(t);
      expect(t.relay.calls.every((call) => call.bearer === "window-token")).toBe(true);
      expect((yield* t.core.snapshot).environments[0]?.state).toBe("running");
    }),
  );

  it.live("idle sleep waits for quiet, then snapshots, deletes and frees the slot", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* enrolVm(t);
      // A routine run keeps it awake even with no threads.
      t.activity.set("vm-1", { activeRuns: 0, quiet: false });
      t.advance(31 * 60_000);
      expect(yield* t.core.idleSweep).toEqual([]);
      t.activity.set("vm-1", { activeRuns: 0, quiet: true });
      t.advance(29 * 60_000);
      expect(yield* t.core.idleSweep).toEqual([]);
      t.advance(2 * 60_000);
      expect(yield* t.core.idleSweep).toEqual(["env-abc123"]);
      yield* t.core.settle;
      const [environment] = (yield* t.core.snapshot).environments;
      expect(environment).toMatchObject({ state: "sleeping", serverId: null, slotHeld: false });
      expect(environment?.cost?.snapshotGb).toBe(3.2);
      expect(t.hetzner.billable()).toEqual({ servers: 0, snapshots: 1, primaryIps: 0 });
      expect(t.relay.linked.has("vm-env")).toBe(false);
    }),
  );

  it.live("sleep refuses while threads run and never sleeps an unreachable VM on its own", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* enrolVm(t);
      t.activity.set("vm-1", { activeRuns: 2, quiet: false });
      expect((yield* Effect.flip(t.core.sleep("env-abc123"))).code).toBe("busy");
      t.activity.set("vm-1", null);
      t.advance(60 * 60_000);
      expect(yield* t.core.idleSweep).toEqual([]);
      expect(t.hetzner.billable().servers).toBe(1);
    }),
  );

  it.live("wake on launch recreates from the snapshot, keeps its identity and relinks", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* enrolVm(t);
      yield* t.core.sleep("env-abc123");
      yield* t.core.settle;
      const progress = yield* t.core.wakeForLaunch("vm-1");
      expect(progress).toContain("waking it from its snapshot");
      const woken = (yield* t.core.snapshot).environments[0]!;
      expect(woken.state).toBe("waking");
      const server = t.hetzner.servers.get(woken.serverId!)!;
      expect(server.name).toBe("swc-env-abc123");
      expect(server.image).toBe(woken.snapshotId);
      expect(t.userData.at(-1)?.wake).toBe(true);
      expect(t.userData.at(-1)?.text).toContain("--wake");
      // It relinks with the same environment id; no new fleet join.
      yield* enrolVm(t, { fleet: false });
      const running = (yield* t.core.snapshot).environments[0]!;
      expect(running).toMatchObject({
        state: "running",
        fleetMachineId: "vm-1",
        environmentId: "vm-env",
      });
      expect(t.fleet).toEqual(["swc-machine-line"]);
    }),
  );

  it.live("a VM that joins allows this machine's workers there, once, with no code", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* enrolVm(t);
      yield* t.core.settle;
      expect(t.allowed).toEqual(["vm-1"]);
      const stored = t.file().environments[0]!;
      expect(stored).toMatchObject({ state: "running", workersPending: false, detail: null });
      // The client view never carries the marker.
      expect((yield* t.core.snapshot).environments[0]).not.toHaveProperty("workersPending");
      // A resent fleet POST with the spent code allows nothing more.
      const again = yield* t.core.brokerFleet(t.userData[0]!.enrolmentCode, "swc-machine-line");
      expect(again.status).toBe(401);
      t.advance(60_000);
      yield* t.core.idleSweep;
      expect(t.allowed).toEqual(["vm-1"]);
    }),
  );

  it.live("a failed allow keeps the VM running and the sweep retries until it works", () =>
    Effect.gen(function* () {
      const t = yield* setup({
        allowAnswers: [{ fail: "the machine answered unreachable." }, "allowed"],
      });
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* enrolVm(t);
      yield* t.core.settle;
      const failed = t.file().environments[0]!;
      expect(failed).toMatchObject({
        state: "running",
        fleetMachineId: "vm-1",
        workersPending: true,
      });
      expect(failed.detail).toContain("Allow workers");
      t.advance(60_000);
      yield* t.core.idleSweep;
      expect(t.allowed).toEqual(["vm-1", "vm-1"]);
      expect(t.file().environments[0]).toMatchObject({ workersPending: false, detail: null });
    }),
  );

  it.live("a rate-limited allow stays pending without an error", () =>
    Effect.gen(function* () {
      const t = yield* setup({ allowAnswers: ["later", "allowed"] });
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* enrolVm(t);
      yield* t.core.settle;
      expect(t.file().environments[0]).toMatchObject({ workersPending: true, detail: null });
      yield* t.core.idleSweep;
      expect(t.file().environments[0]).toMatchObject({ workersPending: false });
    }),
  );

  it.live("the automatic allow gives up 10 minutes after the join and says what to do", () =>
    Effect.gen(function* () {
      const t = yield* setup({ allowAnswers: [{ fail: "the machine answered unreachable." }] });
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* enrolVm(t);
      yield* t.core.settle;
      t.advance(11 * 60_000);
      yield* t.core.idleSweep;
      expect(t.allowed).toEqual(["vm-1"]);
      const stored = t.file().environments[0]!;
      expect(stored).toMatchObject({ state: "running", workersPending: false });
      expect(stored.detail).toContain("Allow workers");
    }),
  );

  it.live("a record from before 1724 (no marker) is never allowed silently", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* enrolVm(t);
      yield* t.core.settle;
      t.allowed.length = 0;
      t.setFile({
        ...t.file(),
        environments: t.file().environments.map(({ workersPending: _w, ...rest }) => rest),
      });
      yield* t.core.idleSweep;
      expect(t.allowed).toEqual([]);
    }),
  );

  it.live("a size under 2 GB is hidden and refused before any server exists", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      const catalog = yield* t.core.catalog;
      expect(catalog.sizes.map((size) => size.id)).toEqual(["cpx22"]);
      const error = yield* Effect.flip(
        t.core.create({ label: "Tiny", sizeId: "cpx02", location: "hel1" }),
      );
      expect(error.reason).toContain("at least 2 GB");
      expect(t.hetzner.billable()).toEqual({ servers: 0, snapshots: 0, primaryIps: 0 });
    }),
  );

  it.live("a VM woken before it ever joined the fleet still joins", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* enrolVm(t, { fleet: false });
      t.advance(31 * 60_000);
      yield* t.core.idleSweep;
      const stuck = (yield* t.core.snapshot).environments[0]!;
      expect(stuck).toMatchObject({ state: "failed", fleetMachineId: null });
      yield* t.core.sleep("env-abc123");
      yield* t.core.settle;
      yield* t.core.wake("env-abc123");
      const script = t.userData.at(-1)!;
      expect(script.wake).toBe(true);
      // The fleet step is guarded by the marker alone, not by WAKE=0.
      expect(script.text).toContain('if [ ! -f "$MARKER" ]; then');
      expect(script.text).toContain("fleet invite");
      yield* enrolVm(t);
      expect((yield* t.core.snapshot).environments[0]).toMatchObject({
        state: "running",
        fleetMachineId: "vm-1",
      });
      expect(t.fleet).toEqual(["swc-machine-line"]);
    }),
  );

  it.live("wake at a full limit says why and offers the own route", () =>
    Effect.gen(function* () {
      const t = yield* setup({ maxTunnels: 2 });
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* enrolVm(t);
      yield* t.core.sleep("env-abc123");
      yield* t.core.settle;
      t.relay.linked.add("phone-env");
      const error = yield* Effect.flip(t.core.wake("env-abc123"));
      expect(error.reason).toBe(OWN_ROUTE_ADVICE);
      expect(t.hetzner.billable()).toEqual({ servers: 0, snapshots: 1, primaryIps: 0 });
    }),
  );

  it.live("a slept slot with no sign-in at hand frees at the next window token", () =>
    Effect.gen(function* () {
      const t = yield* setup({ serverBearer: null });
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* t.core.linkStep({ id: "env-abc123", clerkToken: "window-token" });
      yield* enrolVm(t);
      t.advance(10 * 60_000);
      yield* t.core.sleep("env-abc123");
      yield* t.core.settle;
      expect((yield* t.core.snapshot).pendingUnlinks).toBe(1);
      expect(t.relay.linked.has("vm-env")).toBe(true);
      yield* t.core.linkStep({ id: "env-abc123", clerkToken: "window-token-2" });
      const snapshot = yield* t.core.snapshot;
      expect(snapshot.pendingUnlinks).toBe(0);
      expect(snapshot.environments[0]?.slotHeld).toBe(false);
      expect(t.relay.linked.has("vm-env")).toBe(false);
    }),
  );

  it.live(
    "destroy needs the typed name, refuses while threads run, then leaves nothing billing",
    () =>
      Effect.gen(function* () {
        const t = yield* setup();
        yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
        yield* enrolVm(t);
        yield* t.core.sleep("env-abc123");
        yield* t.core.settle;
        yield* t.core.wake("env-abc123");
        yield* enrolVm(t, { fleet: false });
        expect(
          (yield* Effect.flip(t.core.destroy({ id: "env-abc123", confirmLabel: "build" }))).code,
        ).toBe("confirm_mismatch");
        t.activity.set("vm-1", { activeRuns: 1, quiet: false });
        expect(
          (yield* Effect.flip(t.core.destroy({ id: "env-abc123", confirmLabel: "Build box" })))
            .code,
        ).toBe("busy");
        yield* t.core.destroy({ id: "env-abc123", confirmLabel: "Build box", force: true });
        yield* t.core.settle;
        expect(t.hetzner.billable()).toEqual({ servers: 0, snapshots: 0, primaryIps: 0 });
        expect(t.relay.linked.has("vm-env")).toBe(false);
        expect(t.removed).toEqual(["vm-1"]);
        expect((yield* t.core.snapshot).environments).toEqual([]);
      }),
  );

  it.live("a refused token is not stored, and the stored token never appears in a snapshot", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      const error = yield* Effect.flip(t.core.setToken("wrong-token-0123456789abcdef"));
      expect(error.code).toBe("token_rejected");
      const snapshot = yield* t.core.setToken(HETZNER_TOKEN);
      expect(snapshot.tokenStored).toBe(true);
      expect(JSON.stringify(snapshot)).not.toContain(HETZNER_TOKEN);
    }),
  );

  it.live("two wakes at once make one server, not two", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* enrolVm(t);
      yield* t.core.sleep("env-abc123");
      yield* t.core.settle;
      yield* Effect.all([t.core.wake("env-abc123"), t.core.wake("env-abc123")], {
        concurrency: "unbounded",
      });
      expect(t.hetzner.servers.size).toBe(1);
      expect((yield* t.core.snapshot).environments[0]!.state).toBe("waking");
    }),
  );

  it.live("destroy waits while a snapshot is being taken", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* enrolVm(t);
      yield* t.core.sleep("env-abc123");
      const refused = yield* Effect.flip(
        t.core.destroy({ id: "env-abc123", confirmLabel: "Build box" }),
      );
      expect(refused.code).toBe("busy");
      yield* t.core.settle;
      expect((yield* t.core.snapshot).environments[0]!.state).toBe("sleeping");
    }),
  );

  it.live("a new VM that never links within 30 minutes is removed, so nothing bills", () =>
    Effect.gen(function* () {
      const t = yield* setup({ serverBearer: null });
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      expect(t.hetzner.servers.size).toBe(1);
      t.advance(31 * 60_000);
      yield* t.core.idleSweep;
      expect(t.hetzner.servers.size).toBe(0);
      const environment = (yield* t.core.snapshot).environments[0]!;
      expect(environment).toMatchObject({ state: "failed", serverId: null });
      expect(environment.detail).toMatch(/nothing bills/);
    }),
  );

  it.live("a woken VM that never relinks goes back to its snapshot", () =>
    Effect.gen(function* () {
      const t = yield* setup();
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      yield* enrolVm(t);
      yield* t.core.sleep("env-abc123");
      yield* t.core.settle;
      yield* t.core.wake("env-abc123");
      expect(t.hetzner.servers.size).toBe(1);
      t.advance(31 * 60_000);
      yield* t.core.idleSweep;
      expect(t.hetzner.servers.size).toBe(0);
      const environment = (yield* t.core.snapshot).environments[0]!;
      expect(environment).toMatchObject({ state: "sleeping", serverId: null });
      expect(environment.snapshotId).not.toBeNull();
    }),
  );

  it.live("a create whose answer was lost still deletes the server it made", () =>
    Effect.gen(function* () {
      const t = yield* setup({ hetzner: { createAnswerLost: true } });
      yield* Effect.flip(t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" }));
      expect(t.hetzner.servers.size).toBe(0);
      expect((yield* t.core.snapshot).environments).toEqual([]);
    }),
  );

  it.live("after its enrolment expires, a late link is refused and nothing is marked linked", () =>
    Effect.gen(function* () {
      const t = yield* setup({ serverBearer: null });
      yield* t.core.create({ label: "Build box", sizeId: "cpx22", location: "hel1" });
      const code = t.userData.at(-1)!.enrolmentCode;
      t.advance(31 * 60_000);
      yield* t.core.idleSweep;
      yield* t.core.linkStep({ id: "env-abc123", clerkToken: "window-token" });
      const link = yield* t.core.brokerLink(code, { vm: "vm-env" });
      expect(link.status).toBe(401);
      expect((yield* t.core.snapshot).environments[0]).toMatchObject({
        state: "failed",
        slotHeld: false,
      });
      expect(t.relay.linked.has("vm-env")).toBe(false);
    }),
  );
});
