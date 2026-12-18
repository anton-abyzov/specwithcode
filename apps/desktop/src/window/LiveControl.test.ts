import * as NodeEvents from "node:events";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Reads the Swift helper's exit budget as text.
import { readFileSync } from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The helper only attaches fd 3 if it is a real Node Duplex.
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { macVoicePrograms } from "../../../../scripts/lib/mac-live-control.ts";
import { screenControlled } from "../screenShare/screenControl.logic.ts";
import { screenViewing } from "../screenShare/screenViewing.logic.ts";
import { liveControlGate } from "./liveControlGate.ts";

const spawn = vi.fn();
const execFile = vi.fn();
const rename = vi.fn();
// No staged local speech library, so a development build compiles as without it.
const readFile = vi.fn(async (_file: string) =>
  Promise.reject(Object.assign(new Error("ENOENT"), { code: "ENOENT" })),
);
const remove = vi.fn();
const app = new NodeEvents.EventEmitter();
const power = Object.assign(new NodeEvents.EventEmitter(), {
  getSystemIdleState: vi.fn(() => "active"),
});
vi.mock("electron", () => ({ app, powerMonitor: power }));
vi.mock("node:child_process", () => ({ spawn, execFile }));
vi.mock("node:fs/promises", () => ({
  stat: async (file: string) => ({ mtimeMs: file.endsWith(".swift") ? 2 : 1 }),
  readFile,
  mkdir: async () => {},
  mkdtemp: async () => "/mock/live-build",
  rename,
  rm: remove,
}));
vi.mock("../electron/DesktopOffscreen.ts", () => ({ isDesktopOffscreenTest: () => false }));
const { AGENT_EXIT_DRAIN_MS, openAgentOverlay, openLiveControl } = await import("./LiveControl.ts");
const launchesDuringImport = spawn.mock.calls.length;

const mac = {
  platform: "darwin",
  isPackaged: true,
  resourcesPath: "/Resources",
  rootDir: "/dev",
} as const;
const notify = vi.fn();
const helper = () =>
  Object.assign(new NodeEvents.EventEmitter(), {
    pid: 12345,
    kill: vi.fn(),
    exitCode: null,
    signalCode: null,
    stdin: Object.assign(new NodeEvents.EventEmitter(), { end: vi.fn() }),
  });

