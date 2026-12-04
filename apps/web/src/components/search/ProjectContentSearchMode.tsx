import { lazy, Suspense, useState } from "react";

import { CommandPaletteContent } from "../CommandPaletteContent";

const ProjectContentSearchDialog = lazy(() =>
  import("./ProjectContentSearchDialog").then((module) => ({
    default: module.ProjectContentSearchDialog,
  })),
);

/**
 * The command palette's project content search. The dialog loads on first use;
 * meanwhile a plain search field takes the typing, and what was typed becomes the
 * dialog's first query, so no keystroke is lost on a cold open.
 */
export function ProjectContentSearchMode(props: {
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [typed, setTyped] = useState("");
  return (
    <Suspense
      fallback={
        <CommandPaletteContent
          aria-label="Search project contents"
          escapeLabel="Back"
          footerActionLabel="Open file"
          inputProps={{ placeholder: "Search project contents…" }}
          mode="none"
          onValueChange={setTyped}
          panelSize="fill"
          testId="project-content-search-loading"
          value={typed}
        >
          {null}
        </CommandPaletteContent>
      }
    >
      <ProjectContentSearchDialog onOpenChange={props.onOpenChange} initialQuery={typed} />
    </Suspense>
  );
}
