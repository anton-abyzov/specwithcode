import {
  SCREEN_SHARE_MAX_VIEWER_RECORD_BYTES,
  SCREEN_SHARE_RECORD,
  SCREEN_SHARE_WIRE,
  encodeScreenShareFrame,
  packScreenShareUnlock,
  type ScreenShareSessionState,
} from "@specweave-studio/contracts";
import { computeDpopJwkThumbprint, type DpopPublicJwk } from "@specweave-studio/shared/dpop";
import {
  acceptScreenShareProof,
  makeScreenShareOpener,
  makeScreenShareSealer,
  newScreenShareMachineKey,
  screenShareKnockHolds,
  startScreenShareTarget,
} from "@specweave-studio/shared/screenShareChannel";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  ScreenViewerSession,
  type ScreenViewerDeviceKey,
  type ScreenViewerSocket,
} from "./screenShareClient";
import { measureDesktopInput, ScreenViewerMeasure } from "./screenViewerMeasure.logic";
import type { ScreenViewerModel } from "./screenViewer.logic";

const ENV = "environment-1";
const SID = "0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9";
const NONCE = "b3f1c2d4e5a697887766554433221100";
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const DISPLAYS = [{ id: "1", label: "Built-in display", primary: true }];

async function makeDeviceKey(): Promise<ScreenViewerDeviceKey & { thumbprint: string }> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const exported = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const publicJwk = { kty: "EC", crv: "P-256", x: exported.x!, y: exported.y! } as DpopPublicJwk;
  return {
    publicJwk,
    thumbprint: computeDpopJwkThumbprint(publicJwk),
    sign: async (data) =>
      new Uint8Array(
        await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, data),
      ),
  };
}

