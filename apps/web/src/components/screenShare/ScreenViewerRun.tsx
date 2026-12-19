/**
 * One view of another machine's screen, start to end (1490, 1519). Used by the
 * dialog over an app window and by a machine's own viewer window. A new view
 * (View again) is a new instance.
 *
 * Before the session starts, the app's main process is told this window now
 * shows a remote screen (computer use here pauses) and keeps one view per
 * machine: when another window already shows it, that window comes forward and
 * this one starts nothing.
 */
import {
  SCREEN_SHARE_FEATURES,
  type EnvironmentId,
  type ScreenSharePicture,
  type ScreenShareTypingBlock,
  type ScreenShareViewReceipt,
} from "@specweave-studio/contracts";
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";

import { useTx } from "../../i18n";
import { Button } from "../ui/button";
import {
  browserMachineKeyPins,
  browserScreenViewerDeps,
  screenShareRouteOf,
} from "./screenShareBrowser";
import { ScreenViewerSession } from "./screenShareClient";
import { ScreenViewerView, clearScreenFrame, paintScreenFrame } from "./ScreenViewer";
import { useScreenControlInput } from "./useScreenControlInput";
import {
  initialScreenViewer,
  screenViewerStatsLine,
  type ScreenViewerModel,
  type ScreenViewerStats,
} from "./screenViewer.logic";
import { ScreenViewerMeasure } from "./screenViewerMeasure.logic";
import {
  screenViewerLockInputReady,
  screenViewerLockScreen,
  screenViewerRelease,
} from "./screenViewerLock.logic";
import {
  readKeysMode,
  readLayoutKeys,
  writeKeysMode,
  type LayoutKeyboard,
  type ScreenViewerKeysMode,
  type TypeTextLink,
} from "./screenViewerText.logic";

/** Builds what the view measured, when the view ends (1519). */
type ReceiptRef = MutableRefObject<(() => ScreenShareViewReceipt) | null>;

const PICTURE_STORAGE_KEY = "specwithcode:screen-share:picture";

const readPicture = (): ScreenSharePicture => {
  try {
    const stored = localStorage.getItem(PICTURE_STORAGE_KEY);
    return stored === "low" || stored === "classic" ? stored : "auto";
  } catch {
    return "auto";
  }
};

const newViewToken = (): string => `view-${crypto.getRandomValues(new Uint32Array(2)).join("-")}`;

/** `failed`: the app could not answer the ask at all, which says nothing about other windows. */
type Claim = "asking" | "ok" | "elsewhere" | "failed";

/** Ends the view in the main process, with what it measured; once only. */
type FinishRef = MutableRefObject<(() => void) | null>;

/**
 * Asks the main process for this view; a browser tab has nobody to ask and
 * always may. The view ends there (and its receipt is written) when the
 * session ends, when this view goes away, or when the window closes,
 * whichever comes first.
 */
/** How long "That key cannot be sent" stays up. */
const UNSENT_KEY_MS = 3_000;

/** How often a view's numbers so far go to the app. */
const NOTE_VIEW_MS = 2_000;

/** How often this device's keyboard layout is read again while controlling (1519 `text`). */
const LAYOUT_READ_MS = 5_000;

const localStore = (): Storage | undefined => {
  try {
    return localStorage;
  } catch {
    return undefined;
  }
};

/**
 * What this device's layout types on the sampled keys while `on`: read at once, when the window
 * comes forward, and every few seconds (the owner may switch layouts); null when it cannot be read.
 */
function useOwnLayout(on: boolean): ReadonlyArray<string> | null {
  const [keys, setKeys] = useState<ReadonlyArray<string> | null>(null);
  useEffect(() => {
    if (!on) return;
    let current = true;
    const read = () =>
      void readLayoutKeys((navigator as Navigator & { keyboard?: LayoutKeyboard }).keyboard).then(
        (next) => {
          if (current) setKeys((before) => (before?.join("") === next?.join("") ? before : next));
        },
      );
    read();
    const timer = setInterval(read, LAYOUT_READ_MS);
    window.addEventListener("focus", read);
    return () => {
      current = false;
      clearInterval(timer);
      window.removeEventListener("focus", read);
    };
  }, [on]);
  return keys;
}

