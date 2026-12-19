import { handsSettingsLocation } from "./settings/settingsScopeNavigation";
import { usePrimaryEnvironment } from "../state/environments";
import { useTx } from "../i18n";
import { useAtomValue } from "@effect/atom-react";
import { DESKTOP_FEEDBACK_ACTIONS } from "@specweave-studio/contracts";
import { useSettingsOriginTracker } from "./settings/useSettingsOriginTracker";
import * as Schema from "effect/Schema";
import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useLocation, useNavigate, useParams } from "@tanstack/react-router";

import { isElectron } from "../env";
import { getLocalStorageItem, removeLocalStorageItem } from "../hooks/useLocalStorage";
import {
  isRichTextBoldShortcut,
  resolveShortcutCommand,
  shortcutLabelForCommand,
} from "../keybindings";
import { isEditableFocused } from "../lib/editableFocus";
import { isPreviewFocused } from "../lib/previewFocus";
import { isTerminalFocused } from "../lib/terminalFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { selectActiveRightPanel, useRightPanelStore } from "../rightPanelStore";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../terminalUiStateStore";
import { resolveThreadRouteRef } from "../threadRoutes";
import { cn, isMacPlatform } from "../lib/utils";
import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import { stackedThreadToast, toastManager } from "./ui/toast";
import { HANDS_WELCOME, liveAgentErrorText, showHandsWelcome } from "./settings/liveAgentBridge";

import { primaryServerKeybindingsAtom } from "../state/server";
import {
  useEnvironmentIdentificationMode,
  useInboxSidebarEnabled,
  useLegacySidebarEnabled,
} from "../hooks/useSettings";
import {
  PanelAnimationSuppressionProvider,
  usePanelAnimationSettings,
  usePanelNavigationSuppression,
} from "../panelAnimations";
import { useThreadVisitedMigration } from "../hooks/useThreadVisitedMigration";
const LegacyThreadSidebar = lazy(() => import("./LegacySidebar"));
const ThreadSidebar = lazy(() => import("./Sidebar"));
import { DeferredViewerOverlayHost } from "./DeferredViewerOverlayHost";
import { ViewerOverlayRouteGuard } from "./ViewerOverlayRouteGuard";
import { LowDiskSpaceBanner } from "./LowDiskSpaceBanner";
import { NextNeedsYouShortcut } from "./NextNeedsYouShortcut";
import StudioSidebar from "./studio/shell/StudioSidebar";
import { UnreachableHostsProvider } from "../studio/unreachableHosts";
import { SidebarBrandWidthProbe } from "./sidebar/SidebarChrome";
import { MainAppLocationTracker } from "./sidebar/mainAppLocation";
import { useSidebarStageBackdropVariant } from "./SidebarStageBackdrop";
import { useProjects } from "../state/entities";
import { useOpenFeedback } from "./github/SendFeedback";
import type { FeedbackKind } from "./github/feedback";
import { FolderCopyWatchers } from "./studio/FolderCopyWatchers";
import { onDesktopMenuAction } from "./studio/guidedTour/desktopMenuActions";
import {
  clampThreadSidebarWidth,
  resolveInitialThreadSidebarWidth,
  resolveThreadSidebarMaximumWidth,
  resolveThreadSidebarMinimumWidth,
  THREAD_MAIN_CONTENT_MIN_WIDTH,
  THREAD_SIDEBAR_WIDTH_STORAGE_KEY,
} from "./threadSidebarWidth";
import {
  Sidebar,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
  useSidebar,
  useSidebarVisibility,
} from "./ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";
import { parseQuickAskOpenAction } from "./quickAsk/quickAsk.logic";
const HandsWelcome = lazy(() => import("./settings/HandsWelcome"));

const MACOS_TRAFFIC_LIGHTS_LEFT_INSET = "var(--desktop-window-controls-inset, 90px)";

function subscribeToViewportWidth(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

function readViewportWidth(): number {
  return window.innerWidth;
}

function readInitialThreadSidebarWidth(): number {
  try {
    return resolveInitialThreadSidebarWidth(
      getLocalStorageItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY, Schema.Finite),
      window.innerWidth,
    );
  } catch (error) {
    console.error("Could not read persisted thread sidebar width.", error);
    return resolveInitialThreadSidebarWidth(null, window.innerWidth);
  }
}

