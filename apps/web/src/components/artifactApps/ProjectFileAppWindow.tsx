/**
 * The window of a project .html file installed as an app (1776). It reads the
 * file where the Artifacts tab does, the project's folder on its machine, and
 * shows it in the locked page frame: no scripts of the page's own, no requests
 * out, never top-level. A file app holds no desktop powers.
 */
import {
  type AssetResource,
  type DesktopArtifactApp,
  EnvironmentId,
  ProjectId,
} from "@specweave-studio/contracts";
import { useEffect, useMemo, useState } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { useTx } from "~/i18n";
import { useUnreachableEnvironmentIds } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { projectWorkspace } from "~/studio/projectWorkspace";

import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { callArtifactAppPermissions } from "./artifactAppPowerMessages";
import { PROJECT_FILE_PLACEHOLDER_ID, projectFileFrameUrl } from "./projectFileApp";

export function ProjectFileAppWindow(props: {
  readonly app: DesktopArtifactApp & { readonly source: NonNullable<DesktopArtifactApp["source"]> };
}) {
  const tx = useTx();
  const { app } = props;
  const environmentId = EnvironmentId.make(app.environmentId);
  const library = useEnvironmentQuery(
    projectWorkspace.library({
      environmentId,
      input: { projectId: ProjectId.make(app.source.projectId) },
    }),
  );
  const unreachable = useUnreachableEnvironmentIds().has(environmentId);
  const workspaceRoot = library.data?.workspaceRoot ?? null;
  const resource = useMemo<AssetResource | null>(
    () =>
      workspaceRoot === null
        ? null
        : { _tag: "draft-workspace-file", cwd: workspaceRoot, path: app.source.path },
    [app.source.path, workspaceRoot],
  );
  const asset = useAssetUrlState(environmentId, resource);
  const src = asset._tag === "Success" ? projectFileFrameUrl(asset.url) : null;
  // The shell is told the address first: it holds the frame there and nowhere else.
  const [opened, setOpened] = useState<string | null>(null);
  useEffect(() => {
    if (src === null) return;
    let cancelled = false;
    void callArtifactAppPermissions({
      action: "open",
      attachmentId: PROJECT_FILE_PLACEHOLDER_ID,
      url: src,
    }).then(() => {
      if (!cancelled) setOpened(src);
    });
    return () => {
      cancelled = true;
      // The shell forgets the address on close, so the frame waits for the next open's answer.
      setOpened(null);
      void callArtifactAppPermissions({ action: "close" });
    };
  }, [src]);

  if (src !== null && opened === src) {
    return (
      <iframe
        title={app.name}
        src={src}
        // The same sandbox as a thread's page; the server's policy also keeps the page's scripts off.
        sandbox="allow-scripts allow-forms"
        referrerPolicy="no-referrer"
        className="min-h-0 w-full flex-1 border-0 bg-white"
      />
    );
  }
  const gone = asset._tag === "Failure" || library.error !== null;
  const title = unreachable
    ? tx("This file's machine is not available")
    : gone
      ? tx("This file is no longer in its project")
      : tx("Loading…");
  const description = unreachable
    ? tx("Its machine may be offline. Open Persi to check.")
    : gone
      ? tx("It was moved or deleted. Install it again from the project's Artifacts.")
      : null;
  return (
    <Empty className="min-h-0 flex-1" role={gone || unreachable ? undefined : "status"}>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
    </Empty>
  );
}
