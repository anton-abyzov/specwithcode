// Synthetic data only: made-up devices and sessions, a picture drawn in the page.
// No server, socket, device key or real screen is involved.
import {
  SCREEN_SHARE_RECORD,
  type ScreenShareLocalState,
  type ScreenShareSessionState,
} from "@specweave-studio/contracts";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { MachineScreenReadinessView } from "../../src/components/screenShare/MachineScreenReadiness";
import type { MachineReadinessAnswer } from "../../src/components/screenShare/screenShareReadiness.logic";
import { ScreenShareSettingsView } from "../../src/components/screenShare/ScreenShareSettings";
import {
  ScreenViewerView,
  paintScreenPointer,
} from "../../src/components/screenShare/ScreenViewer";
import {
  initialScreenViewer,
  reduceScreenViewer,
  type ScreenViewerEvent,
  type ScreenViewerModel,
} from "../../src/components/screenShare/screenViewer.logic";
import { useScreenControlInput } from "../../src/components/screenShare/useScreenControlInput";
import {
  readKeysMode,
  writeKeysMode,
  type ScreenViewerKeysMode,
  type TypeTextLink,
} from "../../src/components/screenShare/screenViewerText.logic";
import { TooltipProvider } from "../../src/components/ui/tooltip";
import { applyThemePalette } from "../../src/themePalette";
import "./fixture.css";

const dark = new URLSearchParams(location.search).get("theme") === "dark";
document.documentElement.classList.toggle("dark", dark);
applyThemePalette("studio-chat", dark ? "dark" : "light");

const NOW = Date.now();
const CODE = "482913";
const MACHINE = "Mac Studio";
const calls: string[] = [];
const sent: Array<Record<string, unknown>> = [];
/** 1519: the keys the input hook would send while controlling, as "KeyA:down". */
const keys: string[] = [];
/** 1519 `actions`: the moves the input hook would send, and the actions clicked. */
const moves: Array<{ x: number; y: number }> = [];
/** 1519: each record the input hook sent, as its events ("move", "KeyA:down"), in order. */
const records: Array<Array<string>> = [];
/** 1519: text and composition events a handler on this page heard, by type and target. */
const textEvents: Array<string> = [];
for (const type of ["beforeinput", "input", "compositionstart", "compositionend", "keypress"])
  document.addEventListener(type, (event) =>
    textEvents.push(`${type}:${(event.target as Element | null)?.tagName ?? "?"}`),
  );
Object.assign(window, {
  __calls: calls,
  __sent: sent,
  __keys: keys,
  __moves: moves,
  __records: records,
  __textEvents: textEvents,
});

const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const SHARING: ScreenShareLocalState = {
  supported: true,
  enabled: true,
  link: "attached",
  screenRecording: true,
  storeHealthy: true,
  storeWritable: true,
  grants: [
    {
      thumbprint: "thumb-laptop",
      label: "Work laptop",
      shortId: "7F3A",
      grantedAt: ago(3 * 24 * 60),
      lastUsedAt: ago(42),
    },
  ],
  audit: [
    {
      id: "s4",
      at: ago(42),
      label: "Work laptop",
      shortId: "7F3A",
      mode: "view",
      outcome: "allowed_by_grant",
      startedAt: ago(42),
      endedAt: ago(30),
      reason: "viewer_ended",
      frames: 512,
    },
    {
      id: "s3",
      at: ago(95),
      label: "Phone",
      shortId: "H4WN",
      mode: "view",
      outcome: "allowed_once",
      startedAt: ago(95),
      endedAt: ago(90),
      reason: "stopped_at_machine",
      frames: 61,
    },
    {
      id: "s2",
      at: ago(26 * 60),
      label: "Phone",
      shortId: "H4WN",
      mode: "view",
      outcome: "refused",
      endedAt: ago(26 * 60),
      reason: "prompt_timeout",
    },
    {
      id: "s1",
      at: ago(3 * 24 * 60),
      label: "Work laptop",
      shortId: "7F3A",
      mode: "view",
      outcome: "allowed_always",
      startedAt: ago(3 * 24 * 60),
      endedAt: ago(3 * 24 * 60 - 12),
      reason: "viewer_ended",
      frames: 240,
    },
  ],
  active: null,
};

