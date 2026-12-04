// Draws a line of each provider's usage over time and estimates when its
// fullest limit fills at the current pace. The readings are kept in memory
// from when the app started, so the line starts over when the app restarts.
// Percent only.
export function register(on) {
  const MAX_PROVIDERS = 8;
  const MAX_POINTS = 120;
  const SAMPLE_MS = 60_000;
  const MIN_TRACKED_MINUTES = 5;
  let providers = [];
  // name -> [{ at, percent }], at most 120 from the first reading to the latest.
  const history = new Map();

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const toneOf = (percent) => (percent >= 90 ? "danger" : percent >= 70 ? "warning" : "success");
  const span = (minutes) => {
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    if (days > 0) return `${days} d ${hours} h`;
    if (hours > 0) return `${hours} h ${minutes % 60} min`;
    return `${Math.max(1, minutes)} min`;
  };

  // One point per changed reading, and one a minute while it stays the same.
  const record = (list) => {
    providers = list;
    const now = Date.now();
    for (const provider of list) {
      if (provider.usedPercent === null) continue;
      const points = history.get(provider.name) ?? [];
      const last = points.at(-1);
      if (
        last !== undefined &&
        last.percent === provider.usedPercent &&
        now - last.at < SAMPLE_MS - 5_000
      )
        continue;
      points.push({ at: now, percent: provider.usedPercent });
      // When the line is full, every second older point goes, so it still
      // starts where the readings started and only gets coarser.
      history.set(
        provider.name,
        points.length > MAX_POINTS
          ? points.filter((_, index) => index % 2 === 1 || index >= MAX_POINTS / 2)
          : points,
      );
    }
  };

  const estimate = (provider, points) => {
    const first = points[0];
    const last = points.at(-1);
    if (first === undefined) return "No reading yet.";
    const minutes = (Date.now() - first.at) / 60_000;
    if (minutes < MIN_TRACKED_MINUTES)
      return `Tracked for under ${MIN_TRACKED_MINUTES} minutes. An estimate needs longer.`;
    const tracked = `Tracked for ${span(Math.round(minutes))}.`;
    if (last.percent >= 100) return `${tracked} The limit is full.`;
    const rise = last.percent - first.percent;
    if (!(rise > 0)) return `${tracked} No rise in that time.`;
    const toFull = Math.round((100 - last.percent) / (rise / minutes));
    const resetAt = provider.resetsAt ? Date.parse(provider.resetsAt) : NaN;
    if (Number.isFinite(resetAt) && resetAt - Date.now() < toFull * 60_000)
      return `${tracked} At this pace it resets before it fills.`;
    return `${tracked} At this pace it fills in about ${span(toFull)}.`;
  };

  on("app.start", ($, e, next) => {
    $.command.register({ name: "quota-trend", description: "Show the usage trend per provider" });
    setInterval(async () => {
      try {
        record((await $.usage.summary()).providers);
      } catch {
        // No reading this minute; the line keeps what it has.
      }
      $.ui.redraw("trend");
    }, SAMPLE_MS);
    return next(e);
  });

  on("usage.changed", ($, e, next) => {
    record(Array.isArray(e.providers) ? e.providers : []);
    return next(e);
  });

  on("command.run", { name: "quota-trend" }, ($) =>
    $.ui.open({ id: "trend", title: "Usage trend" }),
  );

  on("ui.render", { component: "Pane", requestId: "trend" }, () => {
    const note = h(
      "Text",
      { tone: "muted" },
      "Readings are kept in memory since the app started. The line starts over when the app restarts.",
    );
    const read = providers.filter((provider) => provider.usedPercent !== null);
    if (read.length === 0)
      return h(
        "Box",
        { gap: 2 },
        h("Text", { tone: "muted" }, "No provider has a usage reading yet."),
        note,
      );
    return h(
      "Box",
      { gap: 3 },
      read.slice(0, MAX_PROVIDERS).map((provider) => {
        const points = history.get(provider.name) ?? [];
        return h(
          "Box",
          { gap: 1 },
          h(
            "Box",
            { direction: "row", gap: 2 },
            h("Text", { tone: "strong" }, clip(provider.name, 40)),
            h("Sparkline", {
              values: points.map((point) => point.percent),
              label: `${clip(provider.name, 40)} usage since the app started`,
              tone: toneOf(provider.usedPercent),
            }),
          ),
          h("Progress", {
            value: provider.usedPercent / 100,
            label: `Fullest limit: ${Math.round(provider.usedPercent)}%`,
            tone: toneOf(provider.usedPercent),
          }),
          h("Text", { tone: "muted" }, estimate(provider, points)),
        );
      }),
      read.length > MAX_PROVIDERS
        ? h("Text", { tone: "muted" }, `${read.length - MAX_PROVIDERS} more providers not shown.`)
        : null,
      note,
    );
  });
}
