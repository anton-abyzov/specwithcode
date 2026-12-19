import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  type InputCard,
  LIVE_AGENT_SETUP_REFUSALS,
} from "@specweave-studio/shared/liveAgent/protocol";
import { useCallback, useEffect, useId, useRef, useState, type PointerEvent } from "react";

import { isThisMachineTarget } from "../../connection/desktopLocal";
import { useTx } from "../../i18n";
import { cn } from "../../lib/utils";
import { usePrimaryEnvironment } from "../../state/environments";
import { AskPersiMark, CHEVRON_CENTER } from "../settings/AskPersiMark";
import { macShortcut } from "../settings/HandsArtwork";
import { LIVE_AGENT_STARTED, readGuideStage, writeGuideStage } from "../settings/liveAgentGuide";
import { Spring, reducedMotion, springIn } from "../settings/askPersiMotion";
import {
  HANDS_WELCOME,
  HANDS_WELCOME_CLOSED,
  handsFlightPending,
  knownLiveAgentShortcut,
  liveAgentErrorText,
  readLiveAgentBridge,
  rememberLiveAgentShortcut,
  showHandsWelcome,
} from "../settings/liveAgentBridge";
import { SidebarMenuItem, useSidebar } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { FirstCallCoach, FirstCallHint, type ShowBarResult } from "./SidebarHandsGuide";
import { SidebarHandsMenu } from "./SidebarHandsMenu";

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
 * The pointer of the button's mark leans toward the pointer on a spring, and runs no frame once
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
    // In the mark's own 24 unit grid, drawn at 24 px: under 2 px across and 8 degrees at full lean,
    // so the pointer stays inside its bubble.
    const transform = `translate(${(x.value * 1.6).toFixed(2)} ${(y.value * 1.2).toFixed(2)}) rotate(${(x.value * 8).toFixed(2)} ${CHEVRON_CENTER.x} ${CHEVRON_CENTER.y})`;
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
  const button = useRef<HTMLButtonElement>(null);
  const lean = useLean();
  const describedBy = useId();
  // The first-call guide reads one local flag; it never asks the Mac or a model anything.
  const [guide, setGuide] = useState(readGuideStage);
  // The hint shows on one launch only, for someone who has never called it: it is marked seen as
  // soon as it shows, so a hint left alone never comes back. It closes on any click elsewhere.
  const [hint, setHint] = useState(() => readGuideStage() === "new");
  const [coaching, setCoaching] = useState(false);
  const [shortcut, setShortcut] = useState(knownLiveAgentShortcut);
  const shortcutAsked = useRef(false);
  // The button's own menu: the model and the safety check, each with a way to change it. Drawn
  // only once asked for, so the sidebar never reads settings just to show the button.
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuAsked, setMenuAsked] = useState(false);
  function openMenu() {
    if (opening) return;
    setMenuAsked(true);
    setMenuOpen(true);
  }
  const moveGuide = useCallback((stage: "hinted" | "done") => {
    writeGuideStage(stage);
    setGuide(readGuideStage());
  }, []);
  function dismissHint() {
    setHint(false);
    moveGuide("hinted");
  }
  const learnShortcut = useCallback(() => {
    if (!bridge) return;
    const known = knownLiveAgentShortcut();
    if (known !== undefined) return setShortcut(known);
    if (shortcutAsked.current) return;
    shortcutAsked.current = true;
    void bridge.getConfig().then(
      (result) => {
        if (!result.ok) return;
        rememberLiveAgentShortcut(result.value);
        setShortcut(knownLiveAgentShortcut());
      },
      () => undefined,
    );
  }, [bridge]);
  // The steps name the talk shortcut: read it once if setup or Settings have not.
  const started = useCallback(() => {
    if (readGuideStage() === "done") return;
    learnShortcut();
    setCoaching(true);
  }, [learnShortcut]);
  // A session started from the setup window also gets the first-call steps, once. Setup opened
  // another way (the menu, Settings) answers the hint, which would otherwise sit above it.
  useEffect(() => {
    if (typeof window.addEventListener !== "function") return;
    const welcomed = () => {
      setHint(false);
      moveGuide("hinted");
    };
    window.addEventListener(LIVE_AGENT_STARTED, started);
    window.addEventListener(HANDS_WELCOME, welcomed);
    return () => {
      window.removeEventListener(LIVE_AGENT_STARTED, started);
      window.removeEventListener(HANDS_WELCOME, welcomed);
    };
  }, [started, moveGuide]);
  const hintShown = hint && !!bridge && here && !isMobile;
  useEffect(() => {
    if (hintShown) writeGuideStage("hinted");
  }, [hintShown]);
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

  /**
   * The tooltip names the talk shortcut. Setup and Settings leave it here when they read it; if
   * neither has yet, it is read once when the tooltip first opens, never to draw the button.
   */
  function tooltipOpened(open: boolean) {
    if (open) learnShortcut();
  }
  function report(error: string) {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: LIVE_AGENT_NAME,
        description: liveAgentErrorText(error, tx),
      }),
    );
  }

  // The Mac bridge owns setup checks, consent and focusing an existing session: this button
  // goes through the same activation as the File menu and the talk shortcut. Never probe the
  // helper or read the user's settings just to render the sidebar.
  const open = async () => {
    if (starting.current) return;
    starting.current = true;
    setOpening(true);
    if (guide === "new" || hint) dismissHint();
    try {
      const result = bridge.activate ? await bridge.activate() : await bridge.start();
      if (result.ok) return started();
      // Each of these has its next step in the setup window: a model, consent or macOS access.
      if (LIVE_AGENT_SETUP_REFUSALS.includes(result.error)) {
        if (isMobile) setOpenMobile(false);
        lean.rest();
        // Once set up, the window opens on the step still needed, never on Welcome again, and
        // the chevron stays home: only Welcome's picture receives it.
        if (result.error !== "disabled") return showHandsWelcome(undefined, { resume: true });
        // The first run: the chevron flies from here into Welcome, unless the sidebar is closing
        // on a phone. The light and the dark mark each have one; only the one on screen has a size.
        const box = isMobile
          ? undefined
          : [...(mark.current?.querySelectorAll("[data-chevron]") ?? [])]
              .map((chevron) => chevron.getBoundingClientRect())
              .find((rect) => rect.width > 0);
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

  /**
   * "Show the bar" in the steps: the bar's text field takes the keyboard, so the words go to
   * Persi Jarvis and never to Persi's own chat. The microphone is left as it is.
   */
  const showBar = async (card?: InputCard): Promise<ShowBarResult> => {
    const result = await bridge.start({ input: true, ...(card ? { card } : {}) }).catch(() => null);
    if (!result?.ok) return "failed";
    return result.value.input === true ? "shown" : "open";
  };

  const label = showProgress ? tx("Opening…") : tx("Open {name}", { name: LIVE_AGENT_NAME });
  const what = tx("Talk to your Mac and it acts on the screen.");
  const keys = shortcut ? tx("Shortcut: {keys}", { keys: macShortcut(shortcut) }) : null;
  const stop = tx("To stop, press Esc twice.");
  const more = tx("Right-click to change the model or the action risk check.");
  return (
    <SidebarMenuItem className="ml-auto shrink-0">
      <Tooltip onOpenChange={tooltipOpened}>
        <TooltipTrigger
          render={
            <button
              ref={button}
              type="button"
              aria-describedby={describedBy}
              className="group/hands grid size-8 place-items-center rounded-full outline-hidden ring-ring focus-visible:ring-2"
              aria-label={label}
              aria-disabled={opening}
              aria-busy={opening}
              onClick={() => void open()}
              onContextMenu={(event) => {
                event.preventDefault();
                openMenu();
              }}
              onKeyDown={(event) => {
                // The context-menu key, or Shift+F10, opens the same menu from the keyboard.
                if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                  event.preventDefault();
                  openMenu();
                }
              }}
              onPointerMove={lean.toward}
              onPointerLeave={lean.rest}
            >
              <span
                ref={mark}
                aria-hidden
                className="grid size-6 place-items-center motion-safe:transition-transform motion-safe:duration-200 motion-safe:group-hover/hands:-translate-y-px motion-safe:group-active/hands:scale-95"
              >
                <AskPersiMark
                  pointerAway={away}
                  state={showProgress ? "listening" : "idle"}
                  className={cn(
                    "size-6 overflow-visible group-hover/hands:brightness-[1.08] dark:group-hover/hands:brightness-110 [&_[data-chevron]]:motion-safe:transition-opacity",
                    showProgress &&
                      "[&_[data-voice]]:origin-center [&_[data-voice]]:[transform-box:fill-box] [&_[data-voice]]:motion-safe:animate-[hands-opening_900ms_ease-in-out_infinite]",
                  )}
                  lightChevron={lean.light}
                  darkChevron={lean.dark}
                />
              </span>
            </button>
          }
        />
        <TooltipPopup align="center" side="top">
          {showProgress ? (
            label
          ) : (
            <span data-launcher-tip className="grid gap-0.5 py-0.5">
              <span className="font-medium">{LIVE_AGENT_NAME}</span>
              <span>{what}</span>
              {keys && <span className="text-muted-foreground">{keys}</span>}
              <span className="text-muted-foreground">{stop}</span>
              <span className="text-muted-foreground">{more}</span>
            </span>
          )}
        </TooltipPopup>
      </Tooltip>
      <span id={describedBy} hidden>
        {[what, keys, stop, more].filter(Boolean).join(" ")}
      </span>
      {menuAsked && (
        <SidebarHandsMenu
          bridge={bridge}
          anchor={button}
          open={menuOpen}
          onOpenChange={setMenuOpen}
        />
      )}
      {!isMobile && (
        <FirstCallHint
          anchor={button}
          open={hint && !opening && !coaching}
          onDismiss={dismissHint}
          shortcut={shortcut}
        />
      )}
      <FirstCallCoach
        anchor={button}
        open={coaching}
        shortcut={shortcut}
        onShowBar={showBar}
        onDone={() => {
          setCoaching(false);
          moveGuide("done");
        }}
      />
    </SidebarMenuItem>
  );
}
