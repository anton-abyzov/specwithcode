import type { EnvironmentId, ScopedThreadRef } from "@specweave-studio/contracts";
import { htmlRenderFileName } from "@specweave-studio/shared/htmlRender";
import { FileTextIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { useTx } from "../../i18n";
import { PINNED_PAGE_MISSING_TEXT, pinnedPageState, type PageSurface } from "../../pinnedPages";
import { useAssetUrlRefresh } from "~/assets/assetUrls";
import { useFilesystemReadAccess } from "~/state/filesystem";
import { usePreparedConnection } from "~/state/session";

import { HtmlRenderDocument, type HtmlRenderFileTarget } from "../files/BrowserDocumentFrame";
import { Button } from "../ui/button";
import { useHtmlRenderSrc } from "./HtmlRenderFrame";

/** The tab-strip icon of a pinned page. */
export function PinnedPageTabIcon() {
  return <FileTextIcon className="size-3 shrink-0" />;
}

/** As the focused reader does: the frame takes the page's height, up to this. */
const MAX_DOCUMENT_HEIGHT = 50_000;

/**
 * Asks the server for a fresh link once, when the tab opens. A cached link can
 * outlive a deleted attachment, and the frame would then show the server's raw
 * "404 Not Found"; the answer here is what tells a missing page from a good one
 * (see `pinnedPageState`).
 */
function usePageCheck(environmentId: EnvironmentId, attachmentId: string, title: string) {
  const fileName = htmlRenderFileName(title);
  const resource = useMemo(
    () => ({
      _tag: "attachment" as const,
      attachmentId,
      fileName,
      mimeType: "text/html",
      disposition: "inline" as const,
    }),
    [attachmentId, fileName],
  );
  const ask = useAssetUrlRefresh(environmentId, resource);
  // Right after a restart the tab can open before its server is connected; asking then gets no
  // answer at all, so the check waits for the connection instead of recording that non-answer.
  const connected = usePreparedConnection(environmentId)._tag === "Some";
  const [check, setCheck] = useState<{ url: string | null } | { error: unknown }>();
  useEffect(() => {
    if (!connected || check !== undefined) return;
    let current = true;
    ask().then(
      (url) => {
        if (current) setCheck({ url });
      },
      (error: unknown) => {
        if (current) setCheck({ error });
      },
    );
    return () => {
      current = false;
    };
  }, [ask, check, connected]);
  return check;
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
  const [attempt, setAttempt] = useState(0);
  // A retry starts the page afresh: a new link, a new reason.
  return <PinnedPageBody key={attempt} {...props} onRetry={() => setAttempt((n) => n + 1)} />;
}

function PinnedPageBody(
  props: Parameters<typeof PinnedPageTab>[0] & { readonly onRetry: () => void },
) {
  const tx = useTx();
  const { attachmentId, title, height } = props.surface.reference;
  const { src, failed } = useHtmlRenderSrc(props.environmentId, attachmentId, title);
  const check = usePageCheck(props.environmentId, attachmentId, title);
  const { canReadFiles } = useFilesystemReadAccess(props.environmentId);
  const ownThread = props.surface.threadId === props.threadRef.threadId;
  const fileTarget = useMemo<HtmlRenderFileTarget | undefined>(
    () =>
      ownThread && props.cwd
        ? { threadRef: props.threadRef, cwd: props.cwd, canReadFiles }
        : undefined,
    [ownThread, props.threadRef, props.cwd, canReadFiles],
  );
  const [contentHeight, setContentHeight] = useState<number>();
  const state = pinnedPageState({ src, failed, check });
  const pageSrc = src ?? (check !== undefined && "url" in check ? check.url : null);
  if (state === "missing" || state === "unavailable") {
    return (
      <div
        className="flex h-full w-full min-w-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
        data-pinned-page-missing={state === "missing" ? attachmentId : undefined}
        data-pinned-page-unavailable={state === "unavailable" ? attachmentId : undefined}
      >
        <p className="text-sm text-muted-foreground">
          {state === "missing" ? tx(PINNED_PAGE_MISSING_TEXT) : `Unable to load ${title}`}
        </p>
        <div className="flex gap-2">
          {state === "unavailable" ? (
            <Button variant="outline" size="sm" onClick={props.onRetry}>
              {tx("Try again")}
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={props.onClose}>
            {tx("Close")}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div
      className="h-full w-full min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain px-4 pt-4 pb-16"
      data-pinned-page={attachmentId}
    >
      {state === "ready" && pageSrc !== null ? (
        // At least the panel's height: an unmeasured page fills the tab, a long one scrolls.
        <div
          className="html-report-document"
          style={{
            height: Math.min(MAX_DOCUMENT_HEIGHT, contentHeight ?? height),
            minHeight: "100%",
          }}
        >
          {/* Keyed by attachment: a different page is a new frame, never a navigation of this one. */}
          <HtmlRenderDocument
            key={attachmentId}
            src={pageSrc}
            title={title}
            className="block size-full"
            onContentHeight={setContentHeight}
            fileTarget={fileTarget}
          />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground" role="status">
          {tx("Loading page…")}
        </p>
      )}
    </div>
  );
}
