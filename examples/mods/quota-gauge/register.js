// Shows how full each provider's usage limits are and when each one resets:
// a table of providers, a bar per limit window, and the fullest provider as
// a short text in the sidebar. It reads percent and reset time only. A
// provider that is signed out is listed as signed out: the readings the app
// last had for it are old, so they are not shown.
export function register(on) {
  const MAX_DETAILS = 8;
  const MAX_WINDOWS = 4;
  let usage = { providers: [], truncated: false };
  // A reading counts while the provider is signed in, or the app cannot tell.
  const live = (provider) => provider.signedIn !== false && provider.usedPercent !== null;

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const toneOf = (percent) => (percent >= 90 ? "danger" : percent >= 70 ? "warning" : "success");
  const resetIn = (resetsAt, short) => {
    const at = resetsAt ? Date.parse(resetsAt) : NaN;
    if (!Number.isFinite(at)) return null;
    const minutes = Math.round((at - Date.now()) / 60_000);
    if (minutes <= 0) return "now";
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    if (short) return days > 0 ? `${days}d` : hours > 0 ? `${hours}h` : `${minutes}m`;
    if (days > 0) return `in ${days} d ${hours} h`;
    if (hours > 0) return `in ${hours} h ${minutes % 60} min`;
    return `in ${minutes} min`;
  };

  // The sidebar names the fullest provider, the one to watch.
  const publish = ($) => {
    const fullest = usage.providers.filter(live).sort((a, b) => b.usedPercent - a.usedPercent)[0];
    if (fullest === undefined) return $.ui.status(undefined);
    const reset = resetIn(fullest.resetsAt, true);
    $.ui.status(
      `${clip(fullest.name, 20)} ${Math.round(fullest.usedPercent)}%${reset === null ? "" : ` · ${reset}`}`,
    );
  };

  on("app.start", ($, e, next) => {
    $.command.register({ name: "quota-gauge", description: "Show how full each usage limit is" });
    // Time to a reset moves with the clock.
    setInterval(() => {
      publish($);
      $.ui.redraw("gauge");
    }, 60_000);
    return next(e);
  });

  on("usage.changed", ($, e, next) => {
    usage = { providers: Array.isArray(e.providers) ? e.providers : [], truncated: e.truncated };
    publish($);
    return next(e);
  });

  on("command.run", { name: "quota-gauge" }, ($) =>
    $.ui.open({ id: "gauge", title: "Usage limits" }),
  );

  on("ui.render", { component: "Pane", requestId: "gauge" }, () => {
    const providers = usage.providers;
    if (providers.length === 0)
      return h(
        "Text",
        { tone: "muted" },
        "No provider is on. Turn one on in Settings and its usage limits show here.",
      );
    const detailed = providers.filter((provider) => live(provider) && provider.windows.length > 0);
    return h(
      "Box",
      { gap: 3 },
      h("Table", {
        columns: ["Provider", "Fullest limit", "Resets"],
        rows: providers.map((provider) => [
          clip(provider.name, 40),
          provider.signedIn === false
            ? h("Badge", { tone: "danger" }, "Signed out")
            : provider.usedPercent === null
              ? h("Badge", { tone: "muted" }, "No reading")
              : h(
                  "Badge",
                  { tone: toneOf(provider.usedPercent) },
                  `${Math.round(provider.usedPercent)}%`,
                ),
          live(provider) ? (resetIn(provider.resetsAt, false) ?? "-") : "-",
        ]),
      }),
      detailed.slice(0, MAX_DETAILS).map((provider) =>
        h(
          "Box",
          { gap: 1 },
          h("Text", { tone: "strong" }, clip(provider.name, 40)),
          provider.windows.slice(0, MAX_WINDOWS).map((window) => {
            const reset = resetIn(window.resetsAt, false);
            return h("Progress", {
              value: window.usedPercent / 100,
              label: `${clip(window.label, 40)}: ${Math.round(window.usedPercent)}%${reset === null ? "" : `, resets ${reset}`}`,
              tone: toneOf(window.usedPercent),
            });
          }),
          provider.windows.length > MAX_WINDOWS
            ? h("Text", { tone: "muted" }, `${provider.windows.length - MAX_WINDOWS} more limits.`)
            : null,
        ),
      ),
      detailed.length > MAX_DETAILS
        ? h(
            "Text",
            { tone: "muted" },
            `${detailed.length - MAX_DETAILS} more providers are in the table only.`,
          )
        : null,
      usage.truncated ? h("Text", { tone: "muted" }, "More providers are on than fit here.") : null,
    );
  });
}