describe("Live Control in the main process", () => {
  let child: ReturnType<typeof helper>;
  beforeEach(() => {
    child = helper();
    spawn.mockReset().mockReturnValue(child);
    notify.mockClear();
    power.getSystemIdleState.mockReturnValue("active");
  });

  afterEach(() => {
    vi.useRealTimers();
    screenControlled.set(false);
    screenViewing.release(71);
    child.emit("close", 0);
    expect(liveControlGate.active).toBe(false);
    expect(power.eventNames()).toEqual([]);
    expect(app.eventNames()).toEqual([]);
  });

  it("loads without starting a fixture and only launches the packaged agent for a session", async () => {
    const channel = new PassThrough();
    Object.assign(child, { stdio: [child.stdin, null, null, channel] });
    const attach = vi.fn();
    const controller = new AbortController();
    vi.stubEnv("PERSI_AGENT_LIVE", "1");
    try {
      expect(launchesDuringImport).toBe(0);
      await openAgentOverlay(mac, {
        signal: controller.signal,
        attach,
        release: async () => {},
        refused: vi.fn(),
        closed: vi.fn(),
        notify,
      });
      expect(attach).toHaveBeenCalledWith(channel);
      expect(spawn).toHaveBeenCalledExactlyOnceWith(
        "/Resources/voice/persi-live-control",
        ["--agent"],
        {
          stdio: ["pipe", "ignore", "ignore", "pipe"],
          env: {
            HOME: process.env.HOME,
            TMPDIR: process.env.TMPDIR,
            LANG: process.env.LANG,
            PERSI_AGENT_PIPE: "3",
          },
        },
      );
    } finally {
      vi.unstubAllEnvs();
      channel.destroy();
    }
  });

  it("gives the agent helper time to stop its capture before it is killed", async () => {
    vi.useFakeTimers();
    const end = new AbortController();
    const channel = new PassThrough();
    Object.assign(child, { stdio: [child.stdin, null, null, channel] });
    try {
      await openAgentOverlay(mac, {
        signal: end.signal,
        attach: vi.fn(),
        release: async () => {},
        refused: vi.fn(),
        closed: vi.fn(),
        notify,
      });
      end.abort();
      await vi.advanceTimersByTimeAsync(0);
      expect(child.kill).toHaveBeenCalledWith("SIGTERM");
      await vi.advanceTimersByTimeAsync(AGENT_EXIT_DRAIN_MS - 1);
      expect(child.kill).not.toHaveBeenCalledWith("SIGKILL");
      await vi.advanceTimersByTimeAsync(1);
      expect(child.kill).toHaveBeenLastCalledWith("SIGKILL");
      child.emit("close", null);
    } finally {
      channel.destroy();
    }
  });

  it("kills the agent helper only after its capture drain deadline, with room to exit", () => {
    const source = readFileSync(
      new URL("../../../../native/live-control/LiveCaptureStreams.swift", import.meta.url),
      "utf8",
    );
    const budget = /static let budget: TimeInterval = ([0-9.]+)/.exec(source)?.[1];
    expect(budget).toBeDefined();
    // The drain ends at the budget; the log line and `_exit` need a moment after it.
    expect(Number(budget) * 1000 + 300).toBeLessThanOrEqual(AGENT_EXIT_DRAIN_MS);
  });

  it("escalates a hung launch, but only admits the next controller after close", async () => {
    vi.useFakeTimers();
    await openLiveControl(mac, notify);
    power.emit("lock-screen");
    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
    vi.advanceTimersByTime(1_000);
    expect(child.kill).toHaveBeenLastCalledWith("SIGKILL");
    expect(liveControlGate.begin()).toBe(false);
    child.emit("close", null);
    expect(liveControlGate.active).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it("cancels escalation on close and aborts an in-progress development build", async () => {
    vi.useFakeTimers();
    await openLiveControl(mac, notify);
    app.emit("before-quit");
    child.emit("close", 0);
    vi.advanceTimersByTime(2_000);
    expect(child.kill).toHaveBeenCalledTimes(1);
    const building = Promise.withResolvers<AbortSignal>();
    execFile.mockImplementationOnce((_file, _args, options, done) => {
      options.signal.addEventListener("abort", () => done(new Error("Stopped")));
      building.resolve(options.signal);
    });
    const starting = openLiveControl({ ...mac, isPackaged: false }, notify);
    const signal = await building.promise;
    power.emit("suspend");
    await starting;
    expect(signal.aborted).toBe(true);
    expect(rename).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith("/mock/live-build", { recursive: true, force: true });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it("builds the development helper without local speech while the feature is off", async () => {
    const previous = process.env.PERSI_LOCAL_SPEECH_BUILD;
    delete process.env.PERSI_LOCAL_SPEECH_BUILD;
    readFile.mockClear();
    let args: string[] = [];
    execFile.mockImplementationOnce((_file, built: string[], _options, done) => {
      args = built;
      done(null);
    });
    try {
      await openLiveControl({ ...mac, isPackaged: false }, notify);
    } finally {
      if (previous !== undefined) process.env.PERSI_LOCAL_SPEECH_BUILD = previous;
    }
    expect(args).toContain("swiftc");
    expect(args).not.toContain("LIVE_LOCAL_SPEECH");
    expect(args.some((arg) => arg.includes("local-speech") || arg.endsWith(".a"))).toBe(false);
    // A library staged for a developer build is never even read.
    expect(readFile).not.toHaveBeenCalled();
    expect(spawn).toHaveBeenCalledTimes(1);
    child.emit("close", 0);
  });

  it("ships a separate Mac executable and launches it without arguments, logs or provider credentials", async () => {
    const [voice, live] = macVoicePrograms("studio-voice");
    expect(voice.sources).toEqual(["native/voice/main.swift"]);
    expect(live.sources).toContain("native/live-control/main.swift");
    expect(live.sources).toContain("native/live-control/LiveHUD.swift");
    expect(live.sources).toContain("native/live-control/LiveSelection.swift");
    expect(live.sources.every((file) => !file.includes("/tests/"))).toBe(true);
    await openLiveControl(mac, notify);
    expect(spawn).toHaveBeenCalledWith(`/Resources/voice/${live.name}`, [], {
      stdio: ["pipe", "ignore", "ignore", "ignore"],
      env: { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, LANG: process.env.LANG },
    });
    expect(notify).not.toHaveBeenCalled();
    await openLiveControl(mac, notify);
    expect(notify).toHaveBeenCalledWith("Live Control is already open.");
    expect(spawn).toHaveBeenCalledTimes(1);
    await expect(liveControlGate.withAgent(async () => true)).rejects.toThrow("Stop Live Control");
    child.emit("close", 0);
    expect(await liveControlGate.withAgent(async () => true)).toBe(true);
  });

  it.each(["lock-screen", "suspend", "user-did-resign-active", "before-quit"])(
    "closes stdin on %s and keeps the gate until process close",
    async (event) => {
      await openLiveControl(mac, notify);
      (event === "before-quit" ? app : power).emit(event);
      power.emit("suspend");
      expect(child.stdin.end).toHaveBeenCalledTimes(1);
      expect(liveControlGate.active).toBe(true);
      expect(liveControlGate.reserveController()).toBeNull();
      child.emit("close", 0);
      expect(liveControlGate.active).toBe(false);
      expect(notify).not.toHaveBeenCalled();
    },
  );

  it("rejects other platforms, locked or unknown sessions, controllers and active screen viewers", async () => {
    await openLiveControl({ ...mac, platform: "win32" }, notify);
    await openLiveControl({ ...mac, platform: "linux" }, notify);
    expect(notify).not.toHaveBeenCalled();
    power.getSystemIdleState.mockReturnValueOnce("locked").mockReturnValueOnce("unknown");
    await openLiveControl(mac, notify);
    await openLiveControl(mac, notify);
    screenControlled.set(true);
    await openLiveControl(mac, notify);
    screenControlled.set(false);
    screenViewing.holdWindow(71, "another");
    await openLiveControl(mac, notify);
    screenViewing.release(71);
    await liveControlGate.withAgent(() => openLiveControl(mac, notify));
    expect(notify).toHaveBeenCalledTimes(5);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("does not start after the lock state changes", async () => {
    power.getSystemIdleState.mockReturnValueOnce("active").mockReturnValueOnce("locked");
    await openLiveControl(mac, notify);
    expect(spawn).not.toHaveBeenCalled();
    expect(liveControlGate.active).toBe(false);
  });

  it("recovers from both a synchronous failure and an asynchronous spawn error", async () => {
    spawn.mockImplementationOnce(() => {
      throw new Error("private detail");
    });
    await openLiveControl(mac, notify);
    expect(liveControlGate.active).toBe(false);
    Object.assign(child, { stdin: null });
    await openLiveControl(mac, notify);
    child.emit("error", new Error("private detail"));
    expect(liveControlGate.active).toBe(true);
    child.emit("close", -1);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(notify.mock.calls.flat().join("")).not.toContain("private detail");
    expect(liveControlGate.active).toBe(false);
  });
});
