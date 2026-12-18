/**
 * Reading a test run in VS Code from the helper's `labels` answer, with no I/O: the marks and
 * flags to ask for, a snapshot of the window, the checks before a run, whether a run this request
 * started has finished, and the sentences Persi Jarvis says about it.
 *
 * Labels are matched as VS Code writes them in English. Test states come from icon classes, which
 * do not depend on the display language. A result counts only when its run is new since the look
 * before the keys were sent: rows of a run already on screen are never reported.
 */
import type { LabelItem, LabelsReply } from "./protocol.ts";
import type { RunTestsScope } from "./runTests.ts";

/** DOM ids and classes whose subtrees the routine reads; a snapshot reads items by these indexes. */
export const TEST_LABEL_MARKS = [
  "workbench.parts.editor",
  "tabs-container",
  "monaco-breadcrumbs",
  "workbench.panel.testResults",
  "codicon-test-view-icon",
  "workbench.view.extension.test",
  "notifications-toasts",
] as const;

/**
 * DOM ids and classes whose subtrees the routine never reads: the Testing view's tree of every
 * test, the terminal output inside Test Results, each tab's close button, the editor toolbar, the
 * chat panel and the status bar. The item cap is shared by the whole window, so a window with many
 * tabs or a long chat would otherwise cut every read.
 */
export const TEST_LABEL_SKIPS = [
  "test-explorer-tree",
  "xterm",
  "tab-actions",
  "editor-actions",
  "workbench.panel.chat",
  "workbench.parts.statusbar",
] as const;

/** Classes the routine reads on each node. */
export const TEST_LABEL_FLAGS = [
  "active",
  "dirty",
  "monaco-list-row",
  "codicon-testing-passed-icon",
  "codicon-testing-failed-icon",
  "codicon-testing-error-icon",
  "codicon-testing-skipped-icon",
  "codicon-testing-queued-icon",
  "codicon-testing-unset-icon",
  "codicon-loading",
] as const;

/** What VS Code shows between the two strokes of a chord. */
export const TEST_CHORD_PENDING = "Waiting for second key of chord";
/**
 * Where VS Code shows that label: the status bar. A search of the whole window for it cannot
 * finish in time in a large window.
 */
export const TEST_CHORD_WITHIN = "workbench.parts.statusbar";

/** VS Code's default chords: Run Test at Cursor, Run Tests in Current File, Run All Tests. */
export const TEST_CHORDS: Readonly<
  Record<RunTestsScope, { readonly keys: readonly string[]; readonly then: readonly string[] }>
> = {
  cursor: { keys: ["cmd", ";"], then: ["c"] },
  file: { keys: ["cmd", ";"], then: ["f"] },
  all: { keys: ["cmd", ";"], then: ["a"] },
};

export type TestState =
  | "passed"
  | "failed"
  | "errored"
  | "skipped"
  | "queued"
  | "running"
  | "unset";

export interface TestRow {
  readonly name: string;
  readonly state: TestState;
  /** The failure message for a failed or errored row, else "". */
  readonly message: string;
  /** Where the test sits, innermost first: class, file, workspace. */
  readonly place: readonly string[];
}

