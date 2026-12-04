// Lists every blocked task of the open SpecWeave increments with the reason
// the ledger gives and how long ago it was blocked, longest first. It opens
// from the palette and reports no sidebar count, because the sidebar does not
// list tasks.
export function register(on) {
  const CLOSED = new Set(["completed", "abandoned", "archived", "cancelled", "closed"]);
  const MAX_ROWS = 25;
  let increments = [];
  let truncated = false;

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const timeOf = (iso) => {
    const at = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(at) ? at : null;
  };
  const ago = (at) => {
    if (at === null) return "-";
    const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
    if (minutes < 60) return `${minutes} min ago`;
    if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
    return `${Math.round(minutes / 1440)} d ago`;
  };
  const blocked = () =>
    increments
      .filter((increment) => increment.readable && !CLOSED.has(increment.status))
      .flatMap((increment) =>
        increment.tasks
          .filter((task) => task.status === "blocked")
          .map((task) => ({ increment, task, at: timeOf(task.changedAt) })),
      )
      .sort((a, b) => (a.at ?? Number.MAX_SAFE_INTEGER) - (b.at ?? Number.MAX_SAFE_INTEGER));

  on("app.start", ($, e, next) => {
    $.command.register({ name: "blocked-tasks", description: "Show blocked SpecWeave tasks" });
    setInterval(() => $.ui.redraw("blocked"), 60_000);
    return next(e);
  });

  on("specweave.changed", ($, e, next) => {
    increments = Array.isArray(e.increments) ? e.increments : [];
    truncated = e.truncated === true;
    return next(e);
  });

  on("command.run", { name: "blocked-tasks" }, ($) =>
    $.ui.open({ id: "blocked", title: "Blocked tasks" }),
  );

  on("ui.render", { component: "Pane", requestId: "blocked" }, () => {
    if (increments.length === 0)
      return h("Text", { tone: "muted" }, "No SpecWeave increments found in your projects.");
    const rows = blocked();
    if (rows.length === 0)
      return h("Text", { tone: "success" }, "No task in an open increment is blocked.");
    return h(
      "Box",
      { gap: 2 },
      h(
        "Text",
        { tone: "strong" },
        `${rows.length} blocked ${rows.length === 1 ? "task" : "tasks"} in open increments`,
      ),
      h("Table", {
        columns: ["Task", "Blocked", "Reason", "Increment"],
        rows: rows
          .slice(0, MAX_ROWS)
          .map(({ increment, task, at }) => [
            `${clip(task.id, 12)} ${clip(task.title, 50)}`,
            h("Badge", { tone: "danger" }, ago(at)),
            clip(task.note ?? "No reason given", 100),
            `${clip(increment.id, 30)} · ${clip(increment.project, 20)}`,
          ]),
      }),
      rows.length > MAX_ROWS
        ? h("Text", { tone: "muted" }, `${rows.length - MAX_ROWS} more blocked tasks.`)
        : null,
      truncated ? h("Text", { tone: "muted" }, "More increments exist than were read.") : null,
    );
  });
}
