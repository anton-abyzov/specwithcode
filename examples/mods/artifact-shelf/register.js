// Shows what the session open in this window produced (files, pages,
// documents and links), grouped by kind with a count per kind. It reads
// titles and kinds of the open session only, and it cannot open an artifact.
export function register(on) {
  const MAX_ROWS = 40;
  let shelf = { threads: [], truncated: false };

  const clip = (text, max) => {
    const value = String(text ?? "");
    return value.length > max ? `${value.slice(0, max - 1)}…` : value;
  };
  const KIND_NAMES = {
    image: "Image",
    video: "Video",
    audio: "Audio",
    html: "Page",
    markdown: "Document",
    pdf: "PDF",
    sheet: "Sheet",
    whiteboard: "Whiteboard",
    form: "Form",
    code: "Code",
    file: "File",
    link: "Link",
    native: "App document",
  };
  const kindName = (kind) => KIND_NAMES[kind] ?? clip(kind, 24);

  on("app.start", ($, e, next) => {
    $.command.register({
      name: "artifact-shelf",
      description: "Show what the open session produced",
    });
    return next(e);
  });

  on("artifacts.changed", ($, e, next) => {
    shelf = { threads: Array.isArray(e.threads) ? e.threads : [], truncated: e.truncated };
    return next(e);
  });

  on("command.run", { name: "artifact-shelf" }, ($) =>
    $.ui.open({ id: "shelf", title: "Artifact shelf" }),
  );

  on("ui.render", { component: "Pane", requestId: "shelf" }, () => {
    const thread = shelf.threads[0];
    if (thread === undefined)
      return h(
        "Text",
        { tone: "muted" },
        "Open a session in this window and what it produced shows here.",
      );
    if (thread.artifacts.length === 0)
      return h(
        "Box",
        { gap: 1 },
        h("Text", { tone: "strong" }, clip(thread.thread, 80)),
        h("Text", { tone: "muted" }, "This session has not produced a file, page or link yet."),
      );
    // Kinds in the order they first appear, which is newest first.
    const kinds = [...new Set(thread.artifacts.map((artifact) => artifact.kind))];
    const rows = kinds.flatMap((kind) =>
      thread.artifacts.filter((artifact) => artifact.kind === kind),
    );
    return h(
      "Box",
      { gap: 2 },
      h("Text", { tone: "strong" }, clip(thread.thread, 80)),
      h(
        "Box",
        { direction: "row", gap: 1 },
        kinds
          .slice(0, 13)
          .map((kind) =>
            h(
              "Badge",
              { tone: "muted" },
              `${thread.artifacts.filter((artifact) => artifact.kind === kind).length} ${kindName(kind)}`,
            ),
          ),
      ),
      h("Table", {
        columns: ["Kind", "Title"],
        rows: rows
          .slice(0, MAX_ROWS)
          .map((artifact) => [h("Badge", {}, kindName(artifact.kind)), clip(artifact.title, 100)]),
      }),
      rows.length > MAX_ROWS
        ? h("Text", { tone: "muted" }, `${rows.length - MAX_ROWS} more not shown.`)
        : null,
      shelf.threads.length > 1
        ? h(
            "Text",
            { tone: "muted" },
            `${shelf.threads.length - 1} more open ${shelf.threads.length === 2 ? "session is" : "sessions are"} not shown.`,
          )
        : null,
      shelf.truncated
        ? h("Text", { tone: "muted" }, "The session produced more than fits here.")
        : null,
    );
  });
}
