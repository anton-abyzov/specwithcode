// Cases for verify-examples.mjs that the browser pass cannot reach: readings
// the host can send in a combination the fixtures do not hold, and behaviour
// over hours. Each case runs a mod's real worker script (the app's own
// `buildModScript`) with a stand-in worker scope and a clock the case moves,
// and reads what the mod sent through the host's own checks.
import * as NodeVM from "node:vm";

const START = Date.parse("2026-12-04T09:00:00.000Z");
const MINUTE = 60_000;

/** Every word a drawn tree shows, in order. */
const wordsOf = (node) => {
  if (node === null || node === undefined) return [];
  if (typeof node === "string") return [node];
  switch (node.type) {
    case "Badge":
      return [node.text];
    case "Progress":
    case "Sparkline":
      return node.label === null ? [] : [node.label];
    case "Table":
      return [
        ...node.columns,
        ...node.rows.flatMap((row) =>
          row.cells.map((cell) => (typeof cell === "string" ? cell : cell.text)),
        ),
      ];
    default:
      return node.children.flatMap(wordsOf);
  }
};
const nodesOf = (node) =>
  node === null || typeof node !== "object"
    ? [node]
    : [node, ...("children" in node ? node.children.flatMap(nodesOf) : [])];

/** Starts one example in a worker-like scope whose clock the caller moves. */
function startMod({ buildModScript, protocol }, source, name, permissions) {
  const sent = [];
  const listeners = [];
  const clock = { now: START };
  const scope = {
    postMessage: (message) => sent.push(structuredClone(message)),
    setInterval: () => 0,
    clearInterval: () => {},
    addEventListener: (type, listener) => {
      if (type === "message") listeners.push(listener);
    },
    Date: { now: () => clock.now, parse: Date.parse },
  };
  scope.self = scope;
  NodeVM.runInNewContext(buildModScript(source), scope);
  const deliver = async (data) => {
    for (const listener of listeners) listener({ data });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
  };
  const parsed = () => sent.map(protocol.parseFrameMessage);
  return {
    clock,
    init: () => deliver({ type: "init", name, surface: "web", permissions }),
    run: (command) => deliver({ type: "event", event: "command.run", e: { name: command } }),
    event: (event, e) => deliver({ type: "event", event, e }),
    errors: () => parsed().filter((message) => message?.type === "error"),
    toasts: () =>
      parsed()
        .filter((message) => message?.type === "ui.toast")
        .map((message) => message.text),
    status: () => parsed().findLast((message) => message?.type === "ui.status")?.text ?? null,
    tree: () => parsed().findLast((message) => message?.type === "ui.tree")?.tree ?? null,
    words() {
      return wordsOf(this.tree()).join(" | ");
    },
  };
}

const at = (clock, minutes) => new Date(clock.now + minutes * MINUTE).toISOString();
const provider = (name, signedIn, usedPercent, resetsAt = null, label = "Weekly") => ({
  name,
  signedIn,
  usedPercent,
  resetsAt,
  windows: usedPercent === null ? [] : [{ kind: "weekly", label, usedPercent, resetsAt: resetsAt }],
});
const usageOf = (...providers) => ({ providers, truncated: false });
const increment = (project, id, overrides = {}) => ({
  project,
  id,
  title: null,
  status: "active",
  updatedAt: null,
  readable: true,
  criteria: [{ id: "AC-01", text: "It works." }],
  tasks: [
    {
      id: "T-01",
      title: "Do it",
      status: "done",
      criteria: ["AC-01"],
      changedAt: new Date(START - 60 * MINUTE).toISOString(),
      note: null,
    },
  ],
  malformedLedgerLines: 0,
  verify: { ok: true, ranAt: new Date(START - MINUTE).toISOString() },
  ...overrides,
});
const specweaveOf = (...increments) => ({ increments, truncated: false });

const COMMANDS = {
  "quota-gauge": ["quota-gauge", ["usage:read"]],
  headroom: ["headroom", ["usage:read"]],
  "quota-trend": ["quota-trend", ["usage:read"]],
  "reset-countdown": ["reset-countdown", ["usage:read"]],
  "morning-brief": [
    "morning-brief",
    ["threads:read", "threads:open", "git:read", "usage:read", "specweave:read"],
  ],
  "ready-to-close": ["close-queue", ["specweave:read"]],
  "ac-trace-lint": ["trace-gaps", ["specweave:read"]],
  "checks-watch": ["checks-watch", ["git:read"]],
  "project-pulse": ["project-pulse", ["threads:read", "git:read", "specweave:read"]],
};

