import { describe, expect, it } from "vite-plus/test";

import fixtures from "./fixtures.json" with { type: "json" };
import {
  LIVE_AGENT_MAX_LABEL_ITEMS,
  encodeRequest,
  parseHelperMessage,
  parseHelperRequest,
  readAgentCommand,
  type LabelItem,
  type LabelsReply,
} from "./protocol.ts";
import {
  TEST_CHORD_PENDING,
  TEST_CHORD_WITHIN,
  TEST_CHORDS,
  TEST_LABEL_FLAGS,
  TEST_LABEL_MARKS,
  TEST_LABEL_SKIPS,
  TEST_TEXT,
  countsText,
  inWorkspace,
  notFoundText,
  preflight,
  readTestLabels,
  resultText,
  runProgress,
  testRunTime,
  type TestRow,
  type TestSnapshot,
} from "./testRuns.ts";

// Items as the helper lists them for a scratch Python project, in document order, from
// Accessibility dumps of VS Code 1.151.0. Marks and flags are indexes into TEST_LABEL_MARKS and
// TEST_LABEL_FLAGS.
const EDITOR = 0;
const TABS = 1;
const CRUMBS = 2;
const RESULTS = 3;
const TESTING_TAB = 4;
const TESTING_VIEW = 5;
const TOASTS = 6;
const [ACTIVE, DIRTY, ROW, PASSED, FAILED] = [0, 1, 2, 3, 4];
const QUEUED = 7;
const UNSET = 8;
const LOADING = 9;

const item = (mark: number, role: string, name: string, flags: number[] = []): LabelItem => ({
  mark,
  role,
  name,
  flags,
});

const PLACE = "TestAdd \u2039 test_calc.py \u2039 scratch-tests";
const FAILURE = "test_calc.TestAdd.test_adds_two_numbers failed: <class 'AssertionError'> 5 != 6";

const editor = (crumbs = true, tab: number[] = [ACTIVE]): LabelItem[] => [
  item(TESTING_TAB, "AXGroup", "Testing"),
  item(TABS, "AXRadioButton", "test_calc.py", tab),
  item(TABS, "AXGroup", "/tmp/scratch-tests/test_calc.py"),
  item(TABS, "AXStaticText", "test_calc.py"),
  item(TABS, "AXButton", "Close (\u2318W)"),
  item(EDITOR, "AXButton", "Run Python File"),
  item(CRUMBS, "AXGroup", "/tmp/scratch-tests/test_calc.py"),
  item(CRUMBS, "AXStaticText", "test_calc.py"),
  ...(crumbs
    ? [
        item(CRUMBS, "AXGroup", "TestAdd (class)"),
        item(CRUMBS, "AXStaticText", "TestAdd"),
        item(CRUMBS, "AXGroup", "test_adds_two_numbers (method)"),
        item(CRUMBS, "AXStaticText", "test_adds_two_numbers"),
      ]
    : []),
  item(EDITOR, "AXGroup", "test_calc.py"),
  item(
    EDITOR,
    "AXTextArea",
    "The editor is not accessible at this time. To enable screen reader optimized mode, use Shift+Option+F1",
  ),
];

/** The Testing view after a run, with its own rows and state icons that are not results. */
const testingView = (count: string, state: number, label: string): LabelItem[] => [
  item(TESTING_VIEW, "AXStaticText", "Filter (e.g. text, !exclude, @tag)"),
  item(TESTING_VIEW, "AXGroup", "", [state]),
  item(TESTING_VIEW, "AXStaticText", count),
  item(TESTING_VIEW, "AXStaticText", "5.1s"),
  item(TESTING_VIEW, "AXRow", `scratch-tests (${label})`, [ROW]),
  item(TESTING_VIEW, "AXGroup", "", [state]),
  item(TESTING_VIEW, "AXStaticText", "scratch-tests"),
];

const passRow = (name = "test_adds_two_numbers", place = PLACE): LabelItem[] => [
  item(RESULTS, "AXRow", name, [ROW]),
  item(RESULTS, "AXGroup", "", [PASSED]),
  item(RESULTS, "AXStaticText", name),
  item(RESULTS, "AXStaticText", place),
];

