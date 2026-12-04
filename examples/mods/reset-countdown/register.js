// Shows the time left until each usage limit resets, soonest first, and
// sends a toast when a limit resets or passes 90%. Toasts show only while the
// app is open; there is no sound and no system notification.
export function register(on) {
  const MAX_ROWS = 24;
  const WARN_AT = 90;
  let providers = [];
  // "provider · limit" -> the last reading, to tell what changed.
  let known = null;

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const toneOf = (percent) => (percent >= 90 ? "danger" : percent >= 70 ? "warning" : "success");
  const timeOf = (iso) => {
    const at = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(at) ? at : null;
  };
  const resetIn = (at) => {
    if (at === null) return "no reset time";
    const minutes = Math.round((at - Date.now()) / 60_000);
    if (minutes <= 0) return "resets now";
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    if (days > 0) return `resets in ${days} d ${hours} h`;
    if (hours > 0) return `resets in ${hours} h ${minutes % 60} min`;
    return `resets in ${minutes} min`;
  };
  // The limits of providers that are signed in, or whose sign-in the app
  // cannot tell. A signed-out provider's last readings are old: no row, no toast.
  const windows = () => {
    const seen = new Map();
    return providers
      .filter((provider) => provider.signedIn !== false)
      .flatMap((provider) =>
        provider.windows.map((window) => {
          // Two limits of one provider can carry the same label; they stay two.
          const base = `${clip(provider.name, 30)} · ${clip(window.label, 30)}`;
          const nth = (seen.get(base) ?? 0) + 1;
          seen.set(base, nth);
          return {
            name: nth === 1 ? base : `${base} (${nth})`,
            percent: window.usedPercent,
            resetsAt: timeOf(window.resetsAt),
          };
        }),
      );
  };

  // The first reading is the baseline; later ones are compared with the last.
  const compare = ($) => {
    const now = new Map(windows().map((window) => [window.name, window]));
    if (known !== null) {
      const passed = [];
      const reset = [];
      for (const [name, window] of now) {
        const before = known.get(name);
        if (before === undefined) continue;
        if (before.percent < WARN_AT && window.percent >= WARN_AT) passed.push(name);
        // A reset: usage fell and the next reset moved later.
        if (
          window.percent < before.percent &&
          before.resetsAt !== null &&
          window.resetsAt !== null &&
          window.resetsAt > before.resetsAt
        )
          reset.push(name);
      }
      // One toast per reading, so a busy minute never floods the screen.
      const parts = [];
      if (passed.length === 1) parts.push(`${passed[0]} passed ${WARN_AT}%.`);
      else if (passed.length > 1) parts.push(`${passed.length} limits passed ${WARN_AT}%.`);
      if (reset.length === 1) parts.push(`${reset[0]} reset.`);
      else if (reset.length > 1) parts.push(`${reset.length} limits reset.`);
      if (parts.length > 0) $.ui.toast(parts.join(" "));
    }
    known = now;
  };

  on("app.start", ($, e, next) => {
    $.command.register({ name: "reset-countdown", description: "Show the time to each reset" });
    setInterval(() => $.ui.redraw("resets"), 60_000);
    return next(e);
  });

  on("usage.changed", ($, e, next) => {
    providers = Array.isArray(e.providers) ? e.providers : [];
    compare($);
    return next(e);
  });

  on("command.run", { name: "reset-countdown" }, ($) =>
    $.ui.open({ id: "resets", title: "Limit resets" }),
  );

  on("ui.render", { component: "Pane", requestId: "resets" }, () => {
    const rows = windows().sort(
      (a, b) => (a.resetsAt ?? Number.MAX_SAFE_INTEGER) - (b.resetsAt ?? Number.MAX_SAFE_INTEGER),
    );
    const note = h(
      "Text",
      { tone: "muted" },
      `A toast shows when a limit resets or passes ${WARN_AT}%, while the app is open.`,
    );
    if (rows.length === 0)
      return h(
        "Box",
        { gap: 2 },
        h("Text", { tone: "muted" }, "No signed-in provider reports a usage limit yet."),
        note,
      );
    return h(
      "Box",
      { gap: 2 },
      rows.slice(0, MAX_ROWS).map((row) =>
        h("Progress", {
          value: row.percent / 100,
          label: `${row.name}: ${Math.round(row.percent)}%, ${resetIn(row.resetsAt)}`,
          tone: toneOf(row.percent),
        }),
      ),
      rows.length > MAX_ROWS
        ? h("Text", { tone: "muted" }, `${rows.length - MAX_ROWS} more limits not shown.`)
        : null,
      note,
    );
  });
}
