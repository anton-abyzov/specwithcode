import {
  EnvironmentId,
  ThreadId,
  type DesktopArtifactApp,
  type DesktopArtifactAppPermissions,
  type ScopedThreadRef,
} from "@specweave-studio/contracts";
import {
  HTML_RENDER_COLUMN_WIDTH,
  htmlRenderFrameHeight,
  type HtmlRenderReference,
} from "@specweave-studio/shared/htmlRender";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { isElectron } from "~/env";
import { useTx } from "~/i18n";
import { cn, isMacPlatform } from "~/lib/utils";
import { useUnreachableEnvironmentIds } from "~/state/environments";
import {
  useThreadHistory,
  useThreadProjection,
  useThreadShell,
  useThreadStatus,
} from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { environmentShell } from "~/state/shell";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";

import { useHtmlRenderSrc } from "../chat/HtmlRenderFrame";
import { HtmlRenderDocument } from "../files/BrowserDocumentFrame";
import { Badge } from "../ui/badge";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { ArtifactAppPermissions } from "./ArtifactAppPermissions";
import { ArtifactAppUninstallMenu } from "./ArtifactAppUninstall";
import { ProjectFileAppWindow } from "./ProjectFileAppWindow";
import {
  artifactAppPowerNotification,
  callArtifactAppPermissions,
  forwardArtifactAppPowerMessage,
} from "./artifactAppPowerMessages";
import {
  artifactAppViewState,
  newestArtifactAppPage,
  type ArtifactAppViewState,
} from "./artifactAppPage";
import {
  ARTIFACT_APP_UPDATED_NOTICE_MS,
  artifactAppVersionStorage,
  noteArtifactAppVersionShown,
} from "./artifactAppUpdated";

// A thread that never loads (an unknown machine, a stuck connection) stops
// saying "Loading" after this long.
const THREAD_WAIT_LIMIT_MS = 20_000;
// A guard against a history that never ends, far beyond any real thread: the
// window pages back to the thread's start before it says a page is gone.
const MAX_HISTORY_PAGES = 1_000;
// The same inset AppSidebarLayout keeps for the macOS window buttons.
const MACOS_WINDOW_BUTTONS_INSET = "var(--desktop-window-controls-inset, 90px)";

/**
 * An installed page's own window. The shell tells the window which install it
 * shows; the route's id only has to agree with it, so a typed or stale URL
 * cannot point the window at another install.
 */
export function ArtifactAppView({ routeInstallId }: { readonly routeInstallId: string }) {
  const [install, setInstall] = useState<DesktopArtifactApp | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    const getArtifactApp = window.desktopBridge?.getArtifactApp;
    const pending = typeof getArtifactApp === "function" ? getArtifactApp() : Promise.resolve(null);
    void pending.then(
      (app) => !cancelled && setInstall(app),
      () => !cancelled && setInstall(null),
    );
    return () => {
      cancelled = true;
    };
  }, []);
  const known = install !== undefined && install !== null && install.installId === routeInstallId;
  if (known && install.source !== undefined) {
    const fileApp = { ...install, source: install.source };
    return (
      <ArtifactAppFrame name={install.name} installId={install.installId}>
        <ProjectFileAppWindow app={fileApp} />
      </ArtifactAppFrame>
    );
  }
  return known ? (
    <InstalledPageWindow app={install} />
  ) : (
    <ArtifactAppFrame name={null}>
      <ArtifactAppMessage state={install === undefined ? "loading" : "not-installed"} />
    </ArtifactAppFrame>
  );
}

