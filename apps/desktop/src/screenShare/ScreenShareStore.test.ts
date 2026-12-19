import {
  SCREEN_SHARE_AUDIT_LIMIT,
  SCREEN_SHARE_COOLDOWN_WINDOW_MS,
  SCREEN_SHARE_GRANT_IDLE_MS,
} from "@specweave-studio/contracts";
import {
  isScreenShareMachineKey,
  newScreenShareMachineKey,
} from "@specweave-studio/shared/screenShareChannel";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { sealScreenShareStore, unsealScreenShareStore } from "./screenShareSeal.ts";
import { ScreenShareStore, type ScreenShareStoreIo } from "./ScreenShareStore.ts";

/** A stand-in for the system's encryption: only the same `machine` opens what it sealed. */
function disk(machine = "m1") {
  const file: { bytes: Uint8Array | null; failWrites: boolean } = {
    bytes: null,
    failWrites: false,
  };
  let now = Date.parse("2026-11-25T12:00:00Z");
  let sealing = true;
  const io: ScreenShareStoreIo = {
    read: () => file.bytes,
    write: (bytes) => {
      if (file.failWrites) throw new Error("disk full");
      file.bytes = bytes;
    },
    canSeal: () => sealing,
    seal: (text) => new TextEncoder().encode(`${machine}:${text}`),
    unseal: (bytes) => {
      const text = new TextDecoder().decode(bytes);
      if (!text.startsWith(`${machine}:`)) throw new Error("not this machine's");
      return text.slice(machine.length + 1);
    },
    now: () => now,
  };
  return {
    io,
    file,
    advance: (ms: number) => {
      now += ms;
    },
    setSealing: (value: boolean) => {
      sealing = value;
    },
  };
}

const DEVICE = { thumbprint: "t1", label: "Work laptop", shortId: "7F3A" };

