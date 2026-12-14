import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import {
  ExternalLinkIcon,
  FolderOpenIcon,
  PanelRightOpenIcon,
  RefreshCwIcon,
  SquarePenIcon,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import ChatMarkdown from "~/components/ChatMarkdown";
import { isElectron } from "~/env";
import { openLinkOutsideApp } from "~/browser/externalBrowsers";
import type { ShortcutMatchContext } from "~/keybindings";
import { openFileInFront, openPullRequestInPanel, stepOutOfViewerOverlay } from "~/lib/openInFront";
import { useRightPanelStore } from "~/rightPanelStore";
import {
  InViewerOverlay,
  type ViewerFileTarget,
  type ViewerLinkTarget,
  type ViewerPullRequestTarget,
  viewerExtensionBadge,
} from "~/viewerOverlayStore";
import {
  isAbsoluteHostPath,
  parentDirectoryForAssetCwd,
} from "@specweave-studio/client-runtime/media-source";
import { filePreviewDelimiter } from "@specweave-studio/shared/delimitedPreview";
import { filePreviewKind } from "@specweave-studio/shared/filePreview";

import {
  HtmlSourceModeProvider,
  HtmlSourceSwitch,
  LinkedFileBody,
  linkedFileKind,
  useHtmlSourceMode,
} from "../files/LinkedFileBody";
import { hostFilePreview } from "../files/hostFilePreview";
import { useProjectFileQuery } from "../files/projectFilesQueryState";
import { PullRequestDetailPanel } from "../pullRequest/PullRequestDetailPanel";
import { Button } from "../ui/button";
import { openFileFromMachine } from "./fileMachines";
import { mayBeMissing, MissingFileNotice } from "./MissingFileNotice";

function fileName(target: ViewerFileTarget): string {
  return target.path.split(/[\\/]/).filter(Boolean).at(-1) ?? target.path;
}

/** What the overlay header says about a link target: where you are now. */
export function viewerLinkHeader(target: ViewerLinkTarget): {
  readonly title: string;
  readonly kind: string;
  readonly badge: string;
  readonly detail: string | null;
} {
  if (target.kind === "file") {
    const name = fileName(target.file);
    return {
      title: name,
      kind: linkedFileKind(target.file.path),
      badge: viewerExtensionBadge(name),
      detail: target.file.line ? `line ${target.file.line}` : null,
    };
  }
  const { reference } = target.pullRequest;
  return {
    title: `#${reference.number}`,
    kind: "Pull request",
    badge: "PR",
    detail: reference.repository,
  };
}

/**
 * A file or pull request a link inside the overlay opened, in the viewer's
 * place. The viewer stays mounted behind it, so the header's Back returns to
 * where it was left. Focus moves here when it opens, so the keyboard reads
 * and scrolls what is now in front.
 */
export function ViewerLinkedPane(props: {
  readonly target: ViewerLinkTarget;
  readonly actionsSlot: HTMLElement | null;
}) {
  const ref = useRef<HTMLElement>(null);
  const { target } = props;
  const key =
    target.kind === "file"
      ? `file:${target.file.path}:${target.file.line ?? ""}`
      : `pr:${target.pullRequest.environmentId}:${target.pullRequest.url}`;
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, [key]);
  const header = viewerLinkHeader(target);
  return (
    <section
      ref={ref}
      key={key}
      tabIndex={-1}
      className="viewer-overlay-linked"
      aria-label={`${header.kind} ${header.title}`}
      data-viewer-linked={target.kind}
    >
      <InViewerOverlay value>
        {target.kind === "file" ? (
          <LinkedFile target={target.file} actionsSlot={props.actionsSlot} />
        ) : (
          <LinkedPullRequest target={target.pullRequest} actionsSlot={props.actionsSlot} />
        )}
      </InViewerOverlay>
    </section>
  );
}

