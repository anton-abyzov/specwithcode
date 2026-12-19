import { PermissionUpdateNotice } from "../components/PermissionUpdateNotice";
import { type ServerLifecycleWelcomePayload } from "@specweave-studio/contracts";
import { scopedProjectKey, scopeProjectRef } from "@specweave-studio/client-runtime/environment";
import {
  Outlet,
  Link,
  redirect,
  createRootRoute,
  type ErrorComponentProps,
  useLocation,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { Check, Copy } from "lucide";
import {
  type ReactNode,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { APP_BASE_NAME, APP_DISPLAY_NAME, APP_STAGE_LABEL, APP_VERSION } from "../branding";
import { resolveServerBackedAppDisplayName } from "../branding.logic";
import { AppSidebarLayout } from "../components/AppSidebarLayout";
import { CommandPalette } from "../components/CommandPalette";
import { GuidedTourHost } from "../components/studio/guidedTour/GuidedTour";
import { ConversationFindBar } from "../components/find/ConversationFindBar";
import { installConversationSelection } from "../lib/conversationSelection";
import { ModsHost } from "../mods/ModsHost";
import { CustomSnoozeDialogHost } from "../components/CustomSnoozeDialog";
import { ThreadMoveDialogHost } from "../components/ThreadMoveDialog";
import { ChatSettingsDialogHost } from "../components/chat/ChatSettingsDialog";
import { UsageSheetHost } from "../components/usage/UsageSheet";
import { HandoffDesktopBridge } from "../components/handoff/HandoffDesktopBridge";
import { HandOffMachineDialogHost } from "../components/handoff/HandOffMachineDialog";
import { PersonalContinuationDialogHost } from "../components/chat/PersonalContinuationDialog";
import { HandOffThreadDialogHost } from "../components/handoff/HandOffThreadDialog";
import { AwayDialogHost } from "../components/away/AwayDialog";
import { MachineToolInstallDialogHost } from "../components/machineTools/MachineToolInstallDialog";
import { ConfirmDialogHost } from "../components/ConfirmDialogHost";
import { SignInViewerHost } from "../components/signIn/SignInViewer";
import { ClaudeShipLaunchHost } from "../components/chat/claudeShipLaunches";
import {
  DeviceApprovalNoticesHost,
  DeviceApprovalPromptHost,
  DeviceWaitingForApprovalHost,
} from "../components/devices/ConnectDeviceHosts";
import { KeybindingsConfigWarning } from "../components/KeybindingsConfigWarning";
import { FirstRunGate } from "../components/onboarding/FirstRunGate";
import { ConnectOnboardingDialog } from "../components/cloud/ConnectOnboardingDialog";
import { RelayClientInstallDialog } from "../components/cloud/RelayClientInstallDialog";
import { SshPasswordPromptDialog } from "../components/desktop/SshPasswordPromptDialog";
import { SnapShotCoordinator } from "../components/desktop/SnapShotCoordinator";
import { DesktopAppActivationCoordinator } from "../components/desktop/DesktopAppActivationCoordinator";
import { LinkReceipts } from "../components/shareBundles/LinkGrantDialog";
import { DesktopOpenFileCoordinator } from "../components/desktop/DesktopOpenFileCoordinator";
import { RunningThreadKeepAlive } from "../components/desktop/RunningThreadKeepAlive";
import { KeepAwakeWhileWorking } from "../components/desktop/KeepAwakeWhileWorking";
import { ComputerUseHost } from "../components/desktop/ComputerUseHost";
import { AutoConnectPrivateMachines } from "../components/AutoConnectPrivateMachines";
import { CoordinatorSync } from "../components/studio/CoordinatorSync";
import { LinkedMemorySync } from "../components/studio/LinkedMemorySync";
import { LinkedPlanSync } from "../components/studio/LinkedPlanSync";
import { ModelReplaceSync } from "../components/settings/ModelReplaceSync";
import { ProviderUpdateLaunchNotification } from "../components/ProviderUpdateLaunchNotification";
import { FleetJoinNotice } from "../components/FleetJoinNotice";
import { LegacyThreadMigrationToast } from "../components/LegacyThreadMigrationToast";
import { ChromePeerNotifications } from "../components/ChromePeerNotifications";
import { ThreadNotificationCoordinator } from "../components/ThreadNotificationCoordinator";
import { ReopenClosedViewShortcut } from "../components/ReopenClosedViewShortcut";
import { ProjectCloneToastCoordinator } from "../components/ProjectCloneToastCoordinator";
import { AddToMachineJobRunner } from "../components/AddToMachineJobRunner";
import { SlowRpcRequestToastCoordinator } from "../components/SlowRpcRequestToastCoordinator";
import { ChatGptWelcomeCoordinator } from "../components/settings/ChatGptWelcomeCoordinator";
import { ProviderAuthCallbackCoordinator } from "../components/settings/ProviderAuthCallbackCoordinator";
import { ThemeEditorHost } from "../components/settings/ThemeEditorHost";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { useDefaultThemeAdoption } from "../hooks/useDefaultTheme";
import { useEnvironmentThemeSync } from "../hooks/useEnvironmentTheme";
import { Button } from "../components/ui/button";
import { MorphIcon } from "~/components/MorphIcon";
import { StandalonePage, StandalonePageHeader } from "../components/ui/standalone-page";
import { isArtifactAppWindow, isQuickAskWindow, isScreenViewerWindow } from "../lib/projectWindow";
const QuickAskLayout = lazy(() =>
  import("../components/quickAsk/QuickAskLayout").then((module) => ({
    default: module.QuickAskLayout,
  })),
);
import { SidebarProvider } from "../components/ui/sidebar";
import { UnreachableHostsProvider } from "../studio/unreachableHosts";
import {
  AnchoredToastProvider,
  stackedThreadToast,
  ToastProvider,
  toastManager,
} from "../components/ui/toast";
import { isElectron } from "../env";
import { cn } from "../lib/utils";
import { applyAppearanceFontVariables } from "~/appearanceFonts";
import { applyAppearanceContrast } from "~/appearanceContrast";
import { useClientSettings } from "../hooks/useSettings";
import {
  deriveLogicalProjectKeyFromSettings,
  derivePhysicalProjectKeyFromPath,
  selectProjectGroupingSettings,
} from "../logicalProject";
import { useUiStateStore } from "../uiStateStore";
import { syncBrowserChromeTheme } from "../hooks/useTheme";
import { configureClientTracing } from "../observability/clientTracing";
import {
  isPrimaryEnvironmentDesktopLoginError,
  isPrimaryEnvironmentStartupError,
  resolveInitialServerAuthGateState,
} from "../environments/primary";
import { PrimaryServiceStarting } from "../components/startup/PrimaryServiceStarting";
import { endStartupWait, recordStartupFailure, useStartupRetry } from "../lib/startupRetry";
import { hasHostedPairingRequest, isHostedStaticApp } from "../hostedPairing";
import { isLocalEnvironmentDisabled } from "../localEnvironment";
import { useAtomValue } from "@effect/atom-react";
import { useEnvironments, usePrimaryEnvironment } from "../state/environments";
import {
  primaryServerConfigAtom,
  primaryServerConfigEventAtom,
  primaryServerWelcomeAtom,
} from "../state/server";
import { readProject, setActiveEnvironmentId, useActiveEnvironmentId } from "../state/entities";
import {
  createKeybindingsUpdateToastController,
  type KeybindingsUpdateToastController,
} from "../components/KeybindingsUpdateToast.logic";

import { getDesktopSnapShotBridge } from "../lib/desktopSnapShot";
import { installDesktopPasteAsText } from "../lib/desktopPasteAsText";
import { shouldResumeSnapShotSetupOnStartup } from "../lib/snapShotSetupResume";
import { useRenderErrorComponentStackLines } from "../lib/renderErrorDiagnostics";
import { useRetryLoadOnBackendReady } from "../lib/retryLoadOnBackendReady";
import { isChunkLoadError } from "../lib/chunkReloadGuard";

/** Routes under this prefix are installed-page windows; see ArtifactAppLayout. */
const ARTIFACT_APP_PATH_PREFIX = "/artifact-app/";
/** Routes under this prefix are a machine's screen in a window of its own (1519). */
const SCREEN_VIEWER_PATH_PREFIX = "/screen/";

export const Route = createRootRoute({
  beforeLoad: async ({ location }) => {
    if (location.pathname === "/pair" && hasHostedPairingRequest(new URL(window.location.href))) {
      return {
        authGateState: {
          status: "hosted-pairing",
        } as const,
      };
    }

    if (isLocalEnvironmentDisabled() || isHostedStaticApp(new URL(window.location.href))) {
      return {
        authGateState: {
          status: "hosted-static",
        } as const,
      };
    }

    const authGateState = await resolveInitialServerAuthGateState();
    // The service answered: a later outage starts its wait afresh.
    endStartupWait();
    if (
      authGateState.status === "authenticated" &&
      getDesktopSnapShotBridge() &&
      shouldResumeSnapShotSetupOnStartup() &&
      location.pathname !== "/settings/snap-shot" &&
      // An installed page's or a screen's window never takes over the main window's setup,
      // and neither does the quick pop-up.
      !isQuickAskWindow() &&
      !location.pathname.startsWith(ARTIFACT_APP_PATH_PREFIX) &&
      !location.pathname.startsWith(SCREEN_VIEWER_PATH_PREFIX)
    ) {
      throw redirect({ to: "/settings/snap-shot", replace: true });
    }
    return {
      authGateState,
    };
  },
  component: RootRouteView,
  // The first gate run can poll a starting service for up to a minute.
  pendingComponent: RootRoutePendingView,
  errorComponent: RootRouteErrorView,
  notFoundComponent: RootRouteNotFoundView,
  head: () => ({
    meta: [{ name: "title", content: APP_DISPLAY_NAME }],
  }),
});

function RootRouteNotFoundView() {
  return (
    <main className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-6">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <h1 className="text-lg font-medium text-foreground">Page not found</h1>
        <p className="text-sm text-muted-foreground">
          This link doesn't point to a page in {APP_DISPLAY_NAME}. Go home to choose a project or
          start a thread.
        </p>
        <Button render={<Link to="/" replace />}>Go home</Button>
      </div>
    </main>
  );
}

function RootRouteView() {
  useEffect(() => installConversationSelection(document), []);
  useEffect(() => installDesktopPasteAsText(window.desktopBridge, window), []);
  const pathname = useLocation({ select: (location) => location.pathname });
  const { authGateState } = Route.useRouteContext();
  const primaryEnvironmentAuthenticated = authGateState.status === "authenticated";
  const returningFromWelcomeRef = useRef(pathname === "/welcome");

  useEffect(() => {
    if (pathname === "/welcome") {
      returningFromWelcomeRef.current = true;
    }
  }, [pathname]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      syncBrowserChromeTheme();
    });
    return () => {
      window.cancelAnimationFrame(frame);
    };
  }, [pathname]);

  // An installed page's window shows that page only. A hash change does not
  // reach the shell's navigation guard, so any other route renders a plain
  // message here instead of the workspace.
  if (isArtifactAppWindow() && !pathname.startsWith(ARTIFACT_APP_PATH_PREFIX)) {
    return (
      <StandalonePage tone="brand">
        <StandalonePageHeader
          eyebrow={APP_DISPLAY_NAME}
          title="This window shows one installed page"
          description="Open Persi to use the rest of the app."
        />
      </StandalonePage>
    );
  }

  // A screen's own window shows that screen only; any other route says so.
  if (isScreenViewerWindow() && !pathname.startsWith(SCREEN_VIEWER_PATH_PREFIX)) {
    return (
      <StandalonePage tone="brand">
        <StandalonePageHeader
          eyebrow={APP_DISPLAY_NAME}
          title="This window shows one machine's screen"
          description="Open Persi to use the rest of the app."
        />
      </StandalonePage>
    );
  }

  // The quick pop-up: one conversation under a slim bar. It reads the same machines and
  // threads as the main window and has none of that window's duties.
  if (isQuickAskWindow()) {
    return (
      <QuickAskWindowLayout authenticated={primaryEnvironmentAuthenticated}>
        <QuickAskWindowShell />
      </QuickAskWindowLayout>
    );
  }

  if (pathname.startsWith(SCREEN_VIEWER_PATH_PREFIX)) {
    return (
      <ArtifactAppLayout
        authenticated={primaryEnvironmentAuthenticated || authGateState.status === "hosted-static"}
      />
    );
  }

  if (pathname === "/pair" || pathname === "/connect" || pathname === "/connect-agent") {
    return (
      <>
        <DocumentTitleSync />
        <Outlet />
      </>
    );
  }

  if (pathname.startsWith(ARTIFACT_APP_PATH_PREFIX)) {
    return (
      <ArtifactAppLayout
        authenticated={primaryEnvironmentAuthenticated || authGateState.status === "hosted-static"}
      />
    );
  }

  // Show onboarding over the workspace, keeping automatic thread navigation
  // and other startup dialogs suspended until setup finishes.
  if (pathname === "/welcome") {
    return (
      <ToastProvider>
        <AnchoredToastProvider>
          <DocumentTitleSync />
          <ContrastAppearanceSync />
          <EnvironmentThemeSync />
          <GlassAppearanceSync />
          <FontAppearanceSync />
          <ProviderAuthCallbackCoordinator />
          {/* Outside FirstRunGate: a session can run while this window is still in onboarding. */}
          {isElectron && primaryEnvironmentAuthenticated ? <KeepAwakeWhileWorking /> : null}
          {isElectron && primaryEnvironmentAuthenticated ? <ComputerUseHost /> : null}
          {isElectron && primaryEnvironmentAuthenticated ? <HandoffDesktopBridge /> : null}
          <CustomSnoozeDialogHost />
          <ThreadMoveDialogHost />
          <ChatSettingsDialogHost />
          <HandOffThreadDialogHost />
          <PersonalContinuationDialogHost />
          <HandOffMachineDialogHost />
          <AwayDialogHost />
          {/* Setup can start Restart to update, which asks before stopping running work. */}
          <ConfirmDialogHost />
          <SignInViewerHost />
          <ClaudeShipLaunchHost />
          {/* 1327: a device can ask this machine, or wait on another, during setup too. */}
          {primaryEnvironmentAuthenticated ? <DeviceApprovalPromptHost /> : null}
          <DeviceWaitingForApprovalHost />
          {/* A link started during setup may need the relay client. The sign-in step installs it
              in its own row; any other link here asks, and the question needs this to be seen. */}
          <RelayClientInstallDialog />
          <CommandPalette>
            <AppSidebarLayout>
              <Outlet />
            </AppSidebarLayout>
          </CommandPalette>
        </AnchoredToastProvider>
      </ToastProvider>
    );
  }

  if (authGateState.status !== "authenticated" && authGateState.status !== "hosted-static") {
    return (
      <>
        <DocumentTitleSync />
        <Outlet />
      </>
    );
  }

  const appShell = (
    <CommandPalette>
      <AppSidebarLayout>
        <Outlet />
      </AppSidebarLayout>
      <ConversationFindBar />
      <GuidedTourHost />
    </CommandPalette>
  );

  // FirstRunGate holds back everything below it — including EventRouter,
  // whose welcome payload navigates into a thread — until the first-run
  // decision is known, so a fresh install renders nothing (not the shell,
  // not a flash of threads) before landing on the welcome wizard.
  const authenticatedShell = (
    <ToastProvider>
      <AnchoredToastProvider>
        <DocumentTitleSync />
        <ContrastAppearanceSync />
        <EnvironmentThemeSync />
        <GlassAppearanceSync />
        <FontAppearanceSync />
        <ProviderAuthCallbackCoordinator />
        {/* Outside FirstRunGate: a session can run while this window is still in onboarding. */}
        {isElectron && primaryEnvironmentAuthenticated ? <KeepAwakeWhileWorking /> : null}
        {isElectron && primaryEnvironmentAuthenticated ? <ComputerUseHost /> : null}
        {isElectron && primaryEnvironmentAuthenticated ? <HandoffDesktopBridge /> : null}
        <ChatGptWelcomeCoordinator />
        <FirstRunGate
          enabled={primaryEnvironmentAuthenticated}
          hostedStatic={authGateState.status === "hosted-static"}
        >
          {primaryEnvironmentAuthenticated ? <AuthenticatedTracingBootstrap /> : null}
          {primaryEnvironmentAuthenticated ? <DesktopAppActivationCoordinator /> : null}
          {primaryEnvironmentAuthenticated ? <DesktopOpenFileCoordinator /> : null}
          {primaryEnvironmentAuthenticated ? <AutoConnectPrivateMachines /> : null}
          {primaryEnvironmentAuthenticated ? <CoordinatorSync /> : null}
          {primaryEnvironmentAuthenticated ? <LinkedMemorySync /> : null}
          {primaryEnvironmentAuthenticated ? <LinkedPlanSync /> : null}
          {/* Hosted web can queue a replace too; each write still needs that machine's own grant. */}
          {primaryEnvironmentAuthenticated || authGateState.status === "hosted-static" ? (
            <ModelReplaceSync />
          ) : null}
          {isElectron ? <RunningThreadKeepAlive /> : null}
          <RelayClientInstallDialog />
          <ConnectOnboardingDialog />
          <SshPasswordPromptDialog />
          <SnapShotCoordinator />
          <ThreadNotificationCoordinator />
          <ChromePeerNotifications />
          <ReopenClosedViewShortcut />
          <ConfirmDialogHost />
          <SignInViewerHost />
          <ClaudeShipLaunchHost />
          {primaryEnvironmentAuthenticated ? <DeviceApprovalPromptHost /> : null}
          <DeviceWaitingForApprovalHost />
          <DeviceApprovalNoticesHost />
          <CustomSnoozeDialogHost />
          <ThreadMoveDialogHost />
          <ChatSettingsDialogHost />
          <HandOffThreadDialogHost />
          <PersonalContinuationDialogHost />
          <HandOffMachineDialogHost />
          <AwayDialogHost />
          <MachineToolInstallDialogHost />
          <UsageSheetHost />
          <SlowRpcRequestToastCoordinator />
          <PermissionUpdateNotice />
          {primaryEnvironmentAuthenticated ? <LegacyThreadMigrationToast /> : null}
          {primaryEnvironmentAuthenticated ? <FleetJoinNotice /> : null}
          <ProjectCloneToastCoordinator />
          <AddToMachineJobRunner />
          <HostedStaticEnvironmentBootstrap />
          {primaryEnvironmentAuthenticated ? (
            <EventRouter skipInitialBootstrapNavigation={returningFromWelcomeRef.current} />
          ) : null}
          {primaryEnvironmentAuthenticated ? <ProviderUpdateLaunchNotification /> : null}
          {primaryEnvironmentAuthenticated ? <ModsHost /> : null}
          {appShell}
          {/* Above the router: a theme draft is judged by walking the app, so the
              editor has to survive navigation away from settings. */}
          <ThemeEditorHost />
        </FirstRunGate>
      </AnchoredToastProvider>
    </ToastProvider>
  );
  // Page switches can unmount the dialog before a one-time passcode is copied.
  return (
    <AuthenticatedLinkReceipts status={authGateState.status}>
      {authenticatedShell}
    </AuthenticatedLinkReceipts>
  );
}