const TROUBLED: ScreenShareLocalState = {
  ...SHARING,
  link: "replaced",
  screenRecording: false,
  storeHealthy: false,
  storeWritable: false,
  grants: [],
  audit: [],
  active: { label: "Work laptop", shortId: "7F3A", startedAt: ago(4) },
};

const NO_ACCESSIBILITY: ScreenShareLocalState = {
  ...SHARING,
  controlBlocked: "accessibility",
  controlList: "device_control",
};

const STALE: ScreenShareLocalState = { ...NO_ACCESSIBILITY, controlWasAllowed: true };

const ignoreCapture = () => {};

/** Another machine's card line (1519), over a stand-in for its server's answers. */
function CardLine({ answer }: { answer: MachineReadinessAnswer }) {
  const [asking, setAsking] = useState(false);
  return (
    <div className="rounded-lg border border-border p-3" data-card-line="">
      <MachineScreenReadinessView
        answer={answer}
        machine={MACHINE}
        asking={asking}
        onAsk={() => {
          calls.push("ask-setup");
          setAsking(true);
        }}
      />
    </div>
  );
}

const READY_PARTS = {
  screenRecording: true,
  control: null,
  controlList: "device_control",
  controlWasAllowed: false,
} as const;

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section data-case={id} className="space-y-2">
      <h2 className="text-xs font-medium text-muted-foreground uppercase">{title}</h2>
      {children}
    </section>
  );
}

/** The settings block over a stand-in for the app's main process. */
function Settings({
  initial,
  reset = "works",
}: {
  initial: ScreenShareLocalState;
  /** "fails": Reset is refused. "fixes": after Reset the Mac answers that control can work. */
  reset?: "works" | "fails" | "fixes";
}) {
  const [state, setState] = useState(initial);
  return (
    <ScreenShareSettingsView
      place="here"
      state={state}
      busy={false}
      onSetEnabled={(enabled) => {
        calls.push(`enabled:${enabled}`);
        setState((current) => ({ ...current, enabled, active: enabled ? current.active : null }));
      }}
      onRemoveGrant={(thumbprint) => {
        calls.push(`remove:${thumbprint}`);
        setState((current) => ({
          ...current,
          grants: current.grants.filter((grant) => grant.thumbprint !== thumbprint),
        }));
      }}
      onOpenAccessibility={() => calls.push("open-accessibility")}
      onOpenScreenRecording={() => calls.push("open-screen-recording")}
      onRelaunch={() => calls.push("relaunch")}
      onResetAccessibility={async () => {
        calls.push(`reset-accessibility:${reset}`);
        if (reset === "fails") throw new Error("tccutil exited with 1");
        if (reset === "fixes") setState((current) => ({ ...current, controlBlocked: null }));
      }}
    />
  );
}

const encoder = new TextEncoder();
const state = (value: ScreenShareSessionState): ScreenViewerEvent => ({
  t: "record",
  type: SCREEN_SHARE_RECORD.state,
  data: encoder.encode(JSON.stringify(value)),
  now: NOW,
});
const LIVE: ScreenShareSessionState = {
  phase: "live",
  displays: [
    { id: "1", label: "Built-in display", primary: true },
    { id: "2", label: "Studio Display", primary: false },
  ],
  displayId: "1",
  endsAt: NOW + 2 * 60 * 60_000 - 30_000,
};

const through = (events: ReadonlyArray<ScreenViewerEvent>): ScreenViewerModel =>
  events.reduce((model, event) => reduceScreenViewer(model, event).model, initialScreenViewer(NOW));

/** A made-up desktop, drawn here: a menu bar, two windows and a line of text. */
function drawTestPicture(canvas: HTMLCanvasElement): void {
  canvas.width = 1280;
  canvas.height = 800;
  const context = canvas.getContext("2d");
  if (context === null) return;
  const sky = context.createLinearGradient(0, 0, 1280, 800);
  sky.addColorStop(0, "#27496d");
  sky.addColorStop(1, "#7a5c8f");
  context.fillStyle = sky;
  context.fillRect(0, 0, 1280, 800);
  context.fillStyle = "rgba(255, 255, 255, 0.82)";
  context.fillRect(0, 0, 1280, 28);
  const windowAt = (x: number, y: number, width: number, height: number, title: string) => {
    context.fillStyle = "#f4f4f5";
    context.fillRect(x, y, width, height);
    context.fillStyle = "#d4d4d8";
    context.fillRect(x, y, width, 32);
    context.fillStyle = "#3f3f46";
    context.font = "15px sans-serif";
    context.fillText(title, x + 16, y + 21);
    context.fillStyle = "#a1a1aa";
    for (let line = 0; line < 9; line += 1)
      context.fillRect(x + 20, y + 56 + line * 26, width * (0.4 + ((line * 37) % 50) / 100), 10);
  };
  windowAt(90, 90, 620, 420, "Notes");
  windowAt(560, 300, 600, 400, "Terminal");
  context.fillStyle = "#18181b";
  context.font = "600 20px sans-serif";
  context.fillText("Test picture, drawn in the fixture", 120, 470);
  paintScreenPointer(canvas, { x: 820, y: 520 });
}

