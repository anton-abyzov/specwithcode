import type { ScopedThreadRef } from "@specweave-studio/contracts";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  FolderOpenIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  SquarePenIcon,
  XIcon,
} from "lucide-react";
import { scopeProjectRef } from "@specweave-studio/client-runtime/environment";
import {
  isAbsoluteHostPath,
  parentDirectoryForAssetCwd,
} from "@specweave-studio/client-runtime/media-source";
import {
  Fragment,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { useProject, useThreadShell } from "../state/entities";
import { reportedFrameEscape, shellFrameEscape } from "./frameEscape";
import {
  InViewerOverlay,
  threadOwnerKey,
  type ViewerCrumb,
  type ViewerFileTarget,
  type ViewerLinkTarget,
  type ViewerOverlayEntry,
  useViewerOverlay,
  useViewerOverlayStore,
} from "~/viewerOverlayStore";
import {
  moveFocusedFileToPanel,
  openFileInFront,
  useFileReaderPlacement,
  useFocusedFileHost,
  useFocusedFileStore,
  viewerOverlayInFront,
} from "~/lib/openInFront";

import { useProjectFileQuery } from "./files/projectFilesQueryState";
import { mayBeMissing } from "./chat/MissingFileNotice";
import { ArtifactViewer } from "./chat/ArtifactViewer";
import { ThreadArtifactStrip, useThreadViewables } from "./chat/ThreadArtifacts";
import { HtmlSourceModeProvider, HtmlSourceSwitch } from "./files/LinkedFileBody";
import { ViewerLinkedPane, viewerLinkHeader } from "./chat/ViewerLinkedPane";
import { RenderErrorBoundary } from "./RenderErrorBoundary";
import { Button } from "./ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";
import { Dialog, DialogOverlayPopup } from "./ui/dialog";

const ChatView = lazy(() => import("./ChatView"));

const isCoordinator = (threadRef: ScopedThreadRef) =>
  threadRef.threadId.startsWith("project-coordinator:");

export interface OverlayThreadOptions {
  /**
   * The thread's page owns its composer (the coordinator's), so this copy
   * shows the transcript and the page's composer moves in below it.
   */
  readonly transcriptOnly: boolean;
}

/**
 * The thread a viewer came from, live: its transcript, approvals, questions
 * and composer, so it can be steered while the viewer stays open.
 */
function OverlayThread({
  threadRef,
  transcriptOnly,
}: { threadRef: ScopedThreadRef } & OverlayThreadOptions) {
  return (
    <RenderErrorBoundary fallback={null} resetKeys={[threadRef.environmentId, threadRef.threadId]}>
      <Suspense fallback={null}>
        <div className="project-native-thread viewer-overlay-thread-chat">
          <ChatView
            key={`${threadRef.environmentId}:${threadRef.threadId}`}
            environmentId={threadRef.environmentId}
            threadId={threadRef.threadId}
            routeKind="server"
            layoutMode="embedded"
            transcriptOnly={transcriptOnly}
            suspendShortcuts
            embeddedHeaderToolsTarget={null}
            reserveTitleBarControlInset={false}
          />
        </div>
      </Suspense>
    </RenderErrorBoundary>
  );
}

/** The same ref object while the thread is the same, so hooks keyed on it hold still. */
function useStableThreadRef(threadRef: ScopedThreadRef | null): ScopedThreadRef | null {
  const environmentId = threadRef?.environmentId;
  const threadId = threadRef?.threadId;
  return useMemo(
    () =>
      environmentId !== undefined && threadId !== undefined ? { environmentId, threadId } : null,
    [environmentId, threadId],
  );
}

/** Where the thread's files are: its worktree, else its project's folder. */
function useThreadCwd(threadRef: ScopedThreadRef | null): string | undefined {
  const shell = useThreadShell(threadRef);
  const projectRef = useMemo(
    () => (shell ? scopeProjectRef(shell.environmentId, shell.projectId) : null),
    [shell],
  );
  const project = useProject(projectRef);
  return shell?.worktreePath ?? project?.workspaceRoot ?? undefined;
}

/**
 * Something inside the overlay that answers Escape itself first: an open
 * menu, a find field, a combobox showing its list, another dialog.
 */
const OWNS_ESCAPE =
  '[role="menu"], [role="listbox"], [role="dialog"]:not([data-viewer-overlay]), [role="alertdialog"], [data-viewer-escape="own"]';

function escapeIsTaken(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(OWNS_ESCAPE)) return true;
  // A composer or combobox showing suggestions dismisses them first.
  if (target.getAttribute("aria-activedescendant")) return true;
  return target.getAttribute("aria-expanded") === "true";
}

