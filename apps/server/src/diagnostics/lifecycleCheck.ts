/**
 * The `doctor` check over the server lifecycle record: fatal errors, stalls
 * and forced exits (see `observability/serverLifecycleLog.ts`).
 *
 * @module lifecycleCheck
 */
import {
  parseServerLifecycle,
  type ServerLifecycleRecord,
} from "../observability/serverLifecycleLog.ts";
import type { DoctorCheck } from "./SessionDoctor.ts";

const MAX_DETAILS = 8;

const seconds = (ms: number | undefined) =>
  ms === undefined ? "an unknown time" : `${Math.round(ms / 1_000)} s`;

const firstFrame = (stack: string | undefined): string | undefined =>
  stack
    ?.split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith("at "));

/**
 * The sample as `stalls/<name>`, under the logs folder. Doctor output is
 * pasted, and older lines hold the full path with the home folder in it.
 */
const sampleName = (sample: string): string => sample.split(/[\\/]/).slice(-2).join("/");

function describe(record: ServerLifecycleRecord): string {
  switch (record.kind) {
    case "fatal": {
      const frame = firstFrame(record.stack);
      return `ended by ${record.errorName ?? "an error"}: ${record.message ?? "no message"}${frame === undefined ? "" : ` (${frame})`}`;
    }
    case "exit-unexpected":
      return `exited with code ${String(record.code ?? "unknown")} without being asked to stop`;
    case "forced-exit":
      return record.reason === "stop"
        ? "did not finish stopping and was ended from outside"
        : "began to exit, did not finish, and was ended from outside";
    case "stall":
      return `event loop stalled for ${seconds(record.stalledMs)} and counting${record.sample === undefined ? "" : `; process sample: ${sampleName(record.sample)} in the logs folder`}`;
    case "stall-recovered":
      return `the stall ended after ${seconds(record.stalledMs)}`;
    case "stall-exit":
      return `event loop stalled for ${seconds(record.stalledMs)}; the server ended itself so it could be restarted`;
  }
}

const LABELS: Record<ServerLifecycleRecord["kind"], readonly [string, string]> = {
  fatal: ["fatal error", "fatal errors"],
  "exit-unexpected": ["unexpected exit", "unexpected exits"],
  "forced-exit": ["forced exit", "forced exits"],
  stall: ["stall", "stalls"],
  "stall-recovered": ["stall that ended", "stalls that ended"],
  "stall-exit": ["exit after a stall", "exits after a stall"],
};
const TITLE_ORDER = [
  "fatal",
  "exit-unexpected",
  "forced-exit",
  "stall-exit",
  "stall",
] as const satisfies ReadonlyArray<ServerLifecycleRecord["kind"]>;

/** The window `doctor` looks at when `--since` is not given. */
export const LIFECYCLE_DEFAULT_WINDOW_MS = 24 * 60 * 60_000;
export const LIFECYCLE_DEFAULT_WINDOW_LABEL = "last 24 hours";

/**
 * Fails when the server died, had to be ended or stalled in the window.
 * `window` names that window in the title ("last 24 hours").
 */
export function checkServerLifecycle(
  text: string,
  options: {
    readonly sinceMs?: number | undefined;
    readonly window?: string | undefined;
    readonly timeZone?: string;
  } = {},
): DoctorCheck {
  const subject =
    options.window === undefined ? "Server process" : `Server process, ${options.window}`;
  const records = parseServerLifecycle(text).filter(
    (record) =>
      record.role !== "cli" &&
      (options.sinceMs === undefined || Date.parse(record.time) >= options.sinceMs),
  );
  if (records.length === 0) {
    return {
      level: "ok",
      title: `${subject}: no fatal errors, stalls or forced exits`,
      details: [],
    };
  }
  // A fatal error also leaves the unexpected exit it caused: one crash, counted once.
  const crashed = new Set(records.filter((record) => record.kind === "fatal").map((r) => r.pid));
  const counts = new Map<ServerLifecycleRecord["kind"], number>();
  for (const record of records) {
    if (record.kind === "exit-unexpected" && crashed.has(record.pid)) continue;
    counts.set(record.kind, (counts.get(record.kind) ?? 0) + 1);
  }
  const parts = TITLE_ORDER.flatMap((kind) => {
    const count = counts.get(kind) ?? 0;
    return count === 0 ? [] : [`${count} ${LABELS[kind][count === 1 ? 0 : 1]}`];
  });
  // A stall's end is named only when its start is outside the window or was
  // trimmed from the file; otherwise one stall would be counted twice.
  const ended = counts.get("stall-recovered") ?? 0;
  if (parts.length === 0 && ended > 0) {
    parts.push(`${ended} ${LABELS["stall-recovered"][ended === 1 ? 0 : 1]}`);
  }
  const format = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
  });
  const shown = records.slice(-MAX_DETAILS);
  return {
    // A stall that ended still held every send for at least ten seconds.
    level: "fail",
    title: `${subject}: ${parts.join(", ")}`,
    details: [
      ...(records.length > shown.length
        ? [`Showing the last ${shown.length} of ${records.length} records.`]
        : []),
      ...shown.map(
        (record) =>
          `${format.format(Date.parse(record.time))} (pid ${record.pid}): ${describe(record)}`,
      ),
    ],
  };
}
