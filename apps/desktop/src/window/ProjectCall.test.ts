import * as NodeEvents from "node:events";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The child descriptor must pass the same Node Duplex identity check as the real Mac helper.
import * as NodeStream from "node:stream";
import { describe, expect, it, vi } from "vite-plus/test";
import { liveControlGate } from "./liveControlGate.ts";

const spawn = vi.fn();
const app = new NodeEvents.EventEmitter();
const power = Object.assign(new NodeEvents.EventEmitter(), { getSystemIdleState: () => "active" });
const register = vi.fn(() => true);
const unregister = vi.fn();
vi.mock("electron", () => ({ app, powerMonitor: power, globalShortcut: { register, unregister } }));
vi.mock("node:child_process", () => ({ spawn }));
vi.mock("../electron/DesktopOffscreen.ts", () => ({ isDesktopOffscreenTest: () => false }));
const { ProjectCall } = await import("./ProjectCall.ts");
const { openLiveControl } = await import("./LiveControl.ts");
const host = {
  platform: "darwin",
  isPackaged: true,
  resourcesPath: "/Resources",
  rootDir: "/test",
} as const;

function fixture(name = "Paper") {
  const frames: string[] = [];
  const pipe = new NodeStream.Duplex({
    read() {},
    write(chunk, _encoding, done) {
      frames.push(chunk.toString());
      done();
    },
  });
  const child = Object.assign(new NodeEvents.EventEmitter(), {
    pid: 100,
    exitCode: null,
    signalCode: null,
    kill: vi.fn(),
    stdin: Object.assign(new NodeEvents.EventEmitter(), { end: vi.fn() }),
    stdio: [null, null, null, null, pipe],
  });
  spawn.mockReset().mockReturnValue(child);
  const call = new ProjectCall();
  const closed = vi.fn();
  const identity = { id: "first", name };
  const started = call.begin(host, 3, identity, closed);
  return { call, child, frames, pipe, identity, started, closed };
}

describe("Mac project call display", () => {
  it("protects Swift decoding from lone surrogates without altering complete emoji", async () => {
    const { call, pipe, frames, child, started } = fixture("Paper\ud83d");
    pipe.push(Buffer.from([1]));
    await started;
    call.update(3, { id: "first", phase: "speaking", caption: "🔉\udc00" });
    child.emit("close", 0);
    expect(JSON.parse(frames[0]!)).toMatchObject({ project: "Paper\ufffd" });
    expect(JSON.parse(frames[1]!)).toMatchObject({ caption: "🔉\ufffd" });
  });

  it("waits for display readiness and isolates captions from other windows and stale calls", async () => {
    const { call, child, pipe, frames, started, closed } = fixture();
    expect(liveControlGate.active).toBe(true);
    expect(spawn.mock.calls[0]?.[1]).toEqual(["--project-call"]);
    expect(spawn.mock.calls[0]?.[2].stdio).toEqual(["pipe", "ignore", "ignore", "ignore", "pipe"]);
    expect(spawn.mock.calls[0]?.[2].env).not.toHaveProperty("PERSI_SELECTION_PIPE");
    const refused = vi.fn();
    await openLiveControl(host, refused);
    expect(refused).toHaveBeenCalledOnce();
    pipe.push(Buffer.from([1]));
    await started;
    const frame = { id: "first", phase: "speaking" as const, caption: "line one\nline two" };
    call.update(5, frame);
    call.update(3, { ...frame, id: "old" });
    call.end(9);
    expect(frames).toHaveLength(1);
    expect(child.kill).not.toHaveBeenCalled();
    call.update(3, frame);
    expect(frames).toHaveLength(2);
    expect(JSON.parse(frames[1]!)).toEqual({
      project: "Paper",
      phase: "speaking",
      caption: frame.caption,
    });
    child.emit("close", 0);
    expect(closed).toHaveBeenCalledOnce();
    expect(call.active).toBe(false);
    expect(register).not.toHaveBeenCalled();
    expect(unregister).not.toHaveBeenCalled();
    expect(liveControlGate.active).toBe(false);
  });

  it("shares the display with agent actions but not another overlay or a remote controller", async () => {
    await liveControlGate.withAgent(async () => {
      const { started, child, pipe, call } = fixture();
      pipe.push(Buffer.from([1]));
      try {
        await started;
        expect(liveControlGate.reserveController()).toBeNull();
        expect(liveControlGate.begin()).toBe(false);
        await expect(liveControlGate.withAgent(async () => "ok")).resolves.toBe("ok");
      } finally {
        call.end(3);
        child.emit("close", 0);
      }
      expect(liveControlGate.begin()).toBe(false);
    });
    const release = liveControlGate.reserveController();
    expect(release).not.toBeNull();
    try {
      const { started } = fixture();
      await expect(started).rejects.toThrow();
      expect(spawn).not.toHaveBeenCalled();
    } finally {
      release?.();
    }
  });
  it.each(["lock-screen", "suspend", "user-did-resign-active"])(
    "stops on %s before a ready acknowledgement",
    async (event) => {
      const { started, child, call } = fixture();
      power.emit(event);
      expect(child.kill).toHaveBeenCalledWith("SIGTERM");
      child.emit("close", null);
      await expect(started).rejects.toThrow();
      expect(call.active).toBe(false);
      expect(liveControlGate.active).toBe(false);
    },
  );
  it("disposes a call once even without an Electron shutdown event", async () => {
    const { started, pipe, child, call, closed } = fixture();
    pipe.push(Buffer.from([1]));
    await started;
    expect(call.owns(3, "first")).toBe(true);
    expect(call.owns(3, "previous")).toBe(false);
    call.dispose();
    call.dispose();
    expect(child.stdin.end).toHaveBeenCalledOnce();
    expect(closed).toHaveBeenCalledOnce();
    expect(call.active).toBe(false);
    child.emit("close", 0);
    expect(closed).toHaveBeenCalledOnce();
    expect(liveControlGate.active).toBe(false);
  });
  it("terminates the exact helper on hangup and retains admission until exit", async () => {
    const { started, pipe, child, call, closed } = fixture();
    pipe.push(Buffer.from([1]));
    await started;
    call.end(3);
    expect(child.stdin.end).toHaveBeenCalledOnce();
    expect(liveControlGate.active).toBe(true);
    child.emit("close", 0);
    expect(closed).not.toHaveBeenCalled();
    expect(liveControlGate.active).toBe(false);
  });
});
