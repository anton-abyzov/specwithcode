// One block per open SpecWeave increment: a bar of tasks done, a bar of
// acceptance criteria met and a badge for the last verify. The increment
// with the most left to do comes first.
export function register(on) {
  const CLOSED = new Set(["completed", "abandoned", "archived", "cancelled", "closed"]);
  const FINISHED = new Set(["done", "skipped"]);
  const MAX_ROWS = 20;
  let increments = [];
  let truncated = false;

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const progress = (increment) => {
    const done = increment.tasks.filter((task) => FINISHED.has(task.status)).length;
    // SpecWeave counts a criterion as met when every task citing it is finished.
    const met = increment.criteria.filter((criterion) => {
      const covering = increment.tasks.filter((task) => task.criteria.includes(criterion.id));
      return covering.length > 0 && covering.every((task) => FINISHED.has(task.status));
    }).length;
    return { increment, done, met, left: increment.tasks.length - done };
  };
  const verifyBadge = (verify) =>
    verify === null
      ? h("Badge", { tone: "muted" }, "Never verified")
      : verify.ok
        ? h("Badge", { tone: "success" }, "Verify green")
        : h("Badge", { tone: "danger" }, "Verify red");

  on("app.start", ($, e, next) => {
    $.command.register({ name: "increment-progress", description: "Show progress per increment" });
    return next(e);
  });

  on("specweave.changed", ($, e, next) => {
    increments = Array.isArray(e.increments) ? e.increments : [];
    truncated = e.truncated === true;
    return next(e);
  });

  on("command.run", { name: "increment-progress" }, ($) =>
    $.ui.open({ id: "progress", title: "Increment progress" }),
  );

  on("ui.render", { component: "Pane", requestId: "progress" }, () => {
    if (increments.length === 0)
      return h("Text", { tone: "muted" }, "No SpecWeave increments found in your projects.");
    const rows = increments
      .filter((increment) => increment.readable && !CLOSED.has(increment.status))
      .map(progress)
      .sort((a, b) => b.left - a.left);
    if (rows.length === 0) return h("Text", { tone: "muted" }, "No increment is open right now.");
    return h(
      "Box",
      { gap: 3 },
      rows.slice(0, MAX_ROWS).map(({ increment, done, met }) => {
        const tasks = increment.tasks.length;
        const criteria = increment.criteria.length;
        return h(
          "Box",
          { gap: 1 },
          h(
            "Box",
            { direction: "row", gap: 2 },
            h(
              "Text",
              { tone: "strong" },
              `${clip(increment.id, 40)} · ${clip(increment.project, 24)}`,
            ),
            verifyBadge(increment.verify),
          ),
          h("Progress", {
            value: tasks === 0 ? 0 : done / tasks,
            label: `${done} of ${tasks} tasks done`,
            tone: tasks > 0 && done === tasks ? "success" : "default",
          }),
          criteria === 0
            ? null
            : h("Progress", {
                value: met / criteria,
                label: `${met} of ${criteria} criteria met`,
                tone: met === criteria ? "success" : "default",
              }),
        );
      }),
      rows.length > MAX_ROWS
        ? h("Text", { tone: "muted" }, `${rows.length - MAX_ROWS} more open increments.`)
        : null,
      truncated ? h("Text", { tone: "muted" }, "More increments exist than were read.") : null,
    );
  });
}