/** One viewer state in a framed box, run by the real rules. */
function Viewer({
  initial,
  picture = false,
  control = false,
}: {
  initial: ScreenViewerModel;
  picture?: boolean;
  control?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [model, setModel] = useState(initial);
  const apply = (event: ScreenViewerEvent) =>
    setModel((current) => {
      const step = reduceScreenViewer(current, event);
      for (const effect of step.effects)
        if (effect.t === "send") sent.push({ type: effect.type, ...effect.body });
      return step.model;
    });
  useEffect(() => {
    if (picture && canvasRef.current) drawTestPicture(canvasRef.current);
  }, [picture]);
  return (
    <div className="flex h-[440px] flex-col overflow-hidden rounded-xl border border-border bg-background">
      <ScreenViewerView
        machine={MACHINE}
        model={model}
        now={NOW}
        canvasRef={canvasRef}
        onTypedCode={(text) => apply({ t: "typed_code", text })}
        onChooseDisplay={(displayId) => apply({ t: "choose_display", displayId })}
        {...(control
          ? {
              onRequestControl: () => apply({ t: "request_control" }),
              onStopControl: () => apply({ t: "stop_control" }),
            }
          : {})}
        onEnd={() => apply({ t: "end_here" })}
        onClose={() => calls.push("close")}
        onRetry={() => calls.push("retry")}
        onForgetKey={() => calls.push("forget-key")}
      />
    </div>
  );
}

const known: ScreenViewerEvent = { t: "handshake", code: CODE, machineKey: "key", pinned: true };
const fresh: ScreenViewerEvent = { t: "handshake", code: CODE, machineKey: "key", pinned: false };
const waiting = through([fresh, state({ phase: "waiting_for_approval" })]);
const code = through([
  fresh,
  state({ phase: "waiting_for_approval" }),
  state({ phase: "needs_code", triesLeft: 3 }),
]);
const live = { ...through([known, state(LIVE)]), hasPicture: true };
const CONTROL_FEATURES = ["viewport", "control_status", "gestures"];
const blocked = {
  ...through([
    known,
    state({
      ...LIVE,
      features: CONTROL_FEATURES,
      controlBlocked: "accessibility",
      controlList: "device_control",
    }),
  ]),
  hasPicture: true,
};
const controllable = {
  ...through([
    known,
    state({ ...LIVE, features: ["viewport", "control", ...CONTROL_FEATURES.slice(1)] }),
  ]),
  hasPicture: true,
};
const locked = through([known, state(LIVE), state({ phase: "locked" })]);
const keyChanged = through([{ t: "handshake_failed", failure: "machine_key_changed" }]);
const off = through([{ t: "closed", code: 4460, reason: "off", opened: true }]);

const controlRecord = (value: unknown): ScreenViewerEvent => ({
  t: "record",
  type: SCREEN_SHARE_RECORD.control,
  data: encoder.encode(JSON.stringify(value)),
  now: NOW,
});

/**
 * 1519: a view this device controls, with the real input hook and a page that
 * keeps re-rendering (as frames and stats make it), and a button outside the
 * picture, to show where keys go before and after a click.
 */
function ControlKeys() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  // 1519 AC-39 (`shortcuts=off`): the desktop app's capture is off because this Mac has not
  // allowed SpecWithCode in Accessibility; the chip says so and the link asks for it.
  const shortcutsOff = new URLSearchParams(location.search).get("shortcuts") === "off";
  const [sendShortcuts, setSendShortcuts] = useState(true);
  const [model] = useState(() =>
    through([
      known,
      state({ ...LIVE, features: ["viewport", "control", "control_status", "gestures"] }),
      { t: "request_control" },
      controlRecord({ mode: "controlling" }),
    ]),
  );
  const [ticks, setTicks] = useState(0);
  const [here, setHere] = useState(false);
  const [unsent, setUnsent] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => setTicks((value) => value + 1), 200);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (canvasRef.current) drawTestPicture(canvasRef.current);
  }, []);
  useScreenControlInput({
    token: "fixture-view",
    sendShortcuts: false,
    onCapture: ignoreCapture,
    onToggleCapture: ignoreCapture,
    enabled: true,
    canvasRef,
    focusRef: areaRef,
    displayId: "1",
    send: (_displayId, events) => {
      records.push(
        events.map((event) =>
          event.t === "key" ? `${event.code}:${event.down ? "down" : "up"}` : event.t,
        ),
      );
      for (const event of events)
        if (event.t === "key") keys.push(`${event.code}:${event.down ? "down" : "up"}`);
    },
    onKeyboard: setHere,
    onKeyPress: () => setUnsent(false),
    onUnsentKey: () => setUnsent(true),
  });
  return (
    <div className="space-y-2" data-ticks={ticks}>
      <div className="flex gap-2">
        <button type="button" className="rounded border px-2 py-1 text-xs" data-elsewhere="">
          Elsewhere
        </button>
        <input
          className="rounded border px-2 py-1 text-xs"
          placeholder="A text field elsewhere"
          data-ime-input=""
        />
      </div>
      <div className="flex h-[440px] flex-col overflow-hidden rounded-xl border border-border bg-background">
        <ScreenViewerView
          machine={MACHINE}
          model={{ ...model, hasPicture: true }}
          now={NOW}
          canvasRef={canvasRef}
          areaRef={areaRef}
          keyboardHere={here}
          unsentKey={unsent}
          macShortcuts={
            shortcutsOff
              ? {
                  captured: false,
                  needsAccess: true,
                  send: sendShortcuts,
                  toggle: () => {
                    calls.push("toggle-shortcuts");
                    setSendShortcuts((value) => !value);
                  },
                }
              : undefined
          }
          onTypedCode={() => {}}
          onChooseDisplay={() => {}}
          onRequestControl={() => {}}
          onStopControl={() => calls.push("stop-control")}
          onEnd={() => calls.push("end")}
          onClose={() => calls.push("close")}
          onRetry={() => calls.push("retry")}
          onForgetKey={() => calls.push("forget-key")}
        />
      </div>
    </div>
  );
}

