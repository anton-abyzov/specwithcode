import type { EnvironmentId, ScopedThreadRef } from "@specweave-studio/contracts";
import {
  readHtmlFileLinkRequest,
  resolveHtmlFileLink,
} from "@specweave-studio/shared/htmlFileLinks";
import {
  HTML_RENDER_COPY_PATH_METHOD,
  HTML_RENDER_OPEN_FILE_METHOD,
  htmlRenderError,
  HTML_RENDER_CONTAIN_SCROLL_FRAGMENT,
  HTML_RENDER_STAGE_ALLOW,
  htmlRenderPageFragment,
  htmlRenderThemeFragment,
  htmlRenderThemeMessage,
  htmlRenderResult,
  legacyLocalPathFromOpenLink,
  isHtmlRenderSizeReport,
  readHtmlRenderContentHeight,
  readHtmlRenderFileRequest,
  readHtmlRenderLinkRequest,
} from "@specweave-studio/shared/htmlRender";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  FRAME_ESCAPE_OWN_ATTRIBUTE,
  FRAME_ESCAPE_SHELL_ATTRIBUTE,
  isFrameEscapeReport,
} from "~/components/frameEscape";
import { HtmlFileScriptsNotice } from "~/components/files/HtmlFileScriptsNotice";
import { toastManager } from "~/components/ui/toast";
import { useHtmlRenderTheme } from "~/hooks/useHtmlRenderTheme";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { openFileInFront } from "~/lib/openInFront";
import { cn } from "~/lib/utils";
import { resolvePathLinkTarget } from "~/terminal-links";

/**
 * Chromium's viewer opens with its own toolbar, a thumbnail rail and a small
 * zoom. The panel header is the only chrome we want, so ask for the page
 * alone, fitted to the panel width. Pinch and keyboard zoom, scrolling, text
 * selection and find still work inside the frame.
 */
const PDF_VIEWER_FRAGMENT = "#toolbar=0&view=FitH";