export function AuthenticatedLinkReceipts({
  status,
  children,
}: {
  status: "authenticated" | "hosted-static";
  children: ReactNode;
}) {
  return <LinkReceipts hostedStatic={status === "hosted-static"}>{children}</LinkReceipts>;
}

/**
 * An installed page's window: the page and its own header, with the theme and
 * toasts it needs and nothing else. No sidebar, palette, onboarding or
 * main-window duties (keep-awake, captures, computer use, notifications), and
 * no DocumentTitleSync, since the window is titled with the app's name.
 */
function ArtifactAppLayout({ authenticated }: { readonly authenticated: boolean }) {
  if (!authenticated) {
    return (
      <StandalonePage tone="brand">
        <StandalonePageHeader
          eyebrow={APP_DISPLAY_NAME}
          title="This app needs Persi"
          description="Open Persi and finish signing in, then open this app again."
        />
      </StandalonePage>
    );
  }
  return (
    <ToastProvider>
      <AnchoredToastProvider>
        <ContrastAppearanceSync />
        <EnvironmentThemeSync />
        <GlassAppearanceSync />
        <FontAppearanceSync />
        <Outlet />
      </AnchoredToastProvider>
    </ToastProvider>
  );
}

/** Follows the palette the primary environment's machine publishes, if any. */
/**
 * The quick pop-up's window (1678). It keeps what a conversation needs: the theme, toasts,
 * the connections to the account's other machines, the dialogs a composer can raise and
 * the server's welcome. No sidebar, palette, onboarding, captures, notifications or
 * keep-awake: those belong to the main window, which is running beside it.
 */
