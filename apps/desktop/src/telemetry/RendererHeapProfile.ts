// @effect-diagnostics nodeBuiltinImport:off globalDate:off - a small promise-based recorder driven by Electron's debugger callbacks, outside the Effect runtime.
/**
 * Records a V8 allocation sampling profile of the main window when its memory
 * is high, so a renderer that later runs out of JavaScript heap leaves evidence
 * of what was holding it. The working set alone (renderer-history.ndjson) says
 * that memory grew, not what grew.
 *
 * Sampling starts at the start threshold, so a profile holds what was allocated
 * after that point and is still alive when it is written: the growth, not the
 * baseline. A sampling profile carries function names, script URLs and sizes,
 * never object contents, and it stays in this machine's logs folder.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type * as Electron from "electron";

const GIB = 1024 * 1024 * 1024;

export const HEAP_PROFILE_START_BYTES = 3 * GIB;
export const HEAP_PROFILE_DUMP_BYTES = 5 * GIB;
export const HEAP_PROFILE_MAX_DUMPS_PER_PROCESS = 2;
export const HEAP_PROFILE_MIN_DUMP_INTERVAL_MS = 4 * 60_000;
export const HEAP_PROFILE_KEEP_FILES = 6;
export const HEAP_PROFILE_SAMPLING_INTERVAL_BYTES = 256 * 1024;
export const HEAP_PROFILE_DIRECTORY_NAME = "renderer-heap";
const HEAP_PROFILE_EXTENSION = ".heapprofile";

export type HeapProfilePhase = "idle" | "starting" | "sampling" | "dumping" | "stopped";

export interface HeapProfileDecisionInput {
  readonly phase: HeapProfilePhase;
  readonly workingSetBytes: number;
  readonly nowMs: number;
  readonly dumps: number;
  readonly lastDumpAtMs: number | null;
  /** Developer Tools is open, or a debugger this recorder did not attach is. */
  readonly debuggerBusy: boolean;
}

export type HeapProfileStep = "start" | "dump" | "none";

export function decideHeapProfileStep(input: HeapProfileDecisionInput): HeapProfileStep {
  if (!Number.isFinite(input.workingSetBytes)) return "none";
  if (input.phase === "idle") {
    return !input.debuggerBusy && input.workingSetBytes >= HEAP_PROFILE_START_BYTES
      ? "start"
      : "none";
  }
  if (input.phase !== "sampling") return "none";
  if (input.workingSetBytes < HEAP_PROFILE_DUMP_BYTES) return "none";
  if (input.dumps >= HEAP_PROFILE_MAX_DUMPS_PER_PROCESS) return "none";
  if (
    input.lastDumpAtMs !== null &&
    input.nowMs - input.lastDumpAtMs < HEAP_PROFILE_MIN_DUMP_INTERVAL_MS
  ) {
    return "none";
  }
  return "dump";
}

export function heapProfileFileName(nowMs: number, pid: number): string {
  const stamp = new Date(nowMs).toISOString().replace(/[:.]/g, "-");
  return `${stamp}-pid${pid}${HEAP_PROFILE_EXTENSION}`;
}

/** File names to delete so the newest `keep` remain; names sort by their UTC time. */
export function heapProfileFilesToPrune(
  names: ReadonlyArray<string>,
  keep: number = HEAP_PROFILE_KEEP_FILES,
): ReadonlyArray<string> {
  const profiles = names.filter((name) => name.endsWith(HEAP_PROFILE_EXTENSION)).toSorted();
  return profiles.slice(0, Math.max(0, profiles.length - keep));
}

export function isRendererHeapProfileEnabled(
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  const value = env["STUDIO_RENDERER_HEAP_PROFILE"]?.trim().toLowerCase();
  return value !== "off" && value !== "0" && value !== "false";
}

/** The part of Electron's WebContents this recorder uses. */
export interface HeapProfileWebContents {
  readonly id: number;
  isDestroyed(): boolean;
  isDevToolsOpened(): boolean;
  readonly debugger: Pick<
    Electron.Debugger,
    "attach" | "detach" | "isAttached" | "sendCommand" | "on" | "removeListener"
  >;
}

export interface RendererHeapProfilerOptions {
  readonly directory: string;
  readonly enabled: boolean;
  readonly now: () => number;
  readonly log: (message: string, details: Readonly<Record<string, unknown>>) => void;
  readonly writeFile?: (path: string, text: string) => Promise<void>;
}

export interface RendererHeapProfiler {
  /** One working-set reading of a main window's renderer process. */
  readonly observe: (
    webContents: HeapProfileWebContents,
    pid: number,
    workingSetBytes: number,
  ) => void;
  /** The renderer process exited or the window closed. */
  readonly reset: (webContents: HeapProfileWebContents) => void;
  /** Resolves when no start or dump is in flight (tests). */
  readonly settled: () => Promise<void>;
}

interface Session {
  pid: number;
  phase: HeapProfilePhase;
  dumps: number;
  lastDumpAtMs: number | null;
  attached: boolean;
  readonly onDetach: () => void;
}