/**
 * Escape steps back from a link target to the viewer, else closes the
 * overlay, wherever focus is inside it, the thread beside
 * the viewer and code blocks included, which would otherwise keep the key.
 * It listens in the capture phase so nothing inside can swallow it first.
 */
function useEscapeCloses(active: ViewerOverlayEntry | null, close: (key: string) => void) {
  const key = active?.key ?? null;
  useEffect(() => {
    if (key === null) return;
    // A link target steps back to the viewer first, as Back does.
    const stepBack = () => {
      const store = useViewerOverlayStore.getState();
      if (store.linked !== null) store.closeLinked();
      else close(key);
    };
    const overlayElement = () => document.querySelector("[data-viewer-overlay]");
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.defaultPrevented) return;
      // A modified Escape is a shortcut, such as stopping the thread.
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      const target = event.target;
      const overlay = overlayElement();
      // Focus elsewhere (the page behind, a menu portaled out) keeps the key,
      // unless it is the page's body: then the overlay is what is in front.
      if (
        target instanceof Element &&
        target !== document.body &&
        !(overlay?.contains(target) ?? false)
      ) {
        return;
      }
      if (escapeIsTaken(target)) return;
      event.preventDefault();
      event.stopPropagation();
      stepBack();
    };
    // A page in a frame (a whiteboard, an HTML file, a render) keeps its keys:
    // it reports an Escape nothing in it used, and that steps back the same way.
    const onMessage = (event: MessageEvent) => {
      if (reportedFrameEscape(event, overlayElement()) !== null) stepBack();
    };
    // A PDF reports nothing: the desktop window sends every Escape, and only
    // one pressed while focus is in the PDF is the viewer's.
    const stopShellEscape = window.desktopBridge?.onFrameEscape?.(() => {
      if (shellFrameEscape(overlayElement()) !== null) stepBack();
    });
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("message", onMessage);
      stopShellEscape?.();
    };
  }, [close, key]);
}

/** A level's label: its kind when its name only repeats where it came from. */
function crumbLabel(crumb: ViewerCrumb, source: string | null): string {
  return crumb.title === source ? crumb.kind : crumb.title;
}

/**
 * The overlay's one header: Back when the viewer has a level to return to,
 * where you are (thread › … › what is open), the viewer's own actions, the
 * thread toggle and the one Close.
 */