export interface TestSnapshot {
  readonly ready: boolean;
  /** False when the helper cut the walk short: what is missing may matter, so nothing is trusted. */
  readonly complete: boolean;
  /** Base name of the active editor's document, "" when none. */
  readonly file: string;
  /** The workspace part of the window title, "" when absent. */
  readonly workspace: string;
  readonly windows: number;
  /** Tabs with unsaved changes; null when that cannot be told. */
  readonly unsaved: readonly string[] | null;
  readonly edited: boolean | null;
  readonly activeTabs: readonly string[];
  /** Breadcrumb symbols, outermost first. */
  readonly symbols: readonly { readonly name: string; readonly kind: string }[];
  readonly editorFocused: boolean;
  readonly terminalFocused: boolean;
  readonly testingShown: boolean;
  /**
   * Whether this read could have seen a run going: the Testing tab or the Testing view was read.
   * Without either, only result rows in view can show one.
   */
  readonly signals: boolean;
  /** The name of the Testing tab ("Testing - 1 failed tests"), "" when it was not read. */
  readonly testingTabName: string;
  /** A test is explicitly queued or running. Discovery spinners alone only block input. */
  readonly runActive: boolean;
  readonly running: boolean;
  /** The newest "Test run at ..." label, "" when none. */
  readonly run: string;
  /** How many older results Test Results lists. */
  readonly older: number;
  /** Rows of the newest run that carry a state. */
  readonly rows: readonly TestRow[];
  readonly notice: "none" | "here" | "file" | "workspace" | "error";
  readonly noticeText: string;
  /** The Testing view's pass count, as "1/1" shows it. */
  readonly counts: { readonly passed: number; readonly total: number } | null;
  /** The Testing tab's badge ("Testing - 3 failed tests"); null when it shows no count. */
  readonly badge: {
    readonly kind: "failed" | "passed" | "skipped";
    readonly count: number;
  } | null;
}

const MARK = {
  editor: 0,
  tabs: 1,
  breadcrumbs: 2,
  results: 3,
  testingTab: 4,
  testingView: 5,
  toasts: 6,
} as const;

const FLAG = { active: 0, dirty: 1, row: 2, loading: 9 } as const;

/** Flag index to the state its icon shows. */
const STATE_FLAGS: ReadonlyArray<readonly [number, TestState]> = [
  [3, "passed"],
  [4, "failed"],
  [5, "errored"],
  [6, "skipped"],
  [7, "queued"],
  [8, "unset"],
  [9, "running"],
];

const FINAL_STATES: ReadonlySet<TestState> = new Set(["passed", "failed", "errored", "skipped"]);
const SYMBOL_KINDS = new Set(["method", "function", "class", "constructor"]);

const TITLE_SEPARATOR = " \u2014 ";
const PLACE_SEPARATOR = " \u2039 ";
const RUN_LABEL = "Test run at ";
const OLDER = /^(\d+) older results?$/;
const SYMBOL = /^(.+) \(([a-z ]+)\)$/;
const COUNTS = /^(\d+)\/(\d+)$/;
const BADGE = /^Testing - (\d+) (failed|passed|skipped) tests?$/;
/** VS Code's run label in en-US: "Test run at 12/18/2026, 1:39:32 AM". */
const RUN_TIME =
  /^Test run at (\d{1,2})\/(\d{1,2})\/(\d{4}), (\d{1,2}):(\d{2}):(\d{2})[ \u00a0\u202f]([AP]M)$/;
/** A run label this much older than the keys is a run from before them. */
const STALE_RUN_MS = 5_000;
/**
 * With no run in Test Results before the keys, a new label may be at most this much before them:
 * the label has whole seconds only.
 */
const FIRST_RUN_SLACK_MS = 2_000;

/**
 * The local time a "Test run at ..." label names, in epoch ms, or null when it is not one VS Code
 * writes in en-US.
 */
export function testRunTime(label: string): number | null {
  const match = RUN_TIME.exec(label.trim());
  if (!match) return null;
  const [month, day, year, hour, minute, second] = match.slice(1, 7).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour < 1 || hour > 12) return null;
  if (minute > 59 || second > 59) return null;
  const hours = (hour % 12) + (match[7] === "PM" ? 12 : 0);
  // @effect-diagnostics-next-line globalDate:off -- VS Code writes the label in local time.
  const time = new Date(year, month - 1, day, hours, minute, second);
  // A day the month does not have ("2/30") rolls over: not a real label.
  if (time.getMonth() !== month - 1 || time.getDate() !== day) return null;
  return time.getTime();
}