function LinkedFile(props: {
  readonly target: ViewerFileTarget;
  readonly actionsSlot: HTMLElement | null;
}) {
  const outerSource = useHtmlSourceMode();
  const tx = useTx();
  const { target } = props;
  const absolutePath =
    isAbsoluteHostPath(target.path) || target.cwd === ""
      ? target.path
      : `${target.cwd.replace(/\/+$/, "")}/${target.path}`;
  // ProjectReadFileInput requires a non-empty cwd even when reading an absolute host path.
  const readCwd =
    target.cwd.trim() !== ""
      ? target.cwd
      : isAbsoluteHostPath(absolutePath)
        ? parentDirectoryForAssetCwd(absolutePath)
        : "";
  // One full path is read anyway: a listing leaves out symlinks, and the read
  // says plainly whether the file is there. A relative path without a folder
  // cannot be read at all, so show the missing notice instead of loading forever.
  const unresolved =
    readCwd === "" ||
    (target.tried !== undefined &&
      target.tried.length > 0 &&
      !(target.tried.length === 1 && isAbsoluteHostPath(target.tried[0]!)));
  const file = useProjectFileQuery(target.environmentId, readCwd, unresolved ? null : target.path);
  const name = fileName(target);
  const contents = file.data?.contents ?? null;
  const baseDir = isAbsoluteHostPath(target.path)
    ? parentDirectoryForAssetCwd(target.path)
    : undefined;
  // The thread, when the file is on the thread's machine. Its panel and its
  // links read that machine; a file opened from another machine has none.
  const threadRef =
    target.threadRef !== null && target.threadRef.environmentId === target.environmentId
      ? target.threadRef
      : null;
  const renderMarkdown = useCallback(
    (markdown: string): ReactNode => (
      <ChatMarkdown
        text={markdown}
        cwd={target.cwd || undefined}
        imageBaseDir={baseDir}
        threadRef={threadRef ?? undefined}
        environmentId={target.environmentId}
      />
    ),
    [baseDir, target.cwd, target.environmentId, threadRef],
  );
  // Quiet in the viewer header's strip of icon actions, bordered where they stand alone.
  const actions = (variant: "ghost" | "outline") => (
    <>
      {target.openInEditor ? (
        <Button type="button" size="xs" variant={variant} onClick={target.openInEditor}>
          <SquarePenIcon aria-hidden />
          {tx("Open in editor")}
        </Button>
      ) : null}
      {target.reveal ? (
        <Button type="button" size="xs" variant={variant} onClick={target.reveal}>
          <FolderOpenIcon aria-hidden />
          {target.revealLabel ?? tx("Reveal")}
        </Button>
      ) : null}
    </>
  );
  const missing = file.error !== null && contents === null && mayBeMissing(file.readError);
  // One full path the host lacks: say so plainly, with what is beside it.
  const missingPath = missing ? absolutePath : null;
  const previewKind = filePreviewKind({ name });
  const canPreviewWithoutText =
    previewKind === "html" ||
    previewKind === "pdf" ||
    previewKind === "image" ||
    previewKind === "video" ||
    previewKind === "audio" ||
    hostFilePreview(absolutePath) !== "text" ||
    filePreviewDelimiter({ name }) !== null;
  const binaryRead = file.readError?.failure === "binary_file";
  const waitingForText =
    !unresolved &&
    missingPath === null &&
    !file.isNotFile &&
    file.error === null &&
    contents === null &&
    !canPreviewWithoutText;
  const [slowLoad, setSlowLoad] = useState(false);
  const [retryAttempt, setRetryAttempt] = useState(0);
  useEffect(() => {
    setSlowLoad(false);
    if (!waitingForText || !file.isPending) return;
    const timer = window.setTimeout(() => setSlowLoad(true), 10_000);
    return () => window.clearTimeout(timer);
  }, [waitingForText, file.isPending, target.environmentId, readCwd, target.path, retryAttempt]);
  const handleRetry = useCallback(() => {
    setSlowLoad(false);
    setRetryAttempt((attempt) => attempt + 1);
    file.refresh();
  }, [file.refresh]);
  const headerActions =
    unresolved || missing ? null : (
      <>
        <HtmlSourceSwitch path={target.path} />
        {actions("ghost")}
        {threadRef ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => {
              stepOutOfViewerOverlay();
              useRightPanelStore.getState().openFile(threadRef, target.path, target.line);
            }}
          >
            <PanelRightOpenIcon aria-hidden />
            {tx("Open in panel")}
          </Button>
        ) : null}
      </>
    );
  const pane = (
    <>
      {props.actionsSlot && headerActions ? createPortal(headerActions, props.actionsSlot) : null}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto" data-report-file-pane="true">
        {missingPath !== null ? (
          <MissingFileNotice
            environmentId={target.environmentId}
            path={missingPath}
            error={file.error}
            actions={actions("outline")}
            onOpenFrom={(machine, missing) =>
              openFileFromMachine(machine, missing, { threadRef: target.threadRef })
            }
            onOpen={(path) =>
              openFileInFront({
                environmentId: target.environmentId,
                threadRef: target.threadRef,
                cwd: target.cwd,
                path,
                line: undefined,
              })
            }
          />
        ) : unresolved ? (
          <div
            className="flex flex-col gap-2 p-4 text-sm"
            role="status"
            data-report-file-unresolved="true"
          >
            <p>
              {renderRich(
                tx(
                  "{name} was not found. The link names it without saying where it lives, and it is in none of these places:",
                ),
                { name: name },
              )}
            </p>
            <ul className="flex flex-col gap-1 font-mono text-muted-foreground text-xs">
              {(target.tried && target.tried.length > 0 ? target.tried : [target.path]).map(
                (path) => (
                  <li key={path} className="break-all">
                    {path}
                  </li>
                ),
              )}
            </ul>
            <p className="text-muted-foreground">
              {tx("Ask the worker for its full path, or look in its worktree.")}
            </p>
            {target.openInEditor || target.reveal ? (
              <div className="flex gap-1">{actions("outline")}</div>
            ) : null}
          </div>
        ) : file.isNotFile ? (
          <p className="p-4 text-muted-foreground text-sm">
            {threadRef
              ? tx("This is a folder. Open it in the panel to browse it.")
              : tx("This is a folder, so there is nothing to read here.")}
          </p>
        ) : file.error !== null && contents === null && !(binaryRead && canPreviewWithoutText) ? (
          <div className="flex flex-col items-start gap-2 p-4 text-sm" role="alert">
            <p className="text-destructive-foreground">{file.error}</p>
            <div className="flex gap-1">
              <Button type="button" size="xs" variant="outline" onClick={handleRetry}>
                <RefreshCwIcon aria-hidden />
                {tx("Retry")}
              </Button>
              {actions("outline")}
            </div>
          </div>
        ) : contents === null && !canPreviewWithoutText ? (
          slowLoad || !file.isPending ? (
            <div
              className="flex flex-col items-start gap-2 p-4 text-sm"
              role="status"
              data-report-file-stalled="true"
            >
              <p className="text-muted-foreground">
                {file.isPending
                  ? tx("This document is taking longer than expected to load.")
                  : tx("This document did not load.")}
              </p>
              <div className="flex gap-1">
                <Button type="button" size="xs" variant="outline" onClick={handleRetry}>
                  <RefreshCwIcon aria-hidden />
                  {tx("Retry")}
                </Button>
                {actions("outline")}
              </div>
            </div>
          ) : (
            <p className="p-4 text-muted-foreground text-sm">{tx("Loading…")}</p>
          )
        ) : (
          <LinkedFileBody
            name={name}
            absolutePath={absolutePath}
            pathKey={target.path}
            text={contents}
            environmentId={target.environmentId}
            // Previews sign an absolute path, which any machine serves for any
            // thread; only the panel and links are tied to the thread's machine.
            threadRef={target.threadRef}
            cwd={target.cwd}
            revealLine={target.line}
            renderMarkdown={renderMarkdown}
          />
        )}
      </div>
    </>
  );
  if (outerSource?.path === target.path) return pane;
  return (
    <HtmlSourceModeProvider path={target.path} initialSource={target.line !== undefined}>
      {pane}
    </HtmlSourceModeProvider>
  );
}

