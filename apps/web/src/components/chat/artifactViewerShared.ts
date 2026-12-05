import { mediaFileReference } from "@specweave-studio/client-runtime/media-reference";
import type { AssetResource, ScopedThreadRef } from "@specweave-studio/contracts";

import { readLocalApi } from "~/localApi";
import type { ThreadFileArtifact, ThreadRenderArtifact } from "~/threadArtifacts";

/**
 * What the thread's artifact list and the artifact viewer share. The viewer
 * loads on first open, so these stay small and free of its previews.
 */
export type ViewableArtifact = ThreadFileArtifact | ThreadRenderArtifact;

export function extensionBadge(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1, dot + 5).toUpperCase() : "FILE";
}

export function openExternally(url: string) {
  const api = readLocalApi();
  if (api) void api.shell.openExternal(url);
  else window.open(url, "_blank", "noopener,noreferrer");
}

export function artifactResource(
  threadRef: ScopedThreadRef,
  artifact: ViewableArtifact,
  cwd?: string,
): AssetResource | null {
  if (artifact.kind === "html" && "attachmentId" in artifact) {
    return {
      _tag: "attachment",
      attachmentId: artifact.attachmentId,
      fileName: artifact.name,
      mimeType: "text/html",
      disposition: "inline",
    };
  }
  if (!("meta" in artifact)) return null;
  // A page inside the project loads its siblings. One outside is a host file.
  if (
    artifact.kind === "html" &&
    cwd !== undefined &&
    mediaFileReference(artifact.meta.filePath, cwd).relativePath !== undefined
  ) {
    return { _tag: "workspace-file", threadId: threadRef.threadId, path: artifact.meta.filePath };
  }
  // Host media streams through the server, with ranges for seeking, so it
  // plays the same in the desktop app, a browser and on a remote host.
  return ["image", "video", "audio", "html", "pdf"].includes(artifact.kind)
    ? { _tag: "media-file", threadId: threadRef.threadId, path: artifact.meta.filePath }
    : null;
}