describe("ScreenShareStore", () => {
  it("is off with no grants on first run, and writes nothing until asked", () => {
    const { io, file } = disk();
    const store = new ScreenShareStore(io);
    expect(store.enabled).toBe(false);
    expect(store.grants).toEqual([]);
    expect(store.storeHealthy).toBe(true);
    expect(file.bytes).toBeNull();
  });

  it("keeps the switch, grants and key across restarts", () => {
    const { io } = disk();
    const first = new ScreenShareStore(io);
    expect(first.setEnabled(true)).toBe(true);
    first.addGrant(DEVICE);
    const second = new ScreenShareStore(io);
    expect(second.enabled).toBe(true);
    expect(second.hasGrant("t1")).toBe(true);
    expect(second.machineKey).toEqual(first.machineKey);
  });

  it("with the real seal: nothing readable on disk, and one changed bit reads as off", () => {
    const { io, file } = disk();
    const wrap = {
      available: () => true,
      wrap: (text: string) => Buffer.from(text, "utf8").map((byte) => byte ^ 0x5a),
      unwrap: (bytes: Uint8Array) =>
        Buffer.from(Buffer.from(bytes).map((byte) => byte ^ 0x5a)).toString("utf8"),
    };
    const sealed: ScreenShareStoreIo = {
      ...io,
      seal: (text) => sealScreenShareStore(wrap, text),
      unseal: (bytes) => unsealScreenShareStore(wrap, bytes),
    };
    const store = new ScreenShareStore(sealed);
    store.setEnabled(true);
    store.addGrant(DEVICE);
    const onDisk = Buffer.from(file.bytes!).toString("utf8");
    expect(onDisk).not.toContain("Work laptop");
    expect(onDisk).not.toContain("enabled");
    expect(new ScreenShareStore(sealed).hasGrant("t1")).toBe(true);

    const envelope = JSON.parse(onDisk) as { data: string };
    const data = Buffer.from(envelope.data, "base64");
    data[5]! ^= 0x01;
    file.bytes = Buffer.from(JSON.stringify({ ...envelope, data: data.toString("base64") }));
    const tampered = new ScreenShareStore(sealed);
    expect(tampered.enabled).toBe(false);
    expect(tampered.grants).toEqual([]);
    expect(tampered.storeHealthy).toBe(false);
  });

  it("reads a file edited by hand as off, with no grants and a new key", () => {
    const { io, file } = disk();
    const first = new ScreenShareStore(io);
    first.setEnabled(true);
    first.addGrant(DEVICE);
    const key = first.machineKey.publicKey;
    file.bytes = new TextEncoder().encode(
      JSON.stringify({ v: 1, enabled: true, machineKey: first.machineKey, grants: [], audit: [] }),
    );
    const second = new ScreenShareStore(io);
    expect(second.enabled).toBe(false);
    expect(second.grants).toEqual([]);
    expect(second.storeHealthy).toBe(false);
    expect(second.machineKey.publicKey).not.toBe(key);
  });

  it("reads a file copied from another machine as off", () => {
    const other = disk("m2");
    const theirs = new ScreenShareStore(other.io);
    theirs.setEnabled(true);
    theirs.addGrant(DEVICE);
    const mine = disk("m1");
    mine.file.bytes = other.file.bytes;
    const store = new ScreenShareStore(mine.io);
    expect(store.enabled).toBe(false);
    expect(store.hasGrant("t1")).toBe(false);
    expect(store.storeHealthy).toBe(false);
  });

  it("reads a sealed file with a broken shape as off", () => {
    for (const body of [
      "not json",
      JSON.stringify({ v: 2, enabled: true }),
      JSON.stringify({
        v: 1,
        enabled: true,
        machineKey: { secret: "s", publicKey: "p" },
        grants: [{ thumbprint: "t1" }],
        audit: [],
      }),
    ]) {
      const { io, file } = disk();
      file.bytes = io.seal(body);
      const store = new ScreenShareStore(io);
      expect(store.enabled).toBe(false);
      expect(store.grants).toEqual([]);
      expect(store.storeHealthy).toBe(false);
    }
  });

  it("stays off when the file cannot be read or the system cannot encrypt", () => {
    const broken = disk();
    const store = new ScreenShareStore({
      ...broken.io,
      read: () => {
        throw new Error("EACCES");
      },
    });
    expect(store.enabled).toBe(false);
    expect(store.storeHealthy).toBe(false);

    const plain = disk();
    new ScreenShareStore(plain.io).setEnabled(true);
    plain.setSealing(false);
    const unsealed = new ScreenShareStore(plain.io);
    expect(unsealed.supported).toBe(false);
    expect(unsealed.enabled).toBe(false);
    expect(unsealed.setEnabled(true)).toBe(false);
  });

  it("does not turn on when the write fails", () => {
    const { io } = disk();
    const store = new ScreenShareStore({
      ...io,
      write: () => {
        throw new Error("ENOSPC");
      },
    });
    expect(store.setEnabled(true)).toBe(false);
    expect(store.enabled).toBe(false);
  });

  it("ends a grant 30 days after its last use, and a use renews it", () => {
    const { io, advance } = disk();
    const store = new ScreenShareStore(io);
    store.addGrant(DEVICE);
    advance(SCREEN_SHARE_GRANT_IDLE_MS - 1000);
    expect(store.hasGrant("t1")).toBe(true);
    store.touchGrant("t1");
    advance(SCREEN_SHARE_GRANT_IDLE_MS - 1000);
    expect(store.hasGrant("t1")).toBe(true);
    advance(2000);
    expect(store.hasGrant("t1")).toBe(false);
    expect(store.grants).toEqual([]);
  });

  it("removes a grant and keeps one grant per device", () => {
    const { io } = disk();
    const store = new ScreenShareStore(io);
    store.addGrant(DEVICE);
    store.addGrant({ ...DEVICE, label: "Renamed" });
    expect(store.grants.map((grant) => grant.label)).toEqual(["Renamed"]);
    store.removeGrant("t1");
    expect(store.hasGrant("t1")).toBe(false);
  });

  it("keeps the newest sessions and replaces an entry by id", () => {
    const { io } = disk();
    const store = new ScreenShareStore(io);
    for (let index = 0; index < SCREEN_SHARE_AUDIT_LIMIT + 5; index += 1)
      store.recordAudit({
        id: `s${index}`,
        at: "2026-11-25T12:00:00.000Z",
        label: "Work laptop",
        shortId: "7F3A",
        mode: "view",
        outcome: "refused",
      });
    expect(store.audit).toHaveLength(SCREEN_SHARE_AUDIT_LIMIT);
    expect(store.audit[0]?.id).toBe("s5");
    store.recordAudit({ ...store.audit.at(-1)!, outcome: "allowed_once", frames: 3 });
    expect(store.audit).toHaveLength(SCREEN_SHARE_AUDIT_LIMIT);
    expect(store.audit.at(-1)).toMatchObject({ outcome: "allowed_once", frames: 3 });
  });

  it("goes quiet for a device after three refusals in ten minutes, and keeps that across restarts", () => {
    const { io, advance } = disk();
    const store = new ScreenShareStore(io);
    store.addStrike("t1");
    advance(60_000);
    store.addStrike("t1");
    expect(store.inCooldown("t1")).toBe(false);
    advance(60_000);
    store.addStrike("t1");
    expect(store.inCooldown("t1")).toBe(true);
    expect(store.inCooldown("t2")).toBe(false);
    expect(new ScreenShareStore(io).inCooldown("t1")).toBe(true);
    advance(SCREEN_SHARE_COOLDOWN_WINDOW_MS - 1000);
    expect(store.inCooldown("t1")).toBe(true);
    advance(2000);
    expect(store.inCooldown("t1")).toBe(false);
  });

  it("still counts refusals when the file cannot be written, and says a change was not kept", () => {
    const { io, file } = disk();
    const store = new ScreenShareStore(io);
    expect(store.setEnabled(true)).toBe(true);
    expect(store.storeWritable).toBe(true);
    file.failWrites = true;
    expect(store.addStrike("t1")).toBe(false);
    expect(store.storeWritable).toBe(false);
    expect(store.addStrike("t1")).toBe(false);
    expect(store.inCooldown("t1")).toBe(false);
    expect(store.addStrike("t1")).toBe(false);
    // Lost on disk, held in memory: the prompts stop for as long as this app runs.
    expect(store.inCooldown("t1")).toBe(true);
    expect(new ScreenShareStore(io).inCooldown("t1")).toBe(false);
    // A grant and its use say when they were not kept, and nothing changes.
    expect(store.addGrant(DEVICE)).toBe(false);
    expect(store.hasGrant(DEVICE.thumbprint)).toBe(false);
    file.failWrites = false;
    expect(store.addGrant(DEVICE)).toBe(true);
    expect(store.storeWritable).toBe(true);
    file.failWrites = true;
    expect(store.touchGrant(DEVICE.thumbprint)).toBe(false);
    expect(store.storeWritable).toBe(false);
  });

  it("does not go quiet for refusals spread wider than the window", () => {
    const { io, advance } = disk();
    const store = new ScreenShareStore(io);
    for (let round = 0; round < 5; round += 1) {
      store.addStrike("t1");
      advance(SCREEN_SHARE_COOLDOWN_WINDOW_MS / 2 + 1000);
    }
    expect(store.inCooldown("t1")).toBe(false);
  });

  it("keeps its own record of devices that typed the code, and forgets one that is removed", () => {
    const { io } = disk();
    const first = new ScreenShareStore(io);
    expect(first.knowsDevice("t1")).toBe(false);
    expect(first.rememberDevice("t1")).toBe(true);
    first.addGrant(DEVICE);
    const second = new ScreenShareStore(io);
    expect(second.knowsDevice("t1")).toBe(true);
    expect(second.knowsDevice("t2")).toBe(false);
    second.removeGrant("t1");
    expect(new ScreenShareStore(io).knowsDevice("t1")).toBe(false);
    // A file from before this record existed reads as: no device has been here.
    const old = disk();
    const store = new ScreenShareStore(old.io);
    store.setEnabled(true);
    const text = new TextDecoder().decode(old.file.bytes!).slice(3);
    const { known: _known, ...rest } = JSON.parse(text) as Record<string, unknown>;
    old.file.bytes = new TextEncoder().encode(`m1:${JSON.stringify(rest)}`);
    const reread = new ScreenShareStore(old.io);
    expect(reread.enabled).toBe(true);
    expect(reread.knowsDevice("t1")).toBe(false);
  });

  it("reads a file whose key is not a real pair as off, and says when a write did not happen", () => {
    const { io, file } = disk();
    const first = new ScreenShareStore(io);
    first.setEnabled(true);
    const stored = JSON.parse(new TextDecoder().decode(file.bytes!).slice(3)) as {
      machineKey: { secret: string; publicKey: string };
    };
    const other = new ScreenShareStore(disk().io).machineKey.publicKey;
    file.bytes = new TextEncoder().encode(
      `m1:${JSON.stringify({ ...stored, machineKey: { ...stored.machineKey, publicKey: other } })}`,
    );
    const mismatched = new ScreenShareStore(io);
    expect(mismatched.storeHealthy).toBe(false);
    expect(mismatched.enabled).toBe(false);

    const failing = disk();
    const store = new ScreenShareStore(failing.io);
    store.setEnabled(true);
    failing.setSealing(false);
    const entry = {
      id: "s1",
      at: "2026-11-25T12:00:00.000Z",
      label: "Work laptop",
      shortId: "7F3A",
      mode: "view",
      outcome: "refused",
    } as const;
    expect(store.recordAudit(entry)).toBe(false);
    expect(store.touchGrant("t1")).toBe(false);
    expect(store.audit).toEqual([]);
  });
});