export function QuickAskWindowLayout({
  authenticated,
  children,
}: {
  readonly authenticated: boolean;
  readonly children: ReactNode;
}) {
  if (!authenticated) {
    return (
      <StandalonePage tone="brand">
        <StandalonePageHeader
          eyebrow={APP_DISPLAY_NAME}
          title="Quick ask needs Persi"
          description="Open Persi and finish signing in, then press the shortcut again."
        />
      </StandalonePage>
    );
  }
  return <LinkReceipts>{children}</LinkReceipts>;
}

function QuickAskWindowShell() {
  return (
    <ToastProvider>
      <AnchoredToastProvider>
        <ContrastAppearanceSync />
        <EnvironmentThemeSync />
        <GlassAppearanceSync />
        <FontAppearanceSync />
        <AutoConnectPrivateMachines />
        <ConfirmDialogHost />
        <ChatSettingsDialogHost />
        <SshPasswordPromptDialog />
        {/* Never follows the welcome into a thread: the pop-up opens its own draft. */}
        <EventRouter skipInitialBootstrapNavigation />
        <UnreachableHostsProvider>
          <SidebarProvider defaultOpen={false}>
            <Suspense fallback={null}>
              <QuickAskLayout>
                <Outlet />
              </QuickAskLayout>
            </Suspense>
          </SidebarProvider>
        </UnreachableHostsProvider>
      </AnchoredToastProvider>
    </ToastProvider>
  );
}