/** A view wired to a socket the test holds, with the machine's half of the real handshake. */
async function rig(options?: {
  /** A machine key saved on this device before: this machine's own, or some other. */
  readonly pin?: "own" | "another";
  readonly deviceKey?: boolean;
  readonly inboundMaxBytes?: number;
  readonly announce?: () => Promise<unknown>;
}) {
  const device = await makeDeviceKey();
  const machineKey = newScreenShareMachineKey();
  let now = Date.parse("2026-11-25T12:00:00Z");
  const sent: Array<Uint8Array> = [];
  const models: Array<ScreenViewerModel> = [];
  const observe = vi.fn((model: ScreenViewerModel) => void models.push(model));
  const drawn: Array<number> = [];
  const order: Array<string> = [];
  /** Frames whose drawing began, and who waits for one to begin. */
  const begun = new Set<number>();
  const beginWaiters = new Map<number, () => void>();
  const drawBegan = (seq: number) =>
    begun.has(seq)
      ? Promise.resolve()
      : new Promise<void>((resolve) => void beginWaiters.set(seq, resolve));
  const pins = new Map<string, string>(
    options?.pin === undefined
      ? []
      : [
          [
            ENV,
            options.pin === "own" ? machineKey.publicKey : newScreenShareMachineKey().publicKey,
          ],
        ],
  );
  const state = {
    closed: false,
    ticks: null as (() => void) | null,
    /** While set, drawing a frame waits on it. */
    hold: null as Promise<void> | null,
    /** The socket does not take what is sent (it is closing). */
    decline: false,
  };
  const socket: ScreenViewerSocket = {
    send: (bytes) => {
      if (state.decline) return false;
      order.push(`send:${bytes[0]}`);
      sent.push(bytes);
      return true;
    },
    close: () => {
      state.closed = true;
    },
    onText: null,
    onBinary: null,
    onClose: null,
  };
  const session = new ScreenViewerSession({
    environmentId: ENV,
    open: () => Promise.resolve(socket),
    ...(options?.announce && { announce: options.announce }),
    deviceKey: () => Promise.resolve(options?.deviceKey === false ? null : device),
    pins: { read: (id) => pins.get(id), write: (id, key) => void pins.set(id, key) },
    now: () => now,
    every: (_ms, run) => {
      state.ticks = run;
      return () => {
        state.ticks = null;
      };
    },
    onModel: observe,
    draw: async (header) => {
      begun.add(header.seq);
      beginWaiters.get(header.seq)?.();
      // Drawing takes a moment; the confirmation must wait for it.
      await Promise.resolve();
      if (state.hold !== null) await state.hold;
      order.push(`draw:${header.seq}`);
      drawn.push(header.seq);
    },
    clear: () => void order.push("clear"),
    ...(options?.inboundMaxBytes === undefined ? {} : { inboundMaxBytes: options.inboundMaxBytes }),
  });
  session.start();
  await session.idle();

  /** The server's first word: sign this. Takes the answer off `sent` and says whether it holds. */
  const knock = async (environmentId = ENV) => {
    socket.onText?.(JSON.stringify({ t: "prove", nonce: NONCE, environmentId }));
    await session.idle();
    const answer = sent.shift();
    if (answer === undefined) return null;
    expect(answer[0]).toBe(SCREEN_SHARE_WIRE.knock);
    return screenShareKnockHolds({
      jws: decoder.decode(answer.subarray(1)),
      environmentId: ENV,
      nonce: NONCE,
      thumbprint: device.thumbprint,
      nowEpochSeconds: Math.floor(now / 1000),
    });
  };

  /** The machine's half: answers the hello, takes the proof, then speaks sealed. */
  const machine = async () => {
    expect(await knock()).toBe(true);
    socket.onText?.(JSON.stringify({ t: "open", sid: SID, environmentId: ENV }));
    await session.idle();
    const hello = sent[0]!;
    expect(hello[0]).toBe(SCREEN_SHARE_WIRE.hello);
    const start = startScreenShareTarget({
      hello: JSON.parse(decoder.decode(hello.subarray(1))),
      environmentId: ENV,
      sessionId: SID,
      attestedThumbprint: device.thumbprint,
      machineKey,
    });
    socket.onBinary?.(
      new Uint8Array([
        SCREEN_SHARE_WIRE.challenge,
        ...encoder.encode(JSON.stringify(start.challenge)),
      ]),
    );
    await session.idle();
    const proof = sent[1];
    if (proof === undefined) return null;
    expect(proof[0]).toBe(SCREEN_SHARE_WIRE.proof);
    const accepted = acceptScreenShareProof({
      start,
      proof: JSON.parse(decoder.decode(proof.subarray(1))),
      environmentId: ENV,
      sessionId: SID,
      nowEpochSeconds: Math.floor(now / 1000),
    });
    const sealer = makeScreenShareSealer(accepted.keys.toViewer, SID);
    const opener = makeScreenShareOpener(accepted.keys.toTarget, SID);
    let read = 2;
    /** Hands a record to the view without waiting for it to be read. */
    const arrive = async (type: number, data: Uint8Array) => {
      const record = await sealer.seal(type, data);
      socket.onBinary?.(new Uint8Array([SCREEN_SHARE_WIRE.sealed, ...record]));
    };
    const say = async (type: number, data: Uint8Array) => {
      await arrive(type, data);
      await session.idle();
    };
    const heardRaw = async () => {
      const records = [];
      for (; read < sent.length; read += 1) {
        expect(sent[read]![0]).toBe(SCREEN_SHARE_WIRE.sealed);
        expect(sent[read]!.length).toBeLessThanOrEqual(SCREEN_SHARE_MAX_VIEWER_RECORD_BYTES);
        records.push(await opener.open(sent[read]!.subarray(1)));
      }
      return records;
    };
    return {
      code: accepted.code,
      knowsMachine: start.hello.knowsMachine,
      say: (type: number, value: unknown) => say(type, encoder.encode(JSON.stringify(value))),
      arrive: (type: number, value: unknown) => arrive(type, encoder.encode(JSON.stringify(value))),
      frameArrives: (seq: number) =>
        arrive(
          SCREEN_SHARE_RECORD.frame,
          encodeScreenShareFrame(
            { seq, displayId: "1", width: 640, height: 400 },
            new Uint8Array([0xff, 0xd8, seq]),
          ),
        ),
      state: (value: ScreenShareSessionState) =>
        say(SCREEN_SHARE_RECORD.state, encoder.encode(JSON.stringify(value))),
      frame: (seq: number) =>
        say(
          SCREEN_SHARE_RECORD.frame,
          encodeScreenShareFrame(
            { seq, displayId: "1", width: 640, height: 400 },
            new Uint8Array([0xff, 0xd8, seq]),
          ),
        ),
      /** Opens what the viewer sent since the last call. */
      heardRaw,
      heard: async () => {
        const records: Array<{ type: number; body: Record<string, unknown> }> = [];
        for (const record of await heardRaw()) {
          records.push({ type: record.type, body: JSON.parse(decoder.decode(record.data)) });
        }
        return records;
      },
    };
  };
  const live: ScreenShareSessionState = {
    phase: "live",
    displays: DISPLAYS,
    displayId: "1",
    endsAt: now + 7_200_000,
  };
  return {
    session,
    socket,
    sent,
    models,
    observe,
    drawn,
    drawBegan,
    order,
    pins,
    state,
    machine,
    knock,
    machineKey,
    live,
    advance: async (ms: number) => {
      now += ms;
      state.ticks?.();
      await session.idle();
    },
  };
}

