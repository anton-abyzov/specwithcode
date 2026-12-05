import type { EnvironmentId } from "@specweave-studio/contracts";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { isWebUrl } from "../../../browser/browserLinkTarget";
import { useOpenLink } from "../../../browser/useOpenLink";
import { artifactFileEnvironment } from "../../../studio/artifactPreview";
import type { ProjectArtifact, ProjectArtifactApp } from "../../../studio/projectArtifacts";
import { designRoute } from "../../design/gallery/designLinks";
import { FeatureSlot, lazyFeature } from "../../LazyFeature";
import { toastManager } from "../../ui/toast";
import type { LibraryViewerFile } from "./LibraryFileViewer";

// Loaded on first open: the viewer brings document renderers the shelf itself never needs.
const LibraryFileViewer = lazyFeature(() =>
  import("./LibraryFileViewer").then((module) => module.LibraryFileViewer),
);

/**
 * Opens an artifact where it belongs: a design in its editor, a file in the
 * app's viewer, a link in the browser. Returns the viewer to
 * render beside the caller.
 */
export function useArtifactOpener(
  environmentId: EnvironmentId,
  workspaceRoot: string,
  /** Where the viewer says the file was opened from: "Artifacts" or "Library". */
  origin?: string,
) {
  const router = useRouter();
  const openLink = useOpenLink(null);
  const [opened, setOpened] = useState<{
    file: LibraryViewerFile;
    files: LibraryViewerFile[];
    /** The machine that has the file. */
    environmentId: EnvironmentId;
    /** A thread's worktree for a file not yet in the project. */
    root: string | null;
  } | null>(null);
  const open = (artifact: ProjectArtifact, siblings: ReadonlyArray<ProjectArtifact> = []) => {
    if (artifact.app) {
      openInstalledApp(artifact.app);
      return;
    }
    if (artifact.design) {
      const ref = artifact.design.ref;
      if (ref.owner.kind !== "project") return;
      void router.navigate(
        designRoute({ kind: "project", projectId: ref.owner.projectId }, ref.designId),
      );
      return;
    }
    if (artifact.path !== null && !artifact.missing) {
      const asFile = (item: ProjectArtifact): LibraryViewerFile => ({
        path: item.path!,
        name: item.title,
        modifiedAt: item.updatedAt === null ? undefined : new Date(item.updatedAt).toISOString(),
      });
      const fileEnvironment = artifactFileEnvironment(artifact, environmentId);
      // The viewer steps through files of one folder: the project's, or this worktree's.
      const files = siblings
        .filter(
          (item) =>
            item.path !== null &&
            !item.missing &&
            item.design === null &&
            item.root === artifact.root &&
            artifactFileEnvironment(item, environmentId) === fileEnvironment,
        )
        .map(asFile);
      const file = asFile(artifact);
      setOpened({
        file,
        files: files.some((item) => item.path === file.path) ? files : [file],
        environmentId: fileEnvironment,
        root: artifact.root,
      });
      return;
    }
    if (artifact.url !== null && !artifact.missing && isWebUrl(artifact.url)) {
      void openLink(artifact.url).catch(() => undefined);
    }
  };
  /** A file of the project by its path, such as a whiteboard just created. */
  const openPath = (path: string, name: string) =>
    setOpened({ file: { path, name }, files: [{ path, name }], environmentId, root: null });
  const viewer = opened ? (
    <FeatureSlot feature={LibraryFileViewer} placement="overlay" onDismiss={() => setOpened(null)}>
      <LibraryFileViewer
        environmentId={opened.environmentId}
        workspaceRoot={opened.root ?? workspaceRoot}
        files={opened.files}
        path={opened.file.path}
        onPath={(path) =>
          setOpened((current) =>
            current
              ? {
                  ...current,
                  file: current.files.find((item) => item.path === path) ?? { path, name: path },
                }
              : current,
          )
        }
        onClose={() => setOpened(null)}
        origin={origin}
      />
    </FeatureSlot>
  ) : null;
  return { open, openPath, viewer };
}

/**
 * Opens an installed page app. Asking the shell to install the same page
 * (machine, thread, title) again opens the existing app with no dialog.
 */
const openingApps = new Set<string>();

function openInstalledApp(app: ProjectArtifactApp): void {
  const install =
    typeof window === "undefined" ? undefined : window.desktopBridge?.installArtifactApp;
  // A second click while the shell is still opening it (or asking to reinstall) does nothing.
  if (!install || openingApps.has(app.installId)) return;
  openingApps.add(app.installId);
  const failed = (description: string) =>
    toastManager.add({ type: "error", title: `Could not open ${app.name}`, description });
  void install({
    environmentId: app.environmentId,
    threadId: app.threadId,
    attachmentId: app.attachmentId,
    title: app.title,
  })
    .then((result) => {
      if (result.status === "failed") failed(result.message);
    })
    .catch((error: unknown) => failed(error instanceof Error ? error.message : String(error)))
    .finally(() => openingApps.delete(app.installId));
}