function SidebarControl() {
  const tx = useTx();
  const usagePageOpen = useLocation({ select: (location) => location.pathname === "/usage" });
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const { toggleSidebar } = useSidebar();
  const isSidebarVisible = useSidebarVisibility();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const stageBackdropVariant = useSidebarStageBackdropVariant(
    environmentIdentificationMode === "artwork",
  );
  const shortcutLabel = shortcutLabelForCommand(keybindings, "sidebar.toggle", {
    context: { usagePageOpen },
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("[data-keybinding-capture]")
      ) {
        return;
      }
      if (
        isRichTextBoldShortcut(event) &&
        event.target instanceof HTMLElement &&
        event.target.closest('[data-composer-rich-text="true"]')
      ) {
        // The rich-text composer claims Mod+B for bold; the toggle stays
        // available everywhere else, including the plain-text composer.
        return;
      }
      if (
        resolveShortcutCommand(event, keybindings, { context: { usagePageOpen } }) !==
        "sidebar.toggle"
      )
        return;

      event.preventDefault();
      event.stopPropagation();
      toggleSidebar();
    };

    // Capture before focused editors consume commands such as Mod+B for rich-text formatting.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [keybindings, toggleSidebar, usagePageOpen]);

  return (
    // The right-side layout controls carry mr-px (border compensation inside
    // the panel), so the trigger mirrors it: both clusters sit one extra pixel
    // off their edge and the titlebar reads symmetric.
    <div
      className="pointer-events-none fixed left-[var(--workspace-controls-left)] top-[var(--workspace-controls-top)] z-50 ml-px flex h-[var(--workspace-topbar-height)] items-center"
      data-sidebar-control=""
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <SidebarTrigger
              // Over the stage artwork the trigger is a control on imagery, like the media
              // viewer's arrows; that variant positions itself, so the layout is reset here.
              variant={isSidebarVisible && stageBackdropVariant ? "media-navigation" : "ghost"}
              className={cn(
                "pointer-events-auto",
                isSidebarVisible && stageBackdropVariant && "relative top-auto translate-y-0",
              )}
              aria-label={tx("Toggle main sidebar")}
            />
          }
        />
        <TooltipPopup side="bottom">
          {shortcutLabel
            ? tx("Toggle main sidebar ({shortcut})", { shortcut: shortcutLabel })
            : tx("Toggle main sidebar")}
        </TooltipPopup>
      </Tooltip>
    </div>
  );
}

// Moves through the app's route history like a browser's back/forward buttons.
function NavigationHistoryShortcuts() {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const routeThreadRef = useParams({
    strict: false,
    select: (params) => resolveThreadRouteRef(params),
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("[data-keybinding-capture]")
      ) {
        return;
      }
      const command = resolveShortcutCommand(event, keybindings, {
        context: {
          terminalFocus: isTerminalFocused(),
          terminalOpen: routeThreadRef
            ? selectThreadTerminalUiState(
                useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
                routeThreadRef,
              ).terminalOpen
            : false,
          previewFocus: isPreviewFocused(),
          previewOpen: routeThreadRef
            ? selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, routeThreadRef) ===
              "preview"
            : false,
          editableFocus: isEditableFocused(event.target),
          modelPickerOpen: isModelPickerOpen(),
        },
      });
      if (command !== "navigation.back" && command !== "navigation.forward") return;

      event.preventDefault();
      event.stopPropagation();
      if (command === "navigation.back") window.history.back();
      else window.history.forward();
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings, routeThreadRef]);

  return null;
}

// Settings swaps the thread sidebar out of the tree. Keep the lightweight
// project projection subscribed so returning to a draft never renders the
// zero-project state while the environment snapshot reconnects.
function ProjectProjectionRetention() {
  useProjects();
  return null;
}

