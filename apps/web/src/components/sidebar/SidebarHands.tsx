import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import { useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, HandIcon, LoaderCircleIcon } from "lucide-react";
import { useState } from "react";

import { isThisMachineTarget } from "../../connection/desktopLocal";
import { useTx } from "../../i18n";
import { usePrimaryEnvironment } from "../../state/environments";
import { liveAgentErrorText, readLiveAgentBridge } from "../settings/liveAgentBridge";
import { handsSettingsLocation } from "../settings/settingsScopeNavigation";
import { Button } from "../ui/button";
import { useSidebar } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";

export function SidebarHands() {
  const bridge = readLiveAgentBridge();
  const primary = usePrimaryEnvironment();
  const { isMobile, setOpenMobile } = useSidebar();
  const navigate = useNavigate();
  const tx = useTx();
  const [opening, setOpening] = useState(false);
  if (
    !bridge ||
    primary?.entry.target._tag !== "PrimaryConnectionTarget" ||
    !isThisMachineTarget(primary.entry)
  )
    return null;

  function report(error: string) {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: LIVE_AGENT_NAME,
        description: liveAgentErrorText(error, tx),
      }),
    );
  }

  // The Mac bridge owns setup checks, consent and focusing an existing session.
  // Never probe the helper or read the user's settings just to render the sidebar.
  const open = async () => {
    if (opening) return;
    setOpening(true);
    try {
      const result = await bridge.start();
      if (result.ok) return;
      if (["disabled", "not_configured", "consent_required"].includes(result.error)) {
        if (isMobile) setOpenMobile(false);
        await navigate(handsSettingsLocation(primary.environmentId));
        return;
      }
      report(result.error);
    } catch {
      report("unavailable");
    } finally {
      setOpening(false);
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      className="w-full justify-start gap-2.5 border-primary/25 bg-primary/8 px-[var(--sidebar-row-content-inset)] text-compact sm:h-9 sm:text-compact hover:bg-primary/14"
      title={tx("Open {name} on this Mac", { name: LIVE_AGENT_NAME })}
      disabled={opening}
      aria-busy={opening}
      onClick={() => void open()}
    >
      <HandIcon aria-hidden="true" className="size-4.5 text-primary" />
      <span className="flex-1 truncate text-start">{LIVE_AGENT_NAME}</span>
      {opening ? (
        <LoaderCircleIcon aria-hidden="true" className="size-4 motion-safe:animate-spin" />
      ) : (
        <ChevronRightIcon aria-hidden="true" className="size-4 text-muted-foreground" />
      )}
    </Button>
  );
}