/**
 * What the app at 1.0.443 (slice 1) accepts when it opens the store, frozen
 * here: `ScreenShareStore.ts` and its audit schema did not change from 1.0.443
 * to 1519. An older app must open what this one writes.
 */
const Slice1AuditEntry = Schema.Struct({
  id: Schema.String,
  at: Schema.String,
  label: Schema.String,
  shortId: Schema.String,
  mode: Schema.Literal("view"),
  outcome: Schema.Literals(["allowed_once", "allowed_always", "allowed_by_grant", "refused"]),
  startedAt: Schema.optionalKey(Schema.String),
  endedAt: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
  frames: Schema.optionalKey(Schema.Int),
});
const readSlice1Audit = Schema.decodeUnknownSync(Slice1AuditEntry);
const slice1Opens = (text: string) => {
  const stored = JSON.parse(text) as Record<string, unknown>;
  const key = stored.machineKey as { secret: string; publicKey: string };
  const isGrant = (value: unknown) => {
    const grant = value as Record<string, unknown>;
    return ["thumbprint", "label", "shortId", "grantedAt", "lastUsedAt"].every(
      (name) => typeof grant[name] === "string",
    );
  };
  return (
    stored.v === 1 &&
    typeof stored.enabled === "boolean" &&
    isScreenShareMachineKey(key) &&
    Array.isArray(stored.grants) &&
    stored.grants.every(isGrant) &&
    Array.isArray(stored.audit) &&
    stored.audit.every((entry) => {
      readSlice1Audit(entry);
      return true;
    })
  );
};