const failRow = (name = "test_adds_two_numbers", message = FAILURE): LabelItem[] => [
  item(RESULTS, "AXRow", message, [ROW]),
  item(RESULTS, "AXGroup", "", [FAILED]),
  item(RESULTS, "AXStaticText", name),
  item(RESULTS, "AXStaticText", `${message} @ ${PLACE}`),
];

const results = (at: string, rows: LabelItem[], older = 0): LabelItem[] => [
  item(RESULTS, "AXGroup", `Test run at 12/18/2026, ${at}`, [ROW]),
  item(RESULTS, "AXTextField", "Terminal input"),
  item(RESULTS, "AXOutline", "Test Result Messages"),
  item(RESULTS, "AXRow", "Running Tests for Workspace(s): /tmp/scratch-tests", [ROW]),
  item(RESULTS, "AXStaticText", "Running Tests for Workspace(s): /tmp/scratch-tests"),
  ...rows,
  ...(older > 0
    ? [
        item(RESULTS, "AXRow", `${older} older result${older === 1 ? "" : "s"}`, [ROW]),
        item(RESULTS, "AXStaticText", `${older} older result${older === 1 ? "" : "s"}`),
      ]
    : []),
];

/** A Python extension toast that is always on screen in the scratch window. */
const TOAST = item(
  TOASTS,
  "AXGroup",
  "Error: An Invalid Python interpreter is selected, please try changing it to enable features such as IntelliSense, linting, and debugging.",
  [ROW],
);

/** A labels answer, read through the wire parser first. */
function snap(items: LabelItem[], over: Partial<LabelsReply> = {}): TestSnapshot {
  const reply: LabelsReply = {
    id: 7,
    op: "labels",
    t: 1,
    app: { name: "Code", bundleId: "com.microsoft.VSCode", pid: 4242 },
    window: { id: 9, title: "test_calc.py \u2014 scratch-tests" },
    windows: 1,
    document: "file:///tmp/scratch-tests/test_calc.py",
    edited: false,
    focused: {
      role: "AXTextArea",
      name: "The editor is not accessible at this time.",
      isTextField: true,
      isSecure: false,
    },
    focusMark: EDITOR,
    ready: true,
    complete: true,
    items,
    ...over,
  };
  const parsed = parseHelperMessage(JSON.stringify(reply));
  expect(parsed?.type, "a valid labels reply").toBe("reply");
  return readTestLabels(parsed!.type === "reply" ? (parsed!.reply as LabelsReply) : reply);
}

const IDLE = snap([...editor(), TOAST]);
const PASS = snap([
  ...editor(),
  ...testingView("1/1", PASSED, "Passed"),
  ...results("1:38:51 AM", passRow()),
  TOAST,
]);
const FAIL = snap([
  ...editor(),
  ...testingView("0/1", FAILED, "Failed"),
  ...results("1:39:32 AM", failRow(), 1),
  TOAST,
]);

describe("reading VS Code's test labels", () => {
  it("reads the editor, the breadcrumbs and the newest run, and nothing else", () => {
    expect(IDLE).toMatchObject({
      ready: true,
      file: "test_calc.py",
      workspace: "scratch-tests",
      unsaved: [],
      activeTabs: ["test_calc.py"],
      symbols: [
        { name: "TestAdd", kind: "class" },
        { name: "test_adds_two_numbers", kind: "method" },
      ],
      editorFocused: true,
      terminalFocused: false,
      run: "",
      rows: [],
      notice: "none",
    });
    // The Testing view's rows and the toast carry rows and icons; only Test Results gives rows.
    expect(FAIL).toMatchObject({
      run: "Test run at 12/18/2026, 1:39:32 AM",
      older: 1,
      testingShown: true,
      counts: { passed: 0, total: 1 },
      notice: "none",
      rows: [
        {
          name: "test_adds_two_numbers",
          state: "failed",
          message: FAILURE,
          place: ["TestAdd", "test_calc.py", "scratch-tests"],
        },
      ],
    });
  });

  it("never reads rows of an older run listed under the older results", () => {
    const now = snap([
      ...editor(),
      ...results("1:40:10 AM", passRow(), 2),
      ...failRow("test_older"),
    ]);
    expect(now.rows.map((row) => row.name)).toEqual(["test_adds_two_numbers"]);
  });
});