function EnvironmentThemeSync() {
  useEnvironmentThemeSync();
  // Ordered after the palette sync so a first-run client adopting the
  // environment's own theme finds it already in the library.
  useDefaultThemeAdoption();
  return null;
}

function ContrastAppearanceSync() {
  const appearanceContrast = useClientSettings((settings) => settings.appearanceContrast);
  const diffColorScheme = useClientSettings((settings) => settings.diffColorScheme);

  useEffect(() => {
    document.documentElement.dataset.diffColorScheme = diffColorScheme;
  }, [diffColorScheme]);

  const chatWidth = useClientSettings((settings) => settings.chatWidth);
  useEffect(() => {
    document.documentElement.dataset.chatWidth = chatWidth;
  }, [chatWidth]);

  useEffect(() => {
    applyAppearanceContrast(document.documentElement, appearanceContrast);
  }, [appearanceContrast]);

  return null;
}

function GlassAppearanceSync() {
  const ambientGlow = useClientSettings((settings) => settings.ambientGlow);
  const glassOpacity = useClientSettings((settings) => settings.glassOpacity);

  const contrast = useClientSettings((settings) => settings.appearanceContrast);
  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!ambientGlow || ambientGlow === "off" || glassOpacity === 100 || contrast > 100) {
      delete root.dataset.ambientGlow;
    } else {
      root.dataset.ambientGlow = ambientGlow;
    }
    return () => {
      delete root.dataset.ambientGlow;
    };
  }, [ambientGlow, glassOpacity, contrast]);

  useEffect(() => {
    const style = document.documentElement.style;
    style.setProperty("--glass-opacity", `${glassOpacity}%`);
    if (glassOpacity === 100) {
      style.setProperty("--glass-blur", "0px");
    } else {
      style.removeProperty("--glass-blur");
    }
  }, [glassOpacity]);

  return null;
}