function OverlayHeader(props: {
  readonly entry: ViewerOverlayEntry;
  /** A link target in the viewer's place: the header names it and Back returns one level. */
  readonly linked: ViewerLinkTarget | null;
  readonly linkedHistory: ReadonlyArray<ViewerLinkTarget>;
  readonly onCloseLinked: () => void;
  readonly onPopLinkedTo: (depth: number) => void;
  readonly showThreadToggle: boolean;
  readonly threadCollapsed: boolean;
  readonly onThreadCollapsedChange: (collapsed: boolean) => void;
  readonly setActionsSlot: (element: HTMLElement | null) => void;
  readonly setLinkedActionsSlot: (element: HTMLElement | null) => void;
  readonly onClose: () => void;
}) {
  const { linked, linkedHistory } = props;
  const linkedHeader = linked ? viewerLinkHeader(linked) : null;
  const priorLinkedCrumbs = linkedHistory.slice(0, -1).map((target) => {
    const h = viewerLinkHeader(target);
    return { kind: h.kind, title: h.title };
  });
  const baseTrailLength = props.entry.trail.length;
  const entry: ViewerOverlayEntry = linkedHeader
    ? {
        ...props.entry,
        tone: null,
        ...linkedHeader,
        trail: [
          ...props.entry.trail,
          { kind: props.entry.kind, title: props.entry.title },
          ...priorLinkedCrumbs,
        ],
        onBack: props.onCloseLinked,
      }
    : props.entry;
  const stackDepth = 1 + entry.trail.length;
  const shell = useThreadShell(entry.threadRef);
  const source = entry.threadRef
    ? isCoordinator(entry.threadRef)
      ? "Coordinator"
      : shell?.title || "Thread"
    : entry.origin;
  const current = entry.title === source ? null : entry.title;
  return (
    <header className="viewer-overlay-head" data-viewer-overlay-head="true">
      {entry.onBack ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="shrink-0"
          onClick={entry.onBack}
          aria-label={`Back to ${entry.trail.at(-1) ? crumbLabel(entry.trail.at(-1)!, source) : "previous"}`}
        >
          <ArrowLeftIcon aria-hidden />
          Back
        </Button>
      ) : null}
      {/* A narrow window gives the crumbs what is left; they clip rather than run under the actions. */}
      <nav aria-label="Breadcrumb" className="viewer-overlay-crumbs overflow-hidden">
        <ol>
          {source ? (
            <li className="viewer-overlay-crumb" data-crumb="source">
              <span className="truncate">{source}</span>
            </li>
          ) : null}
          {entry.trail.map((crumb, index) => {
            const linkedDepth = linkedHeader ? index - baseTrailLength : -1;
            const canJump = linkedHeader !== null && linkedDepth >= 0;
            const label = crumbLabel(crumb, source);
            return (
              <Fragment key={`${index}:${crumb.kind}:${crumb.title}`}>
                <li className="viewer-overlay-crumb" data-crumb="trail">
                  <ChevronRightIcon aria-hidden className="viewer-overlay-crumb-sep" />
                  {canJump ? (
                    <button
                      type="button"
                      className="viewer-overlay-crumb-btn truncate"
                      onClick={() => props.onPopLinkedTo(linkedDepth)}
                    >
                      {label}
                    </button>
                  ) : (
                    <span className="truncate">{label}</span>
                  )}
                </li>
              </Fragment>
            );
          })}
          <li className="viewer-overlay-crumb" data-crumb="current" aria-current="page">
            {source || entry.trail.length > 0 ? (
              <ChevronRightIcon aria-hidden className="viewer-overlay-crumb-sep" />
            ) : null}
            {entry.badge ? (
              <span
                className="report-reader-badge"
                data-artifact-tone={entry.tone ?? undefined}
                aria-hidden
              >
                {entry.badge}
              </span>
            ) : null}
            <span className={current ? "viewer-overlay-kind" : "viewer-overlay-current"}>
              {entry.kind}
            </span>
            {current ? (
              <h2 className="viewer-overlay-current truncate">{current}</h2>
            ) : (
              <h2 className="sr-only">{entry.title}</h2>
            )}
          </li>
        </ol>
      </nav>
      {stackDepth > 1 ? (
        <span
          className="viewer-overlay-depth"
          data-viewer-depth={stackDepth}
          aria-label={`Viewing level ${stackDepth} in overlay history`}
        >
          {stackDepth} levels
        </span>
      ) : null}
      {entry.detail ? <span className="viewer-overlay-detail">{entry.detail}</span> : null}
      {/* The viewer's actions stay mounted while a link target is in front, out of sight. */}
      <div ref={props.setActionsSlot} className="viewer-overlay-actions" hidden={linked !== null} />
      {linked ? (
        <div
          ref={props.setLinkedActionsSlot}
          className="viewer-overlay-actions"
          data-viewer-linked-actions="true"
        />
      ) : null}
      {props.showThreadToggle ? (
        <span className="viewer-overlay-thread-toggle">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={props.threadCollapsed ? "Show thread" : "Hide thread"}
                  aria-pressed={!props.threadCollapsed}
                  onClick={() => props.onThreadCollapsedChange(!props.threadCollapsed)}
                />
              }
            >
              {props.threadCollapsed ? (
                <PanelRightOpenIcon aria-hidden />
              ) : (
                <PanelRightCloseIcon aria-hidden />
              )}
            </TooltipTrigger>
            <TooltipPopup>{props.threadCollapsed ? "Show thread" : "Hide thread"}</TooltipPopup>
          </Tooltip>
        </span>
      ) : null}
      <span className="viewer-overlay-head-rule" aria-hidden />
      <span className="viewer-overlay-close">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label="Close"
                onClick={props.onClose}
                data-viewer-close="true"
              />
            }
          >
            <XIcon aria-hidden />
            {/* Named at every width; only the Esc hint folds away in a narrow window. */}
            Close
            <kbd className="viewer-overlay-esc" aria-hidden>
              Esc
            </kbd>
          </TooltipTrigger>
          <TooltipPopup>Close (Esc)</TooltipPopup>
        </Tooltip>
      </span>
    </header>
  );
}