/** A 1x1 PNG, as the machine sends an app icon. */
const ICON =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/**
 * 1519 `actions`: controlling a machine that reads actions. The Keys bar, the machine's open
 * apps, and the real input hook with Option+Tab chords and the bottom-edge push.
 */
function ControlApps() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const [model, setModel] = useState(() =>
    through([
      known,
      state({
        ...LIVE,
        features: ["viewport", "control", "control_status", "gestures", "keys2", "actions"],
      }),
      { t: "request_control" },
      controlRecord({ mode: "controlling" }),
      {
        t: "record",
        type: SCREEN_SHARE_RECORD.apps,
        data: encoder.encode(
          JSON.stringify({
            apps: [
              {
                bundleId: "com.apple.finder",
                name: "Finder",
                active: false,
                hidden: false,
                icon: ICON,
              },
              {
                bundleId: "com.google.Chrome",
                name: "Google Chrome",
                active: true,
                hidden: false,
                icon: ICON,
              },
              { bundleId: "com.apple.Notes", name: "Notes", active: false, hidden: true },
            ],
          }),
        ),
        now: NOW,
      },
    ]),
  );
  const [here, setHere] = useState(false);
  useEffect(() => {
    if (canvasRef.current) drawTestPicture(canvasRef.current);
  }, []);
  useScreenControlInput({
    enabled: true,
    canvasRef,
    focusRef: areaRef,
    displayId: "1",
    keys2: true,
    edge: true,
    send: (_displayId, events) => {
      for (const event of events) {
        if (event.t === "key") keys.push(`${event.code}:${event.down ? "down" : "up"}`);
        if (event.t === "move") moves.push({ x: event.x, y: event.y });
      }
    },
    onKeyboard: setHere,
  });
  return (
    <div className="flex h-[520px] flex-col overflow-hidden rounded-xl border border-border bg-background">
      <ScreenViewerView
        machine={MACHINE}
        model={{ ...model, hasPicture: true }}
        now={NOW}
        canvasRef={canvasRef}
        areaRef={areaRef}
        keyboardHere={here}
        onTypedCode={() => {}}
        onChooseDisplay={() => {}}
        onRequestControl={() => {}}
        onStopControl={() => calls.push("stop-control")}
        onAction={(action) => {
          sent.push({ type: SCREEN_SHARE_RECORD.action, ...action });
          // The machine answers an app click: Notes stays hidden and does not come forward.
          if (action.name === "activate")
            setModel(
              (current) =>
                reduceScreenViewer(current, {
                  t: "record",
                  type: SCREEN_SHARE_RECORD.actionResult,
                  data: encoder.encode(
                    JSON.stringify({
                      name: "activate",
                      ok: action.bundleId !== "com.apple.Notes",
                      bundleId: action.bundleId,
                    }),
                  ),
                  now: NOW,
                }).model,
            );
        }}
        onEnd={() => calls.push("end")}
        onClose={() => calls.push("close")}
        onRetry={() => calls.push("retry")}
        onForgetKey={() => calls.push("forget-key")}
      />
    </div>
  );
}