/** `{ mod, title, run(mod) }`: `run` returns a problem, or null when the case holds. */
const CASES = [
  // A provider that is signed out can still carry the readings the host last
  // read for it. It is never a live reading.
  ...["quota-gauge", "headroom", "quota-trend", "reset-countdown", "morning-brief"].map((mod) => ({
    mod,
    title: "a signed-out provider's cached reading is never shown as live",
    run: async (m) => {
      await m.event(
        "usage.changed",
        usageOf(
          provider("Claude", true, 25, at(m.clock, 300)),
          provider("Codex", false, 98, at(m.clock, 120), "Cached"),
        ),
      );
      const words = m.words();
      if (words.includes("98%") || words.includes("Cached") || words.includes("2% free"))
        return `the pane shows the cached reading: ${words.slice(0, 200)}`;
      if ((m.status() ?? "").includes("Codex")) return `the sidebar says "${m.status()}"`;
      return null;
    },
  })),
  {
    mod: "reset-countdown",
    title: "no toast for a signed-out provider's cached reading passing 90%",
    run: async (m) => {
      const reading = (percent) =>
        usageOf(
          provider("Claude", true, 25, at(m.clock, 300)),
          provider("Codex", false, percent, at(m.clock, 120)),
        );
      await m.event("usage.changed", reading(85));
      await m.event("usage.changed", reading(98));
      return m.toasts().length === 0 ? null : `toast: ${m.toasts().join(" / ")}`;
    },
  },
  {
    mod: "reset-countdown",
    title: "two limits with one label are two limits",
    run: async (m) => {
      const reading = (first) =>
        usageOf({
          name: "Claude",
          signedIn: true,
          usedPercent: first,
          resetsAt: null,
          windows: [
            { kind: "other", label: "other", usedPercent: first, resetsAt: null },
            { kind: "other", label: "other", usedPercent: 10, resetsAt: null },
          ],
        });
      await m.event("usage.changed", reading(85));
      await m.event("usage.changed", reading(95));
      return m.toasts().length === 1 ? null : `toasts: ${JSON.stringify(m.toasts())}`;
    },
  },
  {
    mod: "quota-trend",
    title: "a full line still starts at the first reading",
    run: async (m) => {
      for (let minute = 0; minute < 200; minute++) {
        await m.event("usage.changed", usageOf(provider("Claude", true, 10 + minute / 10)));
        m.clock.now += MINUTE;
      }
      m.clock.now -= MINUTE;
      await m.run("quota-trend");
      const words = m.words();
      return words.includes("Tracked for 3 h 19 min") ? null : words.slice(0, 200);
    },
  },
  {
    mod: "quota-trend",
    title: "pace is measured from the last reset",
    run: async (m) => {
      const readings = [
        [0, 85],
        [5, 5],
        [10, 35],
        [15, 65],
      ];
      for (const [minute, percent] of readings) {
        m.clock.now = START + minute * MINUTE;
        await m.event("usage.changed", usageOf(provider("Claude", true, percent)));
      }
      const words = m.words();
      // 60 points in 10 minutes since the reset, 35 to go.
      return words.includes("fills in about 6 min") ? null : words.slice(0, 200);
    },
  },
  {
    mod: "quota-trend",
    title: "a reset time already in the past is not a coming reset",
    run: async (m) => {
      const past = at(m.clock, -60);
      await m.event("usage.changed", usageOf(provider("Claude", true, 10, past)));
      m.clock.now += 10 * MINUTE;
      await m.event("usage.changed", usageOf(provider("Claude", true, 20, past)));
      const words = m.words();
      return words.includes("fills in about") && !words.includes("resets before")
        ? null
        : words.slice(0, 200);
    },
  },
  {
    mod: "morning-brief",
    title: "the usage count is the number of limits the section lists",
    run: async (m) => {
      await m.event(
        "usage.changed",
        usageOf(
          provider("Claude", true, 10),
          provider("Codex", true, 20),
          provider("Copilot", true, 30),
          provider("Claude 2", true, 40),
        ),
      );
      const section = nodesOf(m.tree()).find(
        (node) =>
          typeof node === "object" &&
          node.type === "Box" &&
          node.direction === "column" &&
          wordsOf(node.children[0])[0] === "Usage limits",
      );
      if (section === undefined) return "no Usage limits section";
      const words = wordsOf(section);
      const bars = nodesOf(section).filter((node) => node?.type === "Progress").length;
      const more = Number(/and (\d+) more/u.exec(words.join(" "))?.[1] ?? 0);
      return Number(words[1]) === bars + more
        ? null
        : `the count says ${words[1]}, the section lists ${bars + more}`;
    },
  },
  {
    mod: "ready-to-close",
    title: "the same increment id in a second project is another increment",
    run: async (m) => {
      await m.event("specweave.changed", specweaveOf(increment("Payments", "0001-setup")));
      await m.event(
        "specweave.changed",
        specweaveOf(increment("Payments", "0001-setup"), increment("Storefront", "0001-setup")),
      );
      const toasts = m.toasts();
      return toasts.length === 1 && toasts[0].includes("Storefront")
        ? null
        : `toasts: ${JSON.stringify(toasts)}`;
    },
  },
  {
    mod: "ready-to-close",
    title: "a verify time that cannot be read is not a green verify",
    run: async (m) => {
      await m.event(
        "specweave.changed",
        specweaveOf(
          increment("Payments", "0001-setup", { verify: { ok: true, ranAt: "not a time" } }),
        ),
      );
      const words = m.words();
      return words.includes("0 ready to close") ? null : words.slice(0, 200);
    },
  },
  {
    mod: "ac-trace-lint",
    title: "the same gap in a second project's increment of the same id is a new gap",
    run: async (m) => {
      const gap = (project) =>
        increment(project, "0001-setup", {
          criteria: [
            { id: "AC-01", text: "It works." },
            { id: "AC-02", text: "Nobody covers this." },
          ],
        });
      await m.event("specweave.changed", specweaveOf(gap("Payments")));
      await m.event("specweave.changed", specweaveOf(gap("Payments"), gap("Storefront")));
      const toasts = m.toasts();
      return toasts.length === 1 && toasts[0].startsWith("1 new trace gap")
        ? null
        : `toasts: ${JSON.stringify(toasts)}`;
    },
  },
  {
    mod: "checks-watch",
    title: "one number in two repositories of a project is two pull requests",
    run: async (m) => {
      const pullRequest = (title, checks) => ({
        number: 7,
        title,
        state: "open",
        draft: false,
        checks,
      });
      const reading = {
        projects: [
          {
            project: "Payments",
            branch: "main",
            ahead: 0,
            behind: 0,
            changedFiles: 0,
            pullRequests: [
              pullRequest("In the app", "passing"),
              pullRequest("In the docs", "pending"),
            ],
            unreadPullRequests: 0,
          },
        ],
        truncated: false,
      };
      await m.event("git.changed", reading);
      await m.event("git.changed", reading);
      return m.toasts().length === 0
        ? null
        : `toast with nothing changed: ${m.toasts().join(" / ")}`;
    },
  },
  {
    mod: "project-pulse",
    title: "two projects with one title are one row that counts both",
    run: async (m) => {
      const folder = (branch, changedFiles) => ({
        project: "Shop",
        branch,
        ahead: 0,
        behind: 0,
        changedFiles,
        pullRequests: [],
        unreadPullRequests: 0,
      });
      await m.event("git.changed", {
        projects: [folder("main", 2), folder("next", 3)],
        truncated: false,
      });
      const words = m.words();
      return words.includes("Shop | 2 projects | 5") ? null : words.slice(0, 200);
    },
  },
];

/**
 * Runs every case against the examples in `sources` (`name -> module text`).
 * Returns `[{ mod, title, problem }]`, `problem` null when the case holds.
 */
export async function runExampleCases({ buildModScript, protocol, sources }) {
  const outcomes = [];
  for (const { mod, title, run } of CASES) {
    const source = sources.get(mod);
    if (source === undefined) continue;
    const [command, permissions] = COMMANDS[mod];
    let problem;
    try {
      const started = startMod({ buildModScript, protocol }, source, mod, permissions);
      await started.init();
      await started.run(command);
      problem = await run(started);
      if (problem === null && started.errors().length > 0) problem = started.errors()[0].message;
      if (problem === null && started.tree() === null) problem = "the pane was dropped";
    } catch (error) {
      problem = String(error?.message ?? error);
    }
    outcomes.push({ mod, title, problem });
  }
  return outcomes;
}