function useViewClaim(
  environmentId: EnvironmentId,
  receiptRef: ReceiptRef,
  finishRef: FinishRef,
  token: string,
): Claim {
  const [claim, setClaim] = useState<Claim>(() =>
    window.desktopBridge?.screenShare?.beginView === undefined ? "ok" : "asking",
  );
  useEffect(() => {
    const bridge = window.desktopBridge?.screenShare;
    if (bridge?.beginView === undefined) return;
    let live = true;
    let finished = false;
    const measured = (): ScreenShareViewReceipt | undefined => {
      try {
        return receiptRef.current?.() ?? undefined;
      } catch {
        return undefined;
      }
    };
    // The app keeps the latest numbers, so a window that closes before `endView` lands still leaves them.
    const noting = setInterval(() => {
      const receipt = measured();
      if (!finished && receipt !== undefined)
        void bridge.noteView?.(token, receipt).catch(() => {});
    }, NOTE_VIEW_MS);
    const finish = () => {
      if (finished) return;
      finished = true;
      clearInterval(noting);
      void bridge.endView?.(token, measured());
    };
    finishRef.current = finish;
    void bridge.beginView({ token, environmentId, picture: readPicture() }).then(
      (answer) => {
        // Only "elsewhere" means another window has it; anything else is a failed open.
        if (live)
          setClaim(answer === "ok" ? "ok" : answer === "elsewhere" ? "elsewhere" : "failed");
      },
      () => {
        if (live) setClaim("failed");
      },
    );
    // A closing window runs no effect cleanup: the receipt goes out on the way.
    window.addEventListener("pagehide", finish);
    return () => {
      live = false;
      window.removeEventListener("pagehide", finish);
      if (finishRef.current === finish) finishRef.current = null;
      finish();
    };
  }, [environmentId, receiptRef, finishRef, token]);
  return claim;
}

