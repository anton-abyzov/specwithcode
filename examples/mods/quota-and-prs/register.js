// One pane with how full each provider's quota is and the pull requests of
// this host's projects. Shows Table, Badge, Progress and Sparkline.
export function register(on) {
  let usage = { providers: [] };
  let git = { projects: [] };
  // The provider whose windows are shown below the table; pressing a row picks it.
  let picked = null;
  // A mod keeps its own history: one point per usage reading, the newest 120.
  const history = new Map();

  const toneOf = (percent) => (percent >= 90 ? "danger" : percent >= 70 ? "warning" : "success");
  const percentText = (percent) => (percent === null ? "-" : `${Math.round(percent)}%`);
  const resetText = (resetsAt) => {
    if (resetsAt === null) return "-";
    const minutes = Math.round((Date.parse(resetsAt) - Date.now()) / 60000);
    if (!(minutes > 0)) return "now";
    if (minutes < 60) return `in ${minutes} min`;
    if (minutes < 48 * 60) return `in ${Math.round(minutes / 60)} h`;
    return `in ${Math.round(minutes / 1440)} d`;
  };

  const remember = () => {
    for (const provider of usage.providers) {
      if (provider.usedPercent === null) continue;
      const points = history.get(provider.name) ?? [];
      points.push(provider.usedPercent);
      history.set(provider.name, points.slice(-120));
    }
  };

  on("app.start", ($, e, next) => {
    $.command.register({ name: "quota-and-prs", description: "Show quota and pull requests" });
    return next(e);
  });

  on("usage.changed", ($, e, next) => {
    usage = e;
    remember();
    return next(e);
  });

  on("git.changed", ($, e, next) => {
    git = e;
    return next(e);
  });

  on("command.run", { name: "quota-and-prs" }, ($) =>
    $.ui.open({ id: "quota", title: "Quota and pull requests" }),
  );

  const quota = () => {
    const providers = usage.providers.slice(0, 8);
    if (providers.length === 0) return [h("Text", { tone: "muted" }, "No provider is on.")];
    const shown = providers.find((provider) => provider.name === picked) ?? providers[0];
    const trend = history.get(shown.name) ?? [];
    return [
      h("Table", {
        columns: ["Provider", "Used", "Resets", "Sign-in"],
        rows: providers.map((provider) => ({
          cells: [
            provider.name,
            provider.usedPercent === null
              ? "-"
              : h(
                  "Badge",
                  { tone: toneOf(provider.usedPercent) },
                  percentText(provider.usedPercent),
                ),
            resetText(provider.resetsAt),
            provider.signedIn === false
              ? h("Badge", { tone: "danger" }, "Signed out")
              : provider.signedIn === true
                ? h("Badge", { tone: "muted" }, "Signed in")
                : "-",
          ],
          onPress: () => {
            picked = provider.name;
          },
        })),
      }),
      h("Text", { tone: "strong" }, shown.name),
      ...shown.windows.map((window) =>
        h("Progress", {
          value: window.usedPercent / 100,
          label: `${window.label}: ${percentText(window.usedPercent)}, resets ${resetText(window.resetsAt)}`,
          tone: toneOf(window.usedPercent),
        }),
      ),
      // A trend needs two readings; the first arrives when the mod starts.
      ...(trend.length < 2
        ? []
        : [
            h(
              "Box",
              { direction: "row", gap: 2 },
              h("Sparkline", {
                values: trend,
                label: `${shown.name} usage over time`,
                tone: shown.usedPercent === null ? "muted" : toneOf(shown.usedPercent),
              }),
              h("Text", { tone: "muted" }, "Fullest window since this mod started"),
            ),
          ]),
    ];
  };

  const pullRequests = () => {
    const rows = git.projects
      .flatMap((project) => project.pullRequests.map((pullRequest) => ({ project, pullRequest })))
      .slice(0, 25);
    if (rows.length === 0) return [h("Text", { tone: "muted" }, "No linked pull requests.")];
    const stateTone = { open: "success", merged: "strong", closed: "muted" };
    const checksTone = { passing: "success", failing: "danger", pending: "warning" };
    return [
      h("Table", {
        columns: ["Project", "Branch", "Pull request", "State", "Checks"],
        rows: rows.map(({ project, pullRequest }) => [
          project.project,
          project.branch ?? "detached",
          `#${pullRequest.number} ${pullRequest.title}`,
          h(
            "Badge",
            { tone: pullRequest.draft ? "muted" : stateTone[pullRequest.state] },
            pullRequest.draft ? "draft" : pullRequest.state,
          ),
          pullRequest.checks === null
            ? "-"
            : h("Badge", { tone: checksTone[pullRequest.checks] }, pullRequest.checks),
        ]),
      }),
    ];
  };

  on("ui.render", { component: "Pane", requestId: "quota" }, ($) =>
    h(
      "Box",
      { gap: 3 },
      h("Text", { tone: "strong" }, "Quota"),
      ...quota(),
      h("Text", { tone: "strong" }, "Pull requests"),
      ...pullRequests(),
      h(
        "Button",
        {
          variant: "ghost",
          // The same summaries the events carry, read on demand.
          onPress: async () => {
            [usage, git] = await Promise.all([$.usage.summary(), $.git.summary()]);
            remember();
          },
        },
        "Refresh",
      ),
    ),
  );
}
