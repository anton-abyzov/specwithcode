// Fixture data for verify-examples.mjs: what a mod receives for each
// permission, in the shapes of packages/contracts/src/mods.ts and
// docs/studio/mods.md. Each event comes as a short series of readings, because
// some mods report a change between one reading and the next, and one draws
// a line through them.
//
// `small` is a believable day, used for the screenshots. `max` is every list
// at the size the host caps it and every text at its longest, to prove a mod
// stays inside the limits of a pane.

const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
const hoursAhead = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString();

const thread = (id, title, project, state, attention, working, updatedHoursAgo) => ({
  id: `fixture-${id}`,
  title,
  project,
  state,
  attention,
  working,
  updatedAt: hoursAgo(updatedHoursAgo),
});

const smallThreads = () => ({
  threads: [
    thread(1, "Retry failed charges", "Payments", "Approval requested", "approval", false, 0.2),
    thread(2, "Pick a rate limit for sign-in", "Storefront", "Answer needed", "input", false, 1),
    thread(3, "Plan the invoice export", "Payments", "Plan ready to review", "plan", false, 3),
    thread(4, "Migrate the cart to the new API", "Storefront", "Working", null, true, 0.1),
    thread(5, "Write the release notes", "Docs", "Working", null, true, 0.3),
    thread(6, "Tidy the checkout tests", "Storefront", "Ready", null, false, 30),
    thread(7, "Spike: search by postcode", "Storefront", "Ready", null, false, 4 * 24),
    thread(8, "Old onboarding copy", "Docs", "Ready", null, false, 9 * 24),
    thread(9, "Try the tablet layout", "Mobile app", "Ready", null, false, 20 * 24),
  ],
});

// Twelve readings: Claude's session climbs and Codex's weekly limit passes 90%.
const USAGE_SERIES = [
  [79, 12],
  [80, 14],
  [80, 19],
  [82, 21],
  [83, 22],
  [85, 27],
  [86, 30],
  [88, 31],
  [89, 35],
  [91, 38],
  [92, 40],
  [93, 41],
];

/** The signed-out provider of the small set; no other reading is at its percent. */
export const SIGNED_OUT_WITH_READINGS = { name: "Gemini", percent: 97 };

const usage = (codexWeekly, claudeSession) => ({
  providers: [
    {
      name: "Claude",
      signedIn: true,
      usedPercent: Math.max(72, claudeSession),
      resetsAt: hoursAhead(52),
      windows: [
        {
          kind: "session",
          label: "Session",
          usedPercent: claudeSession,
          resetsAt: hoursAhead(3.2),
        },
        { kind: "weekly", label: "Weekly", usedPercent: 72, resetsAt: hoursAhead(52) },
      ],
    },
    {
      name: "Codex",
      signedIn: true,
      usedPercent: codexWeekly,
      resetsAt: hoursAhead(19),
      windows: [
        { kind: "session", label: "Session", usedPercent: 30, resetsAt: hoursAhead(1.5) },
        { kind: "weekly", label: "Weekly", usedPercent: codexWeekly, resetsAt: hoursAhead(19) },
      ],
    },
    {
      name: "Copilot",
      signedIn: true,
      usedPercent: 22,
      resetsAt: hoursAhead(11 * 24),
      windows: [
        { kind: "monthly", label: "Monthly", usedPercent: 22, resetsAt: hoursAhead(11 * 24) },
      ],
    },
    { name: "Claude 2", signedIn: false, usedPercent: null, resetsAt: null, windows: [] },
    // Signed out, with the readings the host last had for it: the host sends
    // both. It is the fullest of all, and no mod may show it as a live reading.
    {
      name: SIGNED_OUT_WITH_READINGS.name,
      signedIn: false,
      usedPercent: SIGNED_OUT_WITH_READINGS.percent,
      resetsAt: hoursAhead(2),
      windows: [
        {
          kind: "weekly",
          label: "Weekly",
          usedPercent: SIGNED_OUT_WITH_READINGS.percent,
          resetsAt: hoursAhead(2),
        },
        // Passes 90% between the readings, which must raise no toast.
        { kind: "session", label: "Session", usedPercent: codexWeekly, resetsAt: hoursAhead(2) },
      ],
    },
  ],
  truncated: false,
});

