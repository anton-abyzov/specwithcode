// Your sessions as a board you read: three lanes (waiting on you, working,
// idle), each sorted by project. Pressing a session opens it. Read and open
// only: nothing is dragged, snoozed or archived.
export function register(on) {
  const MAX_PER_LANE = 10;
  let threads = [];
  let notice = null;

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const LANES = [
    { title: "Waiting on you", tone: "warning", empty: "No session waits on you." },
    { title: "Working", tone: "success", empty: "No session is working." },
    { title: "Idle", tone: "muted", empty: "No session is idle." },
  ];
  // A session sits in one lane: waiting on you wins, then working, then idle.
  const laneOf = (thread) => (thread.attention !== null ? 0 : thread.working ? 1 : 2);
  const projectOf = (thread) => thread.project ?? "No project";

  on("app.start", ($, e, next) => {
    $.command.register({ name: "fleet-board", description: "Show sessions as a board" });
    return next(e);
  });

  on("threads.changed", ($, e, next) => {
    threads = Array.isArray(e.threads) ? e.threads : [];
    notice = null;
    return next(e);
  });

  on("command.run", { name: "fleet-board" }, ($) =>
    $.ui.open({ id: "board", title: "Session board" }),
  );

  on("ui.render", { component: "Pane", requestId: "board" }, ($) => {
    if (threads.length === 0)
      return h(
        "Text",
        { tone: "muted" },
        "No sessions on this machine yet. Start one and it shows here.",
      );
    const lane = (spec, index) => {
      const own = threads
        .filter((thread) => laneOf(thread) === index)
        .sort((a, b) => projectOf(a).localeCompare(projectOf(b)));
      return h(
        "Box",
        { gap: 1 },
        h(
          "Box",
          { direction: "row", gap: 2 },
          h("Text", { tone: "strong" }, spec.title),
          h("Badge", { tone: own.length > 0 ? spec.tone : "muted" }, String(own.length)),
        ),
        own.length === 0
          ? h("Text", { tone: "muted" }, spec.empty)
          : h("Table", {
              columns: ["Project", "Session"],
              rows: own.slice(0, MAX_PER_LANE).map((thread) => ({
                cells: [clip(projectOf(thread), 20), clip(thread.title, 44)],
                onPress: async () => {
                  try {
                    await $.threads.open(thread.id);
                  } catch {
                    notice = "That session could not be opened.";
                  }
                },
              })),
            }),
        own.length > MAX_PER_LANE
          ? h("Text", { tone: "muted" }, `${own.length - MAX_PER_LANE} more.`)
          : null,
      );
    };
    return h(
      "Box",
      { gap: 4 },
      LANES.map(lane),
      h("Text", { tone: "muted" }, "Press a session to open it."),
      notice === null ? null : h("Text", { tone: "warning" }, notice),
    );
  });
}
