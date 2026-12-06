// @effect-diagnostics nodeBuiltinImport:off globalDate:off - written synchronously while the process dies or its event loop is stalled, where no Effect runtime can run.
/**
 * A small local record of how the server process ended or stalled:
 * `<logsDir>/server-lifecycle.ndjson`, one JSON object per line.
 *
 * It exists because the cases it records leave nothing else behind. A fatal
 * error ends the process before a span is written, a crash report leaves the
 * machine, and a stalled event loop cannot log. The file stays on the machine
 * and is never uploaded. `specwithcode doctor` reads it.
 *
 * Writers: the fatal hook (`telemetry/crashReportFiles.ts`), the exit guard
 * (`ProcessExitGuard.ts`, also from its shell helper) and the stall watchdog
 * thread (`stallWatchdogThread.ts`, which carries its own copy of the append).
 *
 * @module serverLifecycleLog
 */
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { redactDiagnosticText } from "@specweave-studio/shared/crashReport";

import { startsServer } from "../loginShellPathPrefetch.ts";

const SERVER_LIFECYCLE_FILE = "server-lifecycle.ndjson";
/** The file never grows past this. */
export const SERVER_LIFECYCLE_MAX_BYTES = 1024 * 1024;
/**
 * A line that would take the file past this drops the older half first. The
 * room left under the cap is for the lines nobody checks: the exit helper's
 * one line, and a line the other thread adds in the same moment.
 */
export const SERVER_LIFECYCLE_TRIM_BYTES = SERVER_LIFECYCLE_MAX_BYTES - 64 * 1024;

const SERVER_LIFECYCLE_KINDS = [
  /** An uncaught error or unhandled rejection that is about to end the process. */
  "fatal",
  /** The process began to exit with a failure code and nobody had asked it to stop. */
  "exit-unexpected",
  /** The process did not finish exiting or stopping in time and was ended from outside. */
  "forced-exit",
  /** The event loop has not turned for the record threshold and is still stalled. */
  "stall",
  /** A recorded stall ended by itself. */
  "stall-recovered",
  /** The event loop stayed stalled past the exit threshold, so the process ended itself. */
  "stall-exit",
] as const;
export type ServerLifecycleKind = (typeof SERVER_LIFECYCLE_KINDS)[number];

export interface ServerLifecycleRecord {
  /** ISO 8601, UTC. */
  readonly time: string;
  readonly pid: number;
  readonly kind: ServerLifecycleKind;
  /** `server` for the long-running process, `cli` for a one-shot command. */
  readonly role?: "server" | "cli";
  readonly errorName?: string;
  readonly message?: string;
  readonly stack?: string;
  /** Exit code the process was leaving with. */
  readonly code?: number;
  /** Why a forced exit happened: `exit` or `stop`. */
  readonly reason?: string;
  /** How long the event loop had been stalled, in ms. */
  readonly stalledMs?: number;
  /** The process sample taken during the stall, as `stalls/<name>` under the logs folder. */
  readonly sample?: string;
  /** State of the main thread during the stall, where the system reports it. */
  readonly mainThreadState?: string;
}

export const serverLifecyclePath = (logsDir: string): string =>
  NodePath.join(logsDir, SERVER_LIFECYCLE_FILE);

/**
 * `server` for every invocation that starts the server: `serve`, `start`, no
 * subcommand, and the desktop app's child. `argv` is the whole `process.argv`.
 */
export function serverLifecycleRole(argv: ReadonlyArray<string>): "server" | "cli" {
  return argv.includes("--bootstrap-fd") || startsServer(argv.slice(2)) ? "server" : "cli";
}

const MAX_TEXT = 8_000;

const safeHomeDir = (): string | null => {
  try {
    return NodeOS.homedir();
  } catch {
    return null;
  }
};

const clip = (value: string): string =>
  value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;

/**
 * The error fields of a fatal record. Never throws, whatever was thrown.
 *
 * `doctor` prints these and people paste its output, so secrets, emails and
 * the home folder are removed the same way a crash report removes them.
 */
