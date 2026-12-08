import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";
import { useParams } from "@tanstack/react-router";
import { FolderPlusIcon } from "lucide-react";
import { useCallback } from "react";

import { ATTACH_FOLDER_ACTION } from "../../studio/folderlessProjects";
import { openProjectSettings } from "../../studio/projectSettingsRequests";
import { cn } from "../../lib/utils";
import { findLogicalProjectKey } from "../chat/TimelineDetailMenu";
import { useSettingsProjectGroups } from "../settings/useSettingsProjectGroups";
import { Button } from "../ui/button";
import { ProjectPaneBar, type ProjectPaneBarProps } from "./shell/ProjectPaneBar";

/**
 * A calm empty state for a view that reads the project's folder, in a project
 * with no folder (1646). Attach opens Project settings > Environment > Where it runs,
 * which attaches one with the same check as a folder change.
 */
export function AttachFolderEmptyState({
  title,
  body,
  onAttach,
  disabled = false,
  className,
}: {
  title: string;
  body: string;
  /** Null where the folder cannot be attached from here; the words still say how. */
  onAttach: (() => void) | null;
  disabled?: boolean;
  className?: string | undefined;
}) {
  return (
    <div
      role="status"
      data-slot="attach-folder-empty"
      className={cn(
        "flex flex-col items-center justify-center gap-2 px-5 py-8 text-center",
        className,
      )}
    >
      <FolderPlusIcon className="size-5 text-muted-foreground" aria-hidden />
      <p className="text-lg font-semibold text-foreground">{title}</p>
      <p className="max-w-sm text-compact text-muted-foreground">{body}</p>
      {onAttach ? (
        <Button variant="outline" size="sm" disabled={disabled} onClick={onAttach}>
          <FolderPlusIcon aria-hidden />
          {ATTACH_FOLDER_ACTION}
        </Button>
      ) : null}
    </div>
  );
}

/** A project pane (Board, Artifacts, Library) in a project with no folder: its bar, then the empty state. */
export function FolderlessPane({
  tab,
  bar,
  title,
  body,
  onAttach,
  disabled,
}: {
  tab: "board" | "artifacts" | "library";
  bar: ProjectPaneBarProps;
  title: string;
  body: string;
  onAttach: (() => void) | null;
  disabled: boolean;
}) {
  return (
    <>
      <ProjectPaneBar {...bar} />
      <div
        className="sws-threads-body"
        id={`sws-pane-${tab}`}
        role="tabpanel"
        aria-labelledby={`sws-pane-tab-${tab}`}
      >
        <AttachFolderEmptyState title={title} body={body} onAttach={onAttach} disabled={disabled} />
      </div>
    </>
  );
}

/**
 * Opens Project settings at the project folder row for this project, over the page in
 * view (a thread keeps its place). The key is found the way the Project settings
 * shortcut finds it, so the in-place dialog opens on the same project. Null until the
 * project is known.
 */
export function useAttachProjectFolder(
  project: Pick<EnvironmentProject, "environmentId" | "id"> | null | undefined,
) {
  const groups = useSettingsProjectGroups();
  const routeProjectKey = useParams({
    strict: false,
    select: (params) => params.projectKey ?? null,
  });
  const projectKey = project
    ? findLogicalProjectKey(groups, { environmentId: project.environmentId, projectId: project.id })
    : null;
  const attach = useCallback(() => {
    if (projectKey === null) return;
    openProjectSettings(routeProjectKey, projectKey, { tab: "environment", row: "project-folder" });
  }, [projectKey, routeProjectKey]);
  return projectKey === null ? null : attach;
}

/** The empty state for a view of one project's thread, with Attach opening that project's settings. */
export function ProjectAttachFolderEmptyState({
  project,
  title,
  body,
  className,
}: {
  project: Pick<EnvironmentProject, "environmentId" | "id">;
  title: string;
  body: string;
  className?: string | undefined;
}) {
  const attach = useAttachProjectFolder(project);
  return (
    <AttachFolderEmptyState title={title} body={body} onAttach={attach} className={className} />
  );
}
