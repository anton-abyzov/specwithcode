// Lists every pull request linked to the sessions of your projects, with its
// state and its checks, failing ones first. It shows what the app last read:
// it cannot refresh a pull request or open it. It opens from the palette and
// reports no sidebar count, because the sidebar does not list pull requests.
export function register(on) {
  const MAX_ROWS = 40;
  let git = { projects: [], truncated: false };

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const STATE_RANK = { open: 0, merged: 1, closed: 2 };
  const CHECKS_RANK = { failing: 0, pending: 1, none: 2, passing: 3 };
  const STATE_TONE = { open: "success", merged: "strong", closed: "muted" };
  const CHECKS_TONE = { passing: "success", failing: "danger", pending: "warning" };

  const list = () =>
    git.projects
      .flatMap((project) =>
        project.pullRequests.map((pullRequest) => ({ project: project.project, pullRequest })),
      )
      .sort(
        (a, b) =>
          STATE_RANK[a.pullRequest.state] - STATE_RANK[b.pullRequest.state] ||
          CHECKS_RANK[a.pullRequest.checks ?? "none"] -
            CHECKS_RANK[b.pullRequest.checks ?? "none"] ||
          b.pullRequest.number - a.pullRequest.number,
      );

  on("app.start", ($, e, next) => {
    $.command.register({ name: "pr-radar", description: "Show linked pull requests and checks" });
    return next(e);
  });

  on("git.changed", ($, e, next) => {
    git = { projects: Array.isArray(e.projects) ? e.projects : [], truncated: e.truncated };
    return next(e);
  });

  on("command.run", { name: "pr-radar" }, ($) =>
    $.ui.open({ id: "radar", title: "Pull requests" }),
  );

  on("ui.render", { component: "Pane", requestId: "radar" }, () => {
    const rows = list();
    const unread = git.projects.reduce((sum, project) => sum + project.unreadPullRequests, 0);
    const unreadLine =
      unread > 0
        ? h(
            "Text",
            { tone: "muted" },
            `${unread} linked ${unread === 1 ? "pull request has" : "pull requests have"} not been read by the app yet.`,
          )
        : null;
    if (rows.length === 0)
      return h(
        "Box",
        { gap: 2 },
        h(
          "Text",
          { tone: "muted" },
          "No pull requests are linked to the sessions of your projects yet.",
        ),
        unreadLine,
      );
    const open = rows.filter((row) => row.pullRequest.state === "open");
    const count = (checks) => open.filter((row) => row.pullRequest.checks === checks).length;
    return h(
      "Box",
      { gap: 2 },
      h(
        "Text",
        { tone: "strong" },
        `${open.length} open · ${count("failing")} failing · ${count("pending")} pending · ${count("passing")} passing`,
      ),
      h("Table", {
        columns: ["Pull request", "Project", "State", "Checks"],
        rows: rows
          .slice(0, MAX_ROWS)
          .map(({ project, pullRequest }) => [
            `#${pullRequest.number} ${clip(pullRequest.title, 60)}`,
            clip(project, 24),
            h(
              "Badge",
              { tone: pullRequest.draft ? "muted" : STATE_TONE[pullRequest.state] },
              pullRequest.draft ? "draft" : pullRequest.state,
            ),
            pullRequest.checks === null
              ? "-"
              : h("Badge", { tone: CHECKS_TONE[pullRequest.checks] }, pullRequest.checks),
          ]),
      }),
      rows.length > MAX_ROWS
        ? h("Text", { tone: "muted" }, `${rows.length - MAX_ROWS} more pull requests.`)
        : null,
      unreadLine,
      git.truncated
        ? h("Text", { tone: "muted" }, "More projects or pull requests exist than fit here.")
        : null,
    );
  });
}