/** 1519 `text`: each "Type text…" record, with when it was sent (`performance.now()`). */
const typed: Array<{ at: number; events: Array<string>; run: number; seq: number }> = [];
/**
 * 1519 `text`: the view's session as "Type text…" sees it. `hold()` keeps records waiting, as a
 * picture being drawn does in the session's queue; `release()` lets them go in order. The
 * machine confirms each record shortly after, or refuses the one numbered `refuse`.
 */
const typeTextSession = {
  holding: false,
  waiting: [] as Array<() => void>,
  refuse: -1,
  stopped: 0,
  runs: 0,
  hold() {
    this.holding = true;
  },
  release() {
    this.holding = false;
    for (const go of this.waiting.splice(0)) go();
  },
};
Object.assign(window, { __typed: typed, __typeTextSession: typeTextSession });
const QWERTY = ["q", "w", "e", "r", "t", "y", "a", "s", "z", "m", ";", "'", "[", ",", ".", "/"];
const RUSSIAN = ["й", "ц", "у", "к", "е", "н", "ф", "ы", "я", "ь", "ж", "э", "х", "б", "ю", "."];
const eventWords = (
  events: ReadonlyArray<{ t: string; code?: string; down?: boolean; text?: string }>,
) =>
  events.map((event) =>
    event.t === "key"
      ? `${event.code}:${event.down ? "down" : "up"}`
      : event.t === "text"
        ? `text:${event.text}`
        : event.t,
  );

/**
 * 1519 `text`: controlling a Mac that types with ABC, from a device whose layout is Russian (or
 * cannot be read, `layout=none`), a Mac from before `text` (`old=1`), or one whose helper
 * predates it (`old=helper`). The real input hook, the Keys menu, the layout hint and "Type
 * text…". This device's layout is given here: the reader itself is unit-tested.
 */