function FontAppearanceSync() {
  const fontFamilySans = useClientSettings((settings) => settings.fontFamilySans);
  const fontFamilyCode = useClientSettings((settings) => settings.fontFamilyCode);
  const fontFamilyComposer = useClientSettings((settings) => settings.fontFamilyComposer);
  const fontSizeInterface = useClientSettings((settings) => settings.fontSizeInterface);
  const fontSizePrompt = useClientSettings((settings) => settings.fontSizePrompt);
  const fontSizeCode = useClientSettings((settings) => settings.fontSizeCode);
  const fontSmoothing = useClientSettings((settings) => settings.fontSmoothing);

  useEffect(() => {
    applyAppearanceFontVariables(document.documentElement, {
      sans: fontFamilySans,
      code: fontFamilyCode,
      composer: fontFamilyComposer,
      sizeInterface: fontSizeInterface,
      sizePrompt: fontSizePrompt,
      sizeCode: fontSizeCode,
      smoothing: fontSmoothing,
    });
  }, [
    fontFamilyCode,
    fontFamilyComposer,
    fontFamilySans,
    fontSizeCode,
    fontSizeInterface,
    fontSizePrompt,
    fontSmoothing,
  ]);

  return null;
}

function DocumentTitleSync() {
  const primaryServerVersion =
    useAtomValue(primaryServerConfigAtom)?.environment.serverVersion ?? null;
  const title = resolveServerBackedAppDisplayName({
    baseName: APP_BASE_NAME,
    fallbackDisplayName: APP_DISPLAY_NAME,
    fallbackStageLabel: APP_STAGE_LABEL,
    primaryServerVersion,
  });

  useEffect(() => {
    document.title = title;
  }, [title]);

  return null;
}