/** The same test as `isTerminalFocus` in safetyRules.ts: a terminal by role or by name. */
const isTerminal = (role: string, name: string) =>
  /terminal/i.test(role) || /\bterminal\b/i.test(name);

function baseName(document: string): string {
  let path = document;
  if (/^file:\/\//i.test(path)) {
    try {
      path = decodeURIComponent(new URL(path).pathname);
    } catch {
      return "";
    }
  }
  const parts = path.split("/").filter(Boolean);
  return parts.at(-1) ?? "";
}

function stateOf(item: LabelItem): TestState | null {
  for (const [flag, state] of STATE_FLAGS) if (item.flags.includes(flag)) return state;
  return null;
}

/** Test rows of the newest run in Test Results, its label and the older count. */
function readResults(items: readonly LabelItem[]): {
  run: string;
  older: number;
  rows: TestRow[];
} {
  const groups: LabelItem[][] = [];
  for (const item of items) {
    if (item.mark !== MARK.results) continue;
    if (item.flags.includes(FLAG.row)) groups.push([item]);
    else groups.at(-1)?.push(item);
  }
  let run = "";
  let older = 0;
  const rows: TestRow[] = [];
  for (const [head, ...rest] of groups) {
    const own = head!.name.trim();
    if (own.startsWith(RUN_LABEL)) {
      run ||= own;
      continue;
    }
    const more = OLDER.exec(own);
    if (more) {
      older = Number(more[1]);
      // Rows after it belong to older runs.
      break;
    }
    const state = rest.map(stateOf).find((x) => x !== null) ?? stateOf(head!);
    if (!state) continue;
    const texts = rest.filter((x) => x.role === "AXStaticText" && x.name.trim() !== "");
    const name = texts[0]?.name.trim() || own;
    const where = texts.length > 1 ? texts.at(-1)!.name : "";
    const at = where.lastIndexOf(" @ ");
    const place = (at >= 0 ? where.slice(at + 3) : where)
      .split(PLACE_SEPARATOR)
      .map((x) => x.trim())
      .filter(Boolean);
    const message = state === "failed" || state === "errored" ? own : "";
    rows.push({ name, state, message, place });
  }
  return { run, older, rows };
}

function noticeOf(name: string): TestSnapshot["notice"] | null {
  if (name === "No tests found here") return "here";
  if (name === "No tests found in this file") return "file";
  if (name.startsWith("No tests found in this workspace")) return "workspace";
  if (name.startsWith("An error occurred attempting to run tests")) return "error";
  return null;
}