function ScreenViewerSessionRun({
  environmentId,
  machine,
  onClose,
  onRetry,
  receiptRef,
  finishRef,
  token,
}: {
  environmentId: EnvironmentId;
  machine: string;
  onClose: () => void;
  onRetry: () => void;
  receiptRef: ReceiptRef;
  finishRef: FinishRef;
  token: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<ScreenViewerSession | null>(null);
  const statsRef = useRef<ScreenViewerStats>({ drawnAt: [], bytes: 0 });
  const [model, setModel] = useState<ScreenViewerModel>(() => initialScreenViewer(Date.now()));
  const atLock = screenViewerLockScreen(model) !== null;
  const [panelSeen, setPanelSeen] = useState(false);
  const [typeTextOpen, setTypeTextOpen] = useState(false);
  const boundary = useRef({ atLock: false, since: -Infinity });
  const [now, setNow] = useState(() => Date.now());
  const [picture, setPicture] = useState<ScreenSharePicture>(readPicture);
  const [showStats, setShowStats] = useState(false);
  const [statsLine, setStatsLine] = useState("");
  // The route is read when it is used: the connection that supplies the socket may come after the first render.
  // One per view: View again is a new instance of this component.
  const [measure] = useState(() => new ScreenViewerMeasure(performance.now()));
  const pictureRef = useRef(picture);
  pictureRef.current = picture;
  const blockedRef = useRef<ScreenShareTypingBlock | undefined>(undefined);
  blockedRef.current = model.control.mode === "controlling" ? model.control.blocked : undefined;
  useEffect(() => {
    receiptRef.current = () =>
      measure.receipt(screenShareRouteOf(environmentId), pictureRef.current, performance.now());
  }, [measure, receiptRef, environmentId]);
  // The session is over: the view ends now, with its numbers, though the window stays open.
  const over = model.phase.kind === "ended";
  useEffect(() => {
    if (over) finishRef.current?.();
  }, [over, finishRef]);

  useEffect(() => {
    const session = new ScreenViewerSession({
      ...browserScreenViewerDeps(environmentId, (result) => {
        measure.announce = result;
      }),
      onModel: (next) => {
        // Never auto-focus a remote app when the password field goes away.
        const lock = screenViewerLockScreen(next) !== null;
        if (lock) setPanelSeen(true);
        if (lock || (next.phase.kind === "live" && next.phase.locked)) setTypeTextOpen(false);
        if (boundary.current.atLock !== lock)
          boundary.current = { atLock: lock, since: performance.now() };
        setModel(next);
      },
      draw: async (header, jpeg) => {
        const arrived = performance.now();
        // A frame that was not painted is not counted, and times no input.
        if (!(await paintScreenFrame(canvasRef.current, header, jpeg))) {
          if (sessionRef.current && screenViewerLockScreen(sessionRef.current.model))
            throw new Error("Could not draw the lock screen.");
          return;
        }
        const stats = statsRef.current;
        const at = performance.now();
        measure.frame(header, jpeg.length, at - arrived, at);
        stats.drawnAt = [...stats.drawnAt.filter((then) => at - then < 5_000), at];
        stats.bytes = jpeg.length;
        stats.header = header;
      },
      clear: () => clearScreenFrame(canvasRef.current),
    });
    sessionRef.current = session;
    session.start();
    return () => {
      sessionRef.current = null;
      session.dispose();
    };
  }, [environmentId, measure]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), atLock ? 1_000 : 15_000);
    return () => clearInterval(timer);
  }, [atLock]);

  useEffect(() => {
    if (!showStats) return;
    const timer = setInterval(
      () =>
        setStatsLine(
          screenViewerStatsLine(statsRef.current, performance.now(), {
            route: screenShareRouteOf(environmentId),
            input: measure.inputTimes(),
          }),
        ),
      1_000,
    );
    return () => clearInterval(timer);
  }, [showStats, environmentId, measure]);

  // The picture area in device pixels, so the machine sends a picture that fits it.
  useEffect(() => {
    const area = areaRef.current;
    if (area === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const say = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(area.clientWidth * ratio));
      const height = Math.max(1, Math.round(area.clientHeight * ratio));
      sessionRef.current?.setViewport({ width, height, picture });
    };
    say();
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(say, 250);
    });
    observer.observe(area);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [picture]);

  const live = model.phase.kind === "live" ? model.phase : null;
  const [captured, setCaptured] = useState<"armed" | "disarmed" | "needsAccess">("disarmed");
  const [sendShortcuts, setSendShortcuts] = useState(() => {
    try {
      return localStorage.getItem("screenShare.sendMacShortcuts") !== "false";
    } catch {
      return true;
    }
  });
  const toggleShortcuts = () => {
    const next = !sendShortcuts;
    setSendShortcuts(next);
    try {
      localStorage.setItem("screenShare.sendMacShortcuts", String(next));
    } catch {
      /* window preference only */
    }
  };
  const [keyboardHere, setKeyboardHere] = useState(false);
  // A key the machine cannot take: one quiet line for a few seconds.
  const [unsentKey, setUnsentKey] = useState(false);
  useEffect(() => {
    if (!unsentKey) return;
    const timer = setTimeout(() => setUnsentKey(false), UNSENT_KEY_MS);
    return () => clearTimeout(timer);
  }, [unsentKey]);
  // From asking for control until it ends, this window's menu shortcuts (Cmd+Q, Cmd+W, Cmd+H,
  // Cmd+M) stand aside, so they are aside before control starts. Control shows as started, and
  // input goes there, only once the app said they are: the first Cmd+Q can never quit or close
  // anything here. If the app could not set them aside, input goes anyway and the viewer says
  // they still act here. Outside the desktop app there are no such shortcuts to move.
  // 1519 `text`: while "Type text…" is open, its text box is this window's: the window gets its
  // shortcuts back (Cmd+V pastes there) and no key goes to the machine.
  // The login field belongs to this window, including its editing shortcuts.
  const wantsControl =
    live !== null && model.control.mode !== "viewing" && !typeTextOpen && (!atLock || keyboardHere);
  const controlling = live !== null && model.control.mode === "controlling";
  const [shortcuts, setShortcuts] = useState<"here" | "aside" | "failed">("here");
  useEffect(() => {
    const bridge = window.desktopBridge?.screenShare;
    if (!wantsControl) return;
    if (bridge?.keysToMachine === undefined) {
      setShortcuts("aside");
      return () => setShortcuts("here");
    }
    let current = true;
    void bridge.keysToMachine(true).then(
      () => current && setShortcuts("aside"),
      () => current && setShortcuts("failed"),
    );
    return () => {
      current = false;
      setShortcuts("here");
      void bridge.keysToMachine?.(false).catch(() => {});
    };
  }, [wantsControl]);
  // 1519 `text`: as characters only while the helper running on the machine posts text.
  const text =
    live?.features.includes(SCREEN_SHARE_FEATURES.text) === true && model.control.text === true;
  const [keysMode, setKeysMode] = useState<ScreenViewerKeysMode>(() => readKeysMode(localStore()));
  const ownLayout = useOwnLayout(controlling && text);
  const displayRef = useRef<string | null>(null);
  const displayId = live?.displayId ?? null;
  useEffect(() => {
    displayRef.current = displayId;
  }, [displayId]);
  const typeText = useMemo(
    (): TypeTextLink => ({
      start: () => sessionRef.current?.startTyping() ?? 0,
      busy: () => sessionRef.current?.inputBusy === true,
      stop: (run) => sessionRef.current?.stopTyping(run),
      send: (typing, events, done) => {
        const displayId = displayRef.current;
        const session = sessionRef.current;
        if (displayId === null || !session || screenViewerLockScreen(session.model))
          return done("unsent");
        const n = measure.input(events, performance.now());
        session.typeText(displayId, events, n, typing, (outcome, posted) => {
          // A record that never went is not timed.
          if (outcome === "unsent") measure.dropped(n);
          done(outcome, posted);
        });
      },
    }),
    [measure, sessionRef],
  );
  // 1519: as characters, Mac shortcuts stay here (the capture tap sends physical keys only).
  const characters = text && keysMode === "characters";
  useScreenControlInput({
    token,
    // No native capture tap while this window offers a local password field.
    sendShortcuts: sendShortcuts && !atLock,
    autoFocus: !panelSeen,
    onCapture: setCaptured,
    onToggleCapture: toggleShortcuts,
    enabled:
      controlling &&
      !live.locked &&
      !typeTextOpen &&
      (atLock ? screenViewerLockInputReady(model) : shortcuts !== "here"),
    characters,
    canvasRef,
    focusRef: areaRef,
    displayId: live?.displayId ?? null,
    gestures: live?.features.includes(SCREEN_SHARE_FEATURES.gestures) === true,
    keys2: live?.features.includes(SCREEN_SHARE_FEATURES.keys2) === true,
    heldKeys: live?.features.includes(SCREEN_SHARE_FEATURES.heldKeys) === true,
    fn: live?.features.includes(SCREEN_SHARE_FEATURES.fn) === true,
    edge: !atLock && live?.features.includes(SCREEN_SHARE_FEATURES.actions) === true,
    send: (displayId, events, pressedAt) => {
      const session = sessionRef.current;
      if (!session) return;
      // The keyboard pacer may flush a press on blur or hook cleanup after
      // the screen changed. Only release events may cross that boundary.
      if (
        atLock !== boundary.current.atLock ||
        (pressedAt !== undefined && pressedAt < boundary.current.since)
      ) {
        const releases = events.filter(screenViewerRelease);
        if (releases.length) session.sendInput(displayId, releases);
        return;
      }
      // Both the render and the session must agree it is a desktop before
      // recording key counts or timings. The session may be one render ahead.
      if (
        atLock ||
        screenViewerLockScreen(session.model) ||
        session.model.control.blocked === "locked"
      ) {
        session.sendInput(displayId, events);
        return;
      }
      const n = measure.input(events, pressedAt ?? performance.now());
      // A record dropped unsent (control, the lock or the display changed first) is not timed.
      session.sendInput(displayId, events, n, () => measure.dropped(n));
    },
    busy: () => sessionRef.current?.inputBusy === true,
    onKeyboard: (here) => {
      setKeyboardHere(here);
      // Keys no longer go there: the note about an unsent key no longer applies.
      if (!here) setUnsentKey(false);
    },
    onKeyPress: () => {
      setUnsentKey(false);
      const session = sessionRef.current;
      if (
        !atLock &&
        session &&
        !screenViewerLockScreen(session.model) &&
        session.model.control.blocked !== "locked"
      )
        measure.keyPressed(blockedRef.current);
    },
    onUnsentKey: () => setUnsentKey(true),
  });

  return (
    <ScreenViewerView
      machine={machine}
      model={model}
      now={now}
      canvasRef={canvasRef}
      areaRef={areaRef}
      keyboardHere={keyboardHere}
      macShortcuts={
        window.desktopBridge?.screenShare?.captureKeys
          ? {
              captured: captured === "armed",
              needsAccess: captured === "needsAccess",
              send: sendShortcuts && !characters,
              asCharacters: characters,
              toggle: toggleShortcuts,
            }
          : undefined
      }
      unsentKey={unsentKey}
      controlStarting={controlling && !atLock && shortcuts === "here" && !typeTextOpen}
      shortcutsHere={controlling && shortcuts === "failed"}
      picture={picture}
      onPicture={(next) => {
        setPicture(next);
        try {
          localStorage.setItem(PICTURE_STORAGE_KEY, next);
        } catch {
          // Not kept: the next view starts at Auto.
        }
      }}
      statsLine={showStats ? statsLine : null}
      onToggleStats={() => setShowStats((value) => !value)}
      onRequestControl={() => sessionRef.current?.requestControl()}
      onStopControl={() => {
        areaRef.current?.blur();
        sessionRef.current?.stopControl();
      }}
      onAction={(action) => sessionRef.current?.action(action)}
      keysMode={keysMode}
      onKeysMode={(mode) => {
        setKeysMode(mode);
        writeKeysMode(localStore(), mode);
      }}
      ownLayout={ownLayout}
      typeText={typeText}
      typeTextOpen={typeTextOpen}
      onTypeTextOpen={setTypeTextOpen}
      onTypedCode={(code) => sessionRef.current?.typedCode(code)}
      onChooseDisplay={(displayId) => sessionRef.current?.chooseDisplay(displayId)}
      onUnlock={(record) => {
        const session = sessionRef.current;
        if (session) session.unlock(record);
        else record.fill(0);
      }}
      onEnd={(leaveUnlocked) => {
        areaRef.current?.blur();
        sessionRef.current?.end(leaveUnlocked);
      }}
      onClose={onClose}
      onRetry={onRetry}
      onForgetKey={() => {
        browserMachineKeyPins.forget(environmentId);
        onRetry();
      }}
    />
  );
}

