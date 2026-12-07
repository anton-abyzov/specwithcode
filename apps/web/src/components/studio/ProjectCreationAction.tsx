import { useId } from "react";
import { Button } from "../ui/button";
import type { NewProjectKind } from "../../studio/projectCreation";
import type { NewProjectFailure } from "../../hooks/useNewProject";

/**
 * Stays visible while the project form scrolls, with the next required step,
 * or why the last create failed, said here next to its button (1642).
 */
export function ProjectCreationAction({
  kind,
  hasName,
  hasFolder,
  canCreate,
  connected,
  busy,
  failure = null,
  folderProblem = null,
  withoutFolder = false,
  onCreate,
}: {
  kind: NewProjectKind;
  hasName: boolean;
  hasFolder: boolean;
  canCreate: boolean;
  connected: boolean;
  busy: boolean;
  /** The last create's failure, until the name, folder or machine changes. */
  failure?: NewProjectFailure | null;
  /** Why the machine cannot use the chosen folder. */
  folderProblem?: string | null;
  /** The project starts with no folder (1646): the folder neither enables nor blocks Create. */
  withoutFolder?: boolean;
  onCreate: () => void;
}) {
  const hintId = useId();
  const needsFolder = kind === "code" && !withoutFolder;
  const blockedByFolder = needsFolder && folderProblem !== null;
  const ready =
    hasName && (!needsFolder || hasFolder) && canCreate && connected && !blockedByFolder;
  const hint = busy
    ? "Creating your project…"
    : !connected
      ? "Connect the selected machine to continue."
      : !canCreate
        ? "This connection needs permission to create projects."
        : !hasName
          ? "Enter a project name at the top."
          : needsFolder && !hasFolder
            ? "Open the folder for the project under Project location."
            : blockedByFolder
              ? "Choose another folder under Project location."
              : "Ready. Press Enter or click Create project.";
  const showFailure = failure !== null && !busy;
  return (
    <div
      className="shrink-0 border-t border-border px-4 py-3"
      role="region"
      aria-label="Create project"
    >
      {showFailure ? (
        <div
          role="alert"
          data-slot="project-create-failure"
          className="mb-2 flex flex-wrap items-start gap-2 text-sm text-destructive-foreground"
        >
          <p id={hintId} className="min-w-0 flex-1 break-words">
            <span className="font-medium">Could not create the project.</span> {failure.message}
          </p>
          {failure.installGit ? (
            <Button variant="outline" size="xs" onClick={failure.installGit}>
              Install Git
            </Button>
          ) : null}
        </div>
      ) : (
        <p id={hintId} role="status" className="mb-2 text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      <Button
        className="w-full"
        disabled={!ready || busy}
        aria-describedby={hintId}
        onClick={onCreate}
      >
        {busy ? "Creating…" : kind === "personal" ? "Create personal assistant" : "Create project"}
      </Button>
    </div>
  );
}