describe("a run this request started", () => {
  it("reports only a run that is new since the keys were sent", () => {
    // The previous result may stay on screen after a run was cancelled.
    expect(runProgress(PASS, PASS, false)).toEqual({ kind: "waiting" });
    expect(runProgress(PASS, PASS, true)).toEqual({ kind: "waiting" });
    // Pass, then fail, then pass again of the same test.
    const failed = runProgress(PASS, FAIL, true);
    expect(failed).toMatchObject({ kind: "result", rows: [{ state: "failed" }] });
    const again = snap([...editor(), ...results("1:40:02 AM", passRow(), 2)]);
    expect(runProgress(FAIL, again, true)).toMatchObject({
      kind: "result",
      rows: [{ state: "passed" }],
    });
    // Same-second results cannot be distinguished from a pinned run.
    const sameSecond = snap([...editor(), ...results("1:39:32 AM", passRow(), 2)]);
    expect(runProgress(FAIL, sameSecond, true)).toEqual({ kind: "waiting" });
  });

  it("waits while the new run is still going", () => {
    const running = snap([
      ...editor().filter((x) => x.mark !== TESTING_TAB),
      item(TESTING_TAB, "AXGroup", "Testing - Tests are running"),
      ...results("1:41:00 AM", []),
    ]);
    expect(running.running).toBe(true);
    expect(runProgress(PASS, running, false)).toEqual({ kind: "waiting" });
    const queued = snap([
      ...editor(),
      ...results("1:41:00 AM", [
        item(RESULTS, "AXRow", "test_adds_two_numbers", [ROW]),
        item(RESULTS, "AXGroup", "", [QUEUED]),
        item(RESULTS, "AXStaticText", "test_adds_two_numbers"),
      ]),
    ]);
    expect(runProgress(PASS, queued, true)).toEqual({ kind: "waiting" });
    // The Testing view's own status icon spins while the run goes on.
    const spinning = snap([
      ...editor().filter((x) => x.mark !== TESTING_TAB),
      ...testingView("4/12", LOADING, "Running"),
      ...results("1:41:00 AM", [...passRow("test_a"), ...passRow("test_b")]),
    ]);
    expect(spinning).toMatchObject({
      running: true,
      runActive: false,
      signals: true,
      testingTabName: "",
    });
    expect(runProgress(PASS, spinning, true)).toEqual({ kind: "waiting" });
  });

  it("tells a run that ended with nothing to read from a result", () => {
    const at = "1:41:00 AM";
    // A new run with only the task row: the runner died or found nothing.
    const bare = snap([...editor(), ...testingView("0/0", FAILED, "Failed"), ...results(at, [])]);
    expect(runProgress(PASS, bare, true)).toEqual({ kind: "ended" });
    // A row the run left unset.
    const unset = snap([
      ...editor(),
      ...results(at, [
        ...passRow("test_a"),
        item(RESULTS, "AXRow", "test_b", [ROW]),
        item(RESULTS, "AXGroup", "", [UNSET]),
        item(RESULTS, "AXStaticText", "test_b"),
      ]),
    ]);
    expect(runProgress(PASS, unset, true)).toEqual({ kind: "ended" });
    // A count of no tests is never "all passed".
    const none = snap([...editor(), ...testingView("0/0", PASSED, "Passed")]);
    expect(runProgress(IDLE, none, true)).toEqual({ kind: "waiting" });
  });

  it("says no test was found only when the notice is new", () => {
    const here = snap([...editor(), item(EDITOR, "AXStaticText", "No tests found here"), TOAST]);
    expect(runProgress(IDLE, here, false)).toEqual({ kind: "notFound", where: "here" });
    expect(runProgress(here, here, false)).toEqual({ kind: "waiting" });
    expect(notFoundText("here", "cursor", here)).toBe(
      "VS Code found no test at the cursor in test_calc.py. If it is a test file, open the Testing view and check that its tests are listed.",
    );
  });

  it("requires a new run and a changed count when the rows are hidden", () => {
    const closed = snap([...editor(), ...testingView("3/4", FAILED, "Failed")]);
    const fresh = snap([
      ...editor(),
      ...testingView("3/4", FAILED, "Failed"),
      ...results("1:41:00 AM", []),
    ]);
    expect(runProgress(IDLE, fresh, true)).toEqual({ kind: "counts", passed: 3, total: 4 });
    expect(runProgress(closed, fresh, true)).toEqual({ kind: "ended" });
    expect(runProgress(IDLE, closed, true)).toEqual({ kind: "waiting" });
    // An old count with no sign of a run is not a result.
    expect(runProgress(IDLE, closed, false)).toEqual({ kind: "waiting" });
    expect(countsText(3, 4)).toBe(
      "The run finished: 3 of 4 tests passed. Open Test Results in VS Code for the details.",
    );
  });
});