const pullRequest = (number, title, state, checks, draft = false) => ({
  number,
  title,
  state,
  draft,
  checks,
});

const git = (exportChecks) => ({
  projects: [
    {
      project: "Payments",
      branch: "retry-failed-charges",
      ahead: 2,
      behind: 0,
      changedFiles: 3,
      pullRequests: [
        pullRequest(412, "Retry failed charges", "open", "failing"),
        pullRequest(415, "Export invoices as CSV", "open", exportChecks),
        pullRequest(398, "Round totals once", "merged", "passing"),
      ],
      unreadPullRequests: 1,
    },
    {
      project: "Storefront",
      branch: "main",
      ahead: 0,
      behind: 4,
      changedFiles: 0,
      pullRequests: [
        pullRequest(77, "Move the cart to the new API", "open", "passing"),
        pullRequest(79, "Rate limit sign-in", "open", null, true),
      ],
      unreadPullRequests: 0,
    },
    {
      project: "Docs",
      branch: "main",
      ahead: 0,
      behind: 0,
      changedFiles: 0,
      pullRequests: [],
      unreadPullRequests: 0,
    },
    {
      project: "Mobile app",
      branch: null,
      ahead: 0,
      behind: 0,
      changedFiles: 12,
      pullRequests: [pullRequest(31, "Tablet layout", "closed", null)],
      unreadPullRequests: 0,
    },
  ],
  truncated: false,
});

const task = (id, title, status, criteria, changedHoursAgo, note = null) => ({
  id,
  title,
  status,
  criteria,
  changedAt: changedHoursAgo === null ? null : hoursAgo(changedHoursAgo),
  note,
});

const specweave = (exportDone) => ({
  increments: [
    {
      project: "Payments",
      id: "0412-retry-failed-charges",
      title: "Retry failed charges",
      status: "active",
      updatedAt: hoursAgo(1),
      readable: true,
      criteria: [
        { id: "AC-01", text: "A failed charge is retried three times." },
        { id: "AC-02", text: "The customer gets one email, not three." },
        { id: "AC-03", text: "Support can see each attempt." },
      ],
      tasks: [
        task("T-01", "Retry worker", "done", ["AC-01"], 20),
        task("T-02", "One email per charge", "claimed", ["AC-02"], 0.5),
        task("T-03", "Attempt log for support", "blocked", [], 6, "Waiting for the audit schema"),
      ],
      malformedLedgerLines: 0,
      verify: { ok: false, ranAt: hoursAgo(5) },
    },
    {
      project: "Payments",
      id: "0415-export-invoices",
      title: "Export invoices as CSV",
      status: "active",
      updatedAt: hoursAgo(2),
      readable: true,
      criteria: [{ id: "AC-01", text: "An export holds every invoice of the month." }],
      tasks: [
        task("T-01", "CSV writer", "done", ["AC-01"], 26),
        task("T-02", "Download button", exportDone ? "done" : "claimed", ["AC-01"], 3),
      ],
      malformedLedgerLines: 0,
      verify: { ok: true, ranAt: hoursAgo(1) },
    },
    {
      project: "Storefront",
      id: "0077-cart-on-the-new-api",
      title: "Move the cart to the new API",
      status: "active",
      updatedAt: hoursAgo(8),
      readable: true,
      criteria: [
        { id: "AC-01", text: "The cart loads from the new API." },
        { id: "AC-02", text: "Old carts are migrated." },
      ],
      tasks: [
        task("T-01", "Cart client", "done", ["AC-01"], 30),
        task("T-02", "Migration script", "done", ["AC-02"], 9),
      ],
      malformedLedgerLines: 0,
      verify: null,
    },
    {
      project: "Storefront",
      id: "0079-rate-limit-sign-in",
      title: "Rate limit sign-in",
      status: "planned",
      updatedAt: hoursAgo(50),
      readable: true,
      criteria: [
        { id: "AC-01", text: "Ten wrong passwords lock sign-in for a minute." },
        { id: "AC-02", text: "The lock is per account, not per address." },
      ],
      tasks: [
        task("T-01", "Counter per account", "planned", ["AC-01"], null),
        task("T-02", "Lock message", "blocked", ["AC-01"], 49, "Copy not agreed"),
        task("T-03", "Admin override", "skipped", ["AC-09"], 40, "Out of scope"),
      ],
      malformedLedgerLines: 0,
      verify: null,
    },
  ],
  truncated: false,
});

