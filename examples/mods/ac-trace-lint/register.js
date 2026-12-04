// Checks that every acceptance criterion of an open SpecWeave increment is
// traced to a task before anyone runs closure, in three short tables:
// criteria no task covers, criteria only skipped tasks cover, and tasks whose
// citation is missing or names a criterion the spec does not define.
// SpecWeave counts a criterion as met when every task citing it is done, so
// these slip through. A toast names a gap that appears while the app is open.
export function register(on) {
  const CLOSED = new Set(["completed", "abandoned", "archived", "cancelled", "closed"]);
  const MAX_ROWS = 12;
  const COMMAND = "Show trace gaps between ACs and tasks";
  let increments = [];
  let known = null;

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };

  const lint = () => {
    const uncovered = [];
    const skippedOnly = [];
    const citations = [];
    for (const increment of increments) {
      if (!increment.readable || CLOSED.has(increment.status)) continue;
      const name = clip(increment.id, 28);
      // Increments are numbered per project, so a gap is keyed by project and id.
      const scope = `${increment.project}\u0000${increment.id}`;
      const ids = new Set(increment.criteria.map((criterion) => criterion.id));
      // A criteria list the reader cannot see would flag every citation; say so once.
      if (ids.size === 0) {
        if (increment.tasks.some((task) => task.criteria.length > 0))
          citations.push({
            key: `${scope} unreadable`,
            cells: [
              "All tasks",
              h("Badge", { tone: "warning" }, "Criteria list could not be read"),
              name,
            ],
          });
        continue;
      }
      for (const criterion of increment.criteria) {
        const covering = increment.tasks.filter((task) => task.criteria.includes(criterion.id));
        const cells = [name, `${clip(criterion.id, 16)} ${clip(criterion.text, 80)}`];
        if (covering.length === 0)
          uncovered.push({ key: `${scope} ${criterion.id} uncovered`, cells });
        else if (covering.every((task) => task.status === "skipped"))
          skippedOnly.push({ key: `${scope} ${criterion.id} skipped`, cells });
      }
      for (const task of increment.tasks) {
        const label = `${clip(task.id, 12)} ${clip(task.title, 40)}`;
        if (task.criteria.length === 0)
          citations.push({
            key: `${scope} ${task.id} none`,
            cells: [label, h("Badge", { tone: "warning" }, "Cites no criterion"), name],
          });
        const unknown = task.criteria.filter((id) => !ids.has(id));
        if (unknown.length > 0)
          citations.push({
            key: `${scope} ${task.id} ${unknown.join(",")}`,
            cells: [
              label,
              h("Badge", { tone: "danger" }, `Cites ${clip(unknown.join(", "), 40)}, not in spec`),
              name,
            ],
          });
      }
    }
    return { uncovered, skippedOnly, citations };
  };

  const refresh = ($) => {
    const found = lint();
    // Toast only for gaps that appear after the first read.
    const keys = new Set(
      [...found.uncovered, ...found.skippedOnly, ...found.citations].map((row) => row.key),
    );
    if (known !== null) {
      const fresh = [...keys].filter((key) => !known.has(key)).length;
      if (fresh > 0)
        $.ui.toast(
          `${fresh} new trace ${fresh === 1 ? "gap" : "gaps"}. Run "${COMMAND}" to see ${fresh === 1 ? "it" : "them"}.`,
        );
    }
    known = keys;
  };

  on("app.start", ($, e, next) => {
    $.command.register({
      name: "trace-gaps",
      description: COMMAND,
    });
    return next(e);
  });

  on("specweave.changed", ($, e, next) => {
    increments = Array.isArray(e.increments) ? e.increments : [];
    refresh($);
    return next(e);
  });

  on("command.run", { name: "trace-gaps" }, ($) => $.ui.open({ id: "gaps", title: "Trace gaps" }));

  const section = (title, columns, rows) =>
    rows.length === 0
      ? null
      : h(
          "Box",
          { gap: 1 },
          h("Text", { tone: "strong" }, `${title} (${rows.length})`),
          h("Table", { columns, rows: rows.slice(0, MAX_ROWS).map((row) => row.cells) }),
          rows.length > MAX_ROWS
            ? h("Text", { tone: "muted" }, `and ${rows.length - MAX_ROWS} more`)
            : null,
        );

  on("ui.render", { component: "Pane", requestId: "gaps" }, () => {
    if (increments.length === 0)
      return h("Text", { tone: "muted" }, "No SpecWeave increments found in your projects.");
    const found = lint();
    if (found.uncovered.length + found.skippedOnly.length + found.citations.length === 0)
      return h(
        "Text",
        { tone: "success" },
        "Every acceptance criterion of every open increment is traced to a task.",
      );
    return h(
      "Box",
      { gap: 3 },
      section("Criteria no task covers", ["Increment", "Criterion"], found.uncovered),
      section("Criteria only skipped tasks cover", ["Increment", "Criterion"], found.skippedOnly),
      section("Tasks with a citation problem", ["Task", "Problem", "Increment"], found.citations),
    );
  });
}