const shortcutContext = (): ShortcutMatchContext => ({
  terminalFocus: false,
  terminalOpen: false,
  previewFocus: false,
  previewOpen: false,
  isWeb: !isElectron,
  isDesktop: isElectron,
});

function LinkedPullRequest(props: {
  readonly target: ViewerPullRequestTarget;
  readonly actionsSlot: HTMLElement | null;
}) {
  const tx = useTx();
  const { target } = props;
  const { panel } = target;
  const headerActions = (
    <>
      {panel ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={() => openPullRequestInPanel(panel)}
        >
          <PanelRightOpenIcon aria-hidden />
          {tx("Open in panel")}
        </Button>
      ) : null}
      <Button
        type="button"
        size="xs"
        variant="ghost"
        onClick={() => void openLinkOutsideApp(target.url)}
      >
        <ExternalLinkIcon aria-hidden />
        {tx("Open in browser")}
      </Button>
    </>
  );
  return (
    <>
      {props.actionsSlot ? createPortal(headerActions, props.actionsSlot) : null}
      <div className="flex min-h-0 flex-1 flex-col" data-viewer-pull-request={target.url}>
        <PullRequestDetailPanel
          environmentId={target.environmentId}
          shortcutsEnabled
          getShortcutContext={shortcutContext}
          threadRef={target.threadRef}
          reference={target.reference}
          context="page"
        />
      </div>
    </>
  );
}