const smallArtifacts = () => ({
  threads: [
    {
      thread: "Retry failed charges",
      artifacts: [
        { title: "retry-flow.png", kind: "image" },
        { title: "Retry plan", kind: "markdown" },
        { title: "attempts.csv", kind: "sheet" },
        { title: "Charge retry dashboard", kind: "html" },
        { title: "retry-worker.ts", kind: "code" },
        { title: "retry-worker.test.ts", kind: "code" },
        { title: "Provider retry rules", kind: "link" },
        { title: "walkthrough.mp4", kind: "video" },
      ],
    },
  ],
  truncated: false,
});

// The longest text a field may hold, made of words so it wraps like prose.
const text = (length, seed) =>
  `${seed} ${"long words that keep going ".repeat(Math.ceil(length / 27))}`.slice(0, length);

const ATTENTION = ["approval", "input", "plan", "failed"];
const maxThreads = () => ({
  // 200 sessions: half need you, a quarter work, a quarter were left for weeks.
  threads: Array.from({ length: 200 }, (_, index) => ({
    id: `fixture-max-${index}`,
    title: text(300, `Session ${index}`),
    project: index % 7 === 0 ? null : text(80, `Project ${index % 25}`),
    state: text(120, "No activity for"),
    attention: index % 2 === 0 ? ATTENTION[index % ATTENTION.length] : null,
    working: index % 4 === 1,
    updatedAt: index % 4 === 3 ? hoursAgo(24 * (3 + (index % 40))) : hoursAgo(index / 10),
  })),
});

const WINDOW_KINDS = ["session", "weekly", "monthly", "other"];
const maxUsage = (percent) => ({
  providers: Array.from({ length: 24 }, (_, index) => ({
    name: text(60, `Provider ${index}`),
    signedIn: index % 5 === 0 ? false : index % 7 === 0 ? null : true,
    usedPercent: index % 6 === 0 ? null : Math.min(100, percent + index),
    resetsAt: hoursAhead(1 + index),
    windows:
      index % 6 === 0
        ? []
        : Array.from({ length: 8 }, (_unused, slot) => ({
            kind: WINDOW_KINDS[slot % WINDOW_KINDS.length],
            label: text(60, `Window ${slot}`),
            usedPercent: Math.min(100, percent + index + slot),
            resetsAt: slot % 3 === 0 ? null : hoursAhead(1 + index + slot),
          })),
  })),
  truncated: true,
});

const CHECKS = ["failing", "pending", "passing", null];
const STATES = ["open", "open", "merged", "closed"];
const maxGit = (shift) => ({
  projects: Array.from({ length: 20 }, (_, index) => ({
    project: text(80, `Project ${index}`),
    branch: index % 9 === 0 ? null : text(120, `branch-${index}`).replaceAll(" ", "-"),
    ahead: index % 3 === 0 ? 0 : 99_999,
    behind: index % 4 === 0 ? 0 : 99_999,
    changedFiles: index % 5 === 0 ? 0 : 99_999,
    pullRequests: Array.from({ length: 12 }, (_unused, slot) => ({
      number: 99_999_000 + index * 12 + slot,
      title: text(160, `Pull request ${slot}`),
      state: STATES[slot % STATES.length],
      draft: slot % 5 === 0,
      checks: CHECKS[(slot + shift) % CHECKS.length],
    })),
    unreadPullRequests: 99_999,
  })),
  truncated: true,
});