function HostedStaticEnvironmentBootstrap() {
  const { environments } = useEnvironments();
  const activeEnvironmentId = useActiveEnvironmentId();

  useEffect(() => {
    if (
      environments.some(
        (environment) => environment.entry.target._tag === "PrimaryConnectionTarget",
      )
    ) {
      return;
    }

    if (activeEnvironmentId) {
      return;
    }

    const firstSavedEnvironment = environments[0];
    if (!firstSavedEnvironment) {
      return;
    }

    setActiveEnvironmentId(firstSavedEnvironment.environmentId);
  }, [activeEnvironmentId, environments]);

  return null;
}

function RootRoutePendingView() {
  return <PrimaryServiceStarting />;
}

function RootRouteErrorView(props: ErrorComponentProps) {
  // A service that is starting or restarting (after an update) is waited for,
  // never shown as a failure: the window keeps trying until it answers.
  if (isPrimaryEnvironmentStartupError(props.error)) {
    return <RootRouteStartingView error={props.error} />;
  }
  return <RootRouteFailureView {...props} />;
}

function RootRouteStartingView({ error }: { readonly error: unknown }) {
  const router = useRouter();
  const pathname = useLocation({ select: (location) => location.pathname });
  const retryLoad = useCallback(() => router.invalidate(), [router]);
  useStartupRetry(true, retryLoad);
  const details = useMemo(() => errorReport(error, pathname, []), [error, pathname]);
  const reason = startupFailureReason(error);
  useEffect(() => recordStartupFailure(details, reason), [details, reason]);
  return <PrimaryServiceStarting details={details} reason={reason} />;
}

