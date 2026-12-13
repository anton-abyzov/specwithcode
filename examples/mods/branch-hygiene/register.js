// Lists the projects whose branch is behind or ahead of its upstream, or is
// holding uncommitted changes. It reads each project's own folder, and
// "behind" is as of the last fetch. It opens from the palette and reports no
// sidebar count, because the sidebar does not list branches.
export function register(on) {
  let git = { projects: [], truncated: false };

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const untidy = (project) => project.behind > 0 || project.ahead > 0 || project.changedFiles > 0;

  on("app.start", ($, e, next) => {
    $.command.register({ name: "branch-hygiene", description: "Show branches that need a look" });
    return next(e);
  });

  on("git.changed", ($, e, next) => {
    git = { projects: Array.isArray(e.projects) ? e.projects : [], truncated: e.truncated };
    return next(e);
  });

  on("command.run", { name: "branch-hygiene" }, ($) =>
    $.ui.open({ id: "branches", title: "Branch hygiene" }),
  );

  on("ui.render", { component: "Pane", requestId: "branches" }, () => {
    if (git.projects.length === 0)
      return h(
        "Text",
        { tone: "muted" },
        "None of your projects on this machine is a Git repository.",
      );
    // Behind first: it is the one that grows into a conflict.
    const rows = git.projects
      .filter(untidy)
      .sort((a, b) => b.behind - a.behind || b.changedFiles - a.changedFiles || b.ahead - a.ahead);
    const clean = git.projects.length - rows.length;
    const cleanLine =
      clean > 0
        ? h(
            "Text",
            { tone: "muted" },
            `${clean} other ${clean === 1 ? "project is" : "projects are"} clean, with nothing ahead or behind.`,
          )
        : null;
    if (rows.length === 0)
      return h(
        "Text",
        { tone: "success" },
        `All ${git.projects.length} projects are clean, with nothing ahead or behind.`,
      );
    const count = (value, tone) => (value > 0 ? h("Badge", { tone }, String(value)) : "-");
    return h(
      "Box",
      { gap: 2 },
      h("Table", {
        columns: ["Project", "Branch", "Behind", "Ahead", "Changed files"],
        rows: rows.map((project) => [
          clip(project.project, 30),
          clip(project.branch ?? "detached head", 40),
          count(project.behind, "danger"),
          count(project.ahead, "default"),
          count(project.changedFiles, "warning"),
        ]),
      }),
      cleanLine,
      h(
        "Text",
        { tone: "muted" },
        "Behind and ahead are as of each project's last fetch. A branch with no upstream has neither.",
      ),
      git.truncated ? h("Text", { tone: "muted" }, "More projects exist than fit here.") : null,
    );
  });
}