function ControlText() {
  const params = new URLSearchParams(location.search);
  const old = params.get("old") === "1";
  // A Mac that reads text whose running helper was built before it (a mixed build).
  const oldHelper = params.get("old") === "helper";
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const areaRef = useRef<HTMLDivElement | null>(null);
  const [model, setModel] = useState(() =>
    through([
      known,
      state({
        ...LIVE,
        features: [
          "viewport",
          "control",
          "control_status",
          "gestures",
          "keys2",
          "actions",
          ...(old ? [] : ["text"]),
        ],
      }),
      { t: "request_control" },
      controlRecord(
        old
          ? { mode: "controlling" }
          : {
              mode: "controlling",
              inputSource: { name: "ABC", keys: QWERTY },
              ...(oldHelper ? {} : { text: true }),
            },
      ),
      {
        t: "record",
        type: SCREEN_SHARE_RECORD.apps,
        data: encoder.encode(JSON.stringify({ apps: [] })),
        now: NOW,
      },
    ]),
  );
  const [here, setHere] = useState(false);
  const [mode, setMode] = useState<ScreenViewerKeysMode>(() => readKeysMode(localStorage));
  const [typing, setTyping] = useState(false);
  const live = model.phase.kind === "live" ? model.phase : null;
  const text = live?.features.includes("text") === true && model.control.text === true;
  const modelRef = useRef(model);
  useEffect(() => {
    modelRef.current = model;
  }, [model]);
  const typeText = useMemo(
    (): TypeTextLink => ({
      start: () => (typeTextSession.runs += 1),
      busy: () => typeTextSession.waiting.length > 0,
      stop: (run) => {
        typeTextSession.stopped = Math.max(typeTextSession.stopped, run);
      },
      send: (typing, events, done) => {
        // As the session does: a stopped run sends nothing, even a record already waiting, and
        // nothing is sent unless controlling an unlocked Mac.
        const go = () => {
          if (typing.run <= typeTextSession.stopped) return done("unsent");
          const step = reduceScreenViewer(modelRef.current, {
            t: "input",
            displayId: "1",
            events: [...events],
            typing,
          });
          if (!step.effects.some((effect) => effect.t === "send")) return done("unsent");
          typed.push({ at: performance.now(), events: eventWords(events), ...typing });
          // A refused record here had none of it posted, as when the Mac locked before it.
          setTimeout(
            () => (typing.seq === typeTextSession.refuse ? done("refused", 0) : done("typed")),
            5,
          );
        };
        if (typeTextSession.holding) typeTextSession.waiting.push(go);
        else go();
      },
    }),
    [],
  );
  const controlling = live !== null && !live.locked && model.control.mode === "controlling";
  useEffect(() => {
    if (canvasRef.current) drawTestPicture(canvasRef.current);
  }, []);
  useScreenControlInput({
    enabled: controlling && !typing,
    canvasRef,
    focusRef: areaRef,
    displayId: "1",
    keys2: true,
    edge: true,
    characters: text && mode === "characters",
    send: (_displayId, events) => {
      records.push(eventWords(events));
      for (const event of events)
        if (event.t === "key") keys.push(`${event.code}:${event.down ? "down" : "up"}`);
    },
    onKeyboard: setHere,
  });
  return (
    <div className="space-y-2">
      <button
        type="button"
        className="rounded border px-2 py-1 text-xs"
        onClick={() =>
          setModel((current) => reduceScreenViewer(current, state({ phase: "locked" })).model)
        }
        data-fixture-lock=""
      >
        Lock the Mac
      </button>
      <div className="flex h-[520px] flex-col overflow-hidden rounded-xl border border-border bg-background">
        <ScreenViewerView
          machine={MACHINE}
          model={{ ...model, hasPicture: true }}
          now={NOW}
          canvasRef={canvasRef}
          areaRef={areaRef}
          keyboardHere={here}
          onTypedCode={() => {}}
          onChooseDisplay={() => {}}
          onRequestControl={() => {}}
          onStopControl={() => calls.push("stop-control")}
          onAction={(action) => sent.push({ type: SCREEN_SHARE_RECORD.action, ...action })}
          keysMode={mode}
          onKeysMode={(next) => {
            setMode(next);
            writeKeysMode(localStorage, next);
          }}
          ownLayout={params.get("layout") === "none" ? null : RUSSIAN}
          typeText={typeText}
          onTypeTextOpen={setTyping}
          onEnd={() => calls.push("end")}
          onClose={() => calls.push("close")}
          onRetry={() => calls.push("retry")}
          onForgetKey={() => calls.push("forget-key")}
        />
      </div>
    </div>
  );
}

const only = new URLSearchParams(location.search).get("case");

// A stand-in desktop bridge with only the Accessibility request, for `shortcuts=off`: it records
// the ask and grants nothing.
if (only === "control-keys" && new URLSearchParams(location.search).get("shortcuts") === "off")
  Object.assign(window, {
    desktopBridge: {
      requestComputerUsePermission: async (permission: string) => {
        calls.push(`request-permission:${permission}`);
        return { screenRecording: false, accessibility: false };
      },
    },
  });