/**
 * The window reaches the service with a login the desktop app provides. When
 * that is what failed, say so: waiting longer may not help, and the details
 * tell why.
 */
function startupFailureReason(error: unknown): string | undefined {
  return isPrimaryEnvironmentDesktopLoginError(error)
    ? "The app could not sign in to the service on this machine for over 2 minutes. Reload the app, or open the details if this keeps happening."
    : undefined;
}

function RootRouteFailureView({ error }: ErrorComponentProps) {
  const router = useRouter();
  const message = errorMessage(error);
  // Router pathname rather than window.location: desktop uses hash history, where the window path is always "/".
  const pathname = useLocation({ select: (location) => location.pathname });
  const componentStackLines = useRenderErrorComponentStackLines(error);
  // Only a failed load sets a match's status; a render error leaves it as it was.
  const loadFailed = useRouterState({
    select: (state) => state.matches.some((match) => match.status === "error"),
  });
  const retryLoad = useCallback(() => void router.invalidate(), [router]);
  useRetryLoadOnBackendReady(loadFailed, retryLoad);
  const report = useMemo(
    () => errorReport(error, pathname, componentStackLines),
    [componentStackLines, error, pathname],
  );

  return (
    <StandalonePage tone="error">
      <StandalonePageHeader
        eyebrow={APP_DISPLAY_NAME}
        title="Something went wrong."
        description={message}
      />

      <div className="mt-5 flex flex-wrap gap-2">
        <Button
          size="sm"
          onClick={() =>
            isChunkLoadError(error) ? window.location.reload() : void router.invalidate()
          }
        >
          Try again
        </Button>
        <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
          Reload app
        </Button>
        <CopyErrorButton report={report} />
      </div>

      <div className="mt-5 overflow-hidden rounded-lg border border-border/70 bg-background/55">
        <p className="px-3 py-1.5 text-xs font-medium text-muted-foreground">Error report</p>
        <pre className="max-h-64 overflow-auto border-t border-border/70 bg-background/80 px-3 py-2 text-xs whitespace-pre-wrap text-foreground/85">
          {report}
        </pre>
      </div>
    </StandalonePage>
  );
}

/** Copies the full error report and swaps to a check mark for a moment as confirmation. */
function CopyErrorButton({ report }: { report: string }) {
  const { copyToClipboard, isCopied } = useCopyToClipboard({ target: "error-report" });

  return (
    <Button size="sm" variant="outline" onClick={() => copyToClipboard(report)}>
      <MorphIcon
        className={cn(isCopied && "text-success-foreground")}
        icon={isCopied ? Check : Copy}
      />
      {isCopied ? "Copied" : "Copy error"}
    </Button>
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }

  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }

  return "An unexpected router error occurred.";
}

function errorDetails(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? error.message;
  }

  if (typeof error === "string") {
    return error;
  }

  try {
    return JSON.stringify(error, null, 2);
  } catch {
    return "No additional error details are available.";
  }
}

const MAX_ERROR_CAUSE_DEPTH = 5;

/**
 * Full error text for bug reports: app build, page path, time, then the stack
 * and any cause chain. Takes the pathname only so tokens in the query never
 * land on the clipboard.
 */