describe("before the keys are sent", () => {
  it("runs nothing while a file has unsaved changes or that cannot be told", () => {
    const dirty = snap([...editor(true, [ACTIVE, DIRTY])], {
      edited: true,
      window: { id: 9, title: "\u25cf test_calc.py \u2014 scratch-tests" },
    });
    expect(dirty.file).toBe("test_calc.py");
    expect(preflight(dirty, "cursor")).toEqual({
      kind: "stop",
      text: "test_calc.py has unsaved changes, and VS Code saves before it runs tests. Save it, then ask again.",
      end: "refused",
    });
    // Another window may contain the dirty editor. Do not name the clean active tab.
    expect(preflight(snap(editor(), { edited: true }), "all")).toMatchObject({
      kind: "stop",
      text: expect.not.stringContaining("test_calc.py"),
      end: "refused",
    });
    expect(preflight(snap(editor(), { edited: null }), "all")).toMatchObject({
      kind: "stop",
      end: "refused",
    });
  });

  it("asks before running the file when the cursor is in no test", () => {
    expect(preflight(snap(editor(false)), "cursor")).toEqual({
      kind: "ask",
      text: "The cursor isn't inside a test in test_calc.py. Should I run the tests in this file?",
      options: ["file"],
    });
    expect(preflight(snap(editor(false)), "file")).toEqual({ kind: "go" });
  });

  it("sends no keys while a run is going", () => {
    const running = snap([
      ...editor().filter((x) => x.mark !== TESTING_TAB),
      item(TESTING_TAB, "AXGroup", "Testing - Tests are running"),
    ]);
    expect(preflight(running, "cursor")).toEqual({
      kind: "stop",
      text: TEST_TEXT.busy,
      end: "refused",
    });
    // Unsaved files are named first: saving them is the person's next step either way.
    const dirty = snap(
      [
        ...editor(true, [ACTIVE, DIRTY]).filter((x) => x.mark !== TESTING_TAB),
        item(TESTING_TAB, "AXGroup", "Testing - Tests are running"),
      ],
      { edited: true },
    );
    expect(preflight(dirty, "cursor")).toMatchObject({ text: expect.stringMatching(/unsaved/) });
  });

  it("reads a window with many tabs whole, within the helper's item cap", () => {
    // Each tab lists its radio button, its path and its name; its close button is skipped.
    const tabs = Array.from({ length: 60 }, (_, i) => [
      item(TABS, "AXRadioButton", `module_${i}.py`),
      item(TABS, "AXGroup", `/tmp/scratch-tests/module_${i}.py`),
      item(TABS, "AXStaticText", `module_${i}.py`),
    ]).flat();
    const passes = Array.from({ length: 12 }, (_, i) => passRow(`test_${i}`)).flat();
    const items = [
      ...tabs,
      ...editor(),
      ...testingView("12/13", FAILED, "Failed"),
      ...results("1:39:32 AM", [...failRow(), ...passes], 1),
      TOAST,
    ];
    // More than the old cap of 240, so a cut there would refuse every request.
    expect(items.length).toBeGreaterThan(240);
    expect(items.length).toBeLessThanOrEqual(LIVE_AGENT_MAX_LABEL_ITEMS);
    expect(TEST_LABEL_SKIPS).toContain("tab-actions");
    const many = snap(items);
    expect(many).toMatchObject({ complete: true, unsaved: [], file: "test_calc.py" });
    expect(runProgress(PASS, many, true)).toMatchObject({ kind: "result" });
    expect(many.rows).toHaveLength(13);
    expect(resultText(many.rows, "file", many)).toBe(
      "1 of 13 tests failed in test_calc.py. First: test_adds_two_numbers: AssertionError: 5 != 6.",
    );
  });

  it("brings the keyboard to the editor first when it is elsewhere", () => {
    const terminal = snap(editor(), {
      focused: { role: "AXTextField", name: "Terminal input", isTextField: true, isSecure: false },
      focusMark: RESULTS,
    });
    expect(terminal.terminalFocused).toBe(true);
    expect(preflight(terminal, "cursor")).toEqual({ kind: "focus" });
    expect(preflight(snap([], { ready: false }), "all")).toMatchObject({ end: "failed" });
  });

  it("asks for exactly the chords and labels the wire accepts", () => {
    for (const chord of Object.values(TEST_CHORDS)) {
      const command = {
        verb: "press",
        keys: chord.keys,
        then: { keys: chord.then, pending: TEST_CHORD_PENDING, within: TEST_CHORD_WITHIN },
      };
      // The helper searches only the status bar for the pending label, so `within` must survive.
      const line = encodeRequest({ id: 3, op: "act", obs: "a", command, dryRun: false } as never);
      expect(line).not.toBeNull();
      expect(parseHelperRequest(line!)).toMatchObject({ command });
      const bad = (within: string) => ({ ...command, then: { ...command.then, within } });
      for (const within of ["", "workbench parts", "a".repeat(65)])
        expect(readAgentCommand(bad(within)), within).toBeNull();
    }
    // The shared fixtures carry the routine's own labels request, so the helper checks it too.
    const request = fixtures.helperRequestsNext
      .filter((row) => row.valid)
      .map((row) => JSON.parse(row.line) as Record<string, unknown>)
      .find(
        (row) =>
          row.op === "labels" && JSON.stringify(row.skips) === JSON.stringify(TEST_LABEL_SKIPS),
      );
    expect(request).toMatchObject({
      marks: [...TEST_LABEL_MARKS],
      flags: [...TEST_LABEL_FLAGS],
      skips: [...TEST_LABEL_SKIPS],
    });
    expect(
      encodeRequest({
        id: 3,
        op: "labels",
        marks: TEST_LABEL_MARKS,
        flags: TEST_LABEL_FLAGS,
        skips: TEST_LABEL_SKIPS,
      }),
    ).not.toBeNull();
    expect(
      encodeRequest({
        id: 3,
        op: "labels",
        marks: TEST_LABEL_MARKS,
        flags: TEST_LABEL_FLAGS,
        skips: Array.from({ length: 9 }, (_, i) => `s${i}`),
      }),
    ).toBeNull();
  });
});

