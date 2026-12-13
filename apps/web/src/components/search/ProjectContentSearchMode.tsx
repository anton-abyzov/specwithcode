import { useState } from "react";

import { useTx } from "../../i18n";
import { CommandPaletteContent } from "../CommandPaletteContent";
import { FeatureLoading, FeatureSlot, lazyFeature } from "../LazyFeature";

const ProjectContentSearchDialog = lazyFeature(() =>
  import("./ProjectContentSearchDialog").then((module) => module.ProjectContentSearchDialog),
);

/**
 * The command palette's project content search. The dialog loads on first use;
 * meanwhile a plain search field takes the typing, and what was typed becomes the
 * dialog's first query, so no keystroke is lost on a cold open. A slow load shows
 * a spinner where the results go; a failed one shows Try again there.
 */
export function ProjectContentSearchMode(props: {
  readonly onOpenChange: (open: boolean) => void;
}) {
  const tx = useTx();
  const [typed, setTyped] = useState("");
  return (
    <FeatureSlot
      feature={ProjectContentSearchDialog}
      placement="inline"
      onDismiss={() => props.onOpenChange(false)}
      loading={
        <CommandPaletteContent
          aria-label={tx("Search project contents")}
          escapeLabel={tx("Back")}
          footerActionLabel={tx("Open file")}
          inputProps={{ placeholder: tx("Search project contents…") }}
          mode="none"
          onValueChange={setTyped}
          panelSize="fill"
          testId="project-content-search-loading"
          value={typed}
        >
          <FeatureLoading placement="inline" />
        </CommandPaletteContent>
      }
    >
      <ProjectContentSearchDialog onOpenChange={props.onOpenChange} initialQuery={typed} />
    </FeatureSlot>
  );
}