describe("ScreenShareStore and slice 1 (1519, AC-11)", () => {
  it("opens a store written by 1.0.443 as it is", () => {
    const { io, file } = disk();
    const machineKey = newScreenShareMachineKey();
    const written = {
      v: 1,
      enabled: true,
      machineKey,
      grants: [
        {
          ...DEVICE,
          grantedAt: "2026-11-20T10:00:00.000Z",
          lastUsedAt: "2026-11-24T10:00:00.000Z",
        },
      ],
      audit: [
        {
          id: "s1",
          at: "2026-11-24T10:00:00.000Z",
          label: "Work laptop",
          shortId: "7F3A",
          mode: "view",
          outcome: "allowed_always",
          startedAt: "2026-11-24T10:00:01.000Z",
          endedAt: "2026-11-24T10:20:00.000Z",
          reason: "viewer_ended",
          frames: 812,
        },
      ],
      strikes: { t9: { at: [Date.parse("2026-11-25T11:58:00Z")], quietUntil: 0 } },
      known: ["t1"],
    };
    file.bytes = new TextEncoder().encode(`m1:${JSON.stringify(written)}`);
    const store = new ScreenShareStore(io);
    expect(store.storeHealthy).toBe(true);
    expect(store.enabled).toBe(true);
    expect(store.machineKey).toEqual(machineKey);
    expect(store.hasGrant("t1")).toBe(true);
    expect(store.knowsDevice("t1")).toBe(true);
    expect(store.audit).toEqual(written.audit);
    expect(store.controlGrants).toEqual([]);
    expect(store.hasControlGrant("t1")).toBe(false);
    store.addStrike("t9");
    store.addStrike("t9");
    expect(store.inCooldown("t9")).toBe(true);
  });

  it("writes a store an older app still opens, with control left out of what it reads", () => {
    const { io, file } = disk();
    const store = new ScreenShareStore(io);
    store.setEnabled(true);
    store.addGrant(DEVICE);
    store.addControlGrant(DEVICE);
    store.recordAudit({
      id: "s2",
      at: "2026-11-25T12:00:00.000Z",
      label: "Work laptop",
      shortId: "7F3A",
      mode: "view",
      outcome: "allowed_by_grant",
      startedAt: "2026-11-25T12:00:00.000Z",
      control: { outcome: "allowed_always", startedAt: "2026-11-25T12:01:00.000Z" },
    });
    const text = new TextDecoder().decode(file.bytes!).slice("m1:".length);
    expect(slice1Opens(text)).toBe(true);
    expect(new ScreenShareStore(io).hasControlGrant("t1")).toBe(true);
  });

  it("a control list that does not read drops control only", () => {
    const { io, file } = disk();
    const first = new ScreenShareStore(io);
    first.setEnabled(true);
    first.addGrant(DEVICE);
    const text = new TextDecoder().decode(file.bytes!).slice("m1:".length);
    const stored = { ...JSON.parse(text), controlGrants: [{ thumbprint: 7 }] };
    file.bytes = new TextEncoder().encode(`m1:${JSON.stringify(stored)}`);
    const store = new ScreenShareStore(io);
    expect(store.storeHealthy).toBe(true);
    expect(store.hasGrant("t1")).toBe(true);
    expect(store.controlGrants).toEqual([]);
  });

  it("removing a device removes its control grant too", () => {
    const { io } = disk();
    const store = new ScreenShareStore(io);
    store.addGrant(DEVICE);
    store.addControlGrant(DEVICE);
    store.removeGrant("t1");
    expect(store.hasControlGrant("t1")).toBe(false);
  });

  it("a control grant ends 30 days after its last use, and a use restarts it", () => {
    const { io, advance } = disk();
    const store = new ScreenShareStore(io);
    store.addControlGrant(DEVICE);
    advance(SCREEN_SHARE_GRANT_IDLE_MS - 1_000);
    store.touchControlGrant("t1");
    advance(SCREEN_SHARE_GRANT_IDLE_MS - 1_000);
    expect(store.hasControlGrant("t1")).toBe(true);
    advance(2_000);
    expect(store.hasControlGrant("t1")).toBe(false);
  });
});