export const isPdfPreviewFile = (path: string): boolean =>
  /\.pdf$/i.test(path.split(/[?#]/, 1)[0] ?? "");

/** The link script's id. A page's own message does not use it, and is ignored. */
export function isStudioFileLinkId(id: string | number): boolean {
  return typeof id === "string" && /^studio-file-link-[1-9]\d{0,5}$/.test(id);
}

/** Asks the server for the wrapper. Keeps a query and a hash the URL already has. */
function fileFrameSrc(src: string): string {
  const hashIndex = src.indexOf("#");
  const hash = hashIndex >= 0 ? src.slice(hashIndex) : "";
  const before = hashIndex >= 0 ? src.slice(0, hashIndex) : src;
  const queryIndex = before.indexOf("?");
  const path = queryIndex >= 0 ? before.slice(0, queryIndex) : before;
  const params = new URLSearchParams(queryIndex >= 0 ? before.slice(queryIndex + 1) : "");
  params.set("studio-frame", "1");
  return `${path}?${params.toString()}${hash}`;
}

/**
 * Renders an HTML or PDF document from its URL. A workspace file page runs in
 * the locked frame. An attachment keeps today's sandboxed frame, raw URL and
 * popups. The built-in PDF viewer needs an unsandboxed frame; a PDF runs no
 * scripts. An agent's HTML render also wears the app theme.
 */
export function BrowserDocumentFrame(props: {
  readonly src: string;
  readonly title: string;
  readonly pdf: boolean;
  readonly htmlRender?: boolean;
  /** Workspace file page. The server wraps it. Attachments leave this off. */
  readonly lockedFile?: boolean;
  /** Where a file page lives, so its local links open in the viewer. Without it they are refused. */
  readonly fileLinks?: HtmlFileLinkContext | undefined;
}) {
  const className = "min-h-0 flex-1 border-0 bg-white";
  return props.pdf ? (
    // oxlint-disable-next-line react/iframe-missing-sandbox -- the built-in PDF viewer needs an unsandboxed frame.
    <iframe
      key={props.src}
      src={`${props.src}${PDF_VIEWER_FRAGMENT}`}
      title={props.title}
      // The PDF viewer keeps Escape from the page; the desktop window reports it.
      {...{ [FRAME_ESCAPE_SHELL_ATTRIBUTE]: "" }}
      className={className}
    />
  ) : props.htmlRender ? (
    <HtmlRenderPage key={props.src} src={props.src} title={props.title} />
  ) : props.lockedFile ? (
    // A new page starts with no notice.
    <HtmlFileFrame
      key={props.src}
      src={props.src}
      title={props.title}
      className={className}
      fileLinks={props.fileLinks}
    />
  ) : (
    <iframe
      key={props.src}
      src={props.src}
      title={props.title}
      className={className}
      sandbox="allow-scripts allow-forms allow-popups"
    />
  );
}

/**
 * The file a framed page is, as the app opened it: its absolute path on the
 * machine that serves it, and where a file it links should open. It comes
 * from the app, never from the page.
 */
export interface HtmlFileLinkContext {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef | null;
  readonly cwd: string;
  /** The page's own absolute path; its links resolve against it. */
  readonly filePath: string;
}

/**
 * Opens a local link a file page's reader clicked: in the viewer when it is
 * inside the page's scope (its folder, or the increment reports tree it sits
 * in), otherwise a notice that names the path. Returns what it did, for tests.
 */
export function openHtmlFileLink(
  href: string,
  context: HtmlFileLinkContext | undefined,
): "opened" | "outside" | "invalid" | "no-context" {
  if (context === undefined) {
    toastManager.add({
      type: "warning",
      title: "This page's file links open only from a project file",
      description: href,
    });
    return "no-context";
  }
  const target = resolveHtmlFileLink(href, context.filePath);
  if (target.kind === "invalid") {
    toastManager.add({ type: "warning", title: "This link is not a file path", description: href });
    return "invalid";
  }
  if (target.kind === "outside") {
    toastManager.add({
      type: "warning",
      title: "Not opened: the link leads outside this page's folder",
      description: target.path,
    });
    return "outside";
  }
  openFileInFront({
    environmentId: context.environmentId,
    threadRef: context.threadRef,
    cwd: context.cwd,
    path: target.path,
    line: undefined,
  });
  return "opened";
}

/** The locked page's report that the policy blocked its scripts (1849). */
export const HTML_FILE_PAGE_SCRIPTS_METHOD = "specwithcode/notifications/page-scripts";

export function isHtmlFilePageScriptsReport(data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false;
  const message = data as Record<string, unknown>;
  return (
    message.jsonrpc === "2.0" &&
    message.method === HTML_FILE_PAGE_SCRIPTS_METHOD &&
    message.id === undefined
  );
}

/**
 * A file's HTML page. No popups. The server wraps it. A link to another site
 * opens in the browser, and a link to a local file in the viewer, only while
 * the reader is using this frame. A page whose scripts the policy blocked gets
 * a notice above it, with a button to open the file itself (1849).
 */
function HtmlFileFrame(props: {
  readonly src: string;
  readonly title: string;
  readonly className: string;
  readonly fileLinks?: HtmlFileLinkContext | undefined;
}) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const fileLinksRef = useRef(props.fileLinks);
  useLayoutEffect(() => {
    fileLinksRef.current = props.fileLinks;
  });
  const src = fileFrameSrc(props.src);
  const [scriptsBlocked, setScriptsBlocked] = useState(false);
  // Listen before the page can load: its one report comes on DOMContentLoaded.
  useLayoutEffect(() => {
    if (typeof window === "undefined") return;
    let lastFileLink = Number.NEGATIVE_INFINITY;
    const openLink = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (!trustedFrameMessage(event, frame)) return;
      // A notice opens nothing, so it needs no reader activity.
      if (isHtmlFilePageScriptsReport(event.data)) {
        setScriptsBlocked(true);
        return;
      }
      if (!readerIsUsing(frame!)) return;
      const request = readHtmlRenderLinkRequest(event.data);
      if (request !== undefined && isStudioFileLinkId(request.id)) {
        window.open(request.url, "_blank", "noopener,noreferrer");
        return;
      }
      const fileLink = readHtmlFileLinkRequest(event.data);
      if (fileLink === undefined || !isStudioFileLinkId(fileLink.id)) return;
      // One file per this long: a page cannot flood the viewer from a held key.
      const now = performance.now();
      if (now - lastFileLink < FILE_REQUEST_INTERVAL_MS) return;
      lastFileLink = now;
      openHtmlFileLink(fileLink.href, fileLinksRef.current);
    };
    window.addEventListener("message", openLink);
    return () => window.removeEventListener("message", openLink);
  }, []);
  const fileLinks = props.fileLinks;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-html-file-frame="">
      {scriptsBlocked ? (
        <HtmlFileScriptsNotice
          file={
            fileLinks === undefined
              ? undefined
              : { environmentId: fileLinks.environmentId, filePath: fileLinks.filePath }
          }
        />
      ) : null}
      <iframe
        ref={frameRef}
        key={src}
        src={src}
        title={props.title}
        className={props.className}
        sandbox="allow-scripts allow-forms"
      />
    </div>
  );
}