/** A snapshot of the VS Code window from a ready `labels` answer. */
export function readTestLabels(reply: LabelsReply): TestSnapshot {
  const items = reply.ready ? reply.items : [];
  const under = (mark: number) => items.filter((item) => item.mark === mark);
  const title = (reply.window?.title ?? "").replace(/^\u25cf\s*/, "");
  const cut = title.indexOf(TITLE_SEPARATOR);
  const file = baseName(reply.document) || (cut >= 0 ? title.slice(0, cut) : title).trim() || "";
  const workspace =
    cut >= 0
      ? title
          .slice(cut + TITLE_SEPARATOR.length)
          .split(TITLE_SEPARATOR)[0]!
          .trim()
      : "";
  const tabs = under(MARK.tabs).filter((item) => item.role === "AXRadioButton");
  const dirty = tabs.filter((tab) => tab.flags.includes(FLAG.dirty)).map((tab) => tab.name);
  const complete = reply.complete && reply.ready;
  const unsaved =
    !complete || reply.edited === null
      ? null
      : dirty.length > 0
        ? dirty
        : reply.edited
          ? ["A file in VS Code"]
          : [];
  const symbols = under(MARK.breadcrumbs).flatMap((item) => {
    const match = SYMBOL.exec(item.name.trim());
    return match ? [{ name: match[1]!, kind: match[2]! }] : [];
  });
  const results = readResults(items);
  let notice: TestSnapshot["notice"] = "none";
  let noticeText = "";
  for (const item of items) {
    if (item.mark !== MARK.editor && item.mark !== MARK.toasts) continue;
    const found = noticeOf(item.name.trim());
    if (found) {
      notice = found;
      noticeText = item.name.trim();
      break;
    }
  }
  const count = under(MARK.testingView)
    .filter((item) => item.role === "AXStaticText")
    .map((item) => COUNTS.exec(item.name.trim()))
    .find((match) => match !== null);
  const badge = under(MARK.testingTab)
    .map((item) => BADGE.exec(item.name.trim()))
    .find((match) => match !== null);
  const focused = reply.focused;
  const testingTab = under(MARK.testingTab);
  const testingView = under(MARK.testingView);
  const runActive =
    testingTab.some((item) => item.name.includes("Tests are running")) ||
    results.rows.some((row) => row.state === "queued" || row.state === "running");
  return {
    ready: reply.ready,
    complete,
    file,
    workspace,
    windows: reply.windows,
    unsaved,
    edited: reply.edited,
    activeTabs: tabs.filter((tab) => tab.flags.includes(FLAG.active)).map((tab) => tab.name),
    symbols,
    editorFocused: reply.focusMark === MARK.editor && focused?.role === "AXTextArea",
    terminalFocused: !!focused && isTerminal(focused.role, focused.name),
    testingShown: testingView.length > 0,
    signals: testingTab.length > 0 || testingView.length > 0,
    testingTabName: testingTab.map((item) => item.name.trim()).find((name) => name !== "") ?? "",
    runActive,
    running: runActive || testingView.some((item) => item.flags.includes(FLAG.loading)),
    run: results.run,
    older: results.older,
    rows: results.rows,
    notice,
    noticeText,
    counts: count ? { passed: Number(count[1]), total: Number(count[2]) } : null,
    badge: badge
      ? { kind: badge[2] as "failed" | "passed" | "skipped", count: Number(badge[1]) }
      : null,
  };
}

export const TEST_TEXT = {
  noShortcut:
    "VS Code's test shortcut didn't respond, so I sent nothing more. If VS Code still says it is waiting for a second key, press Escape there.",
  noFocus: "I couldn't put the keyboard in the editor. Click in the test file, then ask again.",
  terminal:
    "The keyboard is in the terminal, and I never press keys there. Click in the test file, then ask again.",
  timeout: "The tests are still running. Check Test Results in VS Code.",
  noResult:
    "I started the run but saw no new result, so I can't say how it went. Check Test Results in VS Code.",
  askScope: "The tests in this file, or all tests?",
  unreadable: "I can't read the VS Code window, so I didn't run anything.",
  chordBusy:
    "VS Code is waiting for the second key of a shortcut. Press Escape there, then ask again.",
  busy: "Tests are already running in VS Code. Ask again when they finish.",
  ended: "The run ended without a result I can read. Check Test Results in VS Code.",
  unconfirmed:
    "A result appeared just as time ran out, so I can't confirm it. Check Test Results in VS Code.",
  chordUnread:
    "I couldn't read VS Code's status bar, so I didn't send the shortcut. Ask again in a moment.",
} as const;

export type Preflight =
  | { readonly kind: "go" }
  | { readonly kind: "focus" }
  | { readonly kind: "ask"; readonly text: string; readonly options: readonly RunTestsScope[] }
  | {
      readonly kind: "stop";
      readonly text: string;
      readonly end: "asked" | "refused" | "failed";
    };

function unsavedText(names: readonly string[]): string {
  const who =
    names.length === 1
      ? names[0]!
      : names.length === 2
        ? `${names[0]} and ${names[1]}`
        : `${names.length} files`;
  const verb = names.length === 1 ? "has" : "have";
  const it = names.length === 1 ? "it" : "them";
  return `${who} ${verb} unsaved changes, and VS Code saves before it runs tests. Save ${it}, then ask again.`;
}

