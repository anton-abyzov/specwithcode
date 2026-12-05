// Lists the sessions nobody has touched for three days or more, oldest
// first, with an age badge that darkens at 7 and 14 days. Pressing a row
// opens the session. It cannot archive or close one.
export function register(on) {
  const MAX_ROWS = 40;
  const DAY_MS = 86_400_000;
  const STALE_DAYS = 3;
  let threads = [];
  let notice = null;

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const stale = () => {
    const now = Date.now();
    return threads
      .filter((thread) => !thread.working && thread.attention === null)
      .map((thread) => {
        const at = thread.updatedAt ? Date.parse(thread.updatedAt) : NaN;
        return { thread, days: Number.isFinite(at) ? Math.floor((now - at) / DAY_MS) : -1 };
      })
      .filter((row) => row.days >= STALE_DAYS)
      .sort((a, b) => b.days - a.days);
  };

  on("app.start", ($, e, next) => {
    $.command.register({ name: "stale-sessions", description: "Show sessions untouched for days" });
    return next(e);
  });

  on("threads.changed", ($, e, next) => {
    threads = Array.isArray(e.threads) ? e.threads : [];
    notice = null;
    return next(e);
  });

  on("command.run", { name: "stale-sessions" }, ($) =>
    $.ui.open({ id: "stale", title: "Stale sessions" }),
  );

  on("ui.render", { component: "Pane", requestId: "stale" }, ($) => {
    const rows = stale();
    if (rows.length === 0)
      return h(
        "Text",
        { tone: "muted" },
        threads.length === 0
          ? "No sessions on this machine yet."
          : `None of your ${threads.length} sessions has been idle for ${STALE_DAYS} days or more.`,
      );
    return h(
      "Box",
      { gap: 2 },
      h(
        "Text",
        { tone: "muted" },
        `${rows.length} ${rows.length === 1 ? "session" : "sessions"} untouched for ${STALE_DAYS} days or more. Press a row to open it.`,
      ),
      h("Table", {
        columns: ["Session", "Project", "Untouched"],
        rows: rows.slice(0, MAX_ROWS).map(({ thread, days }) => ({
          cells: [
            clip(thread.title, 60),
            clip(thread.project ?? "No project", 30),
            h(
              "Badge",
              { tone: days >= 14 ? "danger" : days >= 7 ? "warning" : "muted" },
              `${days} d`,
            ),
          ],
          onPress: async () => {
            try {
              await $.threads.open(thread.id);
            } catch {
              notice = "That session could not be opened. It may no longer be on this machine.";
            }
          },
        })),
      }),
      rows.length > MAX_ROWS
        ? h("Text", { tone: "muted" }, `${rows.length - MAX_ROWS} more stale sessions.`)
        : null,
      notice === null ? null : h("Text", { tone: "warning" }, notice),
    );
  });
}