function errorReport(
  error: unknown,
  pathname: string,
  componentStackLines: ReadonlyArray<string>,
): string {
  const lines = [
    `${APP_DISPLAY_NAME} ${APP_VERSION}`,
    `Path: ${pathname}`,
    `Time: ${new Date().toISOString()}`,
    "",
    errorDetails(error),
  ];
  let cause = error instanceof Error ? error.cause : undefined;
  for (let depth = 0; cause !== undefined && depth < MAX_ERROR_CAUSE_DEPTH; depth += 1) {
    lines.push("", "Caused by:", errorDetails(cause));
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  lines.push(...componentStackLines);
  return lines.join("\n");
}

function AuthenticatedTracingBootstrap() {
  useEffect(() => {
    void configureClientTracing();
  }, []);

  return null;
}

function EventRouter({
  skipInitialBootstrapNavigation,
}: {
  readonly skipInitialBootstrapNavigation: boolean;
}) {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (loc) => loc.pathname });
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const primaryEnvironment = usePrimaryEnvironment();
  const serverConfig = useAtomValue(primaryServerConfigAtom);
  const serverConfigEvent = useAtomValue(primaryServerConfigEventAtom);
  const serverWelcome = useAtomValue(primaryServerWelcomeAtom);
  const readPathname = useEffectEvent(() => pathname);
  const handledBootstrapThreadIdRef = useRef<string | null>(null);
  const skipInitialBootstrapNavigationRef = useRef(skipInitialBootstrapNavigation);
  const handledConfigEventRef = useRef(serverConfigEvent);
  const [keybindingsToastController] = useState<KeybindingsUpdateToastController>(() =>
    createKeybindingsUpdateToastController({}),
  );

  const handleWelcome = useEffectEvent((payload: ServerLifecycleWelcomePayload | null) => {
    if (!payload) return;

    setActiveEnvironmentId(payload.environment.environmentId);
    void (async () => {
      if (!payload.bootstrapProjectId || !payload.bootstrapThreadId) {
        return;
      }
      const bootstrapProject = readProject(
        scopeProjectRef(payload.environment.environmentId, payload.bootstrapProjectId),
      );
      const bootstrapProjectKey =
        (bootstrapProject
          ? deriveLogicalProjectKeyFromSettings(bootstrapProject, projectGroupingSettings)
          : null) ??
        (serverConfig?.cwd
          ? derivePhysicalProjectKeyFromPath(payload.environment.environmentId, serverConfig.cwd)
          : null) ??
        scopedProjectKey(
          scopeProjectRef(payload.environment.environmentId, payload.bootstrapProjectId),
        );
      useUiStateStore.getState().setProjectExpanded(bootstrapProjectKey, true);

      if (readPathname() !== "/") {
        return;
      }
      if (skipInitialBootstrapNavigationRef.current) {
        skipInitialBootstrapNavigationRef.current = false;
        handledBootstrapThreadIdRef.current = payload.bootstrapThreadId;
        return;
      }
      if (handledBootstrapThreadIdRef.current === payload.bootstrapThreadId) {
        return;
      }
      await navigate({
        to: "/$environmentId/$threadId",
        params: {
          environmentId: payload.environment.environmentId,
          threadId: payload.bootstrapThreadId,
        },
        replace: true,
      });
      handledBootstrapThreadIdRef.current = payload.bootstrapThreadId;
    })().catch(() => undefined);
  });

  const handleServerConfigUpdated = useEffectEvent(() => {
    const decision = keybindingsToastController.handle(serverConfigEvent);
    if (!decision) {
      return;
    }

    if (decision._tag === "Success") {
      toastManager.add({
        type: "success",
        title: "Keybindings updated",
        description: "Keybindings configuration reloaded successfully.",
      });
      return;
    }

    toastManager.add(
      stackedThreadToast({
        type: "warning",
        title: "Invalid keybindings configuration",
        description: (
          <KeybindingsConfigWarning
            message={decision.message}
            environmentId={primaryEnvironment?.environmentId ?? null}
            configPath={serverConfig?.keybindingsConfigPath ?? null}
            availableEditors={serverConfig?.availableEditors ?? []}
          />
        ),
      }),
    );
  });

  useEffect(() => {
    if (!serverConfig) {
      return;
    }

    setActiveEnvironmentId(serverConfig.environment.environmentId);
  }, [serverConfig]);

  useEffect(() => {
    handleWelcome(serverWelcome);
  }, [serverWelcome]);

  useEffect(() => {
    if (serverConfigEvent === null || handledConfigEventRef.current === serverConfigEvent) {
      return;
    }
    handledConfigEventRef.current = serverConfigEvent;
    handleServerConfigUpdated();
  }, [serverConfigEvent]);

  return null;
}