/** What to do before the keys are sent: run, bring focus to the editor, ask, or stop. */
export function preflight(snapshot: TestSnapshot, scope: RunTestsScope): Preflight {
  if (!snapshot.ready) return { kind: "stop", text: TEST_TEXT.unreadable, end: "failed" };
  if (snapshot.unsaved === null)
    return {
      kind: "stop",
      text: "I can't tell whether files are saved in VS Code, so I didn't run the tests.",
      end: "refused",
    };
  if (snapshot.unsaved.length > 0)
    return { kind: "stop", text: unsavedText(snapshot.unsaved), end: "refused" };
  // Keys sent now would start a second run, or hide this one behind the first.
  if (snapshot.running) return { kind: "stop", text: TEST_TEXT.busy, end: "refused" };
  if (scope !== "all" && snapshot.file === "")
    return {
      kind: "stop",
      text: "Open the test file in VS Code first, then ask again.",
      end: "asked",
    };
  if (scope === "cursor" && !snapshot.symbols.some((symbol) => SYMBOL_KINDS.has(symbol.kind)))
    return {
      kind: "ask",
      text: `The cursor isn't inside a test in ${snapshot.file}. Should I run the tests in this file?`,
      options: ["file"],
    };
  if (!snapshot.editorFocused) return { kind: "focus" };
  return { kind: "go" };
}

export type RunProgress =
  | { readonly kind: "waiting" }
  | { readonly kind: "notFound"; readonly where: "here" | "file" | "workspace" }
  | { readonly kind: "error"; readonly text: string }
  | { readonly kind: "result"; readonly rows: readonly TestRow[] }
  | { readonly kind: "counts"; readonly passed: number; readonly total: number }
  /** The new run is over with no result to read: no test rows, or rows left unset. */
  | { readonly kind: "ended" };

/**
 * Whether a run on screen now is a run this request started. `since` is when the keys were sent,
 * in epoch ms.
 *
 * A pinned run may gain an "older results" separator when the viewport changes. Never use
 * that separator as an identity, even for two runs in the same second. When the pane was
 * hidden, also require explicit evidence that tests ran after the shortcut.
 */
function freshRun(
  before: TestSnapshot,
  now: TestSnapshot,
  sawRunning: boolean,
  since: number | undefined,
): boolean {
  if (!now.run || now.run === before.run || (!before.run && !sawRunning)) return false;
  const at = testRunTime(now.run);
  const slack = before.run ? STALE_RUN_MS : FIRST_RUN_SLACK_MS;
  return at === null || since === undefined || at >= since - slack;
}

/**
 * Whether this very read shows that no tests run: it read the Testing tab, which says so while a
 * run goes. A read without the tab, cut or with no rows, may have missed every running signal.
 */
const shownIdle = (now: TestSnapshot) => now.testingTabName !== "" && !now.running;

/**
 * Whether the run this request started has an answer yet. `before` is the look taken before the
 * keys were sent. Only a complete read can confirm a new run or a notice. When its rows are
 * hidden, the Testing count must also have changed and the tab must show that the run stopped.
 */
export function runProgress(
  before: TestSnapshot,
  now: TestSnapshot,
  sawRunning: boolean,
  since?: number,
): RunProgress {
  if (!before.complete || !now.complete || now.running) return { kind: "waiting" };
  if (freshRun(before, now, sawRunning, since)) {
    if (now.rows.length === 0 || now.rows.some((row) => row.state === "unset")) {
      if (!shownIdle(now)) return { kind: "waiting" };
      const counts = now.counts;
      if (
        now.rows.length === 0 &&
        sawRunning &&
        counts &&
        counts.total > 0 &&
        counts.passed <= counts.total &&
        (counts.passed !== before.counts?.passed || counts.total !== before.counts?.total) &&
        !(counts.passed === counts.total && now.badge && now.badge.kind !== "passed")
      )
        return { kind: "counts", passed: counts.passed, total: counts.total };
      return { kind: "ended" };
    }
    return now.rows.every((row) => FINAL_STATES.has(row.state))
      ? { kind: "result", rows: now.rows }
      : { kind: "waiting" };
  }
  if (now.notice !== before.notice) {
    if (now.notice === "here" || now.notice === "file" || now.notice === "workspace")
      return { kind: "notFound", where: now.notice };
    if (now.notice === "error") return { kind: "error", text: now.noticeText };
  }
  return { kind: "waiting" };
}

