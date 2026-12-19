import {
  encodeScreenShareHostFrame,
  SCREEN_SHARE_CLOSE_REFUSED,
  SCREEN_SHARE_HOST_PROOF_RENEW_MS,
  type ScreenShareReadiness,
  type ScreenShareViewerDevice,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  HOST_REFUSED_RETRY_MS,
  HOST_RETRY_MS,
  ScreenShareHost,
  type HostSocket,
} from "./ScreenShareHost.ts";

const SID = "0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9";
const DEVICE: ScreenShareViewerDevice = {
  thumbprint: "thumb",
  label: "Work laptop",
  shortId: "7F3A",
  kind: "connect",
};

function rig(
  target: { url: string; proof: string } | null = { url: "ws://h/host?wsTicket=t", proof: "p1" },
) {
  const sockets: Array<
    HostSocket & { sent: Array<string | Uint8Array>; closed: boolean; url: string }
  > = [];
  const timers: Array<{ ms: number; run: () => void; live: boolean }> = [];
  const calls: Array<string> = [];
  const devices: Array<ScreenShareViewerDevice> = [];
  const links: Array<string> = [];
  const asks: Array<ScreenShareViewerDevice> = [];
  const state = {
    readiness: undefined as ScreenShareReadiness | undefined,
    target,
    nextProof: "p2" as string | null,
    status: { enabled: true, supported: true, busy: false },
  };
  const host = new ScreenShareHost({
    target: () => Promise.resolve(state.target),
    proof: () => Promise.resolve(state.nextProof),
    open: (url) => {
      const socket = {
        url,
        sent: [] as Array<string | Uint8Array>,
        closed: false,
        send: (data: string | Uint8Array) => void socket.sent.push(data),
        close: () => {
          socket.closed = true;
        },
        onOpen: null,
        onMessage: null,
        onClose: null,
      } as HostSocket & { sent: Array<string | Uint8Array>; closed: boolean; url: string };
      sockets.push(socket);
      return socket;
    },
    after: (ms, run) => {
      const timer = { ms, run, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
    sessions: {
      status: () => state.status,
      opened: (sid, environmentId, device) => {
        devices.push(device);
        calls.push(`opened:${sid}:${environmentId}:${device.label}`);
      },
      received: (sid, payload) => void calls.push(`received:${sid}:${[...payload].join(",")}`),
      closed: (sid, reason) =>
        void calls.push(reason === undefined ? `closed:${sid}` : `closed:${sid}:${reason}`),
      disconnected: () => void calls.push("disconnected"),
    },
    onLink: (link) => void links.push(link),
    readiness: () => state.readiness,
    onSetupRequest: (device) => void asks.push(device),
  });
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
  /** Runs the one retry timer that is waiting. */
  const fire = async () => {
    const timer = timers.find((candidate) => candidate.live);
    if (timer === undefined) throw new Error("No retry is waiting.");
    timer.live = false;
    timer.run();
    await turn();
    return timer.ms;
  };
  const texts = (index = 0) =>
    sockets[index]!.sent.filter((item): item is string => typeof item === "string").map(
      (item) => JSON.parse(item) as Record<string, unknown>,
    );
  /** A started link whose server accepted the proof. */
  const attached = async () => {
    host.start();
    await turn();
    sockets[0]!.onOpen?.();
    sockets[0]!.onMessage?.(JSON.stringify({ t: "attached" }));
  };
  return { host, sockets, timers, calls, devices, links, asks, state, turn, fire, texts, attached };
}

describe("ScreenShareHost", () => {
  it("sends its proof first and publishes its status only once the server accepted it", async () => {
    const r = rig();
    r.host.start();
    await r.turn();
    expect(r.sockets[0]!.url).toBe("ws://h/host?wsTicket=t");
    r.host.publishStatus();
    r.host.send(SID, new Uint8Array([1]));
    expect(r.sockets[0]!.sent).toEqual([]);
    r.sockets[0]!.onOpen?.();
    expect(r.texts()).toEqual([{ t: "hello", proof: "p1" }]);
    r.sockets[0]!.onMessage?.(JSON.stringify({ t: "attached" }));
    expect(r.texts()).toEqual([
      { t: "hello", proof: "p1" },
      { t: "status", status: { enabled: true, supported: true, busy: false } },
    ]);
    expect(r.links).toEqual(["attached"]);
    expect(r.host.state).toBe("attached");
  });

  it("acts on nothing the server says before it said attached", async () => {
    const r = rig();
    r.host.start();
    await r.turn();
    r.sockets[0]!.onOpen?.();
    r.sockets[0]!.onMessage?.(
      JSON.stringify({ t: "open", sid: SID, environmentId: "env", device: DEVICE }),
    );
    r.sockets[0]!.onMessage?.(encodeScreenShareHostFrame(SID, new Uint8Array([1, 2])));
    expect(r.calls).toEqual([]);
  });

  it("passes a viewer's opening, its bytes and its leaving to the sessions", async () => {
    const r = rig();
    await r.attached();
    const socket = r.sockets[0]!;
    socket.onMessage?.(
      JSON.stringify({ t: "open", sid: SID, environmentId: "env", device: DEVICE }),
    );
    socket.onMessage?.(encodeScreenShareHostFrame(SID, new Uint8Array([1, 2])));
    socket.onMessage?.(JSON.stringify({ t: "closed", sid: SID }));
    socket.onMessage?.(JSON.stringify({ t: "closed", sid: SID, reason: "device_removed" }));
    socket.onMessage?.(JSON.stringify({ t: "closed", sid: SID, reason: "not_a_real_reason" }));
    // A real reason the relay never gives is not taken from the server either.
    socket.onMessage?.(JSON.stringify({ t: "closed", sid: SID, reason: "denied" }));
    expect(r.calls).toEqual([
      `opened:${SID}:env:Work laptop`,
      `received:${SID}:1,2`,
      `closed:${SID}`,
      `closed:${SID}:device_removed`,
      `closed:${SID}`,
      `closed:${SID}`,
    ]);
    r.host.send(SID, new Uint8Array([9]));
    r.host.close(SID, "denied");
    expect(socket.sent.at(-2)).toEqual(encodeScreenShareHostFrame(SID, new Uint8Array([9])));
    expect(r.texts().at(-1)).toEqual({ t: "close", sid: SID, reason: "denied" });
  });

  it("passes on the machine the server linked the device to, and only what it knows of it", async () => {
    const r = rig();
    await r.attached();
    const socket = r.sockets[0]!;
    const open = (device: unknown) =>
      socket.onMessage?.(JSON.stringify({ t: "open", sid: SID, environmentId: "env", device }));
    const machine = {
      environmentId: "env-office",
      name: "M5",
      detail: "Office Mac",
      color: "teal",
    };
    open({ ...DEVICE, claimedLabel: "SpecWithCode Desktop", machine });
    expect(r.devices[0]).toEqual({ ...DEVICE, claimedLabel: "SpecWithCode Desktop", machine });
    // No machine: the device as it always was.
    open(DEVICE);
    expect(r.devices[1]).toEqual(DEVICE);
    // A machine that does not read costs the name only: the session still opens.
    for (const bad of [
      "M5",
      7,
      null,
      [machine],
      { name: "M5" },
      { environmentId: "env-office" },
      { environmentId: "env-office", name: "" },
      { environmentId: "env-office", name: "x".repeat(500) },
    ])
      open({ ...DEVICE, machine: bad });
    expect(r.devices).toHaveLength(10);
    for (const device of r.devices.slice(2)) expect(device).toEqual(DEVICE);
    // Nothing else the message carries is kept.
    open({ ...DEVICE, machine: { ...machine, color: 4, extra: "x" }, also: "this" });
    expect(r.devices[10]).toEqual({
      ...DEVICE,
      machine: { environmentId: "env-office", name: "M5", detail: "Office Mac" },
    });
  });

  it("keeps the server's proven machine link only as true, with or without a machine name (1958)", async () => {
    const r = rig();
    await r.attached();
    const socket = r.sockets[0]!;
    const open = (device: unknown) =>
      socket.onMessage?.(JSON.stringify({ t: "open", sid: SID, environmentId: "env", device }));
    open({ ...DEVICE, linked: true });
    expect(r.devices[0]).toEqual({ ...DEVICE, linked: true });
    open({ ...DEVICE, linked: true, machine: { environmentId: "env-office", name: "Desk" } });
    expect(r.devices[1]).toEqual({
      ...DEVICE,
      linked: true,
      machine: { environmentId: "env-office", name: "Desk" },
    });
    // Anything but `true` is no link, and the session still opens.
    for (const bad of [false, "true", 1, null, {}]) open({ ...DEVICE, linked: bad });
    expect(r.devices).toHaveLength(7);
    for (const device of r.devices.slice(2)) expect(device).not.toHaveProperty("linked");
  });

  it("drops what is not a message it knows", async () => {
    const r = rig();
    await r.attached();
    const socket = r.sockets[0]!;
    for (const bad of [
      "not json",
      JSON.stringify({ t: "open", sid: "nope", environmentId: "env", device: DEVICE }),
      JSON.stringify({ t: "open", sid: SID, environmentId: "env", device: { label: "x" } }),
      JSON.stringify({ t: "open", sid: SID, device: DEVICE }),
      JSON.stringify({ t: "run", sid: SID }),
      JSON.stringify([1]),
    ])
      socket.onMessage?.(bad);
    socket.onMessage?.(new Uint8Array([1, 2, 3]));
    expect(r.calls).toEqual([]);
  });

  it("when the server refuses the proof: says so and waits a minute before trying again", async () => {
    const r = rig();
    r.host.start();
    await r.turn();
    r.sockets[0]!.onOpen?.();
    r.sockets[0]!.onClose?.(SCREEN_SHARE_CLOSE_REFUSED, "not_this_machines_app");
    expect(r.links).toEqual(["refused"]);
    expect(r.calls).toEqual([]);
    expect(await r.fire()).toBe(HOST_REFUSED_RETRY_MS);
    expect(r.sockets).toHaveLength(2);
  });

  it("when another program takes the link: ends the sessions, says so and waits a minute", async () => {
    const r = rig();
    await r.attached();
    r.sockets[0]!.onClose?.(1012, "replaced");
    expect(r.calls).toEqual(["disconnected"]);
    expect(r.links).toEqual(["attached", "replaced"]);
    expect(await r.fire()).toBe(HOST_REFUSED_RETRY_MS);
    r.sockets[1]!.onOpen?.();
    r.sockets[1]!.onMessage?.(JSON.stringify({ t: "attached" }));
    expect(r.links.at(-1)).toBe("attached");
  });

  it("reconnects after an ordinary drop, backing off while the server stays away", async () => {
    const r = rig();
    await r.attached();
    r.sockets[0]!.onClose?.(1006, "");
    expect(r.calls).toEqual(["disconnected"]);
    expect(r.links).toEqual(["attached", "connecting"]);
    expect(await r.fire()).toBe(HOST_RETRY_MS[0]);
    r.sockets[1]!.onClose?.(1006, "");
    expect(await r.fire()).toBe(HOST_RETRY_MS[1]);
    r.state.target = null;
    r.sockets[2]!.onClose?.(1006, "");
    expect(await r.fire()).toBe(HOST_RETRY_MS[2]);
    // No server to dial: no socket, another wait.
    expect(r.sockets).toHaveLength(3);
    expect(await r.fire()).toBe(HOST_RETRY_MS[3]);
  });

  it("stops: closes the socket, forgets the retry and ignores what arrives late", async () => {
    const r = rig();
    await r.attached();
    const socket = r.sockets[0]!;
    r.host.stop();
    expect(socket.closed).toBe(true);
    socket.onMessage?.(
      JSON.stringify({ t: "open", sid: SID, environmentId: "env", device: DEVICE }),
    );
    socket.onClose?.(1000, "");
    expect(r.calls).toEqual([]);
    expect(r.timers.filter((timer) => timer.live)).toEqual([]);
  });

  it("sends a new proof over the open link every few minutes, and stops when the link goes", async () => {
    const r = rig();
    await r.attached();
    expect(await r.fire()).toBe(SCREEN_SHARE_HOST_PROOF_RENEW_MS);
    expect(r.texts().at(-1)).toEqual({ t: "hello", proof: "p2" });
    r.state.nextProof = "p3";
    expect(await r.fire()).toBe(SCREEN_SHARE_HOST_PROOF_RENEW_MS);
    expect(r.texts().at(-1)).toEqual({ t: "hello", proof: "p3" });
    // No proof to be had right now: nothing is sent, and it is tried again later.
    r.state.nextProof = null;
    const sent = r.sockets[0]!.sent.length;
    await r.fire();
    expect(r.sockets[0]!.sent).toHaveLength(sent);
    r.host.stop();
    expect(r.timers.filter((timer) => timer.live)).toEqual([]);
  });

  it("when its proof ran out: comes straight back with a new one, and is not shown as refused", async () => {
    const r = rig();
    await r.attached();
    r.state.target = { url: "ws://h/host?wsTicket=u", proof: "p9" };
    r.sockets[0]!.onClose?.(SCREEN_SHARE_CLOSE_REFUSED, "proof_stale");
    expect(r.calls).toEqual(["disconnected"]);
    expect(r.links).toEqual(["attached", "connecting"]);
    expect(await r.fire()).toBe(HOST_RETRY_MS[0]);
    r.sockets[1]!.onOpen?.();
    expect(r.texts(1)).toEqual([{ t: "hello", proof: "p9" }]);
  });

  it("sends what this Mac still needs with its status, once it has a reading (1519)", async () => {
    const r = rig();
    await r.attached();
    r.state.readiness = {
      screenRecording: true,
      control: "accessibility",
      controlList: "device_control",
      controlWasAllowed: false,
    };
    r.host.publishStatus();
    expect(r.texts().at(-1)).toEqual({
      t: "status",
      status: { enabled: true, supported: true, busy: false, readiness: r.state.readiness },
    });
  });

  it("passes on an ask to set up only once attached, and only with a device that reads", async () => {
    const r = rig();
    r.host.start();
    await r.turn();
    r.sockets[0]!.onOpen?.();
    const ask = JSON.stringify({ t: "setup_request", device: DEVICE });
    r.sockets[0]!.onMessage?.(ask);
    expect(r.asks).toEqual([]);
    r.sockets[0]!.onMessage?.(JSON.stringify({ t: "attached" }));
    r.sockets[0]!.onMessage?.(JSON.stringify({ t: "setup_request", device: { label: 7 } }));
    r.sockets[0]!.onMessage?.(ask);
    expect(r.asks).toEqual([DEVICE]);
    // An ask opens no session.
    expect(r.calls).toEqual([]);
  });
});
