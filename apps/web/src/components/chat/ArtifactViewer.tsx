import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import type { EnvironmentId, ScopedThreadRef } from "@specweave-studio/contracts";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  PanelRightOpenIcon,
} from "lucide-react";
import { type ReactNode, type Ref, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ARTIFACT_KIND_LABEL } from "~/artifactShelf";
import { useAssetUrlState } from "~/assets/assetUrls";
import ChatMarkdown from "~/components/ChatMarkdown";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { stepOutOfViewerOverlay } from "~/lib/openInFront";
import { resolvePathLinkTarget } from "~/terminal-links";
import type { ThreadFileArtifact } from "~/threadArtifacts";
import { formatViewerDate, viewerIso } from "~/viewerDate";
import {
  InViewerOverlay,
  useKeepViewerFocus,
  useViewerContentKeys,
  useViewerOverlay,
} from "~/viewerOverlayStore";
// Relative, so the headless fixture (tests/project-workspace) can stand in for it.
import { useThreadProjection } from "../../state/entities";
import { AudioPreview } from "../files/AudioPreview";
import { ReadOnlySourcePreview } from "../files/AttachmentFilePreview";
import { BrowserDocumentFrame } from "../files/BrowserDocumentFrame";
import { FilePreviewCard, HostDeckPreview } from "../files/DeckPreview";
import { hostArtifactPath, hostFilePreview, noPreviewReason } from "../files/hostFilePreview";
import { HostDocumentPreview, HostWorkbookPreview } from "../files/OfficeDocumentPreview";
import { useProjectFileQuery } from "../files/projectFilesQueryState";
import { FormFileView } from "../office/form/FormFileView";
import { SheetFileView } from "../office/SheetFileView";
import { WhiteboardFileView } from "../office/whiteboard/WhiteboardFileView";
import { Button } from "../ui/button";
import { MenuItem } from "../ui/menu";
import {
  artifactResource,
  extensionBadge,
  openExternally,
  type ViewableArtifact,
} from "./artifactViewerShared";
import { openFileFromMachine } from "./fileMachines";
import { mayBeMissing, MissingFileNotice } from "./MissingFileNotice";
import { MarkdownDocumentView } from "./ReportReader";
import { ViewerFileActions } from "./ViewerFileActions";
import { ViewerImageStage } from "./ViewerImageStage";
import type { ZoomableImageHandle } from "./ZoomableImage";

/** What an artifact is, in the overlay header's words. */
const KIND_LABEL = ARTIFACT_KIND_LABEL;

/** When the message or tool call that names an artifact was written. */
function useArtifactDate(threadRef: ScopedThreadRef, artifact: ViewableArtifact): string | null {
  const thread = useThreadProjection(threadRef);
  const messages = thread?.projection.messages;
  const turnItems = thread?.projection.turnItems;
  return useMemo(() => {
    const message = messages?.find((entry) => entry.id === artifact.messageId);
    if (message) return viewerIso(message.createdAt);
    const item = turnItems?.find((entry) => entry.id === artifact.messageId);
    return item ? viewerIso(item.completedAt ?? item.updatedAt) : null;
  }, [artifact.messageId, messages, turnItems]);
}

/** What the Files list last knew about a file the viewer opens. */
export interface ViewerFileState {
  readonly state: "present" | "missing" | "unreachable" | "remote-only" | "unknown";
  readonly reason: string | null;
  /** The machine is offline, so the file is not asked for. */
  readonly offline: boolean;
}

function CopyPathButton(props: { readonly path: string }) {
  const tx = useTx();
  const { copyToClipboard, isCopied } = useCopyToClipboard({ preserveBytes: true });
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      data-copy-path={props.path}
      onClick={() => copyToClipboard(props.path, undefined)}
    >
      {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
      {isCopied ? tx("Copied") : tx("Copy path")}
    </Button>
  );
}

/** A file whose machine is offline: said plainly, with where it was, and nothing asked of the host. */
function UnreachableFileNotice(props: {
  readonly name: string;
  readonly path: string;
  readonly reason: string | null;
}) {
  const tx = useTx();
  return (
    <div
      className="flex flex-col gap-2 p-4 text-sm"
      role="status"
      data-unreachable-file={props.path}
    >
      <p>
        {renderRich(tx("{value}. {name} can be opened once it is back."), {
          value: props.reason ?? tx("The machine is offline"),
          name: props.name,
        })}
      </p>
      <p className="break-all font-mono text-muted-foreground text-xs">{props.path}</p>
      <div className="flex gap-1">
        <CopyPathButton path={props.path} />
      </div>
    </div>
  );
}

