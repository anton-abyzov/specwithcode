// A 25 minute focus timer: the minutes left show as text in the sidebar,
// a pane has Start and Stop, and a toast says when the time is over.
// It needs no permissions: it only draws its own commands, status and pane.
export function register(on) {
  const MINUTES = 25;
  let endsAt = null;
  let ticker = null;

  const remaining = () => Math.max(0, Math.ceil((endsAt - Date.now()) / 60_000));

  const stop = ($, message) => {
    clearInterval(ticker);
    endsAt = null;
    $.ui.status(undefined);
    if (message) $.ui.toast(message);
  };

  const start = ($) => {
    clearInterval(ticker);
    endsAt = Date.now() + MINUTES * 60_000;
    $.ui.status(`Focus ${remaining()} min`);
    ticker = setInterval(() => {
      if (remaining() === 0) stop($, "Focus time is over.");
      else $.ui.status(`Focus ${remaining()} min`);
      $.ui.redraw("timer");
    }, 15_000);
  };

  on("app.start", ($, e, next) => {
    $.command.register({ name: "focus-timer", description: "Open the focus timer" });
    $.command.register({ name: "focus-start", description: "Start a 25 minute focus timer" });
    $.command.register({ name: "focus-stop", description: "Stop the focus timer" });
    return next(e);
  });

  on("command.run", { name: "focus-timer" }, ($) =>
    $.ui.open({ id: "timer", title: "Focus timer" }),
  );
  on("command.run", { name: "focus-start" }, ($) => start($));
  on("command.run", { name: "focus-stop" }, ($) => {
    if (endsAt !== null) stop($, "Focus timer stopped.");
  });

  on("ui.render", { component: "Pane", requestId: "timer" }, ($) =>
    h(
      "Box",
      { gap: 3 },
      endsAt === null
        ? h("Text", { tone: "muted" }, `No timer is running. Start one for ${MINUTES} minutes.`)
        : h(
            "Text",
            { tone: "strong" },
            `${remaining()} ${remaining() === 1 ? "minute" : "minutes"} left`,
          ),
      h(
        "Box",
        { direction: "row", gap: 2 },
        h(
          "Button",
          { variant: "default", disabled: endsAt !== null, onPress: () => start($) },
          "Start",
        ),
        h(
          "Button",
          { variant: "outline", disabled: endsAt === null, onPress: () => stop($) },
          "Stop",
        ),
      ),
      h("Text", { tone: "muted" }, "The minutes left also show in the sidebar."),
    ),
  );
}
