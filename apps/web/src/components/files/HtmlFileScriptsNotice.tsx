import type { EnvironmentId } from "@specweave-studio/contracts";
import { ExternalLinkIcon } from "lucide-react";

import { useRemoteFileMachine } from "~/components/chat/fileMachines";
import { Button } from "~/components/ui/button";
import { useFileContextMenu } from "~/fileContextMenu";
import { useTx } from "~/i18n";

/** A local page the browser can open as a document: the default app opens it there. */
export function isBrowserOpenableHtmlPath(path: string): boolean {
  return /\.html?$/i.test(path);
}

/**
 * Says the preview did not run a page's scripts, and, when the app knows the
 * file, offers to open it on its machine with the default app, where its
 * scripts and relative files work as written (1849). Nothing opens until the
 * reader clicks. The path is the one the app opened, never one the page names.
 */
export function HtmlFileScriptsNotice(props: {
  readonly file?: { readonly environmentId: EnvironmentId; readonly filePath: string } | undefined;
}) {
  const tx = useTx();
  return (
    <div
      role="status"
      data-html-scripts-notice=""
      className="flex shrink-0 items-center gap-2 border-b border-warning/20 bg-warning-surface px-3 py-1.5 text-2xs text-warning-foreground"
    >
      <span className="min-w-0 flex-1">
        {tx("Preview only: this page's scripts don't run here.")}
      </span>
      {props.file === undefined ? null : (
        <OpenInBrowserButton
          environmentId={props.file.environmentId}
          filePath={props.file.filePath}
        />
      )}
    </div>
  );
}

function OpenInBrowserButton(props: {
  readonly environmentId: EnvironmentId;
  readonly filePath: string;
}) {
  const tx = useTx();
  const files = useFileContextMenu(props.environmentId);
  const remote = useRemoteFileMachine(props.environmentId);
  if (!files.capabilities.canOpenDefault || !isBrowserOpenableHtmlPath(props.filePath)) return null;
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      onClick={() =>
        void files.activate("open", {
          environmentId: props.environmentId,
          hostPath: props.filePath,
        })
      }
    >
      <ExternalLinkIcon aria-hidden />
      {remote === null
        ? tx("Open in browser")
        : tx("Open in browser on {machine}", { machine: remote.name })}
    </Button>
  );
}
