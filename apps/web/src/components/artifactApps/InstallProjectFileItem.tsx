/**
 * The Artifacts menu's "Install as app" for a project .html file (1776), or
 * nothing when the row is not one or this window cannot install.
 */
import { AppWindowIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { TranslatePhrase } from "../../i18n";
import type { ProjectArtifact } from "../../studio/projectArtifacts";
import { MenuItem } from "../ui/menu";
import { canInstallPageAsApp, installPageAsApp } from "./InstallAsAppButton";
import { installableProjectFilePath, PROJECT_FILE_PLACEHOLDER_ID } from "./projectFileApp";

export function installProjectFileMenuItem(
  artifact: ProjectArtifact,
  project: { readonly environmentId: string; readonly projectId: string },
  tx: TranslatePhrase,
): ReactNode {
  const path = installableProjectFilePath(artifact);
  if (path === null || !canInstallPageAsApp()) return null;
  return (
    <MenuItem
      onClick={() =>
        void installPageAsApp(
          {
            environmentId: project.environmentId,
            threadId: PROJECT_FILE_PLACEHOLDER_ID,
            attachmentId: PROJECT_FILE_PLACEHOLDER_ID,
            title: artifact.title,
            source: { kind: "project-file", projectId: project.projectId, path },
          },
          tx,
        )
      }
    >
      <AppWindowIcon aria-hidden className="size-4" /> {tx("Install as app")}
    </MenuItem>
  );
}