const MAX_MESSAGE = 160;
const MAX_RESULT = 300;

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}\u2026` : text;
}

/** The first line of a failure message, without the runner's prefix. */
function cleanMessage(message: string): string {
  const line = (message.split(/\r?\n/)[0] ?? "")
    .trim()
    .replace(/^.*? failed with error: /, "")
    .replace(/^[\w.[\]-]+ failed: /, "")
    .replace(/^<class '([\w.]+)'>\s*/, "$1: ")
    .trim();
  return cut(line, MAX_MESSAGE);
}

/** A sentence ends once. */
const sentence = (text: string) => (/[.!?\u2026]$/.test(text) ? text : `${text}.`);

function failure(row: TestRow): string {
  const message = cleanMessage(row.message);
  return message ? `${row.name}: ${message}` : row.name;
}

/** A file the rows ran from that is not the active editor's, or null. */
function otherFile(rows: readonly TestRow[], file: string): string | null {
  if (!file) return null;
  for (const row of rows) {
    if (row.place.includes(file)) continue;
    const named = row.place.find((part) => /\.[A-Za-z0-9]{1,8}$/.test(part));
    if (named) return named;
  }
  return null;
}

const tests = (n: number) => `${n} ${n === 1 ? "test" : "tests"}`;

/** Whether the innermost breadcrumb symbol is a method or a function: one test at the cursor. */
const oneTestAt = (snapshot: Pick<TestSnapshot, "symbols">) => {
  const kind = snapshot.symbols.at(-1)?.kind;
  return kind === "method" || kind === "function";
};

/**
 * `text` with the workspace named first ("In scratch-tests: ...") when more than one VS Code
 * window is open or `named` asks for it, the workspace is known and the text does not name it yet.
 */
export function inWorkspace(
  text: string,
  snapshot: Pick<TestSnapshot, "windows" | "workspace">,
  named?: boolean,
): string {
  if (!(snapshot.windows > 1 || named) || !snapshot.workspace) return text;
  const prefix = `In ${snapshot.workspace}: `;
  return text.startsWith(prefix) ? text : `${prefix}${text}`;
}

/**
 * One or two short sentences about the run, for speech. VS Code draws only the rows in view, so
 * the rows may be a part of the run: totals come from the Testing view's count, and without it a
 * sentence never says "all". `named` names the workspace even with one window.
 */
export function resultText(
  rows: readonly TestRow[],
  scope: RunTestsScope,
  snapshot: TestSnapshot,
  options: { readonly named?: boolean } = {},
): string {
  const failed = rows.filter((row) => row.state === "failed" || row.state === "errored");
  const skipped = rows.filter((row) => row.state === "skipped");
  const passed = rows.filter((row) => row.state === "passed");
  const where = scope === "all" || !snapshot.file ? "" : ` in ${snapshot.file}`;
  const badgeFailed = snapshot.badge?.kind === "failed" ? snapshot.badge.count : null;
  const failures = Math.max(failed.length, badgeFailed ?? 0);
  const skips = Math.max(
    skipped.length,
    snapshot.badge?.kind === "skipped" ? snapshot.badge.count : 0,
  );
  const counts = snapshot.counts;
  // A count that the rows in view contradict is not used.
  const trusted =
    counts !== null &&
    counts.total > 0 &&
    counts.passed <= counts.total &&
    passed.length <= counts.passed &&
    counts.passed + failures + skips <= counts.total;
  // After "N tests failed": the first failure in view, or where to find it.
  const first = () =>
    failed.length > 0
      ? `First: ${sentence(failure(failed[0]!))}`
      : "Open Test Results in VS Code for the details.";
  const oneFailure = (row: TestRow) => {
    const message = cleanMessage(row.message);
    return sentence(message ? `${row.name} failed: ${message}` : `${row.name} failed`);
  };
  let text: string;
  if (trusted && counts.passed === counts.total) {
    text =
      counts.total === 1 && rows.length === 1
        ? `${rows[0]!.name} passed.`
        : `All ${counts.total} tests${where} passed.`;
  } else if (
    trusted &&
    failures > 0 &&
    (badgeFailed !== null || counts.passed + failures + skips === counts.total)
  ) {
    text =
      counts.total === 1 && failed.length === 1
        ? oneFailure(failed[0]!)
        : `${failures} of ${counts.total} tests failed${where}. ${first()}`;
  } else if (trusted && failures === 0 && counts.total > 1) {
    text =
      skips > 0 && counts.passed + skips === counts.total
        ? `${counts.passed} passed and ${skips} skipped${where}.`
        : `${counts.passed} of ${counts.total} tests passed${where}. Open Test Results in VS Code for the details.`;
  } else if (rows.length === 1) {
    const row = rows[0]!;
    if (badgeFailed !== null && badgeFailed > failed.length)
      text = `${tests(badgeFailed)} failed${where}. ${first()}`;
    else if (failed.length > 0) text = oneFailure(row);
    else if (row.state === "skipped") text = `${row.name} was skipped.`;
    // Only the cursor's run on a method or function is one test: on a class it runs every test
    // in it, and a file or all tests may have rows out of view.
    else if (scope === "cursor" && oneTestAt(snapshot)) text = `${row.name} passed.`;
    else text = `1 test passed${where}, as far as Test Results shows.`;
  } else if (failed.length > 0 || (badgeFailed ?? 0) > 0) {
    text = `${tests(Math.max(badgeFailed ?? 0, failed.length))} failed${where}. ${first()}`;
  } else if (passed.length === 0) {
    text = `${tests(skipped.length)}${where} were skipped, as far as Test Results shows.`;
  } else if (skipped.length > 0) {
    text = `${passed.length} passed and ${skipped.length} skipped${where}, as far as Test Results shows.`;
  } else {
    text = `${tests(rows.length)} passed${where}, as far as Test Results shows.`;
  }
  text = inWorkspace(text, snapshot, options.named);
  const other = scope === "all" ? null : otherFile(rows, snapshot.file);
  if (other) text = `${text} VS Code ran it from ${other}.`;
  return cut(text, MAX_RESULT);
}

/** The Testing view's count when the result rows cannot be read; `total` is at least 1. */
export function countsText(passed: number, total: number): string {
  if (passed === total)
    return total === 1
      ? "The run finished and the test passed."
      : `The run finished and all ${total} tests passed.`;
  return `The run finished: ${passed} of ${total} ${total === 1 ? "test" : "tests"} passed. Open Test Results in VS Code for the details.`;
}

/** What VS Code said when it found no test to run. */
export function notFoundText(
  where: "here" | "file" | "workspace",
  scope: RunTestsScope,
  snapshot: TestSnapshot,
): string {
  const file = snapshot.file || "this file";
  if (where === "workspace" || scope === "all")
    return "VS Code found no tests in this workspace. It may need a test extension, or test discovery may be off.";
  if (where === "here" && scope === "cursor")
    return `VS Code found no test at the cursor in ${file}. If it is a test file, open the Testing view and check that its tests are listed.`;
  return `VS Code found no tests in ${file}.`;
}