export function makeRendererHeapProfiler(
  options: RendererHeapProfilerOptions,
): RendererHeapProfiler {
  const sessions = new Map<number, Session>();
  const inFlight = new Set<Promise<void>>();
  const writeFile =
    options.writeFile ??
    (async (path: string, text: string) => {
      await NodeFS.promises.mkdir(NodePath.dirname(path), { recursive: true });
      const temporary = `${path}.tmp`;
      await NodeFS.promises.writeFile(temporary, text);
      await NodeFS.promises.rename(temporary, path);
    });

  const track = (work: Promise<void>) => {
    inFlight.add(work);
    void work.finally(() => inFlight.delete(work));
  };

  const release = (webContents: HeapProfileWebContents, session: Session) => {
    try {
      webContents.debugger.removeListener("detach", session.onDetach);
      if (session.attached && !webContents.isDestroyed() && webContents.debugger.isAttached()) {
        webContents.debugger.detach();
      }
    } catch {
      // The renderer or its window is already gone.
    }
    session.attached = false;
  };

  const stop = (
    webContents: HeapProfileWebContents,
    session: Session,
    reason: string,
    error?: unknown,
  ) => {
    if (session.phase === "stopped") return;
    session.phase = "stopped";
    release(webContents, session);
    options.log("Window memory profile stopped.", {
      reason,
      rendererPid: session.pid,
      ...(error === undefined
        ? {}
        : { error: error instanceof Error ? error.message : String(error) }),
    });
  };

  const newSession = (webContents: HeapProfileWebContents, pid: number): Session => {
    const session: Session = {
      pid,
      phase: "idle",
      dumps: 0,
      lastDumpAtMs: null,
      attached: false,
      // Opening Developer Tools replaces this debugger; the recorder gives way.
      onDetach: () => {
        session.attached = false;
        stop(webContents, session, "debugger-detached");
      },
    };
    return session;
  };

  const start = async (webContents: HeapProfileWebContents, session: Session) => {
    session.phase = "starting";
    try {
      webContents.debugger.attach("1.3");
      session.attached = true;
      webContents.debugger.on("detach", session.onDetach);
      await webContents.debugger.sendCommand("HeapProfiler.enable");
      await webContents.debugger.sendCommand("HeapProfiler.startSampling", {
        samplingInterval: HEAP_PROFILE_SAMPLING_INTERVAL_BYTES,
      });
      if (session.phase !== "starting") return;
      session.phase = "sampling";
      options.log("Window memory profile started.", { rendererPid: session.pid });
    } catch (error) {
      stop(webContents, session, "start-failed", error);
    }
  };

  const prune = async () => {
    const names = await NodeFS.promises.readdir(options.directory).catch(() => [] as string[]);
    for (const name of heapProfileFilesToPrune(names)) {
      await NodeFS.promises.rm(NodePath.join(options.directory, name), { force: true });
    }
  };

  const dump = async (
    webContents: HeapProfileWebContents,
    session: Session,
    workingSetBytes: number,
  ) => {
    session.phase = "dumping";
    const startedAtMs = options.now();
    session.dumps += 1;
    session.lastDumpAtMs = startedAtMs;
    try {
      const result = (await webContents.debugger.sendCommand(
        "HeapProfiler.getSamplingProfile",
      )) as {
        readonly profile?: unknown;
      };
      if (result?.profile === undefined) throw new Error("The renderer returned no profile.");
      const path = NodePath.join(options.directory, heapProfileFileName(startedAtMs, session.pid));
      await writeFile(path, JSON.stringify(result.profile));
      if (options.writeFile === undefined) await prune();
      options.log("Window memory profile written.", {
        rendererPid: session.pid,
        workingSetBytes,
        path,
      });
      if (session.phase === "dumping") session.phase = "sampling";
    } catch (error) {
      stop(webContents, session, "dump-failed", error);
    }
  };

  const observe: RendererHeapProfiler["observe"] = (webContents, pid, workingSetBytes) => {
    if (!options.enabled) return;
    try {
      if (webContents.isDestroyed()) return;
      let session = sessions.get(webContents.id);
      if (session === undefined || session.pid !== pid) {
        if (session !== undefined) release(webContents, session);
        session = newSession(webContents, pid);
        sessions.set(webContents.id, session);
      }
      const step = decideHeapProfileStep({
        phase: session.phase,
        workingSetBytes,
        nowMs: options.now(),
        dumps: session.dumps,
        lastDumpAtMs: session.lastDumpAtMs,
        debuggerBusy:
          session.phase === "idle" &&
          (webContents.isDevToolsOpened() || webContents.debugger.isAttached()),
      });
      if (step === "start") track(start(webContents, session));
      else if (step === "dump") track(dump(webContents, session, workingSetBytes));
    } catch (error) {
      options.log("Window memory profile check failed.", {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const reset: RendererHeapProfiler["reset"] = (webContents) => {
    const session = sessions.get(webContents.id);
    if (session === undefined) return;
    sessions.delete(webContents.id);
    session.phase = "stopped";
    release(webContents, session);
  };

  const settled = async () => {
    while (inFlight.size > 0) await Promise.allSettled(inFlight);
  };

  return { observe, reset, settled };
}