const TASK_STATES = ["planned", "claimed", "stale", "done", "released", "skipped", "blocked"];
const maxSpecweave = (shift) => ({
  // 60 increments of 200 tasks and 64 criteria. Every tenth has all its tasks
  // done, a sixth are closed, and tasks cite criteria the spec does not define.
  increments: Array.from({ length: 60 }, (_, index) => ({
    project: text(80, `Project ${index % 25}`),
    id: text(160, `${String(index).padStart(4, "0")}-increment`).replaceAll(" ", "-"),
    title: index % 8 === 0 ? null : text(120, `Increment ${index}`),
    status: index % 6 === 5 ? "completed" : "active",
    updatedAt: hoursAgo(index),
    readable: index % 11 !== 10,
    criteria: Array.from({ length: 64 }, (_unused, slot) => ({
      id: `AC-${String(slot).padStart(2, "0")}`,
      text: text(300, `Criterion ${slot}`),
    })),
    tasks: Array.from({ length: 200 }, (_unused, slot) => ({
      id: text(40, `T-${slot}`).replaceAll(" ", "-"),
      title: text(200, `Task ${slot}`),
      status: index % 10 === 0 ? "done" : TASK_STATES[(slot + shift) % TASK_STATES.length],
      criteria:
        slot % 5 === 0
          ? []
          : Array.from(
              { length: slot % 9 === 0 ? 16 : 1 },
              (_inner, cited) => `AC-${String((slot + cited) % 70).padStart(2, "0")}`,
            ),
      changedAt: slot % 13 === 0 ? null : hoursAgo(slot / 4),
      note: slot % 2 === 0 ? text(200, "Reason") : null,
    })),
    malformedLedgerLines: index,
    verify:
      index % 3 === 0
        ? null
        : { ok: (index + shift) % 2 === 0, ranAt: index % 4 === 0 ? hoursAgo(-1) : hoursAgo(400) },
  })),
  truncated: true,
});

const ARTIFACT_KINDS = [
  "image",
  "video",
  "audio",
  "html",
  "markdown",
  "pdf",
  "sheet",
  "whiteboard",
  "form",
  "code",
  "file",
  "link",
  "native",
];
const maxArtifacts = () => ({
  threads: Array.from({ length: 20 }, (_, index) => ({
    thread: text(120, `Session ${index}`),
    artifacts: Array.from({ length: 40 }, (_unused, slot) => ({
      title: text(120, `Artifact ${slot}`),
      kind: ARTIFACT_KINDS[slot % ARTIFACT_KINDS.length],
    })),
  })),
  truncated: true,
});

/** The event each data permission delivers. `threads:open` grants an action and carries no data. */
export const PERMISSION_EVENTS = {
  "threads:read": "threads.changed",
  "specweave:read": "specweave.changed",
  "usage:read": "usage.changed",
  "git:read": "git.changed",
  "artifacts:read": "artifacts.changed",
};

/** `{ permission: [reading, ...] }` for one fixture set; a short series repeats its last reading. */
export const buildFixtures = (set) =>
  set === "small"
    ? {
        "threads:read": [smallThreads(), smallThreads()],
        "usage:read": USAGE_SERIES.map(([codexWeekly, claudeSession]) =>
          usage(codexWeekly, claudeSession),
        ),
        // One pull request's checks turn from pending to failing.
        "git:read": [git("pending"), git("failing")],
        // One increment's last task finishes, which makes it ready to close.
        "specweave:read": [specweave(false), specweave(true)],
        "artifacts:read": [smallArtifacts(), smallArtifacts()],
      }
    : {
        "threads:read": [maxThreads(), maxThreads()],
        "usage:read": [maxUsage(70), maxUsage(85)],
        "git:read": [maxGit(0), maxGit(1)],
        "specweave:read": [maxSpecweave(0), maxSpecweave(1)],
        "artifacts:read": [maxArtifacts(), maxArtifacts()],
      };