/**
 * The overlay closed on the focused file: Escape, Close, the backdrop, a
 * route change or another viewer. Base UI returns focus to what held it when
 * the overlay opened; the link gets it back here when that was nothing (a
 * link Safari never focuses) and nothing else in front has taken it.
 */
function closeFocusedFile() {
  const { from } = useFocusedFileStore.getState();
  useFocusedFileStore.setState({ file: null, from: null });
  if (from === null) return;
  requestAnimationFrame(() => {
    if (viewerOverlayInFront() || !from.isConnected) return;
    const focused = document.activeElement;
    if (focused === null || focused === document.body || focused.closest("[data-viewer-overlay]"))
      from.focus({ preventScroll: true });
  });
}

/**
 * The link's own actions (Open in editor, Reveal), then the move into the
 * right panel: "Open beside" once the conversation and the reader both fit,
 * else "Open in panel", which the reader asks for. A file the host lacks has
 * none of them, as in a linked file.
 */
function FocusedFileActions(props: { readonly file: ViewerFileTarget }) {
  const { file } = props;
  const beside = useFileReaderPlacement(file.threadRef) === "beside";
  const readCwd =
    file.cwd.trim() !== ""
      ? file.cwd
      : isAbsoluteHostPath(file.path)
        ? parentDirectoryForAssetCwd(file.path)
        : "";
  const read = useProjectFileQuery(file.environmentId, readCwd, readCwd === "" ? null : file.path);
  if (read.error !== null && (read.data?.contents ?? null) === null && mayBeMissing(read.readError))
    return null;
  return (
    <>
      <HtmlSourceSwitch path={file.path} />
      {file.openInEditor ? (
        <Button type="button" size="xs" variant="ghost" onClick={file.openInEditor}>
          <SquarePenIcon aria-hidden />
          Open in editor
        </Button>
      ) : null}
      {file.reveal ? (
        <Button type="button" size="xs" variant="ghost" onClick={file.reveal}>
          <FolderOpenIcon aria-hidden />
          {file.revealLabel ?? "Reveal"}
        </Button>
      ) : null}
      {file.threadRef ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          onClick={moveFocusedFileToPanel}
          data-focused-file-move=""
        >
          <PanelRightOpenIcon aria-hidden />
          {beside ? "Open beside" : "Open in panel"}
        </Button>
      ) : null}
    </>
  );
}

/**
 * A file a link opened in front because the right panel would crowd the
 * conversation or the reader (D-05). It reads as a linked file does, with the
 * thread beside it, and its own links open in its place with Back to it.
 */