describe("what Persi Jarvis says about the run", () => {
  const row = (name: string, state: TestRow["state"], message = ""): TestRow => ({
    name,
    state,
    message,
    place: ["TestAdd", "test_calc.py", "scratch-tests"],
  });

  it("says pass or fail with the test and the first line of the message", () => {
    expect(resultText(FAIL.rows, "cursor", FAIL)).toBe(
      "test_adds_two_numbers failed: AssertionError: 5 != 6.",
    );
    expect(resultText(PASS.rows, "cursor", PASS)).toBe("test_adds_two_numbers passed.");
    const rows = [
      row("test_a", "passed"),
      row(
        "test_b",
        "failed",
        "test_calc.TestAdd.test_b failed: <class 'ValueError'> bad\nTraceback",
      ),
      row("test_c", "errored", "boom"),
    ];
    const counted = (passed: number, total: number) => ({ ...PASS, counts: { passed, total } });
    expect(resultText(rows, "file", counted(1, 3))).toBe(
      "2 of 3 tests failed in test_calc.py. First: test_b: ValueError: bad.",
    );
    expect(
      resultText([row("test_a", "passed"), row("test_b", "passed")], "all", counted(2, 2)),
    ).toBe("All 2 tests passed.");
  });

  it("names the workspace with two windows and a file other than the one in front", () => {
    const two = { ...PASS, windows: 2, file: "helpers.py" };
    expect(resultText(PASS.rows, "cursor", two)).toBe(
      "In scratch-tests: test_adds_two_numbers passed. VS Code ran it from test_calc.py.",
    );
    const long = [row("t".repeat(300), "failed", "x".repeat(400))];
    expect(resultText(long, "cursor", two).length).toBeLessThanOrEqual(300);
  });
});

