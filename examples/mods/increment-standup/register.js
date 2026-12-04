// A standup written from the SpecWeave ledger instead of chat history: the
// tasks done in the window you pick, the tasks claimed now and the blocked
// ones with their reason, one table row each. An expired claim is not listed:
// nobody is working that task and the next agent can take it, so there is
// nothing to act on. It reports no sidebar count: a count of ledger tasks
// matches nothing the sidebar lists, so the standup opens from the palette.
export function register(on) {
  const CLOSED = new Set(["completed", "abandoned", "archived", "cancelled", "closed"]);
  const FINISHED = new Set(["done", "skipped"]);
  const MAX_ROWS = 36;
  let increments = [];
  let windowHours = 24;

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const since = (iso, from) => {
    const at = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(at) && at >= from;
  };

  const report = () => {
    const from = Date.now() - windowHours * 3_600_000;
    return increments
      .map((increment) => {
        // A closed increment has no work left to do; leftover claims are noise.
        const open = !CLOSED.has(increment.status);
        const live = (status) =>
          open ? increment.tasks.filter((task) => task.status === status) : [];
        return {
          increment,
          closed: !open && since(increment.updatedAt, from),
          done: increment.tasks.filter(
            (task) => FINISHED.has(task.status) && since(task.changedAt, from),
          ),
          doing: live("claimed"),
          blocked: live("blocked"),
        };
      })
      .filter((row) => row.closed || row.done.length + row.doing.length + row.blocked.length > 0);
  };

  on("app.start", ($, e, next) => {
    $.command.register({
      name: "standup",
      description: "Show the standup from SpecWeave increments",
    });
    // The window slides with the clock, so an open pane redraws every minute.
    setInterval(() => $.ui.redraw("standup"), 60_000);
    return next(e);
  });

  on("specweave.changed", ($, e, next) => {
    increments = Array.isArray(e.increments) ? e.increments : [];
    return next(e);
  });

  on("command.run", { name: "standup" }, ($) => $.ui.open({ id: "standup", title: "Standup" }));

  on("ui.render", { component: "Pane", requestId: "standup" }, () => {
    const rows = report();
    const pick = (hours, label) =>
      h(
        "Button",
        {
          variant: windowHours === hours ? "default" : "ghost",
          onPress: () => {
            windowHours = hours;
          },
        },
        label,
      );
    const total = (key) => rows.reduce((sum, row) => sum + row[key].length, 0);
    const doneCount = total("done");
    // Blocked first: it is what a standup is for.
    const lines = [];
    for (const row of rows) {
      const name = clip(row.increment.id, 28);
      const task = (entry) => `${clip(entry.id, 12)} ${clip(entry.title, 60)}`;
      for (const entry of row.blocked)
        lines.push({
          rank: 0,
          cells: [
            h("Badge", { tone: "danger" }, "Blocked"),
            name,
            `${task(entry)}${entry.note ? ` (${clip(entry.note, 60)})` : ""}`,
          ],
        });
      for (const entry of row.doing)
        lines.push({ rank: 1, cells: [h("Badge", {}, "Doing"), name, task(entry)] });
      for (const entry of row.done)
        lines.push({
          rank: 2,
          cells: [h("Badge", { tone: "success" }, "Done"), name, task(entry)],
        });
      if (row.closed)
        lines.push({
          rank: 3,
          cells: [h("Badge", { tone: "muted" }, "Closed"), name, "The increment was closed"],
        });
    }
    lines.sort((a, b) => a.rank - b.rank);

    return h(
      "Box",
      { gap: 3 },
      h(
        "Box",
        { direction: "row", gap: 1 },
        pick(24, "Since yesterday"),
        pick(72, "Last 3 days"),
        pick(168, "Last week"),
      ),
      h(
        "Text",
        { tone: "strong" },
        `${doneCount} ${doneCount === 1 ? "task" : "tasks"} done · ${total("doing")} in progress · ${total("blocked")} blocked`,
      ),
      lines.length === 0
        ? h("Text", { tone: "muted" }, "Nothing moved in the ledger in this window.")
        : h("Table", {
            columns: ["State", "Increment", "Task"],
            rows: lines.slice(0, MAX_ROWS).map((line) => line.cells),
          }),
      lines.length > MAX_ROWS
        ? h("Text", { tone: "muted" }, `${lines.length - MAX_ROWS} more rows not shown.`)
        : null,
    );
  });
}