export function FocusedFileViewer(): ReactNode {
  useFocusedFileHost();
  const focused = useFocusedFileStore((state) => state.file);
  const threadRef = useStableThreadRef(focused?.threadRef ?? null);
  const cwd = useThreadCwd(threadRef);
  // Everything the link knew, with the thread's folder for a link that had none.
  const target = useMemo<Extract<ViewerLinkTarget, { kind: "file" }> | null>(
    () =>
      focused !== null
        ? { kind: "file", file: { ...focused, threadRef, cwd: focused.cwd || cwd || "" } }
        : null,
    [cwd, focused, threadRef],
  );
  const header = target ? viewerLinkHeader(target) : null;
  const slots = useViewerOverlay({
    open: target !== null,
    title: header?.title ?? "",
    kind: header?.kind,
    badge: header?.badge,
    detail: header?.detail,
    threadRef,
    onClose: closeFocusedFile,
  });
  if (slots === null || target === null) return null;
  return (
    <HtmlSourceModeProvider path={target.file.path} initialSource={target.file.line !== undefined}>
      {createPortal(<ViewerLinkedPane target={target} actionsSlot={null} />, slots.content)}
      {slots.actions
        ? createPortal(<FocusedFileActions file={target.file} />, slots.actions)
        : null}
    </HtmlSourceModeProvider>
  );
}

/**
 * The app's one viewer overlay. Reports, artifacts, documents and files open
 * here, wherever they were clicked: a card over nearly the whole window with
 * one header that says where you are, the viewer on the left and the thread
 * it came from on the right, which can be folded away. Escape (wherever focus
 * is inside), the Close button and the backdrop close it.
 */
export function ViewerOverlayHost(props: {
  /** Renders a thread beside the viewer; without it the viewer takes the card. */
  readonly renderThread?: (threadRef: ScopedThreadRef, options: OverlayThreadOptions) => ReactNode;
}) {
  return (
    <>
      <FocusedFileViewer />
      <ViewerOverlayDialog {...props} />
    </>
  );
}

