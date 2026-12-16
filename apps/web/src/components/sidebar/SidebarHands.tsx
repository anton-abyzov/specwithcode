import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import { useEffect, useRef, useState } from "react";

import { isThisMachineTarget } from "../../connection/desktopLocal";
import { useTx } from "../../i18n";
import { usePrimaryEnvironment } from "../../state/environments";
import {
  liveAgentErrorText,
  readLiveAgentBridge,
  showHandsWelcome,
} from "../settings/liveAgentBridge";
import { SidebarMenuItem, useSidebar } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

/** Only the Mac app showing its own machine can start a session. */
export function useHandsOnThisMac(): boolean {
  const primary = usePrimaryEnvironment();
  return (
    !!readLiveAgentBridge() &&
    primary?.entry.target._tag === "PrimaryConnectionTarget" &&
    isThisMachineTarget(primary.entry)
  );
}

export function SidebarHands() {
  const bridge = readLiveAgentBridge();
  const here = useHandsOnThisMac();
  const { isMobile, setOpenMobile } = useSidebar();
  const tx = useTx();
  const starting = useRef(false);
  const [opening, setOpening] = useState(false);
  const [showProgress, setShowProgress] = useState(false);
  useEffect(() => {
    if (!opening) return;
    const timer = setTimeout(() => setShowProgress(true), 150);
    return () => clearTimeout(timer);
  }, [opening]);
  if (!bridge || !here) return null;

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
    if (starting.current) return;
    starting.current = true;
    setOpening(true);
    try {
      const result = await bridge.start();
      if (result.ok) return;
      if (["disabled", "not_configured", "consent_required"].includes(result.error)) {
        if (isMobile) setOpenMobile(false);
        showHandsWelcome();
        return;
      }
      report(result.error);
    } catch {
      report("unavailable");
    } finally {
      starting.current = false;
      setOpening(false);
      setShowProgress(false);
    }
  };

  const label = showProgress ? tx("Opening…") : tx("Open {name}", { name: LIVE_AGENT_NAME });
  return (
    <SidebarMenuItem className="ml-auto shrink-0">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              className="group/hands grid size-8 place-items-center rounded-full outline-hidden ring-ring focus-visible:ring-2"
              aria-label={label}
              aria-disabled={opening}
              aria-busy={opening}
              onClick={() => void open()}
            >
              <span
                aria-hidden
                className="grid size-7 place-items-center rounded-full bg-primary text-primary-foreground shadow-xs motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover/hands:scale-110 motion-safe:group-active/hands:scale-95"
              >
                <svg viewBox="0 0 20 20" className="size-4.5" fill="currentColor">
                  <path d="M2.6 3.5 5.7 14.2Q6.1 15.4 6.8 14.3L8.7 10.9Q8.9 10.5 9.3 10.3L12.7 8.5Q13.8 7.8 12.6 7.3L3.7 2.6Q2.3 2.1 2.6 3.5Z" />
                  {["M11.5 12.7v3.6", "M14.6 10.5v8", "M17.7 12.2v4.6"].map((d, i) => (
                    <path
                      key={d}
                      d={d}
                      stroke="currentColor"
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      className={
                        showProgress
                          ? "origin-center [transform-box:fill-box] motion-safe:animate-[hands-opening_900ms_ease-in-out_infinite]"
                          : undefined
                      }
                      style={{ animationDelay: i * 90 + "ms" }}
                    />
                  ))}
                </svg>
              </span>
            </button>
          }
        />
        <TooltipPopup align="center" side="top">
          {showProgress ? label : tx("Talk, point and control this Mac")}
        </TooltipPopup>
      </Tooltip>
    </SidebarMenuItem>
  );
}