function InstalledPageWindow({ app }: { readonly app: DesktopArtifactApp }) {
  const threadRef = useMemo<ScopedThreadRef>(
    () => ({
      environmentId: EnvironmentId.make(app.environmentId),
      threadId: ThreadId.make(app.threadId),
    }),
    [app.environmentId, app.threadId],
  );
  // Same signals as a thread route: the machine's thread list, then the thread.
  const shell = useEnvironmentQuery(environmentShell.stateAtom(threadRef.environmentId));
  const threadShell = useThreadShell(threadRef);
  // Mounting the projection subscribes the thread, so a republished page arrives live.
  const thread = useThreadProjection(threadRef);
  const threadStatus = useThreadStatus(threadRef);
  const unreachable = useUnreachableEnvironmentIds().has(threadRef.environmentId);
  // What the thread shows: in a fork that includes the pages it inherited.
  const visibleItems = thread?.projection.visibleTurnItems;
  const turnItems = useMemo(() => visibleItems?.map((visible) => visible.item), [visibleItems]);
  const page = useMemo(
    () =>
      newestArtifactAppPage(turnItems ?? [], {
        title: app.title,
        attachmentId: app.attachmentId,
      }),
    [app.attachmentId, app.title, turnItems],
  );
  const [waitedTooLong, setWaitedTooLong] = useState(false);
  // The wait starts again once the page is found, so a page that a slow
  // machine sent late still gets its own time to load.
  const pageFound = page !== null;
  useEffect(() => {
    setWaitedTooLong(false);
    const timer = window.setTimeout(() => setWaitedTooLong(true), THREAD_WAIT_LIMIT_MS);
    return () => window.clearTimeout(timer);
  }, [pageFound]);
  // The thread arrives as its newest window; a page published long ago may sit
  // in older history, so page back to the start of the thread before calling it gone.
  const history = useThreadHistory(threadRef);
  const loadEarlier = useAtomCommand(threadEnvironment.loadEarlierHistory, {
    label: "load earlier thread history",
    reportFailure: false,
  });
  // Bumped when a read settles, so the next page is asked for even if the loading flag never flipped.
  const [historyPages, setHistoryPages] = useState(0);
  // A read that fails stops the paging; the window then says the thread is not available.
  const [historyFailed, setHistoryFailed] = useState(false);
  const canPageBack =
    page === null &&
    threadStatus === "live" &&
    history.hasMoreHistory &&
    history.error === null &&
    !historyFailed &&
    historyPages < MAX_HISTORY_PAGES;
  // A failed read (thrown, or reported as the history's error) or the paging
  // guard leaves older history unread, so a missing page there is unknown.
  const historyIncomplete =
    page === null &&
    history.hasMoreHistory &&
    (historyFailed || history.error !== null || historyPages >= MAX_HISTORY_PAGES);
  useEffect(() => {
    if (!canPageBack || history.loading || historyPages >= MAX_HISTORY_PAGES) return;
    // Counted when the read settles: the history's own loading flag holds off a second read.
    void loadEarlier({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId },
    })
      .catch(() => setHistoryFailed(true))
      .finally(() => setHistoryPages((pages) => pages + 1));
  }, [canPageBack, history.loading, historyPages, loadEarlier, threadRef]);
  const olderHistoryPending = canPageBack || (page === null && history.loading);
  const state = artifactAppViewState({
    install: app,
    routeInstallId: app.installId,
    // History that could not be read to its start is not proof the page is gone.
    environmentUnreachable: unreachable || historyIncomplete,
    threadListLoaded: shell.data?.snapshot._tag === "Some",
    threadListed: threadShell !== null,
    threadDeleted: threadShell?.deletedAt != null,
    threadStatus,
    pageFound: page !== null,
    olderHistoryPending,
    // A slow machine retries an older page for up to about 90 s; wait it out.
    waitedTooLong: waitedTooLong && !olderHistoryPending,
  });
  // What the shell says the version in this window may do; null until it has answered.
  const [permissions, setPermissions] = useState<DesktopArtifactAppPermissions | null>(null);
  const showsPage = state === "ready" && page !== null;
  const shownAttachmentId = showsPage ? page.attachmentId : null;
  // A newer version than the one this window showed last time says so for a moment,
  // counted from when its own page reports from the frame, not from when the thread names it.
  // Each version gets its own moment: a second update restarts the count.
  const [updatedVersion, setUpdatedVersion] = useState<string | null>(null);
  const onShown = useCallback(
    (attachmentId: string) => {
      if (noteArtifactAppVersionShown(artifactAppVersionStorage(), app.installId, attachmentId)) {
        setUpdatedVersion(attachmentId);
      }
    },
    [app.installId],
  );
  useEffect(() => {
    if (updatedVersion === null) return;
    const timer = window.setTimeout(() => setUpdatedVersion(null), ARTIFACT_APP_UPDATED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [updatedVersion]);
  const updated = updatedVersion !== null && updatedVersion === shownAttachmentId;
  return (
    <ArtifactAppFrame
      name={app.name}
      installId={app.installId}
      updated={updated}
      // Only for the version on screen: a stale answer never fills the menu.
      permissions={
        permissions !== null && permissions.attachmentId === shownAttachmentId ? permissions : null
      }
      onPermissions={setPermissions}
    >
      {showsPage ? (
        // Keyed by attachment: a newer page with the title mints its own URL and frame.
        <InstalledPage
          key={page.attachmentId}
          environmentId={threadRef.environmentId}
          page={page}
          name={app.name}
          unreachable={unreachable || waitedTooLong}
          onPermissions={setPermissions}
          onShown={onShown}
        />
      ) : (
        <ArtifactAppMessage state={state} />
      )}
    </ArtifactAppFrame>
  );
}

/**
 * The page in the same sandboxed frame the thread uses, never loaded top
 * level, so it is never same-origin with the app. The frame takes the page's
 * height, at least the window's, and the window scrolls.
 */
function InstalledPage(props: {
  readonly environmentId: EnvironmentId;
  readonly page: HtmlRenderReference;
  readonly name: string;
  /** The machine is down or never answered, so a page not yet loaded cannot load. */
  readonly unreachable: boolean;
  readonly onPermissions: (permissions: DesktopArtifactAppPermissions | null) => void;
  /** The version's own page is on screen in the window. */
  readonly onShown: (attachmentId: string) => void;
}) {
  const tx = useTx();
  const { attachmentId, title } = props.page;
  const { src, failed } = useHtmlRenderSrc(props.environmentId, attachmentId, title);
  const { onPermissions } = props;
  // The shell is told which version this window shows, and where, before the frame loads:
  // it stops every frame navigation except to that address, and asks for consent when the
  // version declares powers. The frame mounts once the shell has answered.
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (src === null) return;
    let cancelled = false;
    void callArtifactAppPermissions({ action: "open", attachmentId, url: src }).then(
      (permissions) => {
        if (cancelled) return;
        onPermissions(permissions);
        setOpened(true);
      },
    );
    return () => {
      cancelled = true;
      onPermissions(null);
      // The version leaves the window: whatever it held on the desktop goes with it.
      void callArtifactAppPermissions({ action: "close" });
    };
  }, [attachmentId, onPermissions, src]);
  const { onShown } = props;
  // Counted once the version's own page reports from the frame: an error page loads too.
  const noted = useRef(false);
  const onPageReady = useCallback(() => {
    if (noted.current) return;
    noted.current = true;
    onShown(attachmentId);
  }, [attachmentId, onShown]);
  if (src !== null && opened) {
    return (
      <InstalledPageDocument
        src={src}
        page={props.page}
        name={props.name}
        onPageReady={onPageReady}
      />
    );
  }
  // A cached page whose machine is away cannot mint its URL; say so rather than load forever.
  if (props.unreachable) return <ArtifactAppMessage state="thread-unavailable" />;
  return (
    <Empty className="min-h-0 flex-1" role="status">
      <EmptyHeader>
        <EmptyTitle>
          {failed ? tx("Unable to load {name}", { name: props.name }) : tx("Loading…")}
        </EmptyTitle>
      </EmptyHeader>
    </Empty>
  );
}