describe("ScreenViewerSession", () => {
  it("first use: the code from the machine's screen, then live, the key saved, frames drawn before they are confirmed", async () => {
    const r = await rig();
    const machine = (await r.machine())!;
    expect(machine.knowsMachine).toBe(false);
    await machine.state({ phase: "waiting_for_approval" });
    await machine.state({ phase: "needs_code", triesLeft: 3 });
    expect(r.session.model.phase).toMatchObject({ kind: "needs_code" });

    // A wrong code is not sent anywhere.
    r.session.typedCode(machine.code === "000000" ? "111111" : "000000");
    await r.session.idle();
    expect(await machine.heard()).toEqual([]);
    expect(r.pins.size).toBe(0);

    r.session.typedCode(machine.code);
    await r.session.idle();
    expect(await machine.heard()).toEqual([
      { type: SCREEN_SHARE_RECORD.confirmCode, body: { code: machine.code } },
    ]);
    expect(r.pins.size).toBe(0);

    await machine.state(r.live);
    expect(r.session.model.phase).toMatchObject({ kind: "live" });
    expect(r.pins.get(ENV)).toBe(r.machineKey.publicKey);

    await machine.frame(1);
    expect(r.drawn).toEqual([1]);
    expect(r.order.slice(-2)).toEqual(["draw:1", `send:${SCREEN_SHARE_WIRE.sealed}`]);
    expect(await machine.heard()).toEqual([
      { type: SCREEN_SHARE_RECORD.frameReceived, body: { seq: 1 } },
    ]);

    await r.advance(20_000);
    expect(await machine.heard()).toEqual([
      { type: SCREEN_SHARE_RECORD.frameReceived, body: { seq: 1 } },
    ]);

    r.session.end();
    await r.session.idle();
    expect(await machine.heard()).toEqual([{ type: SCREEN_SHARE_RECORD.end, body: {} }]);
    expect(r.state.closed).toBe(true);
    expect(r.state.ticks).toBeNull();
  });

  it("says when it drops input it was given while not controlling (1519)", async () => {
    const r = await rig();
    const machine = (await r.machine())!;
    await machine.state({ phase: "needs_code", triesLeft: 3 });
    r.session.typedCode(machine.code);
    await r.session.idle();
    await machine.state(r.live);
    await machine.heard();
    const dropped: Array<number> = [];
    // Viewing, not controlling: the record is not sent, and the caller hears so.
    r.session.sendInput("1", [{ t: "key", code: "KeyA", down: true }], 7, () => dropped.push(7));
    // Handed over and not through the queue yet: the sender holds the next record.
    expect(r.session.inputBusy).toBe(true);
    await r.session.idle();
    expect(r.session.inputBusy).toBe(false);
    expect(dropped).toEqual([7]);
    expect(await machine.heard()).toEqual([]);
  });

  it("with another key saved for this machine: refuses before any proof is sent, and shows nothing", async () => {
    const r = await rig({ pin: "another" });
    expect(await r.machine()).toBeNull();
    expect(r.session.model.phase).toEqual({ kind: "ended", end: { kind: "machine_key_changed" } });
    // Only the hello went out.
    expect(r.sent).toHaveLength(1);
    expect(r.state.closed).toBe(true);
    expect(r.drawn).toEqual([]);
  });

  it("with the machine's key saved: says so in the hello, needs no code and saves nothing again", async () => {
    const r = await rig({ pin: "own" });
    const machine = (await r.machine())!;
    expect(machine.knowsMachine).toBe(true);
    await machine.state(r.live);
    expect(r.session.model.phase).toMatchObject({ kind: "live" });
    await machine.frame(1);
    expect(r.drawn).toEqual([1]);
    expect(r.pins.get(ENV)).toBe(r.machineKey.publicKey);
  });

  it("ends with wrong_machine when the server names another machine than the one asked for, and sends nothing", async () => {
    const r = await rig();
    expect(await r.knock()).toBe(true);
    r.socket.onText?.(JSON.stringify({ t: "open", sid: SID, environmentId: "another" }));
    await r.session.idle();
    expect(r.sent).toEqual([]);
    expect(r.session.model.phase).toEqual({ kind: "ended", end: { kind: "wrong_machine" } });
    expect(r.pins.size).toBe(0);
    expect(r.state.closed).toBe(true);
  });

  it("signs the server's nonce with the device's key first, once, and only for the machine asked for", async () => {
    // Asked to sign for another machine: nothing is signed, and the view ends with its own state.
    const other = await rig();
    expect(await other.knock("another")).toBeNull();
    expect(other.session.model.phase).toEqual({ kind: "ended", end: { kind: "wrong_machine" } });

    // A session that arrives before the nonce was answered is not this device's.
    const early = await rig();
    early.socket.onText?.(JSON.stringify({ t: "open", sid: SID, environmentId: ENV }));
    await early.session.idle();
    expect(early.sent).toEqual([]);
    expect(early.session.model.phase).toEqual({ kind: "ended", end: { kind: "handshake" } });

    // A second nonce on the same socket gets no second signature.
    const twice = await rig();
    expect(await twice.knock()).toBe(true);
    expect(await twice.knock()).toBeNull();
    expect(twice.session.model.phase).toEqual({ kind: "ended", end: { kind: "handshake" } });

    // Something that is not shaped like a nonce is not signed either.
    const odd = await rig();
    odd.socket.onText?.(JSON.stringify({ t: "prove", nonce: '{"aud":"x"}', environmentId: ENV }));
    await odd.session.idle();
    expect(odd.sent).toEqual([]);
    expect(odd.session.model.phase).toEqual({ kind: "ended", end: { kind: "handshake" } });
  });

  it("ends on a sealed record that was changed on the way, and draws nothing from it", async () => {
    const again = await rig();
    const machine = (await again.machine())!;
    await machine.state({ phase: "needs_code", triesLeft: 3 });
    const sealed = new Uint8Array([SCREEN_SHARE_WIRE.sealed, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    again.socket.onBinary?.(sealed);
    await again.session.idle();
    expect(again.session.model.phase).toEqual({ kind: "ended", end: { kind: "handshake" } });
    expect(again.drawn).toEqual([]);
    expect(again.pins.size).toBe(0);
  });

  it("says why when this device has no key, and when the socket never opened", async () => {
    const keyless = await rig({ deviceKey: false });
    expect(keyless.session.model.phase).toEqual({ kind: "ended", end: { kind: "no_device_key" } });

    const r = await rig();
    r.socket.onClose?.(1006, "");
    await r.session.idle();
    expect(r.session.model.phase).toEqual({ kind: "ended", end: { kind: "not_let_in" } });

    // The machine's answer to a device that did prove its key: sharing is off there.
    const refused = await rig();
    expect(await refused.knock()).toBe(true);
    refused.socket.onClose?.(4460, "off");
    await refused.session.idle();
    expect(refused.session.model.phase).toEqual({
      kind: "ended",
      end: { kind: "reason", reason: "off" },
    });
  });

  it("after the surface is gone: ends the session and reports nothing more", async () => {
    const r = await rig();
    const machine = (await r.machine())!;
    await machine.state({ phase: "waiting_for_approval" });
    const seen = r.models.length;
    r.session.dispose();
    await r.session.idle();
    expect(r.models).toHaveLength(seen);
    expect(await machine.heard()).toEqual([{ type: SCREEN_SHARE_RECORD.end, body: {} }]);
    expect(r.state.closed).toBe(true);
  });
});

describe("telling the machine which of the owner's machines this window is on", () => {
  /** A view that records the order in which it asked for things. */
  async function started(announce: (() => Promise<unknown>) | undefined, deviceKey = true) {
    const device = await makeDeviceKey();
    const order: Array<string> = [];
    const models: Array<ScreenViewerModel> = [];
    const socket: ScreenViewerSocket = {
      send: () => undefined,
      close: () => void order.push("close"),
      onText: null,
      onBinary: null,
      onClose: null,
    };
    const session = new ScreenViewerSession({
      environmentId: ENV,
      open: () => {
        order.push("open");
        return Promise.resolve(socket);
      },
      deviceKey: () => Promise.resolve(deviceKey ? device : null),
      ...(announce === undefined
        ? {}
        : {
            announce: () => {
              order.push("announce");
              return announce();
            },
          }),
      pins: { read: () => undefined, write: () => undefined },
      now: () => 0,
      every: () => () => undefined,
      onModel: (model) => void models.push(model),
      draw: () => Promise.resolve(),
      clear: () => undefined,
    });
    session.start();
    return { session, order, models, socket };
  }

  it("happens once, before the socket opens, and the view opens whatever came of it", async () => {
    const told = await started(() => Promise.resolve("delivered"));
    await told.session.idle();
    expect(told.order).toEqual(["announce", "open"]);

    const failed = await started(() => Promise.reject(new Error("no such endpoint")));
    await failed.session.idle();
    expect(failed.order).toEqual(["announce", "open"]);
    expect(failed.socket.onText).not.toBeNull();

    // A view with nothing to say (a browser, an older build) opens as before.
    const plain = await started(undefined);
    await plain.session.idle();
    expect(plain.order).toEqual(["open"]);
  });

  it("is not tried by a device with no key, and opens nothing once the view was closed meanwhile", async () => {
    const keyless = await started(() => Promise.resolve(), false);
    await keyless.session.idle();
    expect(keyless.order).toEqual([]);

    let release: () => void = () => undefined;
    const closing = await started(() => new Promise<void>((resolve) => void (release = resolve)));
    // Let the view reach the announcement, then close it while that is still out.
    for (let turn = 0; turn < 5 && closing.order.length === 0; turn += 1)
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(closing.order).toEqual(["announce"]);
    closing.session.dispose();
    release();
    await closing.session.idle();
    expect(closing.order).toEqual(["announce"]);
  });
});

/** 1519 `text`: a view controlling a machine whose helper posts text. */
async function typing() {
  const r = await rig({ pin: "own" });
  const machine = (await r.machine())!;
  await machine.state({ ...r.live, features: ["viewport", "control", "text"] });
  r.session.requestControl();
  await r.session.idle();
  await machine.say(SCREEN_SHARE_RECORD.control, { mode: "controlling", text: true });
  await machine.heard();
  const outcomes: Array<string> = [];
  const send = (run: number, seq: number, text = "hello") =>
    r.session.typeText("1", [{ t: "text", text }], undefined, { run, seq }, (outcome) =>
      outcomes.push(`${run}:${seq}:${outcome}`),
    );
  const inputs = async () =>
    (await machine.heard()).filter((record) => record.type === SCREEN_SHARE_RECORD.input);
  return { r, machine, outcomes, send, inputs };
}

describe("Type text through the view's session (1519 text)", () => {
  it("counts a record only once the machine says it was typed, and stops a run it refused", async () => {
    const { r, machine, outcomes, send, inputs } = await typing();
    const run = r.session.startTyping();
    send(run, 0);
    await r.session.idle();
    expect((await inputs()).map((record) => record.body.typing)).toEqual([{ run, seq: 0 }]);
    expect(outcomes).toEqual([]);
    await machine.say(SCREEN_SHARE_RECORD.typed, { run, seq: 0, ok: true });
    send(run, 1);
    await r.session.idle();
    await machine.say(SCREEN_SHARE_RECORD.typed, { run, seq: 1, ok: false });
    // Refused: nothing more of that run goes.
    send(run, 2);
    await r.session.idle();
    expect(outcomes).toEqual([`${run}:0:typed`, `${run}:1:refused`, `${run}:2:unsent`]);
    expect(await inputs()).toHaveLength(1);
  });

  it("falls behind by frames only: a frame a newer one replaced is confirmed undrawn, every other record is read in order", async () => {
    const r = await rig({ pin: "own" });
    const machine = (await r.machine())!;
    await machine.state(r.live);
    await machine.heard();
    let release: () => void = () => {};
    r.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await machine.frameArrives(1);
    // Frame 1 is being drawn (and held) before anything else arrives.
    await r.drawBegan(1);
    await machine.frameArrives(2);
    await machine.frameArrives(3);
    await machine.arrive(SCREEN_SHARE_RECORD.state, { ...r.live, endsAt: r.live.endsAt + 60_000 });
    await machine.frameArrives(4);
    await machine.frameArrives(5);
    r.state.hold = null;
    release();
    await r.session.idle();
    // 2 was replaced by 3 before anything else came; 3 is drawn before the state that followed
    // it; 4 was replaced by 5.
    expect(r.drawn).toEqual([1, 3, 5]);
    expect(r.session.model.phase).toMatchObject({ kind: "live", endsAt: r.live.endsAt + 60_000 });
    expect(
      (await machine.heard())
        .filter((record) => record.type === SCREEN_SHARE_RECORD.frameReceived)
        .map((record) => record.body.seq),
    ).toEqual([1, 2, 3, 4, 5]);
  });

  it("ends the view, instead of growing or dropping a record, when too much waits to be read", async () => {
    const r = await rig({ pin: "own", inboundMaxBytes: 4096 });
    const machine = (await r.machine())!;
    await machine.state(r.live);
    let release: () => void = () => {};
    r.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await machine.frameArrives(1);
    await r.drawBegan(1);
    for (let index = 0; index < 8; index += 1)
      await machine.arrive(SCREEN_SHARE_RECORD.apps, { apps: [], pad: "x".repeat(1024) });
    expect(r.state.closed).toBe(true);
    // Ended while the picture is still being drawn (the draw never settles here).
    await Promise.resolve();
    expect(r.session.model.phase).toEqual({ kind: "ended", end: { kind: "connection_lost" } });
    expect(r.state.ticks).toBeNull();
    const before = r.sent.length;
    r.state.hold = null;
    release();
    r.socket.onClose?.(1006, "");
    await r.session.idle();
    // The draw already under way finishes; it confirms nothing, and nothing else is drawn.
    expect(r.sent.length).toBe(before);
    expect(r.drawn).toEqual([1]);
    expect(r.session.model.phase).toEqual({ kind: "ended", end: { kind: "connection_lost" } });
  });

  it("Stop cancels a record still waiting behind a picture being drawn", async () => {
    const { r, machine, outcomes, send, inputs } = await typing();
    let release: () => void = () => {};
    r.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await machine.frameArrives(1);
    await r.drawBegan(1);
    const run = r.session.startTyping();
    send(run, 0);
    expect(r.session.inputBusy).toBe(true);
    r.session.stopTyping(run);
    r.state.hold = null;
    release();
    await r.session.idle();
    expect(outcomes).toEqual([`${run}:0:unsent`]);
    expect(await inputs()).toEqual([]);
  });

  it("Stop while a record is being sealed takes it back: a ping goes in its place, in order", async () => {
    const { r, machine, outcomes, send } = await typing();
    const realEncrypt = crypto.subtle.encrypt.bind(crypto.subtle);
    let started: () => void = () => {};
    const sealing = new Promise<void>((resolve) => {
      started = resolve;
    });
    let finish: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const spy = vi.spyOn(crypto.subtle, "encrypt").mockImplementationOnce(async (...args) => {
      started();
      await held;
      return realEncrypt(...args);
    });
    try {
      const run = r.session.startTyping();
      send(run, 0, "after Stop");
      await sealing;
      // Nothing is on the socket yet when Stop is clicked.
      const before = r.sent.length;
      r.session.stopTyping(run);
      expect(r.sent.length).toBe(before);
      finish();
      await r.session.idle();
      // A record after it still opens: the order holds.
      r.session.stopControl();
      await r.session.idle();
      const heard = await machine.heard();
      expect(heard).toEqual([
        { type: SCREEN_SHARE_RECORD.input, body: { displayId: "1", events: [] } },
        { type: SCREEN_SHARE_RECORD.controlEnd, body: {} },
      ]);
      expect(outcomes).toEqual([`${run}:0:unsent`]);
    } finally {
      spy.mockRestore();
    }
  });

  it("counts what the machine posted of a record it refused", async () => {
    const { r, machine } = await typing();
    const posted: Array<number | undefined> = [];
    const run = r.session.startTyping();
    r.session.typeText("1", [{ t: "text", text: "ab" }], undefined, { run, seq: 0 }, (_o, n) =>
      posted.push(n),
    );
    await r.session.idle();
    await machine.say(SCREEN_SHARE_RECORD.typed, { run, seq: 0, ok: false, posted: 1 });
    expect(posted).toEqual([1]);
  });

  it("stops the run as the Mac locks, before a record queued behind it, and after the unlock too", async () => {
    const { r, machine, outcomes, send, inputs } = await typing();
    let release: () => void = () => {};
    r.state.hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    await machine.frameArrives(1);
    await r.drawBegan(1);
    // The helper says locked while the picture still shows the screen; the record was handed
    // over before the dialog could hear of it.
    await machine.arrive(SCREEN_SHARE_RECORD.control, {
      mode: "controlling",
      blocked: "locked",
      text: true,
    });
    const run = r.session.startTyping();
    send(run, 0);
    r.state.hold = null;
    release();
    await r.session.idle();
    await machine.say(SCREEN_SHARE_RECORD.control, { mode: "controlling", text: true });
    send(run, 1);
    await r.session.idle();
    expect(outcomes).toEqual([`${run}:0:unsent`, `${run}:1:unsent`]);
    expect(await inputs()).toEqual([]);
    // A new run, after the unlock, types.
    const next = r.session.startTyping();
    send(next, 0);
    await r.session.idle();
    expect(await inputs()).toHaveLength(1);
  });

  it("says unsent when the socket did not take the record, or control ended before an answer", async () => {
    const { r, machine, outcomes, send } = await typing();
    const run = r.session.startTyping();
    r.state.decline = true;
    send(run, 0);
    await r.session.idle();
    r.state.decline = false;
    const next = r.session.startTyping();
    send(next, 0);
    await r.session.idle();
    await machine.say(SCREEN_SHARE_RECORD.control, { mode: "viewing" });
    expect(outcomes).toEqual([`${run}:0:unsent`, `${next}:0:unsent`]);
  });

  it("sends no text while the machine's helper predates it", async () => {
    const r = await rig({ pin: "own" });
    const machine = (await r.machine())!;
    await machine.state({ ...r.live, features: ["viewport", "control", "text"] });
    r.session.requestControl();
    await r.session.idle();
    await machine.say(SCREEN_SHARE_RECORD.control, { mode: "controlling" });
    await machine.heard();
    const outcomes: Array<string> = [];
    const run = r.session.startTyping();
    r.session.typeText("1", [{ t: "text", text: "hi" }], undefined, { run, seq: 0 }, (outcome) =>
      outcomes.push(outcome),
    );
    await r.session.idle();
    expect(outcomes).toEqual(["unsent"]);
    expect(await machine.heard()).toEqual([]);
  });
});

describe("lock-screen requests over the sealed viewer channel", () => {
  const viewport = { width: 640, height: 400, picture: "auto" } as const;
  const features = ["viewport", "control", "text", "lock_screen"];
  const linked = async () => ({ outcome: "linked", step: "deliver" });
  const marker = "test-only-λ-1958";
  function payload() {
    const record = packScreenShareUnlock(marker);
    if (typeof record === "string") throw new Error("Expected a fixed-size record");
    return record;
  }
  async function controlling() {
    const r = await rig({ pin: "own", announce: linked });
    const machine = (await r.machine())!;
    r.session.setViewport(viewport);
    const live = { ...r.live, features };
    await machine.state(live);
    const lock = { ...live, lockScreen: { state: "locked", picture: true } };
    await machine.state(lock);
    r.session.requestControl();
    await r.session.idle();
    await machine.say(SCREEN_SHARE_RECORD.control, { mode: "controlling", text: true });
    expect(await machine.heard()).toEqual([
      { type: SCREEN_SHARE_RECORD.viewport, body: { ...viewport, lockScreen: true } },
      { type: SCREEN_SHARE_RECORD.controlRequest, body: {} },
    ]);
    return { ...r, machine, live, lock };
  }

  it("requires an actual linked answer before opting in, even if a host advertises the feature", async () => {
    for (const outcome of [
      undefined,
      { machine: "claimed" },
      { outcome: "timed_out" },
      { outcome: "unlinked" },
    ]) {
      const r = await rig({ pin: "own", ...(outcome && { announce: async () => outcome }) });
      const machine = (await r.machine())!;
      r.session.setViewport(viewport);
      await machine.state({ ...r.live, features });
      await machine.state({ ...r.live, features, lockScreen: { state: "locked", picture: true } });
      const bytes = payload();
      r.session.unlock(bytes);
      await r.session.idle();
      expect(bytes.every((b) => b === 0)).toBe(true);
      expect(await machine.heard()).toEqual([
        { type: SCREEN_SHARE_RECORD.viewport, body: viewport },
      ]);
      expect(r.session.model.phase).toMatchObject({ locked: true, lockScreen: null });
    }
  });

  it("seals a single padded record, clears the caller's bytes and keeps the model free of field data", async () => {
    const r = await controlling();
    const bytes = payload();
    const duplicate = payload();
    r.session.unlock(bytes);
    r.session.unlock(duplicate);
    await r.session.idle();
    expect(bytes.every((b) => b === 0)).toBe(true);
    expect(duplicate.every((b) => b === 0)).toBe(true);
    expect(JSON.stringify(r.models)).not.toContain(marker);
    expect(r.observe).toHaveBeenCalled();
    const measure = new ScreenViewerMeasure(0);
    const telemetry = vi.fn();
    for (const [model] of r.observe.mock.calls) {
      if (
        model.phase.kind === "live" &&
        model.phase.lockScreen &&
        measureDesktopInput(model, r.session.model)
      ) {
        measure.keyPressed(undefined);
        measure.input([{ t: "key", code: "KeyA", down: true }], 1);
      }
      telemetry({ phase: model.phase, receipt: measure.receipt("relay", "auto", 1000) });
    }
    expect(JSON.stringify(telemetry.mock.calls)).not.toContain(marker);
    expect(measure.receipt("relay", "auto", 1000)).toMatchObject({ keys: 0, keysBlocked: {} });
    expect(measure.inputTimes()).toBeUndefined();
    expect(decoder.decode(r.sent.at(-1))).not.toContain(marker);
    const [record, ...extra] = await r.machine.heardRaw();
    expect(extra).toEqual([]);
    expect(record!.type).toBe(SCREEN_SHARE_RECORD.unlock);
    const opened = record!.data;
    expect(opened).toHaveLength(256);
    expect(opened[0]).toBe(encoder.encode(marker).length);
    expect(decoder.decode(opened.subarray(1, opened[0]! + 1))).toBe(marker);
    expect(opened.subarray(opened[0]! + 1).every((b) => b === 0)).toBe(true);
    opened.fill(0);
    await r.machine.state({ ...r.live, relock: "armed" });
    r.session.end(true);
    await r.session.idle();
    expect(await r.machine.heard()).toEqual([
      { type: SCREEN_SHARE_RECORD.end, body: { leaveUnlocked: true } },
    ]);
  });

  it("reports connection loss if an established socket refuses the request", async () => {
    const r = await controlling();
    r.state.decline = true;
    const bytes = payload();
    r.session.unlock(bytes);
    await r.session.idle();
    expect(bytes.every((byte) => byte === 0)).toBe(true);
    expect(r.state.closed).toBe(true);
    expect(r.state.ticks).toBeNull();
    expect(r.session.model.phase).toEqual({ kind: "ended", end: { kind: "connection_lost" } });
  });

  it("keeps the first lock frame hidden until painted and clears a pending request immediately on close", async () => {
    const r = await controlling();
    let finish!: () => void;
    r.state.hold = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await r.machine.frameArrives(1);
    await r.drawBegan(1);
    expect(r.models.at(-1)?.hasPicture).toBe(false);
    const bytes = payload();
    r.session.unlock(bytes);
    r.session.dispose();
    expect(bytes.every((b) => b === 0)).toBe(true);
    finish();
    await r.session.idle();
    expect((await r.machine.heard()).map((item) => item.type)).toEqual([
      SCREEN_SHARE_RECORD.frameReceived,
      SCREEN_SHARE_RECORD.end,
    ]);
  });

  it("drops queued login keys and the request if the Mac unlocks while the previous frame is being painted", async () => {
    const r = await controlling();
    let finish!: () => void;
    r.state.hold = new Promise<void>((resolve) => {
      finish = resolve;
    });
    await r.machine.frameArrives(1);
    await r.drawBegan(1);
    await r.machine.arrive(SCREEN_SHARE_RECORD.state, r.live);
    r.session.sendInput("1", [{ t: "key", code: "KeyB", down: true }]);
    const bytes = payload();
    r.session.unlock(bytes);
    finish();
    await r.session.idle();
    expect(bytes.every((b) => b === 0)).toBe(true);
    expect(await r.machine.heard()).toEqual([
      { type: SCREEN_SHARE_RECORD.frameReceived, body: { seq: 1 } },
    ]);
  });

  it("latches a numbered Type text run off for good on lock even with no blocked flag", async () => {
    const r = await controlling();
    await r.machine.state(r.live);
    const run = r.session.startTyping();
    await r.machine.state(r.lock);
    await r.machine.state(r.live);
    const done = vi.fn();
    r.session.typeText("1", [{ t: "text", text: "a" }], undefined, { run, seq: 0 }, done);
    await r.session.idle();
    expect(done).toHaveBeenCalledWith("unsent");
    expect(await r.machine.heard()).toEqual([]);
  });
});
