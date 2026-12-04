import type { EnvironmentId, ScopedThreadRef } from "@specweave-studio/contracts";
import { FileTextIcon } from "lucide-react";
import { useMemo } from "react";

import { useTx } from "../../i18n";
import { PINNED_PAGE_MISSING_TEXT, pinnedPageState, type PageSurface } from "../../pinnedPages";
import { useFilesystemReadAccess } from "~/state/filesystem";

import { HtmlRenderDocument, type HtmlRenderFileTarget } from "../files/BrowserDocumentFrame";
import { Button } from "../ui/button";
import { useHtmlRenderSrc } from "./HtmlRenderFrame";

/** The tab-strip icon of a pinned page. */
export function PinnedPageTabIcon() {
  return <FileTextIcon className="size-3 shrink-0" />;
}

/**
 * A pinned page in the right panel. It uses the transcript's frame component
 * with the same sandbox and content policy: no stage powers (sound,
 * fullscreen), and the frame keeps the address of this attachment, so it
 * cannot move to another version. Evidence links work only for a page of the
 * panel's own thread, as in the transcript.
 */
export function PinnedPageTab(props: {
  readonly environmentId: EnvironmentId;
  readonly surface: PageSurface;
  readonly threadRef: ScopedThreadRef;
  readonly cwd?: string | null | undefined;
  readonly onClose: () => void;
}) {
  const tx = useTx();
  const { attachmentId, title } = props.surface.reference;
  const { src, failed } = useHtmlRenderSrc(props.environmentId, attachmentId, title);
  const { canReadFiles } = useFilesystemReadAccess(props.environmentId);
  const ownThread = props.surface.threadId === props.threadRef.threadId;
  const fileTarget = useMemo<HtmlRenderFileTarget | undefined>(
    () =>
      ownThread && props.cwd
        ? { threadRef: props.threadRef, cwd: props.cwd, canReadFiles }
        : undefined,
    [ownThread, props.threadRef, props.cwd, canReadFiles],
  );
  const state = pinnedPageState({ src, failed });
  if (state === "missing") {
    return (
      <div
        className="flex h-full w-full min-w-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
        data-pinned-page-missing={attachmentId}
      >
        <p className="text-sm text-muted-foreground">{tx(PINNED_PAGE_MISSING_TEXT)}</p>
        <Button variant="outline" size="sm" onClick={props.onClose}>
          {tx("Close")}
        </Button>
      </div>
    );
  }
  return (
    <div
      className="flex h-full w-full min-h-0 min-w-0 flex-1 flex-col"
      data-pinned-page={attachmentId}
    >
      {src !== null ? (
        // Keyed by attachment: a different page is a new frame, never a navigation of this one.
        <HtmlRenderDocument
          key={attachmentId}
          src={src}
          title={title}
          className="block min-h-0 w-full flex-1"
          fileTarget={fileTarget}
        />
      ) : (
        <p className="p-6 text-sm text-muted-foreground" role="status">
          {tx("Loading page…")}
        </p>
      )}
    </div>
  );
}