function InstalledPageDocument(props: {
  readonly src: string;
  readonly page: HtmlRenderReference;
  readonly name: string;
  readonly onPageReady: () => void;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ width: HTML_RENDER_COLUMN_WIDTH, height: 0 });
  useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const measure = () => {
      if (scroller.clientWidth > 0) {
        setViewport({ width: scroller.clientWidth, height: scroller.clientHeight });
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);
  const [contentHeight, setContentHeight] = useState<number>();
  const { attachmentId } = props.page;
  // The page asks for desktop powers on the frame's channel. Only a request from this
  // window's own frame is forwarded, tagged with the version mounted here; the shell decides.
  useEffect(() => {
    const frameWindow = () => scrollerRef.current?.querySelector("iframe")?.contentWindow ?? null;
    const onMessage = (event: MessageEvent) => {
      forwardArtifactAppPowerMessage({
        event,
        frameWindow: frameWindow(),
        attachmentId,
        power: window.desktopBridge?.artifactAppPower,
        reply: (message) => frameWindow()?.postMessage(message, "*"),
      });
    };
    window.addEventListener("message", onMessage);
    // A tray click or a shortcut press, for this version only.
    const subscribe = window.desktopBridge?.onArtifactAppPowerEvent;
    const unsubscribe =
      typeof subscribe === "function"
        ? subscribe((event) => {
            const message = artifactAppPowerNotification(event, attachmentId);
            if (message !== undefined) frameWindow()?.postMessage(message, "*");
          })
        : undefined;
    return () => {
      window.removeEventListener("message", onMessage);
      unsubscribe?.();
    };
  }, [attachmentId]);
  // A stage page is the window: it fills it exactly, never scrolls, and takes the keys.
  const stage = props.page.stage === true;
  const height = stage
    ? "100%"
    : Math.max(
        viewport.height,
        Math.min(
          50_000,
          contentHeight ?? htmlRenderFrameHeight(props.page, viewport.width, contentHeight),
        ),
      );
  return (
    <div
      ref={scrollerRef}
      className={cn(
        "min-h-0 flex-1 overscroll-contain",
        stage ? "overflow-hidden bg-black" : "overflow-auto",
      )}
    >
      <div className="w-full" style={{ height }}>
        <HtmlRenderDocument
          src={props.src}
          title={props.name}
          className="block size-full"
          onContentHeight={stage ? undefined : setContentHeight}
          stage={stage}
          autoFocus={stage}
          onPageReady={props.onPageReady}
        />
      </div>
    </div>
  );
}

