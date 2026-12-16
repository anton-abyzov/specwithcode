import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import { useEffect, useRef, useState, type PointerEvent } from "react";

import { isThisMachineTarget } from "../../connection/desktopLocal";
import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import { usePrimaryEnvironment } from "../../state/environments";
import { AskPersiMark } from "../settings/AskPersiMark";
import { Spring, reducedMotion, springIn } from "../settings/askPersiMotion";
import {
  HANDS_WELCOME_CLOSED,
  handsFlightPending,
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

/**
 * The chevron of the button's mark leans toward the pointer on a spring, and runs no frame once
 * it has settled. With reduced motion it moves at once.
 */
function useLean() {
  const chevrons = useRef<Array<SVGGElement | null>>([null, null]);
  const state = useRef({ x: new Spring(0, 260, 18), y: new Spring(0, 260, 18), frame: 0, last: 0 });
  useEffect(
    () => () => {
      if (state.current.frame) cancelAnimationFrame(state.current.frame);
    },
    [],
  );
  function paint() {
    const { x, y } = state.current;
    // In the mark's own units: about 3 px across and 10 degrees at full lean.
    const transform = `translate(${(x.value * 70).toFixed(1)} ${(y.value * 40).toFixed(1)}) rotate(${(x.value * 10).toFixed(2)} 178 216.6)`;
    for (const chevron of chevrons.current) chevron?.setAttribute("transform", transform);
  }
  function tick(time: number) {
    const s = state.current;
    const dt = Math.min(0.05, (time - s.last) / 1000);
    s.last = time;
    s.x.step(dt);
    s.y.step(dt);
    paint();
    s.frame = s.x.settled && s.y.settled ? 0 : requestAnimationFrame(tick);
  }
  function lean(x: number, y: number) {
    const s = state.current;
    s.x.to(x);
    s.y.to(y);
    if (typeof requestAnimationFrame !== "function" || reducedMotion()) {
      s.x.snap();
      s.y.snap();
      paint();
      return;
    }
    if (s.frame) return;
    s.last = performance.now();
    s.frame = requestAnimationFrame(tick);
  }
  const toward = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const dx = (event.clientX - (box.left + box.width / 2)) / (box.width / 2 || 1);
    const dy = (event.clientY - (box.top + box.height / 2)) / (box.height / 2 || 1);
    lean(Math.max(-1, Math.min(1, dx)), Math.max(-1, Math.min(1, dy)));
  };
  return {
    light: (el: SVGGElement | null) => void (chevrons.current[0] = el),
    dark: (el: SVGGElement | null) => void (chevrons.current[1] = el),
    toward,
    rest: () => lean(0, 0),
  };
}

export function SidebarHands() {
  const bridge = readLiveAgentBridge();
  const here = useHandsOnThisMac();
  const { isMobile, setOpenMobile } = useSidebar();
  const tx = useTx();
  const starting = useRef(false);
  const [opening, setOpening] = useState(false);
  const [showProgress, setShowProgress] = useState(false);
  // The chevron is away while it lives in the first-run window, and comes home when it closes.
  const [away, setAway] = useState(false);
  const mark = useRef<HTMLSpanElement>(null);
  const lean = useLean();
  useEffect(() => {
    if (!opening) return;
    const timer = setTimeout(() => setShowProgress(true), 150);
    return () => clearTimeout(timer);
  }, [opening]);
  useEffect(() => {
    if (!away || typeof window.addEventListener !== "function") return;
    const home = () => {
      setAway(false);
      springIn(
        mark.current,
        [
          { transform: "scale(0.6)", opacity: 0.4 },
          { transform: "none", opacity: 1 },
        ],
        260,
        18,
      );
    };
    window.addEventListener(HANDS_WELCOME_CLOSED, home);
    // A window that never opened (its code failed to load) must not keep the chevron away.
    const lost = setTimeout(() => {
      if (handsFlightPending()) home();
    }, 4_000);
    return () => {
      clearTimeout(lost);
      window.removeEventListener(HANDS_WELCOME_CLOSED, home);
    };
  }, [away]);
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
        // The chevron flies from here into the window, unless the sidebar is closing on a phone.
        // The light and the dark mark each have one; only the one on screen has a size.
        const box = isMobile
          ? undefined
          : [...(mark.current?.querySelectorAll("[data-chevron]") ?? [])]
              .map((chevron) => chevron.getBoundingClientRect())
              .find((rect) => rect.width > 0);
        lean.rest();
        if (box && box.width > 0 && !reducedMotion()) {
          setAway(true);
          showHandsWelcome(box);
        } else showHandsWelcome();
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
              onPointerMove={lean.toward}
              onPointerLeave={lean.rest}
            >
              <span
                ref={mark}
                aria-hidden
                className="grid size-7 place-items-center rounded-full border border-border/80 bg-card shadow-xs motion-safe:transition-[background-color,transform] motion-safe:duration-200 group-hover/hands:bg-accent motion-safe:group-active/hands:scale-95"
              >
                <AskPersiMark
                  className={cn(
                    "w-5 overflow-visible [&_[data-chevron]]:motion-safe:transition-opacity",
                    away && "[&_[data-chevron]]:opacity-0",
                    showProgress &&
                      "[&_[data-chevron]>path]:origin-center [&_[data-chevron]>path]:[transform-box:fill-box] [&_[data-chevron]>path]:motion-safe:animate-[hands-opening_900ms_ease-in-out_infinite]",
                  )}
                  lightChevron={lean.light}
                  darkChevron={lean.dark}
                />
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
