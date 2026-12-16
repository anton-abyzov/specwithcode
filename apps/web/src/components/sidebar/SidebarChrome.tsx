import { ArrowLeftIcon } from "lucide-react";
import { memo, useCallback } from "react";
import { Link, useLocation } from "@tanstack/react-router";

import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { PersiMark } from "../PersiMark";
import { PersiWordmark } from "../PersiWordmark";
import {
  resolveEnvironmentIdentificationPillLabel,
  resolveSidebarStageBackdropVariant,
  SidebarStageBackdrop,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { Badge } from "../ui/badge";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from "../ui/sidebar";
import { SidebarAccountMenu } from "../account/SidebarAccountMenu";
import { SidebarHands, useHandsOnThisMac } from "./SidebarHands";
import { SidebarJoinCodePill } from "./SidebarJoinCodePill";
import { isSidebarUtilityPage, useNavigateToMainApp } from "./mainAppLocation";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import { SidebarRestartToUpdate } from "./SidebarRestartToUpdate";
import { SidebarServerUpdate } from "./SidebarServerUpdate";
import { SidebarWindowMachine, useWindowMachineName } from "./SidebarWindowMachine";
import { SidebarUpdateArchitectureWarning, SidebarUpdatePill } from "./SidebarUpdatePill";
import { ModStatusItems } from "../../mods/ModPanes";
import { DesktopUpdateDownloadedToast } from "../desktopUpdate.toast";

const isSettingsPath = (pathname: string) =>
  pathname === "/settings" || pathname.startsWith("/settings/");

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron,
}: {
  isElectron: boolean;
}) {
  const stageLabel = useEnvironmentStageLabel();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const backdropVariant = resolveSidebarStageBackdropVariant(
    stageLabel,
    environmentIdentificationMode === "artwork",
  );
  const pillLabel =
    environmentIdentificationMode === "pill"
      ? resolveEnvironmentIdentificationPillLabel(stageLabel)
      : null;

  return (
    // The titlebar row, not a padded SidebarHeader: it aligns to the window controls.
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 px-3 md:pl-0",
        isElectron && "drag-region",
      )}
    >
      {backdropVariant ? <SidebarStageBackdrop variant={backdropVariant} /> : null}
      <SidebarTrigger
        // Over the stage artwork: the media viewer's control-on-imagery treatment.
        variant={backdropVariant ? "media-navigation" : "ghost"}
        className="relative top-auto z-10 translate-y-0 md:hidden"
      />
      {/* One visible line: the pill wraps onto the clipped second line once it no longer fits.
          The padding keeps the brand's focus ring inside the clip. */}
      <div className="relative z-10 flex h-8 min-w-0 flex-1 flex-wrap content-start items-center gap-x-2 overflow-hidden py-0.5">
        <SidebarBrand onBackdrop={backdropVariant !== null} />
        {pillLabel ? (
          <div className="ml-1 flex h-7 items-center">
            <Badge data-environment-identification="pill" size="sm" variant="secondary">
              {pillLabel}
            </Badge>
          </div>
        ) : null}
      </div>
      {/* The window's own machine, always named: pages may show another machine's work. */}
      <SidebarWindowMachine />
    </div>
  );
});

// Measures the brand at its titlebar inset, plus the header's right padding and the
// sidebar border, so the sidebar minimum follows font size, zoom and macOS window controls.
export function SidebarBrandWidthProbe({
  onWidthChange,
}: {
  onWidthChange: (width: number) => void;
}) {
  const observeWidth = useCallback(
    (probe: HTMLDivElement) => {
      const observer = new ResizeObserver(([entry]) => {
        if (entry) onWidthChange(entry.borderBoxSize[0]?.inlineSize ?? probe.offsetWidth);
      });
      observer.observe(probe);
      return () => observer.disconnect();
    },
    [onWidthChange],
  );

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-3"
      ref={observeWidth}
    >
      {/* The window's machine sits beside the brand, so the minimum width keeps it whole. */}
      <div className="ml-[var(--workspace-titlebar-content-left)] flex items-center gap-2">
        <SidebarBrandMark onBackdrop={false} />
        <SidebarWindowMachine />
      </div>
    </div>
  );
}

function SidebarBrand({ onBackdrop }: { onBackdrop: boolean }) {
  return (
    <Link
      aria-label="Go to threads"
      className={cn(
        "relative z-10 ml-[var(--workspace-titlebar-content-left)] hidden h-7 w-fit min-w-0 shrink-0 items-center overflow-hidden rounded-md outline-hidden ring-ring focus-visible:ring-2 md:flex",
        onBackdrop ? "text-white" : "text-foreground",
      )}
      to="/"
    >
      <SidebarBrandMark onBackdrop={onBackdrop} />
    </Link>
  );
}

export function SidebarBrandMark({ onBackdrop }: { onBackdrop: boolean }) {
  return (
    // persi.dev's header lockup: the mark, then the wordmark, both 16 px tall in the 28 px link
    // so the descender of the "p" is whole. The mark is decorative; the wordmark names Persi.
    // The mark is the official two-tone one, its planet gold on every ground. On a backdrop its
    // orbit and prompt and "per" are white (iris has no contrast on stage artwork) and the gold
    // takes its dark-ground colour.
    <span className="flex shrink-0 items-center gap-1.5" data-sidebar-brand-lockup="">
      <PersiMark
        className={cn("h-4 w-auto shrink-0", onBackdrop && "text-white")}
        ground={onBackdrop ? "artwork" : "theme"}
      />
      <PersiWordmark
        className={cn("h-4 w-auto shrink-0", onBackdrop ? "text-white" : "text-foreground")}
        ground={onBackdrop ? "dark" : "theme"}
      />
    </span>
  );
}

export const SidebarUtilityMenu = memo(function SidebarUtilityMenu() {
  const navigateToMainApp = useNavigateToMainApp();
  const hands = useHandsOnThisMac();
  const { isMobile, setOpenMobile } = useSidebar();
  const isOnUtilityPage = useLocation({
    // Settings is a modal with its own close button over this sidebar.
    select: (location) =>
      isSidebarUtilityPage(location.pathname) && !isSettingsPath(location.pathname),
  });
  const handleBackClick = useCallback(() => {
    if (isMobile) setOpenMobile(false);
    void navigateToMainApp();
  }, [isMobile, navigateToMainApp, setOpenMobile]);

  return (
    <SidebarMenu className="flex-row items-center">
      {isOnUtilityPage ? (
        <SidebarMenuItem className="min-w-0 flex-1">
          <SidebarMenuButton onClick={handleBackClick}>
            <ArrowLeftIcon />
            <span>Back</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
      <SidebarAccountMenu compact={isOnUtilityPage} />
      <SidebarHands />
      <SidebarUpdatePill onlyWhenNeeded={hands} />
    </SidebarMenu>
  );
});

export const SidebarChromeFooter = memo(function SidebarChromeFooter() {
  const windowMachine = useWindowMachineName();
  return (
    <SidebarFooter>
      <SidebarThreadUndoNotice />
      <SidebarJoinCodePill />
      <SidebarProviderUpdatePill />
      <SidebarServerUpdate />
      <SidebarUpdateArchitectureWarning />
      <ModStatusItems />
      <SidebarRestartToUpdate machine={windowMachine} />
      <DesktopUpdateDownloadedToast />
      <SidebarUtilityMenu />
    </SidebarFooter>
  );
});
