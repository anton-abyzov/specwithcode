import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import { FolderMinusIcon, LoaderCircleIcon } from "lucide-react";
import { useState } from "react";

import { displayFolder } from "../../lib/displayFolder";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { DETACH_FOLDER_CONSEQUENCE } from "../../studio/folderlessProjects";

const DETACH_FAILED = "The folder was not detached. Try again.";

/** The server's refusal in its own words (busy, extra folders, the chats folder). */
export function detachRefusalText(cause: unknown): string {
  if (typeof cause === "object" && cause !== null) {
    const detail = (cause as { readonly detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim().length > 0) return detail.trim();
  }
  if (cause instanceof Error && cause.message.trim().length > 0) return cause.message.trim();
  return DETACH_FAILED;
}

/**
 * Detach folder, beside the project folder in Project settings > Environment (1646; 1721). It asks
 * first; the project keeps its threads, goal, instructions and memory, and nothing on disk
 * is deleted. A refusal (threads still running, extra folders) is said here.
 * Only for a project with a folder, on a server with `folderlessProjects`.
 */
export function ProjectFolderDetach({
  project,
  disabled,
  blockedReason = null,
  onDetached,
}: {
  project: EnvironmentProject;
  disabled: boolean;
  /** Unsaved edits elsewhere: the controls stay off while set. */
  blockedReason?: string | null;
  onDetached: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The refusal is said here, next to the button, never as a toast across the window.
  const detachFolder = useAtomCommand(projectEnvironment.detachFolder, { reportFailure: false });
  const folder = project.workspaceRoot;
  if (folder === null) return null;
  const locked = disabled || blockedReason !== null || busy;

  async function detach() {
    if (locked) return;
    setBusy(true);
    setError(null);
    const result = await detachFolder({
      environmentId: project.environmentId,
      input: { projectId: project.id },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      setError(detachRefusalText(squashAtomCommandFailure(result)));
      return;
    }
    setConfirming(false);
    onDetached();
  }

  return (
    <div data-slot="project-folder-detach">
      {confirming ? (
        <div className="project-notice" role="group" aria-label="Detach folder">
          <p>
            Detach <bdi>{displayFolder(folder)}</bdi> from this project? {DETACH_FOLDER_CONSEQUENCE}
          </p>
          <div className="project-actions">
            <button
              type="button"
              className="project-control"
              disabled={busy}
              onClick={() => {
                setConfirming(false);
                setError(null);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="project-control project-control-strong"
              disabled={locked}
              aria-busy={busy}
              onClick={() => void detach()}
            >
              {busy ? (
                <LoaderCircleIcon className="animate-spin" aria-hidden="true" />
              ) : (
                <FolderMinusIcon aria-hidden="true" />
              )}
              {busy ? "Detaching…" : "Detach folder"}
            </button>
          </div>
        </div>
      ) : (
        <div className="project-actions">
          <button
            type="button"
            className="project-control"
            disabled={locked}
            onClick={() => {
              setConfirming(true);
              setError(null);
            }}
          >
            <FolderMinusIcon aria-hidden="true" />
            Detach folder
          </button>
        </div>
      )}
      {error ? (
        <p role="alert" className="project-muted text-destructive-foreground" data-detach-refusal>
          {error}
        </p>
      ) : null}
    </div>
  );
}
