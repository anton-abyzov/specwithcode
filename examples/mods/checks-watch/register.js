// Sends a toast when the checks of a linked pull request turn red or green,
// and lists the changes it has seen since the app started. It sees a change
// when the app itself re-reads the pull request. It opens from the palette
// and reports no sidebar count, because the sidebar does not list pull requests.
export function register(on) {
  const MAX_ROWS = 30;
  // "project #number" -> the last checks value; null until the first reading.
  let known = null;
  let watched = 0;
  // Newest first, kept in memory.
  let changes = [];

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const ago = (at) => {
    const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    return `${Math.round(minutes / 60)} h ago`;
  };

  // The first reading is the baseline; only later turns are reported.
  const compare = ($, projects) => {
    const now = new Map();
    const turned = [];
    // Two projects can share a title, and one project can link the same number
    // in two repositories. Each stays its own pull request: a repeat of a key
    // gets its place in the list added.
    const seen = new Map();
    for (const project of projects) {
      for (const pullRequest of project.pullRequests) {
        if (pullRequest.state !== "open") continue;
        const base = `${project.project}\u0000${pullRequest.number}\u0000${pullRequest.title}`;
        const nth = (seen.get(base) ?? 0) + 1;
        seen.set(base, nth);
        const key = `${base}\u0000${nth}`;
        now.set(key, pullRequest.checks);
        const before = known === null ? undefined : known.get(key);
        const settled = pullRequest.checks === "failing" || pullRequest.checks === "passing";
        if (before !== undefined && before !== pullRequest.checks && settled)
          turned.push({
            name: `#${pullRequest.number} ${clip(pullRequest.title, 50)}`,
            project: clip(project.project, 24),
            checks: pullRequest.checks,
            at: Date.now(),
          });
      }
    }
    known = now;
    watched = now.size;
    if (turned.length === 0) return;
    changes = [...turned, ...changes].slice(0, MAX_ROWS);
    // One toast per reading.
    $.ui.toast(
      turned.length === 1
        ? `Checks now ${turned[0].checks}: ${turned[0].name}`
        : `Checks changed on ${turned.length} pull requests.`,
    );
  };

  on("app.start", ($, e, next) => {
    $.command.register({ name: "checks-watch", description: "Show recent changes in checks" });
    setInterval(() => $.ui.redraw("checks"), 60_000);
    return next(e);
  });

  on("git.changed", ($, e, next) => {
    compare($, Array.isArray(e.projects) ? e.projects : []);
    return next(e);
  });

  on("command.run", { name: "checks-watch" }, ($) =>
    $.ui.open({ id: "checks", title: "Checks watch" }),
  );

  on("ui.render", { component: "Pane", requestId: "checks" }, () => {
    const watching = h(
      "Text",
      { tone: "muted" },
      watched === 0
        ? "No open pull request is linked to your sessions yet. Link one and its checks are watched."
        : `Watching ${watched} open ${watched === 1 ? "pull request" : "pull requests"}. A toast shows when checks turn red or green.`,
    );
    return h(
      "Box",
      { gap: 2 },
      watching,
      changes.length === 0
        ? h("Text", { tone: "muted" }, "No change in checks seen since the app started.")
        : h("Table", {
            columns: ["Pull request", "Project", "Checks", "Seen"],
            rows: changes.map((change) => [
              change.name,
              change.project,
              h(
                "Badge",
                { tone: change.checks === "failing" ? "danger" : "success" },
                `now ${change.checks}`,
              ),
              ago(change.at),
            ]),
          }),
      h(
        "Text",
        { tone: "muted" },
        "The list is kept in memory and starts over when the app restarts.",
      ),
    );
  });
}
