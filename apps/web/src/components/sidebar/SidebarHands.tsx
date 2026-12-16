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
import { useSidebar } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";

export function SidebarHands() {
  const bridge = readLiveAgentBridge();
  const primary = usePrimaryEnvironment();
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

  return (
    <button
      type="button"
      className="flex h-9 w-full items-center gap-2.5 rounded-md px-[var(--sidebar-row-content-inset)] text-compact font-medium outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-sidebar-row-active motion-safe:transition-colors motion-safe:duration-150"
      title={tx("Talk, point and control this Mac")}
      aria-label={tx("Open Persi Hands")}
      aria-disabled={opening}
      aria-busy={opening}
      onClick={() => void open()}
    >
      <span
        aria-hidden
        className="grid size-6 shrink-0 place-items-center rounded-sm bg-primary text-primary-foreground"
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
      <span className="flex-1 truncate text-start">{tx("Hands")}</span>
      <span aria-live="polite" className="truncate text-xs font-normal text-muted-foreground">
        {showProgress && tx("Opening…")}
      </span>
    </button>
  );
}