export function serverLifecycleErrorFields(
  error: unknown,
  homeDir: string | null = safeHomeDir(),
): Pick<ServerLifecycleRecord, "errorName" | "message" | "stack"> {
  try {
    if (error instanceof Error) {
      return {
        errorName: clip(String(error.name || "Error")),
        message: clip(redactDiagnosticText(String(error.message ?? ""), homeDir)),
        ...(typeof error.stack === "string"
          ? { stack: clip(redactDiagnosticText(error.stack, homeDir)) }
          : {}),
      };
    }
    return { errorName: typeof error, message: clip(redactDiagnosticText(String(error), homeDir)) };
  } catch {
    return { errorName: "unknown", message: "The thrown value could not be read." };
  }
}

function dropOlderHalf(path: string): void {
  const text = NodeFS.readFileSync(path, "utf8");
  const cut = text.indexOf("\n", Math.floor(text.length / 2));
  const kept = cut === -1 ? "" : text.slice(cut + 1);
  const temporary = `${path}.${String(process.pid)}.tmp`;
  NodeFS.writeFileSync(temporary, kept, { mode: 0o600 });
  NodeFS.renameSync(temporary, path);
}

/**
 * Trims a file that has no room left. The exit helper adds its line without
 * checking the size, so the server calls this once at start. The watchdog
 * thread trims before its own lines. Never throws.
 */
export function trimServerLifecycleSync(logsDir: string, adding = 0): void {
  try {
    const path = serverLifecyclePath(logsDir);
    if (NodeFS.statSync(path).size + adding > SERVER_LIFECYCLE_TRIM_BYTES) dropOlderHalf(path);
  } catch {
    // No file yet, or it could not be trimmed.
  }
}

/** Adds one line. Never throws: a record must not change how the process ends. */
export function appendServerLifecycleSync(
  logsDir: string,
  record: Omit<ServerLifecycleRecord, "time" | "pid"> & {
    readonly time?: string;
    readonly pid?: number;
  },
): boolean {
  try {
    const line: ServerLifecycleRecord = {
      ...record,
      time: record.time ?? new Date().toISOString(),
      pid: record.pid ?? process.pid,
    };
    const text = `${JSON.stringify(line)}\n`;
    NodeFS.mkdirSync(logsDir, { recursive: true });
    // Before the line, counting it: the file with the line stays under the cap.
    trimServerLifecycleSync(logsDir, Buffer.byteLength(text));
    NodeFS.appendFileSync(serverLifecyclePath(logsDir), text, { mode: 0o600 });
    return true;
  } catch {
    return false;
  }
}

const KINDS: ReadonlySet<string> = new Set(SERVER_LIFECYCLE_KINDS);

/** Parses the file's text. Lines that are not a record are skipped. */
export function parseServerLifecycle(text: string): ReadonlyArray<ServerLifecycleRecord> {
  const records: Array<ServerLifecycleRecord> = [];
  for (const line of text.split("\n")) {
    if (line.trim().length === 0) continue;
    try {
      const value = JSON.parse(line) as Partial<ServerLifecycleRecord> | null;
      if (
        value !== null &&
        typeof value === "object" &&
        typeof value.time === "string" &&
        Number.isFinite(Date.parse(value.time)) &&
        typeof value.pid === "number" &&
        typeof value.kind === "string" &&
        KINDS.has(value.kind)
      ) {
        records.push(value as ServerLifecycleRecord);
      }
    } catch {
      // A line cut short by a kill is not a record.
    }
  }
  return records;
}

/** Reads every record. A missing or unreadable file reads as empty. */
export function readServerLifecycleSync(logsDir: string): ReadonlyArray<ServerLifecycleRecord> {
  try {
    return parseServerLifecycle(NodeFS.readFileSync(serverLifecyclePath(logsDir), "utf8"));
  } catch {
    return [];
  }
}
