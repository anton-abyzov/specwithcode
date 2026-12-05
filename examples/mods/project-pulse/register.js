// One row per project on this machine: its branch, how many files changed,
// its open pull requests, its live sessions and how far its open SpecWeave
// increments are. A bar on top sums the tasks done across all of them.
export function register(on) {
  const CLOSED = new Set(["completed", "abandoned", "archived", "cancelled", "closed"]);
  const FINISHED = new Set(["done", "skipped"]);
  const MAX_ROWS = 20;
  let threads = [];
  let git = [];
  let increments = [];

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };

  // Projects come from all three sources; the title is what joins them.
  const pulse = () => {
    const rows = new Map();
    const row = (name) => {
      if (!rows.has(name))
        rows.set(name, {
          name,
          folders: 0,
          branch: null,
          changed: null,
          open: 0,
          failing: 0,
          live: 0,
          tasks: 0,
          done: 0,
        });
      return rows.get(name);
    };
    for (const project of git) {
      const entry = row(project.project);
      // Two projects can share a title; their rows cannot be told apart, so
      // they are one row that says so and sums both.
      entry.folders += 1;
      entry.branch =
        entry.folders > 1 ? `${entry.folders} projects` : (project.branch ?? "detached head");
      entry.changed = (entry.changed ?? 0) + project.changedFiles;
      for (const pullRequest of project.pullRequests) {
        if (pullRequest.state !== "open") continue;
        entry.open += 1;
        if (pullRequest.checks === "failing") entry.failing += 1;
      }
    }
    for (const thread of threads) {
      if (thread.project === null) continue;
      const entry = row(thread.project);
      if (thread.working) entry.live += 1;
    }
    for (const increment of increments) {
      if (!increment.readable || CLOSED.has(increment.status)) continue;
      const entry = row(increment.project);
      entry.tasks += increment.tasks.length;
      entry.done += increment.tasks.filter((task) => FINISHED.has(task.status)).length;
    }
    // The busiest project first.
    return [...rows.values()].sort((a, b) => b.live - a.live || b.open - a.open);
  };

  on("app.start", ($, e, next) => {
    $.command.register({ name: "project-pulse", description: "Show one row per project" });
    return next(e);
  });
  on("threads.changed", ($, e, next) => {
    threads = Array.isArray(e.threads) ? e.threads : [];
    return next(e);
  });
  on("git.changed", ($, e, next) => {
    git = Array.isArray(e.projects) ? e.projects : [];
    return next(e);
  });
  on("specweave.changed", ($, e, next) => {
    increments = Array.isArray(e.increments) ? e.increments : [];
    return next(e);
  });

  on("command.run", { name: "project-pulse" }, ($) =>
    $.ui.open({ id: "pulse", title: "Project pulse" }),
  );

  on("ui.render", { component: "Pane", requestId: "pulse" }, () => {
    const rows = pulse();
    if (rows.length === 0)
      return h(
        "Text",
        { tone: "muted" },
        "No project on this machine has a Git repository, a session or an increment yet.",
      );
    const tasks = rows.reduce((sum, row) => sum + row.tasks, 0);
    const done = rows.reduce((sum, row) => sum + row.done, 0);
    return h(
      "Box",
      { gap: 3 },
      tasks === 0
        ? null
        : h("Progress", {
            value: done / tasks,
            label: `${done} of ${tasks} tasks done across open increments`,
            tone: done === tasks ? "success" : "default",
          }),
      h("Table", {
        columns: ["Project", "Branch", "Files", "Open PRs", "Live", "Tasks"],
        rows: rows
          .slice(0, MAX_ROWS)
          .map((row) => [
            clip(row.name, 20),
            row.branch === null ? "-" : clip(row.branch, 22),
            row.changed === null
              ? "-"
              : row.changed > 0
                ? h("Badge", { tone: "warning" }, String(row.changed))
                : "0",
            row.failing > 0
              ? h("Badge", { tone: "danger" }, `${row.failing} of ${row.open} failing`)
              : String(row.open),
            String(row.live),
            row.tasks === 0 ? "-" : `${row.done}/${row.tasks}`,
          ]),
      }),
      h(
        "Text",
        { tone: "muted" },
        "Files are changed files. Live is sessions working now. Tasks are done out of all, in open increments.",
      ),
      rows.length > MAX_ROWS
        ? h("Text", { tone: "muted" }, `${rows.length - MAX_ROWS} more projects.`)
        : null,
    );
  });
}