/**
 * The window's chrome: a draggable strip with the app's name, its permissions
 * and a quiet More menu that holds Uninstall behind a confirm.
 */
export function ArtifactAppFrame(props: {
  readonly name: string | null;
  readonly installId?: string;
  readonly permissions?: DesktopArtifactAppPermissions | null;
  readonly onPermissions?: (permissions: DesktopArtifactAppPermissions) => void;
  /** The window shows a newer version than last time. */
  readonly updated?: boolean;
  readonly children: ReactNode;
}) {
  const tx = useTx();
  const { name, installId } = props;
  useEffect(() => {
    if (name !== null) document.title = name;
  }, [name]);
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
  const canUninstall = typeof bridge?.uninstallArtifactApp === "function";
  const macosDesktop =
    isElectron && typeof navigator !== "undefined" && isMacPlatform(navigator.platform);
  return (
    <div className="flex h-svh min-h-0 flex-col bg-background text-foreground">
      <header
        className={cn(
          "flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center gap-3 border-b border-border px-3 wco:pr-(--workspace-native-controls-inset)",
          isElectron && "drag-region",
        )}
        // Clear of the macOS window buttons, as the main window's title row is.
        style={macosDesktop ? { paddingLeft: MACOS_WINDOW_BUTTONS_INSET } : undefined}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <h1 className="min-w-0 truncate text-compact font-semibold">
            {name ?? tx("Installed page")}
          </h1>
          {props.updated === true ? (
            <Badge variant="info" size="sm" role="status">
              {tx("Updated")}
            </Badge>
          ) : null}
        </div>
        {props.permissions != null && props.onPermissions !== undefined ? (
          <ArtifactAppPermissions permissions={props.permissions} onChange={props.onPermissions} />
        ) : null}
        {installId !== undefined && name !== null && canUninstall ? (
          // A button, so the header's drag region leaves it clickable.
          <ArtifactAppUninstallMenu name={name} installId={installId} />
        ) : null}
      </header>
      {props.children}
    </div>
  );
}

function ArtifactAppMessage({ state }: { readonly state: ArtifactAppViewState }) {
  const tx = useTx();
  const copy =
    state === "not-installed"
      ? {
          title: tx("This app is not installed"),
          description: tx("Install it again from the report in its thread."),
        }
      : state === "thread-unavailable"
        ? {
            title: tx("This page's thread is not available"),
            description: tx(
              "Its machine may be offline, or the thread was deleted. Open Persi to check.",
            ),
          }
        : state === "page-missing"
          ? {
              title: tx("This page is no longer in its thread"),
              description: tx("Ask the agent to publish it again under the same title."),
            }
          : { title: tx("Loading…"), description: null };
  return (
    <Empty className="min-h-0 flex-1" role={state === "loading" ? "status" : undefined}>
      <EmptyHeader>
        <EmptyTitle>{copy.title}</EmptyTitle>
        {copy.description ? <EmptyDescription>{copy.description}</EmptyDescription> : null}
      </EmptyHeader>
    </Empty>
  );
}
