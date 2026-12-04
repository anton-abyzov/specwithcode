// Ranks the providers that are on by the room left in their fullest usage
// limit, so you can see which one to use next. It only tells you: it cannot
// switch a session's provider. Percent and reset time only.
export function register(on) {
  const MAX_BARS = 5;
  let usage = { providers: [], truncated: false };

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const resetIn = (resetsAt) => {
    const at = resetsAt ? Date.parse(resetsAt) : NaN;
    if (!Number.isFinite(at)) return "-";
    const minutes = Math.round((at - Date.now()) / 60_000);
    if (minutes <= 0) return "now";
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    if (days > 0) return `in ${days} d ${hours} h`;
    if (hours > 0) return `in ${hours} h ${minutes % 60} min`;
    return `in ${minutes} min`;
  };
  const roomTone = (room) => (room <= 10 ? "danger" : room <= 30 ? "warning" : "success");

  // Signed-in providers with a reading, most room first; the rest follow.
  const ranked = () => {
    const rows = usage.providers.map((provider) => {
      const fullest = provider.windows.slice().sort((a, b) => b.usedPercent - a.usedPercent)[0];
      return {
        provider,
        usable: provider.signedIn !== false && provider.usedPercent !== null,
        room: provider.usedPercent === null ? null : Math.round(100 - provider.usedPercent),
        limit: fullest === undefined ? "-" : clip(fullest.label, 30),
      };
    });
    return [
      ...rows.filter((row) => row.usable).sort((a, b) => b.room - a.room),
      ...rows.filter((row) => !row.usable),
    ];
  };

  const publish = ($) => {
    const best = ranked().find((row) => row.usable);
    $.ui.status(
      best === undefined ? undefined : `Most room: ${clip(best.provider.name, 18)} ${best.room}%`,
    );
  };

  on("app.start", ($, e, next) => {
    $.command.register({ name: "headroom", description: "Show which provider has the most room" });
    setInterval(() => $.ui.redraw("headroom"), 60_000);
    return next(e);
  });

  on("usage.changed", ($, e, next) => {
    usage = { providers: Array.isArray(e.providers) ? e.providers : [], truncated: e.truncated };
    publish($);
    return next(e);
  });

  on("command.run", { name: "headroom" }, ($) => $.ui.open({ id: "headroom", title: "Headroom" }));

  on("ui.render", { component: "Pane", requestId: "headroom" }, () => {
    const rows = ranked();
    if (rows.length === 0)
      return h(
        "Text",
        { tone: "muted" },
        "No provider is on. Turn one on in Settings to compare the room each has left.",
      );
    const usable = rows.filter((row) => row.usable);
    return h(
      "Box",
      { gap: 3 },
      usable.length === 0
        ? h("Text", { tone: "muted" }, "No signed-in provider has a usage reading yet.")
        : h(
            "Text",
            { tone: "strong" },
            `Most room: ${clip(usable[0].provider.name, 40)}, ${usable[0].room}% free.`,
          ),
      usable.slice(0, MAX_BARS).map((row) =>
        h("Progress", {
          value: row.room / 100,
          label: `${clip(row.provider.name, 40)}: ${row.room}% free`,
          tone: roomTone(row.room),
        }),
      ),
      h("Table", {
        columns: ["Provider", "Room left", "Fullest limit", "Resets"],
        rows: rows.map((row) => [
          clip(row.provider.name, 40),
          row.provider.signedIn === false
            ? h("Badge", { tone: "danger" }, "Signed out")
            : row.room === null
              ? h("Badge", { tone: "muted" }, "No reading")
              : h("Badge", { tone: roomTone(row.room) }, `${row.room}% free`),
          row.limit,
          resetIn(row.provider.resetsAt),
        ]),
      }),
      usage.truncated ? h("Text", { tone: "muted" }, "More providers are on than fit here.") : null,
    );
  });
}
