import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useId } from "react";

/**
 * New project's Folder or repository row (1646): collapsed, the project starts
 * with no folder; expanded, today's location, SpecWeave, GitHub and Add existing
 * project choices show below it, unchanged. Only on servers with `folderlessProjects`.
 */
export function NewProjectFolderDisclosure({
  expanded,
  busy,
  onExpandedChange,
}: {
  expanded: boolean;
  busy: boolean;
  onExpandedChange: (expanded: boolean) => void;
}) {
  const descriptionId = useId();
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
  return (
    <section aria-label="Folder or repository" className="mx-4 mt-3" data-slot="project-folder-row">
      <button
        type="button"
        aria-expanded={expanded}
        aria-describedby={descriptionId}
        disabled={busy}
        onClick={() => onExpandedChange(!expanded)}
        className="flex items-center gap-1 rounded-sm text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        <Chevron className="size-4 text-muted-foreground" aria-hidden />
        Folder or repository
        <span className="font-normal text-muted-foreground">(optional)</span>
      </button>
      <p id={descriptionId} className="mt-0.5 ms-5 text-xs text-muted-foreground">
        {expanded ? (
          <>
            Choose where the project goes, or add existing code.{" "}
            <button
              type="button"
              disabled={busy}
              onClick={() => onExpandedChange(false)}
              className="font-medium text-foreground underline underline-offset-2 disabled:opacity-50"
            >
              Start without a folder
            </button>
          </>
        ) : (
          "None. The project starts without a folder; attach a folder or clone a repository anytime."
        )}
      </p>
    </section>
  );
}