describe("ScreenShareStore and the machine a device belongs to", () => {
  const M5 = {
    environmentId: "env-office",
    name: "M5",
    detail: "Office MacBook Pro",
    color: "teal",
  };
  const textOf = (file: { bytes: Uint8Array | null }) =>
    new TextDecoder().decode(file.bytes!).slice("m1:".length);
  const put = (file: { bytes: Uint8Array | null }, stored: unknown) => {
    file.bytes = new TextEncoder().encode(`m1:${JSON.stringify(stored)}`);
  };

  it("keeps the machine on grants and sessions across restarts, in a file an older app opens", () => {
    const { io, file } = disk();
    const store = new ScreenShareStore(io);
    store.setEnabled(true);
    store.addGrant({ ...DEVICE, machine: M5 });
    store.addControlGrant({ ...DEVICE, machine: M5 });
    store.addGrant({ thumbprint: "t2", label: "A Mac", shortId: "Q4MX" });
    store.recordAudit({
      id: "s3",
      at: "2026-11-25T12:00:00.000Z",
      label: "Work laptop",
      shortId: "7F3A",
      machine: M5,
      mode: "view",
      outcome: "allowed_by_grant",
    });
    const second = new ScreenShareStore(io);
    expect(second.grants.map((grant) => grant.machine)).toEqual([M5, undefined]);
    expect(second.grants[1]).not.toHaveProperty("machine");
    expect(second.controlGrants[0]?.machine).toEqual(M5);
    expect(second.audit[0]?.machine).toEqual(M5);
    // The approved name stays beside the machine: an older app shows that one.
    expect(second.grants[0]).toMatchObject({ label: "Work laptop", shortId: "7F3A" });
    expect(slice1Opens(textOf(file))).toBe(true);
  });

  it("drops a machine that does not read and keeps the grant and the session", () => {
    const { io, file } = disk();
    const first = new ScreenShareStore(io);
    first.setEnabled(true);
    first.addGrant({ ...DEVICE, machine: M5 });
    first.addControlGrant({ ...DEVICE, machine: M5 });
    first.recordAudit({
      id: "s4",
      at: "2026-11-25T12:00:00.000Z",
      label: "Work laptop",
      shortId: "7F3A",
      machine: M5,
      mode: "view",
      outcome: "refused",
    });
    const stored = JSON.parse(textOf(file)) as Record<string, Array<Record<string, unknown>>>;
    stored.grants![0]!.machine = { environmentId: "env-office", name: 7 };
    stored.controlGrants![0]!.machine = "M5";
    stored.audit![0]!.machine = { name: "<b>M5</b>" };
    put(file, stored);
    const store = new ScreenShareStore(io);
    expect(store.storeHealthy).toBe(true);
    expect(store.enabled).toBe(true);
    expect(store.hasGrant("t1")).toBe(true);
    expect(store.hasControlGrant("t1")).toBe(true);
    expect(store.grants[0]).not.toHaveProperty("machine");
    expect(store.controlGrants[0]).not.toHaveProperty("machine");
    expect(store.audit).toHaveLength(1);
    expect(store.audit[0]).not.toHaveProperty("machine");
    // Fields of a machine this build does not know are not carried along.
    stored.grants![0]!.machine = { ...M5, color: 9, script: "<script>" };
    put(file, stored);
    expect(new ScreenShareStore(io).grants[0]?.machine).toEqual({
      environmentId: "env-office",
      name: "M5",
      detail: "Office MacBook Pro",
    });
  });

  it("gives a grant made under a stand-in name the machine's name, without counting it as a use", () => {
    const { io, file, advance } = disk();
    const store = new ScreenShareStore(io);
    store.addGrant({ thumbprint: "t1", label: "A Mac", shortId: "Q4MX" });
    store.addControlGrant({ thumbprint: "t1", label: "A Mac", shortId: "Q4MX" });
    store.addGrant({ thumbprint: "t2", label: "Another Mac", shortId: "K2P9" });
    const before = store.grants[0]!;
    advance(5 * 24 * 60 * 60 * 1000);
    const viewer = { label: "A Mac", shortId: "Q4MX", machine: M5 };
    expect(store.refreshGrantNames("t1", viewer)).toBe(true);
    expect(store.grants[0]).toEqual({ ...before, machine: M5 });
    expect(store.controlGrants[0]).toMatchObject({ machine: M5 });
    // Another device's grant is not touched.
    expect(store.grants[1]).toEqual({
      ...store.grants[1],
      label: "Another Mac",
      shortId: "K2P9",
    });
    expect(store.grants[1]).not.toHaveProperty("machine");

    // The same name again writes nothing.
    const written = file.bytes;
    expect(store.refreshGrantNames("t1", viewer)).toBe(true);
    expect(file.bytes).toBe(written);
    // A grant still runs out 30 days after its last use: naming did not renew it.
    advance(SCREEN_SHARE_GRANT_IDLE_MS - 5 * 24 * 60 * 60 * 1000 + 1);
    expect(store.hasGrant("t1")).toBe(false);
  });

  it("follows the machine's name when it changes, and drops it when the link is gone", () => {
    const { io } = disk();
    const store = new ScreenShareStore(io);
    store.addGrant({ ...DEVICE, machine: M5 });
    const renamed = { ...M5, name: "Desk", color: "rose" };
    store.refreshGrantNames("t1", { label: "Work laptop", shortId: "7F3A", machine: renamed });
    expect(new ScreenShareStore(io).grants[0]?.machine).toEqual(renamed);
    store.refreshGrantNames("t1", { label: "Work laptop", shortId: "7F3A" });
    expect(new ScreenShareStore(io).grants[0]).not.toHaveProperty("machine");
    // A device with no grant gets none from a name.
    expect(store.refreshGrantNames("t9", { label: "x", shortId: "y", machine: M5 })).toBe(true);
    expect(store.hasGrant("t9")).toBe(false);
  });
});

