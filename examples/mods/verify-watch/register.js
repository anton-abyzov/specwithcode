// Lists the open SpecWeave increments by their last `specweave verify`
// result: red first, then green, with when it ran. It reads the last result;
// it cannot run verify. It opens from the palette and reports no sidebar
// count, because the sidebar does not list increments.
export function register(on) {
  const CLOSED = new Set(["completed", "abandoned", "archived", "cancelled", "closed"]);
  const MAX_ROWS = 40;
  let increments = [];

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const ago = (iso) => {
    const at = iso ? Date.parse(iso) : NaN;
    if (!Number.isFinite(at)) return "-";
    const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
    if (minutes < 60) return `${minutes} min ago`;
    if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
    return `${Math.round(minutes / 1440)} d ago`;
  };

  on("app.start", ($, e, next) => {
    $.command.register({ name: "verify-watch", description: "Show the last verify per increment" });
    setInterval(() => $.ui.redraw("verify"), 60_000);
    return next(e);
  });

  on("specweave.changed", ($, e, next) => {
    increments = Array.isArray(e.increments) ? e.increments : [];
    return next(e);
  });

  on("command.run", { name: "verify-watch" }, ($) =>
    $.ui.open({ id: "verify", title: "Verify watch" }),
  );

  on("ui.render", { component: "Pane", requestId: "verify" }, () => {
    const open = increments.filter((increment) => !CLOSED.has(increment.status));
    if (open.length === 0)
      return h(
        "Text",
        { tone: "muted" },
        increments.length === 0
          ? "No SpecWeave increments found in your projects."
          : "No increment is open right now.",
      );
    const verified = open
      .filter((increment) => increment.verify !== null)
      // Red first, and within a colour the latest run first.
      .sort(
        (a, b) =>
          (a.verify.ok ? 1 : 0) - (b.verify.ok ? 1 : 0) ||
          (Date.parse(b.verify.ranAt) || 0) - (Date.parse(a.verify.ranAt) || 0),
      );
    const never = open.length - verified.length;
    const neverLine =
      never > 0
        ? h(
            "Text",
            { tone: "muted" },
            `${never} open ${never === 1 ? "increment was" : "increments were"} never verified.`,
          )
        : null;
    if (verified.length === 0) return neverLine;
    const red = verified.filter((increment) => !increment.verify.ok).length;
    return h(
      "Box",
      { gap: 2 },
      h(
        "Text",
        { tone: red > 0 ? "danger" : "success" },
        `${red} red · ${verified.length - red} green`,
      ),
      h("Table", {
        columns: ["Increment", "Last verify", "Ran", "Project"],
        rows: verified
          .slice(0, MAX_ROWS)
          .map((increment) => [
            clip(increment.id, 32),
            increment.verify.ok
              ? h("Badge", { tone: "success" }, "Green")
              : h("Badge", { tone: "danger" }, "Red"),
            ago(increment.verify.ranAt),
            clip(increment.project, 24),
          ]),
      }),
      verified.length > MAX_ROWS
        ? h("Text", { tone: "muted" }, `${verified.length - MAX_ROWS} more increments.`)
        : null,
      neverLine,
    );
  });
}