describe("a read the routine cannot trust", () => {
  it("reads the Testing tab's badge, whichever count it shows", () => {
    const tab = (name: string) =>
      snap([...editor().filter((x) => x.mark !== TESTING_TAB), item(TESTING_TAB, "AXGroup", name)])
        .badge;
    expect(tab("Testing - 3 failed tests")).toEqual({ kind: "failed", count: 3 });
    expect(tab("Testing - 1 failed tests")).toEqual({ kind: "failed", count: 1 });
    expect(tab("Testing - 12 passed tests")).toEqual({ kind: "passed", count: 12 });
    expect(tab("Testing - 2 skipped tests")).toEqual({ kind: "skipped", count: 2 });
    expect(tab("Testing")).toBeNull();
    expect(tab("Testing - Tests are running")).toBeNull();
  });

  it("never trusts a cut read: no saved state and no result", () => {
    const cut = snap(editor(), { complete: false });
    expect(cut.complete).toBe(false);
    expect(cut.unsaved).toBeNull();
    expect(preflight(cut, "cursor")).toEqual({
      kind: "stop",
      text: "I can't tell whether files are saved in VS Code, so I didn't run the tests.",
      end: "refused",
    });
    const cutFail = snap(
      [
        ...editor(),
        ...testingView("0/1", FAILED, "Failed"),
        ...results("1:39:32 AM", failRow(), 1),
      ],
      { complete: false },
    );
    expect(runProgress(PASS, cutFail, true)).toEqual({ kind: "waiting" });
    const cutBare = snap([...editor(), ...results("1:39:32 AM", failRow(), 1)], {
      complete: false,
    });
    expect(runProgress(PASS, cutBare, true)).toEqual({ kind: "waiting" });
    // The same read, whole, is the result.
    expect(runProgress(PASS, FAIL, true)).toMatchObject({ kind: "result" });
    // A count on its own is no stronger.
    const cutCount = snap([...editor(), ...testingView("3/4", FAILED, "Failed")], {
      complete: false,
    });
    expect(runProgress(IDLE, cutCount, true)).toEqual({ kind: "waiting" });
  });

  it("takes a run as over only from a read that holds the Testing tab", () => {
    const noTab = (items: LabelItem[]) => items.filter((x) => x.mark !== TESTING_TAB);
    // A cut read may have dropped "Tests are running": the live count of a run is no answer.
    const cutLive = snap(
      noTab([...editor(), ...testingView("0/1", FAILED, "Failed"), ...results("1:41:00 AM", [])]),
      { complete: false },
    );
    expect(cutLive).toMatchObject({ running: false, testingTabName: "" });
    expect(runProgress(PASS, cutLive, true)).toEqual({ kind: "waiting" });
    // A new run with no rows yet may still be collecting its tests.
    const collecting = snap(noTab([...editor(), ...results("1:41:00 AM", [])]));
    expect(runProgress(PASS, collecting, true)).toEqual({ kind: "waiting" });
    // The count of a run seen running earlier.
    const counted = snap(noTab([...editor(), ...testingView("3/4", FAILED, "Failed")]));
    expect(runProgress(IDLE, counted, true)).toEqual({ kind: "waiting" });
  });

  it("needs a run seen running when Test Results showed no run before the keys", () => {
    expect(IDLE.run).toBe("");
    // An old run that appears when Test Results opens is not this request's.
    expect(runProgress(IDLE, PASS, false)).toEqual({ kind: "waiting" });
    expect(runProgress(IDLE, PASS, true)).toMatchObject({ kind: "result" });
  });

  it("reads the time of a run label and drops a run from before the keys", () => {
    // Local time, as the parser reads the label.
    const local = (...parts: [number, number, number, number, number, number]) =>
      // @effect-diagnostics-next-line globalDate:off -- The label is local wall-clock time.
      new Date(...parts).getTime();
    const at = testRunTime("Test run at 12/18/2026, 1:39:32 AM");
    expect(at).toBe(local(2026, 11, 18, 1, 39, 32));
    expect(testRunTime("Test run at 1/2/2027, 12:05:09\u202fPM")).toBe(local(2027, 0, 2, 12, 5, 9));
    expect(testRunTime("Test run at 1/2/2027, 12:05:09 AM")).toBe(local(2027, 0, 2, 0, 5, 9));
    expect(testRunTime("Test run at 2/30/2026, 1:39:32 AM")).toBeNull();
    expect(testRunTime("Test run at 18.12.2026, 01:39:32")).toBeNull();
    expect(testRunTime("Test run at 12/18/2026, 13:39:32 PM")).toBeNull();

    // FAIL's label is 1:39:32 AM. Its counts cannot rescue a stale label.
    const t = at!;
    const failSame = { ...FAIL, older: PASS.older };
    expect(runProgress(PASS, failSame, true, t + 60_000)).toEqual({ kind: "waiting" });
    expect(runProgress(PASS, failSame, true, t + 5_000)).toMatchObject({ kind: "result" });
    expect(runProgress(PASS, failSame, true, t + 6_000)).toEqual({ kind: "waiting" });
    // A run from another day is old too: VS Code keeps results across restarts.
    expect(runProgress(PASS, failSame, true, t + 2 * 86_400_000)).toEqual({ kind: "waiting" });
    expect(runProgress(PASS, failSame, true, t - 60_000)).toMatchObject({ kind: "result" });
    // A label that does not parse is left to the labels.
    const odd = { ...failSame, run: "Test run at 18.12.2026, 01:39:32" };
    expect(runProgress(PASS, odd, true, t + 60_000)).toMatchObject({ kind: "result" });
    // A separator can scroll into view without any change of run.
    expect(runProgress(PASS, FAIL, true, t + 60_000)).toEqual({ kind: "waiting" });
    expect(runProgress(PASS, { ...PASS, older: 2 }, false, t)).toEqual({ kind: "waiting" });
  });

  it("takes a first run in hidden Test Results only when its label is from the keys on", () => {
    const t = testRunTime(PASS.run)!;
    const pass = PASS;
    // Someone's run that started before the keys is not this request's.
    expect(runProgress(IDLE, pass, true, t + 3_000)).toEqual({ kind: "waiting" });
    expect(runProgress(IDLE, pass, true, t + 2_000)).toMatchObject({ kind: "result" });
    expect(runProgress(IDLE, pass, true, t - 1_000)).toMatchObject({ kind: "result" });
    // It must have been seen running, whatever its time.
    expect(runProgress(IDLE, pass, false, t)).toEqual({ kind: "waiting" });
    const odd = { ...pass, run: "Test run at 18.12.2026, 01:38:51" };
    expect(runProgress(IDLE, odd, true, t + 60_000)).toMatchObject({ kind: "result" });
  });
});