createRoot(document.getElementById("root")!).render(
  only === "control-text" ? (
    <TooltipProvider>
      <main className="mx-auto max-w-4xl space-y-8 p-4">
        <Section id="control-text" title="Viewer: controlling, typing as characters and Type text">
          <ControlText />
        </Section>
      </main>
    </TooltipProvider>
  ) : only === "control-apps" ? (
    <TooltipProvider>
      <main className="mx-auto max-w-4xl space-y-8 p-4">
        <Section id="control-apps" title="Viewer: controlling, Keys bar and open apps">
          <ControlApps />
        </Section>
      </main>
    </TooltipProvider>
  ) : only === "control-keys" ? (
    <TooltipProvider>
      <main className="mx-auto max-w-4xl space-y-8 p-4">
        <Section id="control-keys" title="Viewer: controlling, where keys go">
          <ControlKeys />
        </Section>
      </main>
    </TooltipProvider>
  ) : (
    <TooltipProvider>
      <main className="mx-auto max-w-4xl space-y-8 p-4">
        <Section id="settings" title="This machine, sharing on">
          <Settings initial={SHARING} />
        </Section>
        <Section id="notices" title="This machine, with things to fix and a device viewing">
          <Settings initial={TROUBLED} />
        </Section>
        <Section id="control-blocked-here" title="This machine, not allowed in macOS">
          <Settings initial={NO_ACCESSIBILITY} />
        </Section>
        <Section id="control-reset-fails" title="This machine, Reset refused">
          <Settings initial={NO_ACCESSIBILITY} reset="fails" />
        </Section>
        <Section id="control-reset-fixes" title="This machine, Reset then allowed">
          <Settings initial={NO_ACCESSIBILITY} reset="fixes" />
        </Section>
        <Section id="control-stale-here" title="This machine, control worked on an earlier version">
          <Settings initial={STALE} />
        </Section>
        <Section id="card-ready" title="Another machine's card: ready">
          <CardLine
            answer={{ app: "attached", supported: true, enabled: true, readiness: READY_PARTS }}
          />
        </Section>
        <Section id="card-control" title="Another machine's card: control needs a permission">
          <CardLine
            answer={{
              app: "attached",
              supported: true,
              enabled: true,
              readiness: { ...READY_PARTS, control: "accessibility", controlWasAllowed: true },
            }}
          />
        </Section>
        <Section id="card-all" title="Another machine's card: sharing off, nothing allowed">
          <CardLine
            answer={{
              app: "attached",
              supported: true,
              enabled: false,
              readiness: { ...READY_PARTS, screenRecording: false, control: "accessibility" },
            }}
          />
        </Section>
        <Section id="card-closed" title="Another machine's card: the app is not open">
          <CardLine answer={{ app: "not_running", supported: false, enabled: false }} />
        </Section>
        <Section id="card-old" title="Another machine's card: an older machine">
          <CardLine answer="old" />
        </Section>
        <Section id="card-unsupported" title="Another machine's card: Windows or Linux">
          <CardLine answer="unsupported" />
        </Section>
        <Section
          id="recording-pending"
          title="This machine, Screen Recording allowed since it started"
        >
          <Settings
            initial={{ ...SHARING, screenRecording: false, screenRecordingPending: true }}
          />
        </Section>
        <Section id="elsewhere" title="A browser tab or another machine's page">
          <ScreenShareSettingsView
            place="elsewhere"
            state={null}
            busy={false}
            onSetEnabled={() => calls.push("enabled:elsewhere")}
            onRemoveGrant={() => calls.push("remove:elsewhere")}
          />
        </Section>
        <Section id="waiting" title="Viewer: waiting for someone at the machine">
          <Viewer initial={waiting} />
        </Section>
        <Section id="code" title="Viewer: first use, the code from the machine's screen">
          <Viewer initial={code} />
        </Section>
        <Section id="live" title="Viewer: live, view only">
          <Viewer initial={live} picture />
        </Section>
        <Section id="control-blocked" title="Viewer: control blocked on the machine">
          <Viewer initial={blocked} picture control />
        </Section>
        <Section id="control-ready" title="Viewer: control can be asked for">
          <Viewer initial={controllable} picture control />
        </Section>
        <Section id="locked" title="Viewer: the machine is locked">
          <Viewer initial={locked} />
        </Section>
        <Section id="key-changed" title="Viewer: the machine answered with another key">
          <Viewer initial={keyChanged} />
        </Section>
        <Section id="off" title="Viewer: sharing is off on that machine">
          <Viewer initial={off} />
        </Section>
      </main>
    </TooltipProvider>
  ),
);