// Stops a page sized in viewport units from growing its frame without end.
const HTML_RENDER_PAGE_MAX_HEIGHT = 50_000;

/**
 * An agent's HTML render opened on its own, on the page every report opens
 * on: the shared measure and margins, and room below its end. The frame takes
 * the height the page reports, so the page scrolls as one document. Until the
 * page reports, or if it never does, the frame holds a fixed height and
 * scrolls inside.
 */
function HtmlRenderPage(props: { readonly src: string; readonly title: string }) {
  const [height, setHeight] = useState<number>();
  const onContentHeight = useCallback(
    (next: number) => setHeight(Math.min(HTML_RENDER_PAGE_MAX_HEIGHT, Math.ceil(next))),
    [],
  );
  return (
    <div className="report-reader-body" data-html-render-page="true">
      <div className="report-document-page" data-measure="wide">
        <div style={{ height: height ?? "min(70vh, 40rem)" }}>
          <HtmlRenderDocument
            src={props.src}
            title={props.title}
            className="report-html-frame h-full"
            onContentHeight={onContentHeight}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Where a render's evidence links open: the thread and folder of the reply
 * showing it. It comes from the app, never from the page.
 */
export interface HtmlRenderFileTarget {
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string;
  /** False when this connection cannot read the machine's files. */
  readonly canReadFiles: boolean;
}

// One evidence request per this long; a page cannot flood the reader with files.
const FILE_REQUEST_INTERVAL_MS = 400;

/** The frame's own page asked, while the reader is using it. */
function trustedFrameMessage(event: MessageEvent, frame: HTMLIFrameElement | null): boolean {
  return (
    frame !== null &&
    event.source === frame.contentWindow &&
    // A sandboxed page without allow-same-origin always posts from the opaque origin.
    event.origin === "null"
  );
}

function readerIsUsing(frame: HTMLIFrameElement): boolean {
  return (
    !document.hidden &&
    document.activeElement === frame &&
    navigator.userActivation?.isActive !== false
  );
}

/** A home-relative path against the thread's folder, or undefined when no home is known. */
function absoluteEvidencePath(path: string, cwd: string): string | undefined {
  if (!path.startsWith("~/")) return path;
  const resolved = resolvePathLinkTarget(path, cwd);
  return resolved.startsWith("~") ? undefined : resolved;
}

/**
 * A sandboxed agent HTML render in the app theme. The page reads the theme from
 * its URL fragment before first paint, then follows changes posted to its
 * bootstrap. The first URL is kept for the frame's lifetime: signed asset URLs
 * re-mint while it stays mounted, and a new src would reload the page.
 */
export function HtmlRenderDocument(props: {
  readonly src: string;
  readonly title: string;
  readonly className?: string;
  /** Receives the page's content height whenever it changes, so an inline frame can fit it. */
  readonly onContentHeight?: ((height: number) => void) | undefined;
  readonly onEscape?: (() => void) | undefined;
  /**
   * Called when the page reports its size from inside the frame. The served page's own
   * bootstrap script sends that, so it means the page itself is on screen: an error
   * response or a failed load fires the frame's `load` too, but never reports.
   */
  readonly onPageReady?: (() => void) | undefined;
  /** Lets the page's evidence links open and copy files; without it they are refused. */
  readonly fileTarget?: HtmlRenderFileTarget | undefined;
  /** For a frame inline in the chat: the page's `scrollIntoView` moves only the page, never the thread. */
  readonly containScroll?: boolean | undefined;
  /**
   * A stage page (a presentation or animation that fills its frame): the frame may
   * play sound and go fullscreen, and loads at once. Never set it on an inline frame.
   */
  readonly stage?: boolean | undefined;
  /** Focuses the frame once the page loads, so its keys work without a click first. */
  readonly autoFocus?: boolean | undefined;
}) {
  const theme = useHtmlRenderTheme();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const fileTargetRef = useRef(props.fileTarget);
  useLayoutEffect(() => {
    fileTargetRef.current = props.fileTarget;
  });
  const [src] = useState(
    () =>
      `${props.src.split("#", 1)[0]}${htmlRenderPageFragment(props.src)}${htmlRenderThemeFragment(theme)}${props.containScroll ? HTML_RENDER_CONTAIN_SCROLL_FRAGMENT : ""}`,
  );
  const [loaded, setLoaded] = useState(false);
  const postTheme = () => {
    frameRef.current?.contentWindow?.postMessage(htmlRenderThemeMessage(theme), "*");
  };
  useEffect(postTheme, [theme]);
  // The page cannot open windows itself (an inline page runs unopened, and
  // desktop sends any window to the browser). It asks the client, which opens
  // the link only while this frame has focus and the reader has just used the
  // app. A page can take focus by script, so this stops opens on load, not a
  // page that waits for the reader's next click or key.
  useEffect(() => {
    let lastFileRequest = Number.NEGATIVE_INFINITY;
    let copying = false;
    const reply = (frame: HTMLIFrameElement, message: object) =>
      frame.contentWindow?.postMessage(message, "*");
    // Every file request, new or from an old report, shares one pace and waits for a copy.
    const admitted = (frame: HTMLIFrameElement, id: string | number) => {
      const now = performance.now();
      if (now - lastFileRequest < FILE_REQUEST_INTERVAL_MS || copying) {
        reply(frame, htmlRenderError(id, "Policy violation"));
        return false;
      }
      lastFileRequest = now;
      return true;
    };
    const openLink = (event: MessageEvent) => {
      const frame = frameRef.current;
      const request = readHtmlRenderLinkRequest(event.data);
      if (request === undefined || !trustedFrameMessage(event, frame) || !readerIsUsing(frame!)) {
        return;
      }
      // A report published before evidence links sends `/Users/…` as a URL on its own server.
      const legacyPath = legacyLocalPathFromOpenLink(request.url, frame!.src);
      if (legacyPath !== undefined) {
        if (admitted(frame!, request.id)) openEvidence(frame!, request.id, legacyPath, undefined);
        return;
      }
      window.open(request.url, "_blank", "noopener,noreferrer");
      reply(frame!, htmlRenderResult(request.id));
    };
    const openEvidence = (
      frame: HTMLIFrameElement,
      id: string | number,
      requested: string,
      line: number | undefined,
    ) => {
      const target = fileTargetRef.current;
      if (target === undefined) return reply(frame, htmlRenderError(id, "Not allowed here"));
      if (!target.canReadFiles) return reply(frame, htmlRenderError(id, "Policy violation"));
      const path = absoluteEvidencePath(requested, target.cwd);
      if (path === undefined) return reply(frame, htmlRenderError(id, "Invalid path"));
      // The file pane reads through the connection's file grant and the server's path guards.
      openFileInFront({
        environmentId: target.threadRef.environmentId,
        threadRef: target.threadRef,
        cwd: target.cwd,
        path,
        line,
      });
      reply(frame, htmlRenderResult(id));
    };
    const fileRequest = (event: MessageEvent) => {
      const frame = frameRef.current;
      if (!trustedFrameMessage(event, frame)) return;
      const data = event.data as { method?: unknown; id?: unknown } | null;
      if (
        data?.method !== HTML_RENDER_OPEN_FILE_METHOD &&
        data?.method !== HTML_RENDER_COPY_PATH_METHOD
      )
        return;
      if (!readerIsUsing(frame!)) return;
      const request = readHtmlRenderFileRequest(event.data);
      if (request === undefined) {
        if (typeof data.id === "string" || Number.isSafeInteger(data.id))
          reply(frame!, htmlRenderError(data.id as string | number, "Invalid path"));
        return;
      }
      if (!admitted(frame!, request.id)) return;
      if (request.method === "open-file") {
        openEvidence(frame!, request.id, request.path, request.line);
        return;
      }
      if (fileTargetRef.current === undefined)
        return reply(frame!, htmlRenderError(request.id, "Not allowed here"));
      // The app writes the clipboard: the sandboxed page cannot. It copies the
      // validated path exactly as the link wrote it, `~/` included.
      copying = true;
      void writeTextToClipboard(request.path, "path", undefined, { preserveBytes: true })
        .then(
          (copied) =>
            reply(
              frame!,
              copied ? htmlRenderResult(request.id) : htmlRenderError(request.id, "Copy failed"),
            ),
          () => reply(frame!, htmlRenderError(request.id, "Copy failed")),
        )
        .finally(() => {
          copying = false;
        });
    };
    window.addEventListener("message", openLink);
    window.addEventListener("message", fileRequest);
    return () => {
      window.removeEventListener("message", openLink);
      window.removeEventListener("message", fileRequest);
    };
  }, []);
  const { onContentHeight, onEscape, onPageReady } = props;
  useEffect(() => {
    if (!onEscape) return;
    const escape = (event: MessageEvent) => {
      if (
        event.source !== frameRef.current?.contentWindow ||
        document.activeElement !== frameRef.current
      )
        return;
      if (isFrameEscapeReport(event.data)) onEscape();
    };
    window.addEventListener("message", escape);
    return () => window.removeEventListener("message", escape);
  }, [onEscape]);
  // A page posts its height once per change, so listen from the commit that
  // inserts the frame; a passive effect could run after a fast page's first post.
  useLayoutEffect(() => {
    if (onContentHeight === undefined && onPageReady === undefined) return;
    const resize = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      // Any report is the page on screen; only a positive height is one to fit.
      if (isHtmlRenderSizeReport(event.data)) onPageReady?.();
      const height = readHtmlRenderContentHeight(event.data);
      if (height !== undefined) onContentHeight?.(height);
    };
    window.addEventListener("message", resize);
    return () => window.removeEventListener("message", resize);
  }, [onContentHeight, onPageReady]);
  return (
    <iframe
      ref={frameRef}
      src={src}
      title={props.title}
      // This frame's own Escape closes it; the viewer around it leaves the report alone.
      {...(onEscape ? { [FRAME_ESCAPE_OWN_ATTRIBUTE]: "" } : {})}
      // Never allow-same-origin: the opaque origin keeps the page out of the app's session.
      sandbox="allow-scripts allow-forms"
      // Only a stage frame, shown full size after the reader asked for it, may play
      // sound or go fullscreen; inline and report frames stay without either.
      allow={props.stage ? HTML_RENDER_STAGE_ALLOW : undefined}
      loading={props.stage ? "eager" : "lazy"}
      onLoad={() => {
        setLoaded(true);
        // Covers a theme change that landed while the page was loading.
        postTheme();
        if (props.autoFocus) frameRef.current?.focus({ preventScroll: true });
      }}
      // A frame whose color scheme differs from its document's paints an opaque
      // canvas, so the blank document a frame starts with would flash white in
      // dark mode. Once the page is in, its prefers-color-scheme follows the app.
      className={cn("border-0 scheme-light", props.className)}
      style={loaded ? { colorScheme: theme.appearance } : undefined}
    />
  );
}
