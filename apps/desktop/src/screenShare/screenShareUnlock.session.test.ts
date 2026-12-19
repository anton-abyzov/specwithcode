// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalConsole:off -- Child streams, fixed timestamps and log capture only.
import * as NodeEvents from "node:events";
import * as NodeStream from "node:stream";
import { SCREEN_SHARE_RECORD as R, packScreenShareUnlock } from "@specweave-studio/contracts";
import { expect, it, vi } from "vite-plus/test";
import { startScreenControlHelper } from "./ScreenControlHelper.ts";
import { receiptLine } from "./screenShareReceipt.ts";
import { bannerHtml } from "./screenShareWindows.logic.ts";
import { connect, makeDevice, rig } from "./screenShareSession.testkit.ts";

const marker = "test-only-λ-1958";
const encoded = Buffer.from(marker);
const options = { width: 1024, height: 768, picture: "auto", lockScreen: true };

// Only the operating system end is synthetic. The adapter writes into the actual
// stdin stream and waits for both the reply and the stream's completion callback.
function processDouble() {
  const child = Object.assign(new NodeEvents.EventEmitter(), {
    stdin: new NodeStream.PassThrough(),
    stdout: new NodeStream.PassThrough(),
    stderr: new NodeStream.PassThrough(),
    kill: () => child.emit("exit", 0, null),
  });
  const reply = (message: unknown) => child.stdout.write(JSON.stringify(message) + "\n");
  const stderr: Buffer[] = [];
  const lines: Buffer[] = [];
  let ownGate = false;
  let accepted = 0;
  child.stderr.on("data", (chunk: Buffer) => stderr.push(Buffer.from(chunk)));
  child.stdin.on("data", (line: Buffer) => {
    if (line.includes('"t":"unlock"')) {
      const start = Buffer.byteLength('{"t":"unlock","h":"');
      const body = Buffer.from(line.subarray(start, start + 512).toString("ascii"), "hex");
      try {
        expect(body.length).toBe(256);
        expect(body[0]).toBe(encoded.length);
        expect(body.subarray(1, 1 + encoded.length).equals(encoded)).toBe(true);
        expect(body.subarray(1 + encoded.length).every((b) => b === 0)).toBe(true);
      } finally {
        body.fill(0);
      }
      lines.push(line);
      reply({
        t: "unlock",
        ok: ++accepted === 2,
        ...(accepted === 1 ? { reason: "still_locked" } : {}),
      });
      return;
    }
    const command = JSON.parse(line.toString()) as { t: string };
    if (command.t === "config" && !ownGate) {
      ownGate = true;
      reply({ t: "gate", blocked: "lock_screen" });
    }
    if (command.t === "lock_state")
      reply({ t: "lock_state", screenLocked: true, lockScreen: true });
    if (command.t === "release") reply({ t: "released" });
    if (command.t === "leave_unlocked") reply({ t: "left_unlocked" });
  });
  return {
    child,
    stderr,
    lines,
    ready: () => reply({ t: "ready", trusted: true, gate: 3, text: true }),
  };
}

it("keeps a fixed-size marker private across the sealed channel, host, adapter, receipt and audit", async () => {
  const helper = processDouble();
  const logs = [
    vi.spyOn(console, "log"),
    vi.spyOn(console, "info"),
    vi.spyOn(console, "warn"),
    vi.spyOn(console, "error"),
    vi.spyOn(console, "debug"),
  ];
  try {
    const r = rig({
      control: true,
      lockScreen: true,
      helper: async (events) => {
        const start = startScreenControlHelper({
          path: "/fixture",
          ...events,
          spawn: () => helper.child as never,
        });
        helper.ready();
        return start;
      },
    });
    r.state.lockState = "locked";
    r.state.grabs.push({ kind: "locked" });
    const d = await makeDevice();
    d.device = { ...d.device, linked: true };
    const tp = d.device.thumbprint;
    r.store.addGrant(d.device);
    r.store.addControlGrant(d.device);
    expect(await r.sessions.setUnlockGrant(tp, true)).toBe(true);
    const v = (await connect(r, d))!;
    await v.tell(R.viewport, options);
    await v.tell(R.controlRequest, {});
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) await r.advance(10000);
      const bytes = packScreenShareUnlock(marker);
      if (typeof bytes === "string") throw new Error(bytes);
      try {
        await v.tellBytes(R.unlock, bytes);
      } finally {
        bytes.fill(0);
      }
    }
    expect(helper.lines).toHaveLength(2);
    expect(helper.lines.every((line) => line.every((b) => b === 0))).toBe(true);
    expect(bannerHtml(r.banners.at(-1)!)).toContain("unlocked this Mac and is controlling it");
    expect(v.states.at(-1)).toMatchObject({ relock: "armed" });
    await v.tell(R.end, { leaveUnlocked: true });
    await r.sessions.setUnlockGrant(tp, false);
    const history = r.store.audit.flatMap((row) => row.lock ?? []);
    expect(history.map((entry) => entry.event)).toEqual([
      "unlock_grant_added",
      "unlock_tried",
      "unlock_failed",
      "unlock_tried",
      "unlock_ok",
      "unlock_grant_removed",
    ]);
    for (const entry of history) expect(Object.keys(entry).sort()).toEqual(["at", "event"]);
    // Like the viewer bridge, pass the real observed session counts through the receipt schema.
    const receipt = receiptLine(
      {
        v: 1,
        route: "relay",
        picture: "auto",
        seconds: 10,
        frames: v.frames.length,
        fps: v.frames.length / 10,
        controlled: v.controls.some((c) => c.mode === "controlling"),
        keys: 0,
        keysBlocked: {},
        // Unknown fields must be stripped even if a future caller mistakenly supplies them.
        password: marker,
      },
      new Date(r.now()),
    );
    expect(receipt).toBeTruthy();
    expect(JSON.parse(receipt!)).toMatchObject({ controlled: true, keys: 0, keysBlocked: {} });
    const sinks = [
      Buffer.concat(helper.stderr).toString(),
      Buffer.from(r.file.bytes!).toString(),
      JSON.stringify(r.store.audit),
      ...r.sent.map((bytes) => Buffer.from(bytes).toString()),
      JSON.stringify(r.events),
      JSON.stringify(r.banners),
      JSON.stringify(logs.map((log) => log.mock.calls)),
      JSON.stringify({ states: v.states, controls: v.controls, published: r.published }),
      receipt!,
    ];
    for (const sink of sinks)
      for (const form of [
        marker,
        encoded.toString("hex"),
        encoded.toString("base64"),
        JSON.stringify([...encoded]).slice(1, -1),
      ])
        expect(sink).not.toContain(form);
  } finally {
    for (const log of logs) log.mockRestore();
  }
});