export function AppSidebarLayout({ children }: { children: ReactNode }) {
  const tx = useTx();
  const navigate = useNavigate();
  const legacySidebarEnabled = useLegacySidebarEnabled();
  const inboxSidebarEnabled = useInboxSidebarEnabled();
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  // Settings routes show the settings nav in place of whichever thread
  // sidebar is active.
  // Seeds server-side visited tracking from this browser's localStorage the
  useThreadVisitedMigration();
  useSettingsOriginTracker();
  const pathname = useLocation({ select: (location) => location.pathname });
  const panelAnimationsSuppressed = usePanelNavigationSuppression(pathname);
  const routePanelAnimationsActive = panelAnimationsActive && !panelAnimationsSuppressed;
  const isMacosDesktop = isElectron && isMacPlatform(navigator.platform);
  const [sidebarWidth, setSidebarWidth] = useState(readInitialThreadSidebarWidth);
  // Subscribed rather than read once: the clamp must track live window size,
  // and a clamped drag ends with an unchanged width, which skips the re-render
  // that would otherwise refresh a render-time snapshot.
  const viewportWidth = useSyncExternalStore(subscribeToViewportWidth, readViewportWidth);
  const [brandWidth, setBrandWidth] = useState(0);
  const sidebarMinimumWidth = resolveThreadSidebarMinimumWidth(brandWidth);
  const sidebarMaximumWidth = resolveThreadSidebarMaximumWidth(viewportWidth, sidebarMinimumWidth);
  const resetSidebarWidth = () => {
    try {
      removeLocalStorageItem(THREAD_SIDEBAR_WIDTH_STORAGE_KEY);
    } catch (error) {
      console.error("Could not clear persisted thread sidebar width.", error);
    }
    setSidebarWidth(resolveInitialThreadSidebarWidth(null, viewportWidth));
  };
  const [isWindowFullscreen, setIsWindowFullscreen] = useState(() => {
    const getWindowFullscreenState = window.desktopBridge?.getWindowFullscreenState;
    return isMacosDesktop && typeof getWindowFullscreenState === "function"
      ? getWindowFullscreenState()
      : false;
  });
  const sidebarProviderStyle = {
    "--sidebar-width": `${clampThreadSidebarWidth(sidebarWidth, sidebarMinimumWidth, sidebarMaximumWidth)}px`,
    "--panel-animation-duration": `${panelAnimationDurationMs}ms`,
    ...(isMacosDesktop && !isWindowFullscreen
      ? { "--workspace-controls-left": MACOS_TRAFFIC_LIGHTS_LEFT_INSET }
      : {}),
  } as CSSProperties;

  useEffect(() => {
    if (!isMacosDesktop) return;
    const bridge = window.desktopBridge;
    if (!bridge) return;
    const { getWindowFullscreenState, onWindowFullscreenStateChange } = bridge;
    if (
      typeof getWindowFullscreenState !== "function" ||
      typeof onWindowFullscreenStateChange !== "function"
    ) {
      return;
    }

    const unsubscribe = onWindowFullscreenStateChange(setIsWindowFullscreen);
    setIsWindowFullscreen(getWindowFullscreenState());
    return unsubscribe;
  }, [isMacosDesktop]);

  const [handsOpen, setHandsOpen] = useState(false);
  useEffect(() => {
    // A session's own words stay until closed: what they report (a missing key) lasts. The same
    // words again replace the ones on screen.
    const notes = new Map<string, string>();
    return window.desktopBridge?.liveAgent?.onNotice?.(
      (error) => {
        const id = toastManager.add(
          stackedThreadToast({
            type: "warning",
            title: LIVE_AGENT_NAME,
            description: liveAgentErrorText(error, tx),
            ...(error === "shortcut_taken"
              ? {
                  actionProps: {
                    children: tx("Change"),
                    onClick: () => {
                      toastManager.close(id);
                      showHandsWelcome();
                    },
                  },
                }
              : {}),
          }),
        );
      },
      (message, confirmation) => {
        if (confirmation) {
          toastManager.add(
            stackedThreadToast({
              type: "success",
              title: LIVE_AGENT_NAME,
              description: message,
              timeout: 8000,
            }),
          );
          return;
        }
        const shown = notes.get(message);
        if (shown !== undefined) toastManager.close(shown);
        notes.set(
          message,
          toastManager.add(
            stackedThreadToast({
              type: "warning",
              title: LIVE_AGENT_NAME,
              description: message,
              timeout: 0,
            }),
          ),
        );
      },
    );
  }, [tx]);
  useEffect(() => {
    const welcome = () => setHandsOpen(true);
    window.addEventListener(HANDS_WELCOME, welcome);
    return () => window.removeEventListener(HANDS_WELCOME, welcome);
  }, []);
  const thisMac = usePrimaryEnvironment()?.environmentId ?? null;
  const openFeedback = useOpenFeedback();
  useEffect(() => {
    const unsubscribe = onDesktopMenuAction(window.desktopBridge, (action) => {
      if (action === "open-jarvis-preferences") {
        const where = handsSettingsLocation(thisMac);
        void navigate({ ...where, search: where.search as never });
      }
      if (action === "open-appearance-settings") {
        void navigate({ to: "/settings/appearance" });
      }
      if (action === "open-settings") {
        const isSettingsRoute = /^\/settings(\/|$)/.test(pathname);
        if (!isSettingsRoute) {
          void navigate({ to: "/settings" });
        }
      }
      // Only the talk shortcut and the File menu send this, when a start was refused for
      // something setup fixes: the window opens on that step.
      if (action === "open-live-agent-settings") {
        showHandsWelcome(undefined, { resume: true });
      }
      // A setup notice from screen sharing (1519): its section, on this machine's page.
      if (action === "open-screen-share-settings") {
        void navigate({ to: "/settings/machines", hash: "screen-sharing" });
      }
      // "Open in Persi" from the quick pop-up (1678): its conversation, here.
      const quickAsk = parseQuickAskOpenAction(action);
      if (quickAsk) {
        void navigate({ to: "/$environmentId/$threadId", params: quickAsk });
      }
      const feedbackKind = (Object.keys(DESKTOP_FEEDBACK_ACTIONS) as FeedbackKind[]).find(
        (kind) => DESKTOP_FEEDBACK_ACTIONS[kind] === action,
      );
      if (feedbackKind) openFeedback(feedbackKind);
    });

    return () => {
      unsubscribe?.();
    };
  }, [navigate, openFeedback, pathname, thisMac]);

  return (
    <UnreachableHostsProvider>
      <PanelAnimationSuppressionProvider value={panelAnimationsSuppressed}>
        <SidebarProvider
          className="h-dvh! min-h-0!"
          data-panel-animations={routePanelAnimationsActive ? "true" : "false"}
          defaultOpen
          style={sidebarProviderStyle}
        >
          {handsOpen && (
            <Suspense fallback={null}>
              <HandsWelcome onClose={() => setHandsOpen(false)} />
            </Suspense>
          )}
          <SidebarBrandWidthProbe onWidthChange={setBrandWidth} />
          <ProjectProjectionRetention />
          <Sidebar
            side="left"
            collapsible="offcanvas"
            data-app-sidebar=""
            role="navigation"
            aria-label={tx("Projects and chats")}
            resizable={{
              maxWidth: sidebarMaximumWidth,
              minWidth: sidebarMinimumWidth,
              shouldAcceptWidth: ({ currentWidth, nextWidth, wrapper }) =>
                nextWidth <= currentWidth ||
                wrapper.clientWidth - nextWidth >= THREAD_MAIN_CONTENT_MIN_WIDTH,
              storageKey: THREAD_SIDEBAR_WIDTH_STORAGE_KEY,
              onResize: setSidebarWidth,
            }}
          >
            {/* Settings opens as a sheet over the app, so the app sidebar stays. */}
            {legacySidebarEnabled ? (
              <Suspense fallback={null}>
                <LegacyThreadSidebar />
              </Suspense>
            ) : inboxSidebarEnabled ? (
              <Suspense fallback={null}>
                <ThreadSidebar />
              </Suspense>
            ) : (
              <StudioSidebar />
            )}
            <SidebarRail onDoubleClick={resetSidebarWidth} />
          </Sidebar>
          {children}
          <SidebarControl />
          <LowDiskSpaceBanner />
          <FolderCopyWatchers />
          <DeferredViewerOverlayHost />
          <ViewerOverlayRouteGuard />
          <NavigationHistoryShortcuts />
          <NextNeedsYouShortcut />
          <MainAppLocationTracker />
        </SidebarProvider>
      </PanelAnimationSuppressionProvider>
    </UnreachableHostsProvider>
  );
}
