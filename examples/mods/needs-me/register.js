// Counts the sessions on this machine that need you (an approval, an answer,
// a plan review, a failed run, a sign-in, a usage limit) as one sidebar icon,
// and lists them newest first with what each waits for. Pressing a row opens
// that session.
export function register(on) {
  const MAX_ROWS = 40;
  let threads = [];
  let notice = null;

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const time = (thread) => {
    const at = thread.updatedAt ? Date.parse(thread.updatedAt) : NaN;
    return Number.isFinite(at) ? at : 0;
  };
  const waiting = () =>
    threads.filter((thread) => thread.attention !== null).sort((a, b) => time(b) - time(a));
  const show = ($) => $.ui.open({ id: "queue", title: "Needs you" });

  on("app.start", ($, e, next) => {
    $.command.register({ name: "needs-me", description: "Show sessions waiting on me" });
    return next(e);
  });

  on("threads.changed", ($, e, next) => {
    threads = Array.isArray(e.threads) ? e.threads : [];
    notice = null;
    // The count is the sessions the sidebar marks as needing you; pressing it lists them.
    $.ui.status([
      {
        glyph: "waiting",
        count: waiting().length,
        label: "Needs you",
        detail:
          "Sessions that need you: an approval, an answer, a plan review or a run that stopped. Press to see them.",
        onPress: () => show($),
      },
    ]);
    return next(e);
  });

  on("command.run", { name: "needs-me" }, ($) => show($));

  on("ui.render", { component: "Pane", requestId: "queue" }, ($) => {
    const rows = waiting();
    if (rows.length === 0) return h("Text", { tone: "muted" }, "Nothing needs you.");
    return h(
      "Box",
      { gap: 2 },
      h(
        "Text",
        { tone: "muted" },
        `${rows.length} ${rows.length === 1 ? "session waits" : "sessions wait"} on you. Press a row to open it.`,
      ),
      h("Table", {
        columns: ["Session", "Project", "Waiting for"],
        rows: rows.slice(0, MAX_ROWS).map((thread) => ({
          cells: [
            clip(thread.title, 60),
            clip(thread.project ?? "No project", 30),
            h("Badge", { tone: "warning" }, clip(thread.state, 40)),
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
        ? h("Text", { tone: "muted" }, `${rows.length - MAX_ROWS} more waiting.`)
        : null,
      notice === null ? null : h("Text", { tone: "warning" }, notice),
    );
  });
}