describe("ScreenShareStore and Can unlock (1958, AC-75)", () => {
  const textOf = (file: { bytes: Uint8Array | null }) =>
    new TextDecoder().decode(file.bytes!).slice("host:".length);
  const put = (file: { bytes: Uint8Array | null }, stored: unknown) => {
    file.bytes = new TextEncoder().encode(`host:${JSON.stringify(stored)}`);
  };
  const withUnlock = () => {
    const disked = disk("host");
    const store = new ScreenShareStore(disked.io);
    store.setEnabled(true);
    store.addGrant(DEVICE);
    store.addControlGrant(DEVICE);
    expect(store.addUnlockGrant("t1")).toBe(true);
    return { ...disked, store };
  };

  it("keeps Can unlock across restarts in a file an older app still opens", () => {
    const { io, file, store } = withUnlock();
    store.recordAudit({
      id: "s5",
      at: "2026-11-25T12:00:00.000Z",
      label: "Work laptop",
      shortId: "7F3A",
      mode: "view",
      outcome: "allowed_by_grant",
      lock: [{ event: "unlock_ok", at: "2026-11-25T12:00:05.000Z" }],
    });
    const text = textOf(file);
    expect(JSON.parse(text).unlockGrants).toHaveLength(1);
    expect(slice1Opens(text)).toBe(true);
    const second = new ScreenShareStore(io);
    expect(second.hasUnlockGrant("t1")).toBe(true);
    expect(second.unlockGrants).toEqual([
      {
        thumbprint: "t1",
        grantedAt: "2026-11-25T12:00:00.000Z",
        lastUsedAt: "2026-11-25T12:00:00.000Z",
      },
    ]);
    // Nothing about a password is kept: only who, and when.
    expect(Object.keys(second.unlockGrants[0]!).sort()).toEqual([
      "grantedAt",
      "lastUsedAt",
      "thumbprint",
    ]);
  });

  it("keeps only known lock events and their timestamp on reload", () => {
    const { io, file } = withUnlock();
    const at = "2026-11-25T12:00:00.000Z";
    put(file, {
      ...JSON.parse(textOf(file)),
      audit: [
        {
          id: "first",
          lock: [null, { event: "unknown", at }, { event: "unlock_ok", at, extra: 1 }],
        },
        { id: "second", lock: "invalid" },
      ],
    });
    const stored = new ScreenShareStore(io);
    expect(stored.audit[0]?.lock).toEqual([{ event: "unlock_ok", at }]);
    expect(stored.audit[1]).not.toHaveProperty("lock");
    expect(stored.hasControlGrant("t1")).toBe(true);
  });

  it("an unlock list that does not read drops unlock only", () => {
    const { io, file } = withUnlock();
    put(file, { ...JSON.parse(textOf(file)), unlockGrants: [{ thumbprint: 7 }] });
    const store = new ScreenShareStore(io);
    expect(store.storeHealthy).toBe(true);
    expect(store.enabled).toBe(true);
    expect(store.hasGrant("t1")).toBe(true);
    expect(store.hasControlGrant("t1")).toBe(true);
    expect(store.unlockGrants).toEqual([]);
    expect(store.hasUnlockGrant("t1")).toBe(false);
  });

  it("a control list that does not read drops unlock too", () => {
    const { io, file } = withUnlock();
    put(file, { ...JSON.parse(textOf(file)), controlGrants: [{ thumbprint: 7 }] });
    const store = new ScreenShareStore(io);
    expect(store.storeHealthy).toBe(true);
    expect(store.hasGrant("t1")).toBe(true);
    expect(store.controlGrants).toEqual([]);
    expect(store.unlockGrants).toEqual([]);
    // The next write keeps no unlock entry behind.
    store.setEnabled(true);
    expect(JSON.parse(textOf(file)).unlockGrants).toEqual([]);
  });

  it("drops stored unlock entries when the control list is missing or the wrong shape", () => {
    for (const controlGrants of [undefined, null, "invalid", { thumbprint: "t1" }]) {
      const { io, file } = withUnlock();
      put(file, { ...JSON.parse(textOf(file)), controlGrants });
      const store = new ScreenShareStore(io);
      expect(store.hasGrant("t1")).toBe(true);
      expect(store.hasUnlockGrant("t1")).toBe(false);
      store.setEnabled(true);
      expect(JSON.parse(textOf(file)).unlockGrants).toEqual([]);
    }
  });

  it("an unlock entry without a control grant beside it is not an unlock", () => {
    const { io, file } = withUnlock();
    put(file, { ...JSON.parse(textOf(file)), controlGrants: [] });
    expect(new ScreenShareStore(io).hasUnlockGrant("t1")).toBe(false);
  });

  it("a control grant that ended means no unlock, and a later touch drops the entry", () => {
    const { store, file, advance } = withUnlock();
    store.addControlGrant({ thumbprint: "t2", label: "Desk", shortId: "K2P9" });
    advance(SCREEN_SHARE_GRANT_IDLE_MS - 1_000);
    // Unlock is used, control is not: control still ends on its own date.
    expect(store.touchUnlockGrant("t1")).toBe(true);
    advance(2_000);
    expect(store.hasControlGrant("t1")).toBe(false);
    expect(store.hasUnlockGrant("t1")).toBe(false);
    expect(store.unlockGrants).toEqual([]);
    expect(store.touchControlGrant("t2")).toBe(true);
    expect(JSON.parse(textOf(file)).unlockGrants).toEqual([]);
  });

  it("removing a device removes its unlock grant", () => {
    const { store, file } = withUnlock();
    expect(store.removeGrant("t1")).toBe(true);
    expect(store.hasUnlockGrant("t1")).toBe(false);
    expect(JSON.parse(textOf(file)).unlockGrants).toEqual([]);
  });

  it("a new control consent resets Can unlock for that device only", () => {
    const { store } = withUnlock();
    const other = { thumbprint: "t2", label: "Desk", shortId: "K2P9" };
    store.addControlGrant(other);
    expect(store.addUnlockGrant("t2")).toBe(true);
    store.addControlGrant(DEVICE);
    expect(store.hasControlGrant("t1")).toBe(true);
    expect(store.hasUnlockGrant("t1")).toBe(false);
    expect(store.hasUnlockGrant("t2")).toBe(true);
  });

  it("Can unlock ends 30 days after its last use, and a use restarts it", () => {
    const { store, advance } = withUnlock();
    advance(SCREEN_SHARE_GRANT_IDLE_MS - 1_000);
    store.touchControlGrant("t1");
    // A control use is not an unlock use.
    advance(2_000);
    expect(store.hasControlGrant("t1")).toBe(true);
    expect(store.hasUnlockGrant("t1")).toBe(false);

    store.addControlGrant(DEVICE);
    store.addUnlockGrant("t1");
    advance(SCREEN_SHARE_GRANT_IDLE_MS - 1_000);
    store.touchControlGrant("t1");
    store.touchUnlockGrant("t1");
    advance(SCREEN_SHARE_GRANT_IDLE_MS - 1_000);
    expect(store.hasUnlockGrant("t1")).toBe(true);
    advance(2_000);
    expect(store.hasUnlockGrant("t1")).toBe(false);
  });

  it("addUnlockGrant without a live control grant returns false and writes nothing", () => {
    const { io, file } = disk("host");
    const store = new ScreenShareStore(io);
    store.addGrant(DEVICE);
    const written = file.bytes;
    expect(store.addUnlockGrant("t1")).toBe(false);
    expect(file.bytes).toBe(written);
    expect(store.hasUnlockGrant("t1")).toBe(false);
  });

  it("removeUnlockGrant turns unlock off and leaves control", () => {
    const { store } = withUnlock();
    expect(store.removeUnlockGrant("t1")).toBe(true);
    expect(store.hasUnlockGrant("t1")).toBe(false);
    expect(store.hasControlGrant("t1")).toBe(true);
  });

  it("a write that fails keeps the old unlock state and says so", () => {
    const { store, file } = withUnlock();
    file.failWrites = true;
    expect(store.removeUnlockGrant("t1")).toBe(false);
    expect(store.hasUnlockGrant("t1")).toBe(true);
    expect(store.storeWritable).toBe(false);
  });

  it("appendLockEvent appends to that session's entry and keeps the rest", () => {
    const { store } = withUnlock();
    const base = {
      at: "2026-11-25T12:00:00.000Z",
      label: "Work laptop",
      shortId: "7F3A",
      mode: "view",
      outcome: "allowed_by_grant",
    } as const;
    store.recordAudit({ ...base, id: "s6", startedAt: "2026-11-25T12:00:00.000Z", frames: 3 });
    store.recordAudit({ ...base, id: "s7" });
    expect(store.appendLockEvent("s6", "unlock_tried", "2026-11-25T12:00:01.000Z")).toBe(true);
    expect(store.appendLockEvent("s6", "unlock_ok", "2026-11-25T12:00:02.000Z")).toBe(true);
    expect(store.audit.map((entry) => entry.id)).toEqual(["s6", "s7"]);
    expect(store.audit[0]).toEqual({
      ...base,
      id: "s6",
      startedAt: "2026-11-25T12:00:00.000Z",
      frames: 3,
      lock: [
        { event: "unlock_tried", at: "2026-11-25T12:00:01.000Z" },
        { event: "unlock_ok", at: "2026-11-25T12:00:02.000Z" },
      ],
    });
    expect(store.audit[1]).not.toHaveProperty("lock");
    // A later update of the session without `lock` keeps the events.
    store.recordAudit({ ...base, id: "s6", endedAt: "2026-11-25T12:10:00.000Z" });
    expect(store.audit.find((entry) => entry.id === "s6")?.lock).toHaveLength(2);
    expect(store.appendLockEvent("missing", "relocked", "2026-11-25T12:11:00.000Z")).toBe(false);
  });
});