/**
 * One artifact at a time, in the app's viewer overlay beside its thread:
 * video and audio in native players, HTML sandboxed, images, markdown as a
 * document and code read-only, with the thread's other artifacts a step away.
 */
export function ArtifactViewer(props: {
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string | undefined;
  readonly artifacts: ReadonlyArray<ViewableArtifact>;
  readonly index: number;
  readonly onIndex: (index: number) => void;
  readonly onClose: () => void;
  /** The line a file link pointed at, for the artifact it opened on. */
  readonly reveal?: { readonly key: string; readonly line: number } | undefined;
  /** Hands a file to the side panel, where it can be edited. */
  readonly onOpenInPanel?: ((artifact: ThreadFileArtifact) => void) | undefined;
  /** What the Files list knows about an artifact's file: a missing one opens as an explained notice. */
  readonly fileStateOf?: ((artifact: ViewableArtifact) => ViewerFileState | null) | undefined;
}) {
  const tx = useTx();
  const artifact = props.artifacts[props.index]!;
  const fileState = props.fileStateOf?.(artifact) ?? null;
  const count = props.artifacts.length;
  const imageRef = useRef<ZoomableImageHandle>(null);
  // A file on an offline machine or no longer on disk is not asked for.
  const unavailable =
    "meta" in artifact &&
    (fileState?.state === "missing" || (fileState?.state === "unreachable" && fileState.offline));
  const resource = useMemo(
    () => (unavailable ? null : artifactResource(props.threadRef, artifact, props.cwd)),
    [artifact, props.cwd, props.threadRef, unavailable],
  );
  const lineReveal = props.reveal?.key === artifact.key ? props.reveal.line : undefined;
  const [htmlSource, setHtmlSource] = useState<{ key: string; source: boolean } | null>(null);
  const showingHtmlSource =
    artifact.kind === "html" &&
    !("attachmentId" in artifact) &&
    (htmlSource?.key === artifact.key ? htmlSource.source : lineReveal !== undefined);
  const asset = useAssetUrlState(props.threadRef.environmentId, resource);
  const url = asset._tag === "Success" ? asset.url : null;
  const path = "meta" in artifact ? artifact.meta.filePath : null;
  const createdAt = useArtifactDate(props.threadRef, artifact);
  const date = formatViewerDate(createdAt);
  const slots = useViewerOverlay({
    open: true,
    title: artifact.name,
    kind: KIND_LABEL[artifact.kind],
    badge: extensionBadge(artifact.name),
    detail: date,
    threadRef: props.threadRef,
    onClose: props.onClose,
  });
  const keepFocus = useKeepViewerFocus(slots?.content ?? null);
  const step = (by: 1 | -1) => {
    keepFocus();
    props.onIndex((props.index + by + count) % count);
  };
  const onKeys = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    // A zoomed image pans with the arrows, as it does when it holds focus.
    if (imageRef.current?.pan(event.key)) {
      event.preventDefault();
      return;
    }
    if (event.key === "ArrowLeft" && count > 1) step(-1);
    if (event.key === "ArrowRight" && count > 1) step(1);
  };
  useViewerContentKeys(slots?.content ?? null, onKeys);
  if (slots === null) return null;
  const actions = (
    <>
      {artifact.kind === "html" && !("attachmentId" in artifact) ? (
        <Button
          type="button"
          size="xs"
          variant="outline"
          data-html-source-switch=""
          onClick={() => setHtmlSource({ key: artifact.key, source: !showingHtmlSource })}
        >
          {showingHtmlSource ? tx("Preview") : tx("View source")}
        </Button>
      ) : null}
      {count > 1 ? (
        <>
          <span
            className="px-1 text-muted-foreground text-xs tabular-nums"
            data-artifact-position="true"
          >
            {renderRich(tx("{value} of {count}"), { value: props.index + 1, count: count })}
          </span>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={tx("Previous artifact")}
            onClick={() => step(-1)}
          >
            <ChevronLeftIcon aria-hidden />
          </Button>
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={tx("Next artifact")}
            onClick={() => step(1)}
          >
            <ChevronRightIcon aria-hidden />
          </Button>
        </>
      ) : null}
      {url ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Download ${artifact.name}`}
          render={<a href={url} download={artifact.name} />}
        >
          <DownloadIcon aria-hidden />
        </Button>
      ) : null}
      <ViewerFileActions
        environmentId={props.threadRef.environmentId}
        // A file gone from disk or on an offline machine has nothing to open or reveal.
        path={unavailable ? null : path}
        name={artifact.name}
        menuItems={
          <>
            {props.onOpenInPanel && "meta" in artifact && !unavailable ? (
              <MenuItem
                onClick={() => {
                  // Out of the overlay first, or the file opens in it as it closes.
                  stepOutOfViewerOverlay();
                  props.onOpenInPanel?.(artifact);
                  props.onClose();
                }}
              >
                <PanelRightOpenIcon aria-hidden />
                {tx("Open in panel")}
              </MenuItem>
            ) : null}
            {url ? (
              <MenuItem onClick={() => openExternally(url)}>
                <ExternalLinkIcon aria-hidden />
                {tx("Open in browser")}
              </MenuItem>
            ) : null}
          </>
        }
      />
    </>
  );
  return createPortal(
    <div
      className="viewer-overlay-frame"
      data-artifact-viewer={artifact.kind}
      onKeyDown={(event) => {
        // Keys from a lightbox a document opened bubble here through its
        // portal; they are that lightbox's, not this viewer's.
        if (!event.currentTarget.contains(event.target as Node)) return;
        if (event.target instanceof HTMLInputElement) return;
        onKeys(event.nativeEvent);
      }}
    >
      {slots.actions ? createPortal(actions, slots.actions) : null}
      {/* Links in what is open here open in the overlay, never behind it. */}
      <InViewerOverlay value>
        <div className="artifact-viewer-stage" data-artifact-stage="true">
          <ArtifactBody
            key={artifact.key}
            artifact={artifact}
            environmentId={props.threadRef.environmentId}
            threadRef={props.threadRef}
            cwd={props.cwd}
            url={url}
            failed={asset._tag === "Failure"}
            revealLine={lineReveal}
            showHtmlSource={showingHtmlSource}
            imageRef={imageRef}
            fileState={fileState}
          />
        </div>
      </InViewerOverlay>
    </div>,
    slots.content,
  );
}

function ArtifactBody(props: {
  readonly artifact: ViewableArtifact;
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string | undefined;
  readonly url: string | null;
  readonly failed: boolean;
  readonly revealLine?: number | undefined;
  readonly showHtmlSource?: boolean;
  readonly imageRef: Ref<ZoomableImageHandle>;
  readonly fileState?: ViewerFileState | null | undefined;
}): ReactNode {
  const { artifact, url } = props;
  const notice = (text: string) => (
    <p className="m-auto p-6 text-center text-muted-foreground text-sm">{text}</p>
  );
  const path = "meta" in artifact ? artifact.meta.filePath : null;
  if (path !== null && props.fileState?.state === "missing") {
    return (
      <MissingFileNotice
        environmentId={props.environmentId}
        path={path}
        error={null}
        actions={<CopyPathButton path={path} />}
        onOpenFrom={(machine, missing) =>
          openFileFromMachine(machine, missing, { threadRef: props.threadRef })
        }
      />
    );
  }
  if (path !== null && props.fileState?.state === "unreachable" && props.fileState.offline) {
    return (
      <UnreachableFileNotice name={artifact.name} path={path} reason={props.fileState.reason} />
    );
  }
  // A deck draws its slides; a document or archive is a card that opens it in its app.
  const host = artifact.kind === "file" && path !== null ? hostFilePreview(path) : "text";
  const hostPath = path === null ? null : hostArtifactPath(path, props.cwd);
  if (host === "deck" && hostPath !== null) {
    return (
      <HostDeckPreview environmentId={props.environmentId} path={hostPath} name={artifact.name} />
    );
  }
  if (host === "workbook" && hostPath !== null) {
    return (
      <HostWorkbookPreview
        environmentId={props.environmentId}
        path={hostPath}
        name={artifact.name}
      />
    );
  }
  if (host === "document" && hostPath !== null) {
    return (
      <HostDocumentPreview
        environmentId={props.environmentId}
        path={hostPath}
        name={artifact.name}
      />
    );
  }
  if (host === "card") {
    return (
      <FilePreviewCard
        environmentId={props.environmentId}
        path={hostPath}
        name={artifact.name}
        reason={noPreviewReason(artifact.name)}
      />
    );
  }
  if (artifact.kind === "sheet" && path !== null) {
    return <SheetFileView environmentId={props.environmentId} cwd={props.cwd ?? ""} path={path} />;
  }
  if (artifact.kind === "whiteboard" && path !== null) {
    return (
      <WhiteboardFileView environmentId={props.environmentId} cwd={props.cwd ?? ""} path={path} />
    );
  }
  if (artifact.kind === "form" && path !== null) {
    return <FormFileView environmentId={props.environmentId} cwd={props.cwd ?? ""} path={path} />;
  }
  switch (artifact.kind) {
    case "markdown":
    case "code":
    case "file":
      return (
        <ArtifactText
          environmentId={props.environmentId}
          threadRef={props.threadRef}
          cwd={props.cwd}
          revealLine={props.revealLine}
          artifact={artifact as ThreadFileArtifact}
        />
      );
    default:
      break;
  }
  if (props.failed && path !== null) {
    // Most often the file left the disk; the notice checks and says which.
    return (
      <MissingFileNotice
        environmentId={props.environmentId}
        path={path}
        error={`${artifact.name} could not be loaded from the host.`}
        actions={<CopyPathButton path={path} />}
        onOpenFrom={(machine, missing) =>
          openFileFromMachine(machine, missing, { threadRef: props.threadRef })
        }
      />
    );
  }
  if (props.failed) return notice(`${artifact.name} could not be loaded from the host.`);
  if (url === null) return notice("Loading…");
  switch (artifact.kind) {
    case "image":
      return <ArtifactImage key={url} src={url} name={artifact.name} imageRef={props.imageRef} />;
    case "video":
      return (
        <video
          src={url}
          controls
          playsInline
          preload="metadata"
          className="artifact-viewer-media"
        />
      );
    case "audio":
      return <AudioPreview src={url} name={artifact.name} />;
    case "html":
      if (props.showHtmlSource && "meta" in artifact) {
        return (
          <ArtifactText
            environmentId={props.environmentId}
            threadRef={props.threadRef}
            cwd={props.cwd}
            revealLine={props.revealLine}
            artifact={artifact}
          />
        );
      }
      return (
        <BrowserDocumentFrame
          src={url}
          title={artifact.name}
          pdf={false}
          htmlRender={"attachmentId" in artifact}
          lockedFile={!("attachmentId" in artifact)}
          fileLinks={
            "meta" in artifact
              ? {
                  environmentId: props.environmentId,
                  threadRef: props.threadRef,
                  cwd: props.cwd ?? "",
                  filePath:
                    props.cwd === undefined
                      ? artifact.meta.filePath
                      : resolvePathLinkTarget(artifact.meta.filePath, props.cwd),
                }
              : undefined
          }
        />
      );
    case "pdf":
      return <BrowserDocumentFrame src={url} title={artifact.name} pdf htmlRender={false} />;
    default:
      return notice(`${artifact.name} has no preview.`);
  }
}

/** An image artifact, zoomable on the stage, or a notice when its bytes do not load. */
function ArtifactImage(props: {
  readonly src: string;
  readonly name: string;
  readonly imageRef: Ref<ZoomableImageHandle>;
}) {
  const tx = useTx();
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <p className="m-auto p-6 text-center text-muted-foreground text-sm">
        {renderRich(tx("{name} could not be loaded from the host."), { name: props.name })}
      </p>
    );
  }
  return (
    <ViewerImageStage
      ref={props.imageRef}
      src={props.src}
      name={props.name}
      onError={() => setFailed(true)}
    />
  );
}

function ArtifactText(props: {
  readonly artifact: ThreadFileArtifact;
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string | undefined;
  readonly revealLine?: number | undefined;
}) {
  const tx = useTx();
  const { meta } = props.artifact;
  const file = useProjectFileQuery(props.environmentId, props.cwd ?? "", meta.filePath);
  const contents = file.data?.contents ?? null;
  if (contents === null && file.error !== null && mayBeMissing(file.readError ?? null)) {
    return (
      <MissingFileNotice
        environmentId={props.environmentId}
        path={meta.filePath}
        error={file.error}
        actions={<CopyPathButton path={meta.filePath} />}
        onOpenFrom={(machine, missing) =>
          openFileFromMachine(machine, missing, { threadRef: props.threadRef })
        }
      />
    );
  }
  if (contents === null && file.readError?.failure === "binary_file") {
    return (
      <FilePreviewCard
        environmentId={props.environmentId}
        path={meta.filePath}
        name={props.artifact.name}
        reason={`${props.artifact.name} is not a text file, and has no preview here.`}
      />
    );
  }
  if (contents === null) {
    return (
      <p className="m-auto p-6 text-center text-muted-foreground text-sm">
        {file.error ?? tx("Loading…")}
      </p>
    );
  }
  if (props.artifact.kind === "markdown") {
    const baseDir = meta.filePath.slice(0, meta.filePath.lastIndexOf("/"));
    return (
      <div className="report-reader-body">
        <article className="report-document report-document-page">
          <MarkdownDocumentView
            text={contents}
            renderMarkdown={(markdown) => (
              <ChatMarkdown
                text={markdown}
                cwd={props.cwd}
                imageBaseDir={baseDir}
                threadRef={props.threadRef}
              />
            )}
          />
        </article>
      </div>
    );
  }
  return (
    <ReadOnlySourcePreview
      name={props.artifact.name}
      text={contents}
      revealLine={props.revealLine}
    />
  );
}