describe("what Persi Jarvis says when only some rows are in view", () => {
  const row = (name: string, state: TestRow["state"], message = ""): TestRow => ({
    name,
    state,
    message,
    place: ["TestAdd", "test_calc.py", "scratch-tests"],
  });
  const view = (
    counts: TestSnapshot["counts"],
    badge: TestSnapshot["badge"] = null,
  ): TestSnapshot => ({ ...PASS, counts, badge });
  const passes = ["a", "b", "c"].map((name) => row(`test_${name}`, "passed"));
  const fail = row("test_b", "failed", "test_calc.TestAdd.test_b failed: <class 'ValueError'> bad");

  it.each([
    [
      "all passed by the count",
      passes,
      "file",
      view({ passed: 12, total: 12 }),
      "All 12 tests in test_calc.py passed.",
    ],
    [
      "one test by the count",
      [passes[0]!],
      "cursor",
      view({ passed: 1, total: 1 }),
      "test_a passed.",
    ],
    [
      "failures out of view",
      passes,
      "file",
      view({ passed: 10, total: 12 }, { kind: "failed", count: 2 }),
      "2 of 12 tests failed in test_calc.py. Open Test Results in VS Code for the details.",
    ],
    [
      "a failure in view",
      [passes[0]!, fail],
      "all",
      view({ passed: 10, total: 12 }, { kind: "failed", count: 2 }),
      "2 of 12 tests failed. First: test_b: ValueError: bad.",
    ],
    [
      "missing rows alone cannot prove failures",
      passes,
      "all",
      view({ passed: 10, total: 12 }),
      "10 of 12 tests passed. Open Test Results in VS Code for the details.",
    ],
    [
      "skipped tests are not failures",
      [passes[0]!, row("test_b", "skipped")],
      "file",
      view({ passed: 1, total: 2 }),
      "1 passed and 1 skipped in test_calc.py.",
    ],
    [
      "a stale pass count cannot override a skipped row",
      [row("test_a", "skipped")],
      "cursor",
      view({ passed: 1, total: 1 }),
      "test_a was skipped.",
    ],
    [
      "a count the rows contradict",
      [passes[0]!, fail],
      "all",
      view({ passed: 3, total: 3 }),
      "1 test failed. First: test_b: ValueError: bad.",
    ],
    [
      "no count",
      passes,
      "file",
      view(null),
      "3 tests passed in test_calc.py, as far as Test Results shows.",
    ],
    [
      "more rows than the count",
      passes,
      "file",
      view({ passed: 1, total: 1 }),
      "3 tests passed in test_calc.py, as far as Test Results shows.",
    ],
    [
      "no count, skipped rows",
      [...passes, row("test_d", "skipped")],
      "all",
      view(null),
      "3 passed and 1 skipped, as far as Test Results shows.",
    ],
    [
      "no count, the badge counts failures out of view",
      passes,
      "all",
      view(null, { kind: "failed", count: 3 }),
      "3 tests failed. Open Test Results in VS Code for the details.",
    ],
    [
      "no count, one row, the badge counts more failures",
      [fail],
      "cursor",
      view(null, { kind: "failed", count: 3 }),
      "3 tests failed in test_calc.py. First: test_b: ValueError: bad.",
    ],
    [
      "no count, one failed row",
      [fail],
      "cursor",
      view(null, { kind: "failed", count: 1 }),
      "test_b failed: ValueError: bad.",
    ],
    [
      "a passed badge is not a failure",
      passes,
      "all",
      view(null, { kind: "passed", count: 3 }),
      "3 tests passed, as far as Test Results shows.",
    ],
    [
      "all skipped",
      [row("test_a", "skipped"), row("test_b", "skipped")],
      "all",
      view(null),
      "2 tests were skipped, as far as Test Results shows.",
    ],
  ] as const)("%s", (_, rows, scope, snapshot, text) => {
    expect(resultText(rows, scope, snapshot)).toBe(text);
  });

  it("never says a lone row passed for a file or all tests without a count", () => {
    const one = view(null);
    expect(resultText([passes[0]!], "cursor", one)).toBe("test_a passed.");
    // On a class, Run Test at Cursor runs every test in it: other rows may be out of view.
    const onClass = { ...one, symbols: [{ name: "TestAdd", kind: "class" }] };
    expect(resultText([passes[0]!], "cursor", onClass)).toBe(
      "1 test passed in test_calc.py, as far as Test Results shows.",
    );
    expect(resultText([passes[0]!], "file", one)).toBe(
      "1 test passed in test_calc.py, as far as Test Results shows.",
    );
    expect(resultText([passes[0]!], "all", one)).toBe(
      "1 test passed, as far as Test Results shows.",
    );
  });

  it("names the workspace once, with two windows or when asked", () => {
    const where = { windows: 1, workspace: "scratch-tests" };
    expect(inWorkspace(TEST_TEXT.busy, where)).toBe(TEST_TEXT.busy);
    expect(inWorkspace(TEST_TEXT.busy, where, true)).toBe(`In scratch-tests: ${TEST_TEXT.busy}`);
    const two = { windows: 2, workspace: "scratch-tests" };
    expect(inWorkspace(inWorkspace("Done.", two), two)).toBe("In scratch-tests: Done.");
    expect(inWorkspace("Done.", { windows: 2, workspace: "" }, true)).toBe("Done.");
  });

  it("names the workspace when asked", () => {
    expect(resultText(PASS.rows, "cursor", PASS, { named: true })).toBe(
      "In scratch-tests: test_adds_two_numbers passed.",
    );
    expect(resultText(PASS.rows, "cursor", { ...PASS, workspace: "" }, { named: true })).toBe(
      "test_adds_two_numbers passed.",
    );
  });
});
