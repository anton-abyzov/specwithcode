// One pane for the start of the day, in four short sections: sessions that
// need you, pull requests whose checks fail, blocked SpecWeave tasks, and how
// full your usage limits are. Each section shows a count and its top three
// rows. It shows the state right now, not what changed overnight.
export function register(on) {
  const TOP = 3;
  const CLOSED = new Set(["completed", "abandoned", "archived", "cancelled", "closed"]);
  let threads = [];
  let git = { projects: [] };
  let usage = { providers: [] };
  let increments = [];
  let notice = null;

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const toneOf = (percent) => (percent >= 90 ? "danger" : percent >= 70 ? "warning" : "success");
  const more = (total) =>
    total > TOP ? h("Text", { tone: "muted" }, `and ${total - TOP} more`) : null;
  const section = (title, count, tone, body) =>
    h(
      "Box",
      { gap: 1 },
      h(
        "Box",
        { direction: "row", gap: 2 },
        h("Text", { tone: "strong" }, title),
        h("Badge", { tone: count > 0 ? tone : "muted" }, String(count)),
      ),
      body,
    );

  on("app.start", ($, e, next) => {
    $.command.register({ name: "morning-brief", description: "Show the morning brief" });
    return next(e);
  });
  on("threads.changed", ($, e, next) => {
    threads = Array.isArray(e.threads) ? e.threads : [];
    notice = null;
    return next(e);
  });
  on("git.changed", ($, e, next) => {
    git = { projects: Array.isArray(e.projects) ? e.projects : [] };
    return next(e);
  });
  on("usage.changed", ($, e, next) => {
    usage = { providers: Array.isArray(e.providers) ? e.providers : [] };
    return next(e);
  });
  on("specweave.changed", ($, e, next) => {
    increments = Array.isArray(e.increments) ? e.increments : [];
    return next(e);
  });

  on("command.run", { name: "morning-brief" }, ($) =>
    $.ui.open({ id: "brief", title: "Morning brief" }),
  );

  on("ui.render", { component: "Pane", requestId: "brief" }, ($) => {
    const waiting = threads.filter((thread) => thread.attention !== null);
    const failing = git.projects.flatMap((project) =>
      project.pullRequests
        .filter((pullRequest) => pullRequest.state === "open" && pullRequest.checks === "failing")
        .map((pullRequest) => ({ project: project.project, pullRequest })),
    );
    const blocked = increments
      .filter((increment) => !CLOSED.has(increment.status))
      .flatMap((increment) =>
        increment.tasks
          .filter((task) => task.status === "blocked")
          .map((task) => ({ increment, task })),
      );
    // A signed-out provider's last readings are old, so they are left out.
    const limits = usage.providers
      .filter((provider) => provider.signedIn !== false && provider.usedPercent !== null)
      .sort((a, b) => b.usedPercent - a.usedPercent);
    // Like the other sections, the count is what the section lists; it turns
    // amber once a limit is at 70% or more.
    const high = limits.some((provider) => provider.usedPercent >= 70);

    return h(
      "Box",
      { gap: 4 },
      section(
        "Needs you",
        waiting.length,
        "warning",
        waiting.length === 0
          ? h("Text", { tone: "muted" }, "No session is waiting on you.")
          : [
              waiting.slice(0, TOP).map((thread) =>
                h(
                  "Box",
                  { direction: "row", gap: 2 },
                  h(
                    "Button",
                    {
                      variant: "outline",
                      onPress: async () => {
                        try {
                          await $.threads.open(thread.id);
                        } catch {
                          notice = "That session could not be opened.";
                        }
                      },
                    },
                    "Open",
                  ),
                  h("Text", {}, clip(thread.title, 60)),
                  h("Text", { tone: "muted" }, clip(thread.state, 40)),
                ),
              ),
              more(waiting.length),
              notice === null ? null : h("Text", { tone: "warning" }, notice),
            ],
      ),
      section(
        "Failing checks",
        failing.length,
        "danger",
        failing.length === 0
          ? h("Text", { tone: "muted" }, "No open pull request has failing checks.")
          : [
              h("Table", {
                columns: ["Pull request", "Project"],
                rows: failing
                  .slice(0, TOP)
                  .map(({ project, pullRequest }) => [
                    `#${pullRequest.number} ${clip(pullRequest.title, 60)}`,
                    clip(project, 24),
                  ]),
              }),
              more(failing.length),
            ],
      ),
      section(
        "Blocked tasks",
        blocked.length,
        "danger",
        blocked.length === 0
          ? h("Text", { tone: "muted" }, "No task in an open increment is blocked.")
          : [
              h("Table", {
                columns: ["Task", "Reason"],
                rows: blocked
                  .slice(0, TOP)
                  .map(({ increment, task }) => [
                    `${clip(increment.id.split("-")[0], 8)} ${clip(task.id, 12)} ${clip(task.title, 40)}`,
                    clip(task.note ?? "No reason given", 80),
                  ]),
              }),
              more(blocked.length),
            ],
      ),
      section(
        "Usage limits",
        limits.length,
        high ? "warning" : "default",
        limits.length === 0
          ? h("Text", { tone: "muted" }, "No signed-in provider has a usage reading yet.")
          : [
              limits.slice(0, TOP).map((provider) =>
                h("Progress", {
                  value: provider.usedPercent / 100,
                  label: `${clip(provider.name, 40)}: ${Math.round(provider.usedPercent)}% of its fullest limit`,
                  tone: toneOf(provider.usedPercent),
                }),
              ),
              more(limits.length),
            ],
      ),
    );
  });
}
