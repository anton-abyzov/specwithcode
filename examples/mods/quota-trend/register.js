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
  // name -> { points: [{ at, percent }], since: { at, percent } }. `points` is
  // the line, at most 120 from the first reading to the latest. `since` is
  // where the pace is measured from: the first reading, or the reading after
  // the latest reset.
  const history = new Map();
  // A reading counts while the provider is signed in, or the app cannot tell;
  // a signed-out provider's last readings are old.
  const live = (provider) => provider.signedIn !== false && provider.usedPercent !== null;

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
      if (!live(provider)) continue;
      const point = { at: now, percent: provider.usedPercent };
      const entry = history.get(provider.name) ?? { points: [], since: point };
      history.set(provider.name, entry);
      const last = entry.points.at(-1);
      if (last !== undefined && last.percent === point.percent && now - last.at < SAMPLE_MS - 5_000)
        continue;
      // Usage only falls when the limit resets; the pace starts over there.
      if (last !== undefined && point.percent < last.percent) entry.since = point;
      entry.points.push(point);
      // When the line is full, every second point of its older half goes: the
      // first reading stays, and the line only gets coarser.
      if (entry.points.length > MAX_POINTS)
        entry.points = entry.points.filter(
          (_, index) => index % 2 === 0 || index >= MAX_POINTS / 2,
        );
    }
  };

  const estimate = (provider, entry) => {
    const last = entry.points.at(-1);
    if (last === undefined) return "No reading yet.";
    const wasReset = entry.since !== entry.points[0];
    const minutes = (Date.now() - entry.since.at) / 60_000;
    if (minutes < MIN_TRACKED_MINUTES)
      return wasReset
        ? `The limit reset under ${MIN_TRACKED_MINUTES} minutes ago. An estimate needs longer.`
        : `Tracked for under ${MIN_TRACKED_MINUTES} minutes. An estimate needs longer.`;
    const tracked = wasReset
      ? `The limit reset ${span(Math.round(minutes))} ago.`
      : `Tracked for ${span(Math.round(minutes))}.`;
    if (last.percent >= 100) return `${tracked} The limit is full.`;
    const rise = last.percent - entry.since.percent;
    if (!(rise > 0)) return `${tracked} No rise in that time.`;
    const toFull = Math.round((100 - last.percent) / (rise / minutes));
    // A reset time that has passed is an old reading, not a coming reset.
    const resetAt = provider.resetsAt ? Date.parse(provider.resetsAt) : NaN;
    if (Number.isFinite(resetAt) && resetAt > Date.now() && resetAt - Date.now() < toFull * 60_000)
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
    const read = providers.filter(live);
    if (read.length === 0)
      return h(
        "Box",
        { gap: 2 },
        h("Text", { tone: "muted" }, "No signed-in provider has a usage reading yet."),
        note,
      );
    return h(
      "Box",
      { gap: 3 },
      read.slice(0, MAX_PROVIDERS).map((provider) => {
        const entry = history.get(provider.name) ?? { points: [], since: null };
        return h(
          "Box",
          { gap: 1 },
          h(
            "Box",
            { direction: "row", gap: 2 },
            h("Text", { tone: "strong" }, clip(provider.name, 40)),
            h("Sparkline", {
              values: entry.points.map((point) => point.percent),
              label: `${clip(provider.name, 40)} usage since the app started`,
              tone: toneOf(provider.usedPercent),
            }),
          ),
          h("Progress", {
            value: provider.usedPercent / 100,
            label: `Fullest limit: ${Math.round(provider.usedPercent)}%`,
            tone: toneOf(provider.usedPercent),
          }),
          h("Text", { tone: "muted" }, estimate(provider, entry)),
        );
      }),
      read.length > MAX_PROVIDERS
        ? h("Text", { tone: "muted" }, `${read.length - MAX_PROVIDERS} more providers not shown.`)
        : null,
      note,
    );
  });
}