function ViewerOverlayDialog(props: {
  readonly renderThread?: (threadRef: ScopedThreadRef, options: OverlayThreadOptions) => ReactNode;
}) {
  const active = useViewerOverlayStore((state) => state.active);
  const close = useViewerOverlayStore((state) => state.close);
  const setSlot = useViewerOverlayStore((state) => state.setSlot);
  const setActionsSlot = useViewerOverlayStore((state) => state.setActionsSlot);
  const collapsed = useViewerOverlayStore((state) => state.threadCollapsed);
  const setCollapsed = useViewerOverlayStore((state) => state.setThreadCollapsed);
  const setThreadComposerSlot = useViewerOverlayStore((state) => state.setThreadComposerSlot);
  const linked = useViewerOverlayStore((state) => state.linked);
  const linkedHistory = useViewerOverlayStore((state) => state.linkedHistory);
  const closeLinked = useViewerOverlayStore((state) => state.closeLinked);
  const popLinkedTo = useViewerOverlayStore((state) => state.popLinkedTo);
  const clearLinked = useViewerOverlayStore((state) => state.clearLinked);
  const [linkedActions, setLinkedActions] = useState<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const open = active !== null;
  const threadRef = useStableThreadRef(active?.threadRef ?? null);
  // The coordinator's composer is its page's: the page lends it to the overlay.
  const pageOwnsComposer = useViewerOverlayStore(
    (state) => threadRef !== null && state.composerOwners.includes(threadOwnerKey(threadRef)),
  );
  const coordinator = threadRef !== null && (isCoordinator(threadRef) || pageOwnsComposer);
  const cwd = useThreadCwd(threadRef);
  const artifacts = useThreadViewables(threadRef, cwd);
  // An artifact picked from the strip; it takes the viewer until closed or replaced.
  const [picked, setPicked] = useState<string | null>(null);
  const pickedIndex = picked === null ? -1 : artifacts.findIndex((entry) => entry.key === picked);
  const currentKey =
    pickedIndex >= 0
      ? picked
      : (artifacts.find((entry) => entry.name === active?.title)?.key ?? null);
  useEscapeCloses(active, close);
  const renderThread =
    props.renderThread ??
    ((ref: ScopedThreadRef, options: OverlayThreadOptions) => (
      <OverlayThread threadRef={ref} {...options} />
    ));
  const hasThread = threadRef !== null;
  return (
    <Dialog
      open={open}
      modal={false}
      // Menus inside a viewer portal outside the card; a press there is not
      // a press outside it. The backdrop, Escape and Close close it.
      disablePointerDismissal
      onOpenChange={(next) => {
        if (!next && active) close(active.key);
      }}
    >
      <DialogOverlayPopup
        onBackdropClick={() => {
          if (active) close(active.key);
        }}
        aria-label={active?.title ?? "Viewer"}
        data-viewer-overlay="true"
        // Focus starts on the page, not on its first button, so nothing in the
        // header looks pressed and the arrow keys scroll what is open.
        initialFocus={contentRef}
      >
        {active ? (
          <OverlayHeader
            entry={active}
            linked={linked}
            linkedHistory={linkedHistory}
            onCloseLinked={closeLinked}
            onPopLinkedTo={popLinkedTo}
            showThreadToggle={hasThread}
            threadCollapsed={collapsed}
            onThreadCollapsedChange={setCollapsed}
            setActionsSlot={setActionsSlot}
            setLinkedActionsSlot={setLinkedActions}
            onClose={() => close(active.key)}
          />
        ) : null}
        <div className="viewer-overlay-body">
          <div
            ref={(element) => {
              contentRef.current = element;
              setSlot(element);
            }}
            tabIndex={-1}
            className="viewer-overlay-content"
            data-viewer-overlay-content="true"
            // Kept mounted under a link target, so Back returns to the same place.
            hidden={linked !== null}
          />
          {linked ? <ViewerLinkedPane target={linked} actionsSlot={linkedActions} /> : null}
          {hasThread && !collapsed ? (
            <aside className="viewer-overlay-thread" aria-label="Thread">
              <InViewerOverlay value>
                <ThreadArtifactStrip
                  threadRef={threadRef}
                  artifacts={artifacts}
                  currentKey={currentKey}
                  onOpen={(key) => {
                    const artifact = artifacts.find((entry) => entry.key === key);
                    // While a report or document opened elsewhere holds the
                    // overlay, a viewer of the strip's own would take it and
                    // close the report; the file opens in its place instead,
                    // with Back to it.
                    if (pickedIndex < 0 && artifact && "meta" in artifact) {
                      if (key === currentKey) closeLinked();
                      else
                        openFileInFront({
                          environmentId: threadRef.environmentId,
                          threadRef,
                          cwd: cwd ?? "",
                          path: artifact.meta.filePath,
                          line: artifact.meta.line,
                        });
                      return;
                    }
                    // The picked artifact replaces whatever a link opened in front.
                    clearLinked();
                    setPicked(key);
                  }}
                />
                <div className="viewer-overlay-thread-main">
                  {renderThread(threadRef, { transcriptOnly: coordinator })}
                </div>
                {coordinator ? (
                  <div
                    ref={setThreadComposerSlot}
                    className="viewer-overlay-thread-composer"
                    data-viewer-thread-composer="true"
                  />
                ) : null}
              </InViewerOverlay>
            </aside>
          ) : null}
        </div>
        {threadRef && pickedIndex >= 0 ? (
          <ArtifactViewer
            threadRef={threadRef}
            cwd={cwd}
            artifacts={artifacts}
            index={pickedIndex}
            onIndex={(next) => setPicked(artifacts[next]?.key ?? null)}
            onClose={() => setPicked(null)}
          />
        ) : null}
      </DialogOverlayPopup>
    </Dialog>
  );
}
