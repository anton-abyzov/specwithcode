import { ChevronRightIcon, FolderIcon } from "lucide-react";

/** What a machine with no folder attached shows in place of a path (1700). */
export const NO_FOLDER_LABEL = "No folder · app-managed workspace";

/** Compact at rest; the exact path remains selectable and keyboard accessible. */
export function ProjectLocation({ path }: { path: string | null }) {
  if (path === null)
    return (
      <span className="project-location">
        <FolderIcon size={14} aria-hidden="true" />
        <span>{NO_FOLDER_LABEL}</span>
      </span>
    );
  const folder =
    path
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .pop() || path;
  return (
    <details className="project-location">
      <summary aria-label={`Folder location: ${path}`}>
        <FolderIcon size={14} aria-hidden="true" />
        <span>{folder}</span>
        <ChevronRightIcon className="project-location-chevron" size={14} aria-hidden="true" />
      </summary>
      <code tabIndex={0} aria-label="Full folder path">
        {path}
      </code>
    </details>
  );
}