/** A view that first makes sure no other window shows this machine. */
function ScreenViewerClaimed(props: {
  environmentId: EnvironmentId;
  machine: string;
  onClose: () => void;
  onRetry: () => void;
}) {
  const tx = useTx();
  const receiptRef: ReceiptRef = useRef(null);
  const finishRef: FinishRef = useRef(null);
  const [token] = useState(newViewToken);
  const claim = useViewClaim(props.environmentId, receiptRef, finishRef, token);
  if (claim === "ok")
    return (
      <ScreenViewerSessionRun
        token={token}
        {...props}
        receiptRef={receiptRef}
        finishRef={finishRef}
      />
    );
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center bg-muted p-6">
      <div
        className="w-full max-w-md rounded-xl border border-border bg-popover p-5 text-center text-popover-foreground shadow-lg"
        role="status"
        data-screen-elsewhere={claim}
      >
        <p className="text-sm">
          {claim === "asking"
            ? tx("Opening the screen of {machine}…", { machine: props.machine })
            : claim === "failed"
              ? tx("Could not open the screen of {machine}. Try again.", {
                  machine: props.machine,
                })
              : tx("The screen of {machine} is already open in another window.", {
                  machine: props.machine,
                })}
        </p>
        {claim === "failed" ? (
          <div className="mt-4 flex justify-center gap-2">
            <Button onClick={props.onRetry}>{tx("View again")}</Button>
            <Button variant="outline" onClick={props.onClose}>
              {tx("Close")}
            </Button>
          </div>
        ) : null}
        {claim === "elsewhere" ? (
          <Button className="mt-4" variant="outline" onClick={props.onClose}>
            {tx("Close")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** One view; View again starts a new one. */
export function ScreenViewerRun({
  environmentId,
  machine,
  onClose,
}: {
  environmentId: EnvironmentId;
  machine: string;
  onClose: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  return (
    <ScreenViewerClaimed
      key={attempt}
      environmentId={environmentId}
      machine={machine}
      onClose={onClose}
      onRetry={() => setAttempt((value) => value + 1)}
    />
  );
}
