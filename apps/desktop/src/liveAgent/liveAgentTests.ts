/**
 * Pure parts of the routine that runs tests in VS Code, with no model call: the window check
 * between looks, the editor tab and the Testing tab to press, the time the run may take, and the
 * two-stroke press as a line the usual gate runs. The loop does the I/O; `testRuns.ts` in the
 * shared package reads the window and holds the sentences about the run.
 */
import { formatKeys, type ParsedLine } from "@specweave-studio/shared/liveAgent/commandLines";
import {
  LIVE_AGENT_MAX_TASK_MS,
  type AgentCommand,
  type FrontApp,
  type FrontWindow,
  type ScreenElement,
} from "@specweave-studio/shared/liveAgent/protocol";
import type { RunTestsScope } from "@specweave-studio/shared/liveAgent/runTests";
import {
  TEST_CHORD_PENDING,
  TEST_CHORD_WITHIN,
  TEST_CHORDS,
  type RunProgress,
  type TestRow,
  type TestSnapshot,
} from "@specweave-studio/shared/liveAgent/testRuns";

/** How often the window is read while the tests run. */
export const TEST_POLL_MS = 400;
/** The longest a run may take after the keys were sent. */
export const TEST_RUN_MAX_MS = 100_000;
/** Time kept before the request's own limit to say how the run went. */
export const TEST_END_SLACK_MS = 8_000;
/** How long VS Code gets to show the Testing view after its tab was pressed. */
export const TESTING_SHOW_MS = 4_000;
/** Reads in a row that may fail during the wait before the result counts as unknown. */
export const TEST_READ_MISSES = 3;
/**
 * Tries of a read before the keys: VS Code publishes its window only after the helper switched
 * its accessibility on, and every request starts with it off.
 */
export const TEST_FIRST_READS = 3;
/**
 * How long two equal reads must be apart for an answer that no running state could contradict:
 * the Testing view's count, a run that ended with nothing to read, or any answer from a read that
 * saw neither the Testing tab nor the Testing view.
 */
export const TEST_STEADY_MS = 2_000;
/** Reads in a row with nothing running, after a run was seen, before the wait gives up. */
export const TEST_IDLE_READS = 15;
/**
 * How long good reads with no run seen must go on before a "no tests" notice that was on screen
 * before the keys counts as VS Code's answer to them.
 */
export const TEST_NOTICE_MS = 10_000;

export const TEST_WINDOW_CHANGED_TEXT =
  "The window changed before I could run the tests, so I stopped.";
export const TEST_WINDOW_CHANGED_WHILE_TEXT =
  "VS Code's window changed while the tests ran, so I can't say how they went.";
export const TEST_NOT_RUN_TEXT = "Okay, I didn't run anything.";

/** The pill's words while the keys go in. */
export const TEST_ACTIVITY: Readonly<Record<RunTestsScope, string>> = {
  cursor: "Run the test at the cursor",
  file: "Run the tests in this file",
  all: "Run all tests",
};

/** The same app, process and window as the first look. */
export function sameTestWindow(
  first: { readonly app: FrontApp; readonly window: FrontWindow | null },
  now: { readonly app: FrontApp; readonly window: FrontWindow | null },
): boolean {
  return (
    first.window !== null &&
    now.window !== null &&
    now.app.pid === first.app.pid &&
    now.app.bundleId === first.app.bundleId &&
    now.window.id === first.window.id
  );
}

/**
 * The editor's own tab for the active file: the one tab element of that name, only when the
 * labels say that tab is the active one. Null when there is none or more than one.
 */
export function editorTab(
  elements: readonly ScreenElement[],
  snapshot: Pick<TestSnapshot, "file" | "activeTabs">,
): ScreenElement | null {
  const file = snapshot.file;
  if (!file || !snapshot.activeTabs.includes(file)) return null;
  const tabs = elements.filter(
    (element) => element.role === "AXRadioButton" && element.name.trim() === file,
  );
  return tabs.length === 1 ? tabs[0]! : null;
}

/**
 * The activity bar's Testing tab: the one tab element with the exact name the labels read under
 * the Testing icon ("Testing", or "Testing - 1 failed tests"). Null when the labels read no such
 * name, or when no element or more than one has it: an editor tab may be called "Testing - x".
 */
export function testingTab(
  elements: readonly ScreenElement[],
  snapshot: Pick<TestSnapshot, "testingTabName">,
): ScreenElement | null {
  const name = snapshot.testingTabName;
  if (!name) return null;
  const tabs = elements.filter(
    (element) => element.role === "AXRadioButton" && element.name.trim() === name,
  );
  return tabs.length === 1 ? tabs[0]! : null;
}

/** When the wait for a run ends: 100 s after the keys, or 8 s before the request's own limit. */
export function testDeadline(sentAt: number, startedAt: number): number {
  return Math.min(sentAt + TEST_RUN_MAX_MS, startedAt + LIVE_AGENT_MAX_TASK_MS - TEST_END_SLACK_MS);
}

/**
 * VS Code's chord for the scope as one press: the second stroke waits for the pending label in
 * the status bar.
 */
export function chordLine(scope: RunTestsScope): Extract<ParsedLine, { kind: "command" }> {
  const chord = TEST_CHORDS[scope];
  const command: AgentCommand = {
    verb: "press",
    keys: chord.keys,
    then: { keys: chord.then, pending: TEST_CHORD_PENDING, within: TEST_CHORD_WITHIN },
  };
  const canonical = `press ${formatKeys(chord.keys)} ${formatKeys(chord.then)}`;
  return { kind: "command", command, canonical, written: canonical, line: canonical };
}

/** A result, a count or a run that ended, read during the wait, with the read it came from. */
export interface TestAnswer {
  readonly progress: Extract<
    RunProgress,
    { kind: "result" } | { kind: "counts" } | { kind: "ended" }
  >;
  readonly now: TestSnapshot;
}

const sameRow = (a: TestRow, b: TestRow) =>
  a.name === b.name &&
  a.state === b.state &&
  a.message === b.message &&
  a.place.length === b.place.length &&
  a.place.every((part, i) => part === b.place[i]);

const sameRows = (a: readonly TestRow[], b: readonly TestRow[]) =>
  a.length === b.length && a.every((row, i) => sameRow(row, b[i]!));

/**
 * Two reads in a row that say the same: the same run label, rows and counts. VS Code may draw a
 * finished row a moment before the rest of the run is listed.
 */
export function sameTestAnswer(a: TestAnswer, b: TestAnswer): boolean {
  const pa = a.progress;
  const pb = b.progress;
  if (pa.kind !== pb.kind || a.now.run !== b.now.run || a.now.older !== b.now.older) return false;
  if (a.now.counts?.passed !== b.now.counts?.passed || a.now.counts?.total !== b.now.counts?.total)
    return false;
  if (a.now.badge?.kind !== b.now.badge?.kind || a.now.badge?.count !== b.now.badge?.count)
    return false;
  if (pa.kind === "counts" && pb.kind === "counts")
    return pa.passed === pb.passed && pa.total === pb.total;
  if (pa.kind === "result" && pb.kind === "result") return sameRows(pa.rows, pb.rows);
  if (pa.kind === "ended" && pb.kind === "ended") return sameRows(a.now.rows, b.now.rows);
  return false;
}

/** At most `max` characters, cut with an ellipsis. */
export function cutText(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}\u2026` : text;
}
