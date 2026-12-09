// The closure queue: open increments whose tasks are all done or skipped,
// with what stands between each and `specweave complete`. A ledger "done" is
// an agent's claim; a green `specweave verify` that ran after the last task
// finished is what makes an increment closable. A toast names an increment
// when it becomes ready. It reports no sidebar count: increments match
// nothing the sidebar lists, so it opens from the palette.
export function register(on) {
  const OPEN_ENDED = new Set(["completed", "abandoned", "archived", "cancelled", "closed"]);
  const FINISHED = new Set(["done", "skipped"]);
  const MAX_ROWS = 20;
  let increments = [];
  let ready = null;

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const lastTaskAt = (increment) =>
    Math.max(
      0,
      ...increment.tasks.map((task) => (task.changedAt ? Date.parse(task.changedAt) || 0 : 0)),
    );

  const queue = () =>
    increments
      .filter(
        (increment) =>
          increment.readable &&
          !OPEN_ENDED.has(increment.status) &&
          increment.tasks.length > 0 &&
          increment.tasks.every((task) => FINISHED.has(task.status)),
      )
      .map((increment) => {
        const verify = increment.verify;
        if (verify === null)
          return { increment, tone: "warning", state: "Never verified", next: "specweave verify" };
        if (!verify.ok)
          return { increment, tone: "danger", state: "Verify failed", next: "specweave verify" };
        // A verify time that cannot be read proves nothing about the last task.
        const ranAt = Date.parse(verify.ranAt);
        if (!Number.isFinite(ranAt) || ranAt < lastTaskAt(increment))
          return { increment, tone: "warning", state: "Verify is stale", next: "specweave verify" };
        return {
          increment,
          tone: "success",
          state: "Ready",
          next: `specweave complete ${clip(increment.id.split("-")[0], 12)}`,
        };
      })
      .sort((a, b) => (a.state === "Ready" ? 0 : 1) - (b.state === "Ready" ? 0 : 1));

  const refresh = ($) => {
    // Increments are numbered per project, so the same id in two projects is
    // two increments: the key is the project and the id.
    const closable = new Map(
      queue()
        .filter((row) => row.state === "Ready")
        .map((row) => [`${row.increment.project}\u0000${row.increment.id}`, row.increment]),
    );
    // Toast only for increments that become ready after the first read.
    if (ready !== null) {
      const fresh = [...closable].filter(([key]) => !ready.has(key));
      if (fresh.length === 1)
        $.ui.toast(
          `Ready to close: ${clip(fresh[0][1].id, 80)} in ${clip(fresh[0][1].project, 60)}`,
        );
      else if (fresh.length > 1) $.ui.toast(`${fresh.length} increments are ready to close.`);
    }
    ready = new Set(closable.keys());
  };

  on("app.start", ($, e, next) => {
    $.command.register({
      name: "close-queue",
      description: "Show increments waiting to be closed",
    });
    return next(e);
  });

  on("specweave.changed", ($, e, next) => {
    increments = Array.isArray(e.increments) ? e.increments : [];
    refresh($);
    return next(e);
  });

  on("command.run", { name: "close-queue" }, ($) =>
    $.ui.open({ id: "queue", title: "Ready to close" }),
  );

  on("ui.render", { component: "Pane", requestId: "queue" }, () => {
    const rows = queue();
    if (rows.length === 0)
      return h("Text", { tone: "muted" }, "No open increment has all its tasks done yet.");
    const closable = rows.filter((row) => row.state === "Ready").length;
    return h(
      "Box",
      { gap: 2 },
      h(
        "Text",
        { tone: "strong" },
        `${closable} ready to close · ${rows.length - closable} held back`,
      ),
      h("Table", {
        columns: ["Increment", "State", "Next step", "Project"],
        rows: rows
          .slice(0, MAX_ROWS)
          .map((row) => [
            clip(row.increment.id, 32),
            h("Badge", { tone: row.tone }, row.state),
            row.next,
            clip(row.increment.project, 24),
          ]),
      }),
      rows.length > MAX_ROWS
        ? h("Text", { tone: "muted" }, `${rows.length - MAX_ROWS} more not shown.`)
        : null,
    );
  });
}
