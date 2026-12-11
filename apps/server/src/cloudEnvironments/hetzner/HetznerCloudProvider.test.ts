import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { HttpClient } from "effect/http";
import { makeFakeHetzner, type FakeHetznerOptions } from "./fakeHetzner.testkit.ts";
import { hetznerLabelSelector, makeHetznerProvider } from "./HetznerCloudProvider.ts";

const KEY = "env-abc123";
const LABELS = { "managed-by": "specwithcode", "specwithcode-environment": KEY };

const setup = (options: FakeHetznerOptions = {}, token?: string) => {
  const fake = makeFakeHetzner(options);
  const provider = makeHetznerProvider({
    token: token ?? fake.token,
    baseUrl: "https://api.test/v1",
    pollInterval: "1 millis",
    shutdownTimeout: "20 millis",
    snapshotTimeout: "2 seconds",
  }).pipe(Effect.provideService(HttpClient.HttpClient, fake.layer));
  return { fake, provider };
};

const createInput = {
  environmentKey: KEY,
  name: "swc-env-abc123",
  sizeId: "cpx22",
  location: "hel1",
  userData: "#cloud-config\n",
};

describe("HetznerCloudProvider contract", () => {
  it.live("lists live sizes with prices and skips deprecated ones", () =>
    Effect.gen(function* () {
      const { provider } = setup();
      const catalog = yield* (yield* provider).listSizes();
      expect(catalog.sizes.map((size) => size.id)).toEqual(["cpx22", "cpx02"]);
      expect(catalog.sizes[0]?.prices[0]).toEqual({
        location: "hel1",
        hourlyNet: 0.0272,
        monthlyNet: 16.99,
      });
      expect(catalog.pricing).toEqual({
        currency: "EUR",
        snapshotPerGbMonthNet: 0.0143,
        ipv4MonthlyNet: [{ location: "hel1", monthlyNet: 0.5 }],
      });
    }),
  );

  it.live("refuses a wrong token and never echoes it", () =>
    Effect.gen(function* () {
      const { provider } = setup({}, "wrong-token-value");
      const error = yield* Effect.flip((yield* provider).verifyToken());
      expect(error.status).toBe(401);
      expect(error.code).toBe("unauthorized");
      expect(JSON.stringify(error)).not.toContain("wrong-token-value");
    }),
  );

  it.live("creates a labelled server with the user-data it was given", () =>
    Effect.gen(function* () {
      const { fake, provider } = setup();
      const created = yield* (yield* provider).create(createInput);
      const server = fake.servers.get(created.serverId);
      expect(server?.labels).toEqual(LABELS);
      expect(server?.userData).toBe("#cloud-config\n");
      expect(server?.image).toBe("ubuntu-24.04");
      expect(fake.requests.every((request) => request.authorization === "Bearer test-token")).toBe(
        true,
      );
    }),
  );

  it.live("sleep snapshots before it deletes, and nothing but the snapshot keeps billing", () =>
    Effect.gen(function* () {
      const { fake, provider } = setup({ snapshotReadsUntilAvailable: 3 });
      const p = yield* provider;
      const created = yield* p.create(createInput);
      const slept = yield* p.sleep({ environmentKey: KEY, serverId: created.serverId });
      const order = fake.requests.map((request) => `${request.method} ${request.path}`);
      const snapshotAt = order.findIndex((line) => line.endsWith("/actions/create_image"));
      const availableAt = order.findLastIndex((line) => line === `GET /images/${slept.snapshotId}`);
      const deleteAt = order.indexOf(`DELETE /servers/${created.serverId}`);
      expect(snapshotAt).toBeGreaterThan(
        order.indexOf(`POST /servers/${created.serverId}/actions/shutdown`),
      );
      expect(deleteAt).toBeGreaterThan(availableAt);
      expect(fake.images.get(slept.snapshotId)?.labels).toEqual(LABELS);
      expect(fake.billable()).toEqual({ servers: 0, snapshots: 1, primaryIps: 0 });
      expect(slept.snapshotGb).toBe(3.2);
    }),
  );

  it.live("keeps the server when the snapshot fails", () =>
    Effect.gen(function* () {
      const { fake, provider } = setup({ snapshotFails: true });
      const p = yield* provider;
      const created = yield* p.create(createInput);
      const error = yield* Effect.flip(
        p.sleep({ environmentKey: KEY, serverId: created.serverId }),
      );
      expect(error.detail).toContain("server was kept");
      expect(fake.servers.has(created.serverId)).toBe(true);
    }),
  );

  it.live("powers off when a graceful shutdown hangs, then snapshots", () =>
    Effect.gen(function* () {
      const { fake, provider } = setup({ ignoresShutdown: true });
      const p = yield* provider;
      const created = yield* p.create(createInput);
      yield* p.sleep({ environmentKey: KEY, serverId: created.serverId });
      expect(fake.requests.some((request) => request.path.endsWith("/actions/poweroff"))).toBe(
        true,
      );
      expect(fake.billable().servers).toBe(0);
    }),
  );

  it.live("wake recreates the same name from the snapshot; a second sleep keeps one snapshot", () =>
    Effect.gen(function* () {
      const { fake, provider } = setup();
      const p = yield* provider;
      const created = yield* p.create(createInput);
      const first = yield* p.sleep({ environmentKey: KEY, serverId: created.serverId });
      const woken = yield* p.wake({
        ...createInput,
        userData: "wake",
        snapshotId: first.snapshotId,
      });
      const server = fake.servers.get(woken.serverId);
      expect(server?.name).toBe("swc-env-abc123");
      expect(server?.image).toBe(first.snapshotId);
      expect(server?.labels).toEqual(LABELS);
      const second = yield* p.sleep({ environmentKey: KEY, serverId: woken.serverId });
      expect([...fake.images.keys()]).toEqual([second.snapshotId]);
    }),
  );

  it.live("destroy deletes labelled servers, snapshots and Primary IPs and nothing else", () =>
    Effect.gen(function* () {
      const { fake, provider } = setup();
      const p = yield* provider;
      const created = yield* p.create(createInput);
      yield* p.sleep({ environmentKey: KEY, serverId: created.serverId });
      yield* p.wake({ ...createInput, snapshotId: [...fake.images.keys()][0]! });
      fake.addLabelledPrimaryIp(LABELS);
      const other = yield* p.create({ ...createInput, environmentKey: "env-other", name: "other" });
      const result = yield* p.destroy({ environmentKey: KEY });
      expect(result).toEqual({ servers: 1, snapshots: 1, primaryIps: 1 });
      expect([...fake.servers.keys()]).toEqual([other.serverId]);
      expect(fake.billable()).toEqual({ servers: 1, snapshots: 0, primaryIps: 1 });
      expect(
        fake.requests
          .filter((request) => request.method === "GET" && request.path.includes("label_selector"))
          .every((request) => request.path.includes(encodeURIComponent(hetznerLabelSelector(KEY)))),
      ).toBe(true);
    }),
  );

  it.live("a failed cleanup of older snapshots after the delete does not fail sleep", () =>
    Effect.gen(function* () {
      const { fake, provider } = setup({ imageDeleteFails: true });
      const hetzner = yield* provider;
      const first = yield* hetzner.create(createInput);
      yield* hetzner.sleep({ environmentKey: KEY, serverId: first.serverId });
      const second = yield* hetzner.wake({
        ...createInput,
        snapshotId: [...fake.images.keys()][0]!,
      });
      const slept = yield* hetzner.sleep({ environmentKey: KEY, serverId: second.serverId });
      expect(fake.servers.size).toBe(0);
      expect(fake.images.has(slept.snapshotId)).toBe(true);
    }),
  );

  it.live("never sleeps or deletes a server without this environment's labels", () =>
    Effect.gen(function* () {
      const { fake, provider } = setup();
      const hetzner = yield* provider;
      const other = yield* hetzner.create({ ...createInput, environmentKey: "env-other1" });
      const sleepError = yield* Effect.flip(
        hetzner.sleep({ environmentKey: KEY, serverId: other.serverId }),
      );
      expect(sleepError.detail).toMatch(/left alone/);
      const deleteError = yield* Effect.flip(hetzner.deleteServer(other.serverId, KEY));
      expect(deleteError.detail).toMatch(/left alone/);
      expect(fake.servers.has(other.serverId)).toBe(true);
    }),
  );

  it.live("destroy follows Hetzner's pages past 50 servers", () =>
    Effect.gen(function* () {
      const { fake, provider } = setup();
      const hetzner = yield* provider;
      for (let index = 0; index < 55; index++) {
        yield* hetzner.create({ ...createInput, name: `swc-env-abc123-${index}` });
      }
      const removed = yield* hetzner.destroy({ environmentKey: KEY });
      expect(removed.servers).toBe(55);
      expect(fake.servers.size).toBe(0);
    }),
  );
});
