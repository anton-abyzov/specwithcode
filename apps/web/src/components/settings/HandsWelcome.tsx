import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_VISION_MODELS,
  LIVE_AGENT_DECIDERS,
  OPENAI_DECISIONS_MODEL,
  consentCovers,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentPermissionReport,
  type LiveAgentPermissionName,
  type LiveAgentStatus,
} from "@specweave-studio/shared/liveAgent/protocol";
import { useNavigate } from "@tanstack/react-router";
import {
  CheckCircle2Icon,
  ChevronLeftIcon,
  MicIcon,
  MonitorIcon,
  MousePointer2Icon,
  Volume2Icon,
  KeyboardIcon,
  AudioLinesIcon,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isThisMachineTarget } from "../../connection/desktopLocal";
import { usePrimarySettings } from "../../hooks/useSettings";
import { useTx } from "../../i18n";
import { canHostVoiceCall } from "../../studio/voiceCallSupport";
import { usePrimaryEnvironment } from "../../state/environments";
import { VoiceSettings } from "../studio/VoiceSettings";
import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import accessArt from "../../assets/hands-access.webp";
import { HandsScene, type Light, type Listening } from "./HandsScene";
import { HandsArtwork, macShortcut } from "./HandsArtwork";
import { statusReasonText } from "./LiveAgentSettings";
import {
  readLiveAgentBridge,
  liveAgentErrorText,
  type HandsBridge,
  useVoicePractice,
} from "./liveAgentBridge";
import { handsSettingsLocation } from "./settingsScopeNavigation";

const ACCESS_DONE_MS = 1_400;
type Page = "welcome" | "access" | "voice" | "model" | "shortcut" | "review";
type Setup = { config: LiveAgentConfig; status: LiveAgentStatus };
const descriptions = {
  accessibility: [
    "Device Control and Data Access",
    "Let Persi click and type when you ask.",
    MousePointer2Icon,
  ],
  screen: ["Screen Recording", "Let Persi see the screen while helping you.", MonitorIcon],
  inputMonitoring: [
    "Input Monitoring",
    "Pause when you take over and stop on double Esc.",
    KeyboardIcon,
  ],
  microphone: ["Microphone", "Listen when you click the mic.", MicIcon],
  speech: ["Speech Recognition", "Turn speech into words on this Mac.", AudioLinesIcon],
} as const;

export default function HandsWelcome({ onClose }: { onClose: () => void }) {
  const primary = usePrimaryEnvironment();
  const bridge = readLiveAgentBridge();
  const navigate = useNavigate();
  const tx = useTx();
  const local =
    primary?.entry.target._tag === "PrimaryConnectionTarget" && isThisMachineTarget(primary.entry);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup
        bottomStickOnMobile={false}
        className="max-h-[calc(100dvh-2rem)] max-w-xl overflow-y-auto bg-popover p-0 [&_[data-slot=dialog-close]]:bg-popover/90"
      >
        {bridge && local ? (
          <HandsSteps
            bridge={bridge}
            onClose={onClose}
            advanced={(destination) => {
              onClose();
              const location = handsSettingsLocation(primary.environmentId);
              void navigate(
                destination === "jev" ? { ...location, hash: "model-advanced" } : location,
              );
            }}
          />
        ) : (
          <div className="space-y-2 p-7">
            <DialogTitle>{LIVE_AGENT_NAME}</DialogTitle>
            <DialogDescription>{tx("Open Persi on the Mac you want to use.")}</DialogDescription>
          </div>
        )}
      </DialogPopup>
    </Dialog>
  );
}

export function HandsSteps({
  bridge,
  onClose,
  advanced,
}: {
  bridge: HandsBridge;
  onClose: () => void;
  advanced: (destination?: "jev") => void;
}) {
  const tx = useTx();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [report, setReport] = useState<LiveAgentPermissionReport | null>(null);
  const [page, setPage] = useState<Page>("welcome");
  const [light, setLight] = useState<Light>("day");
  const [phase, setPhase] = useState<Listening>(null);
  const level = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [showVoiceAccess, setShowVoiceAccess] = useState(false);
  const practiceTask = useRef<Promise<void> | null>(null);
  const [practicing, setPracticing] = useState(false);
  const practiceTicket = useRef(0);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const voicePractice = useVoicePractice(bridge);
  const [conflicts, setConflicts] = useState<string[]>([]);
  const conflict = conflicts.at(-1);
  const canEditVoice = !!window.desktopBridge?.synthesizeVoice && canHostVoiceCall();
  // Rows the user had to act on stay listed, so a grant reads as "Allowed".
  const [asked, setAsked] = useState<readonly LiveAgentPermissionName[]>([]);
  const [pendingPane, setPendingPane] = useState<LiveAgentPermissionName | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [models, setModels] = useState<readonly string[] | null>(null);
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const voice = usePrimarySettings((settings) => settings.voice);
  const paid =
    voice.provider === "elevenlabs" && !!voice.elevenLabsApiKey && !!voice.elevenLabsVoiceId;
  const lock = useRef(false);
  const active = useRef(true);
  const host = window.desktopBridge?.getAppBranding?.()?.displayName ?? "Persi";
  const config = setup?.config;
  const status = setup?.status;
  const selected = LIVE_AGENT_VISION_MODELS.find((p) => p.value === model);
  const consent = !!setup && consentCovers(setup.config, setup.status.recipients);
  const missingVoice = (["microphone", "speech"] as const).filter(
    (name) => report?.permissions[name] !== "granted",
  );
  const voiceRows = (["microphone", "speech"] as const).filter(
    (name) => asked.includes(name) || missingVoice.includes(name),
  );
  const ready = !!status && (status.ready || status.reason === "consent_required");
  const canReview =
    ready || status?.reason === "no_decision_key" || status?.reason === "no_decision_price";
  const fail = (code: string) => setError(liveAgentErrorText(code, tx));
  // A single owner for probes and practice. A focus change while a mic or a
  // permission sheet is up must never launch a second helper.
  async function run(task: () => Promise<void>) {
    if (lock.current || practiceTask.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch {
      if (active.current) fail("unavailable");
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }
  function go(next: Page) {
    setVoiceOpen(false);
    setPhase(null);
    setShowVoiceAccess(false);
    setError("");
    setKey("");
    setPendingPane(null);
    setPage(next);
  }
  async function read(patch?: LiveAgentConfigPatch) {
    const saved = patch ? await bridge.saveConfig(patch) : await bridge.getConfig();
    if (!active.current) return;
    if (!saved.ok) {
      if (saved.error === "shortcut_taken" && patch?.enabled) {
        const chord = patch.shortcut ?? config?.shortcut ?? "";
        setConflicts((previous) => [...previous.filter((item) => item !== chord), chord]);
        return;
      }
      fail(saved.error);
      return;
    }
    const result = await bridge.status();
    if (!active.current) return;
    if (!result.ok) {
      fail(result.error);
      return;
    }
    const next = { config: saved.value, status: result.value };
    setSetup(next);
    setConflicts([]);
    if (!patch || patch.model !== undefined) setModel(next.config.model);
    return next;
  }
  async function refresh() {
    const result = await bridge.permissions();
    if (!active.current) return;
    if (result.ok) {
      setReport(result.value);
      return result.value;
    }
    setReport(null);
    fail(result.error);
  }
  useLayoutEffect(() => {
    active.current = true;
    void run(async () => {
      await read();
    });
    return () => {
      active.current = false;
      practiceTicket.current++;
    };
  }, [bridge]);
  useEffect(() => {
    if (page !== "access" && page !== "voice" && !showVoiceAccess) return;
    if (voiceOpen) return;
    const check = () =>
      void run(async () => {
        await refresh();
      });
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [bridge, page, voiceOpen, showVoiceAccess]);
  useEffect(() => {
    if (!report) return;
    const missing = report.required.filter((name) => report.permissions[name] !== "granted");
    setAsked((previous) =>
      missing.every((name) => previous.includes(name))
        ? previous
        : [...new Set([...previous, ...missing])],
    );
  }, [report]);
  useEffect(() => {
    if (page !== "access" || !report?.ready || busy) return;
    // Leave the last "Allowed" on screen long enough to be seen.
    const timer = setTimeout(() => go("shortcut"), ACCESS_DONE_MS);
    return () => clearTimeout(timer);
  }, [busy, page, report]);

  async function begin(only: boolean, shortcut?: string) {
    if (
      !only &&
      !config?.enabled &&
      !(await read({ enabled: true, ...(shortcut ? { shortcut } : {}) }))
    )
      return;
    if (!active.current) return;
    // Do not render a checklist from a previous reading, even for one frame.
    const current = await refresh();
    if (!active.current) return;
    if (!current) {
      setPage(only ? "voice" : "access");
      return;
    }
    go(only ? "voice" : current.ready ? "shortcut" : "access");
  }
  async function allow(name: LiveAgentPermissionName, reveal = false) {
    if (!bridge.permissionAction) return fail("unavailable");
    const mic = name === "speech" || name === "microphone";
    const action = reveal
      ? "reveal"
      : mic && report?.permissions[name] === "missing"
        ? "request"
        : "openPane";
    setPendingPane(null);
    const result = await bridge.permissionAction(name, action);
    if (!active.current) return;
    if (!result.ok) return fail(result.error);
    if (action === "openPane" || reveal) setPendingPane(name);
    setReport(result.value);
    if (action === "openPane" && document.hasFocus()) await refresh();
  }
  async function leavePractice(then?: () => void) {
    if (lock.current) return;
    const task = practiceTask.current;
    if (!task) {
      if (active.current) then?.();
      return;
    }
    // Reserve a single continuation synchronously, before React updates the footer.
    lock.current = true;
    setBusy(true);
    practiceTicket.current++;
    voicePractice.stop();
    setPhase(null);
    setPlaying(false);
    try {
      await task;
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
    if (active.current) then?.();
  }
  function rehearse(
    action: "voiceCheck" | "elevenLabsCheck" | "rehearsalCheck" = "voiceCheck",
    reply = false,
  ) {
    if (lock.current || practiceTask.current || (action === "elevenLabsCheck" && !paid)) return;
    const ticket = ++practiceTicket.current;
    const current = () => active.current && practiceTicket.current === ticket;
    setPracticing(true);
    setError("");
    setPhase("preparing");
    level.current = 0;
    async function listen() {
      if (page === "welcome") {
        const fresh = await bridge.permissions();
        if (!current()) return;
        if (!fresh.ok) {
          fail(fresh.error);
          setPhase(null);
          return;
        }
        setReport(fresh.value);
        if (
          fresh.value.permissions.microphone !== "granted" ||
          fresh.value.permissions.speech !== "granted"
        ) {
          setPhase(null);
          setShowVoiceAccess(true);
          return;
        }
        setShowVoiceAccess(false);
      }
      let heard = false;
      let failed = false;
      const result = await voicePractice.start(action, () => {}, {
        mode: reply ? "reply" : "silent",
        onSignal: (signal) => {
          if (!current()) return;
          if (typeof signal === "number") {
            level.current = signal / 100;
            return;
          }
          if (signal === "playbackFailed") {
            failed = true;
            setPlaying(false);
            setError(tx("I heard you, but couldn’t play the reply. Check your audio output."));
            return;
          }
          if (heard) return;
          if (signal === "sunset" || signal === "night" || signal === "day") setLight(signal);
          heard = ["sunset", "night", "day", "heard"].includes(signal);
          if (heard && reply) setPlaying(true);
          if (signal === "unavailable") failed = true;
          setPhase(signal);
        },
      });
      if (!current() || !result) return;
      if (!result.ok) {
        setPhase(null);
        if (result.error === "unavailable") {
          const latest = await bridge.permissions();
          if (!current()) return;
          if (latest.ok) {
            setReport(latest.value);
            if (
              latest.value.permissions.microphone !== "granted" ||
              latest.value.permissions.speech !== "granted"
            ) {
              setShowVoiceAccess(true);
              return;
            }
          }
          if (action === "elevenLabsCheck") {
            setError(tx("ElevenLabs couldn’t prepare the reply. Check your voice, key and usage."));
            return;
          }
        }
        fail(result.error);
        return;
      }
      if (!heard && !failed) setPhase("missed");
      // A practice report is for Guide. Never use it to authorize a live session.
      if (
        result.value.permissions.microphone !== "granted" ||
        result.value.permissions.speech !== "granted"
      ) {
        setPhase(null);
        setReport(result.value);
        setShowVoiceAccess(true);
      }
    }
    practiceTask.current = listen()
      .catch(() => {
        if (current()) {
          setPhase(null);
          fail("unavailable");
        }
      })
      .finally(() => {
        practiceTask.current = null;
        if (active.current) {
          setPlaying(false);
          setPracticing(false);
        }
      });
  }
  async function checkModels() {
    if (!bridge.visionModels || !config) return;
    setModels(null);
    const current = key.trim() ? await read({ apiKey: key.trim() }) : setup;
    if (!active.current) return;
    setKey("");
    if (!current?.config.hasKey) return;
    const result = await bridge.visionModels(current.config.version);
    if (!active.current) return;
    if (!result.ok) {
      if (result.error === "busy" || result.error === "not_configured") {
        if (await read()) setError(tx("Setup changed. Check your models again."));
        return;
      }
      fail(result.error);
      return;
    }
    setModels(result.value);
    if (!result.value.includes(model)) setModel(result.value.length === 1 ? result.value[0]! : "");
  }
  async function choose() {
    if (!config || !selected || !models?.includes(selected.value)) return;
    const fresh = await bridge.getConfig();
    if (!active.current) return;
    if (!fresh.ok) return fail(fresh.error);
    if (fresh.value.version !== config.version) {
      setModels(null);
      if (await read()) setError(tx("Setup changed. Check your models again."));
      return;
    }
    const next = await read({ model: selected.value, prices: selected.prices });
    if (!next) return;
    if (
      next.status.ready ||
      ["consent_required", "no_decision_key", "no_decision_price"].includes(
        next.status.reason ?? "",
      )
    )
      go("review");
    else if (next.status.reason)
      setError(statusReasonText(next.status.reason, next.config.decider, tx));
  }
  async function launch() {
    if (!setup || !ready || !report?.ready || !status?.recipients.length) return;
    const current = await bridge.getConfig();
    if (!active.current) return;
    if (!current.ok) return fail(current.error);
    if (current.value.version !== setup.config.version) {
      setModels(null);
      go("welcome");
      if (await read()) setError(tx("Setup changed. Review the new choices before starting."));
      return;
    }
    if (!consent) {
      const saved = await read({
        consent: { recipients: [...status.recipients], version: LIVE_AGENT_CONSENT_VERSION },
      });
      if (!saved?.status.ready) {
        if (saved?.status.reason)
          setError(statusReasonText(saved.status.reason, saved.config.decider, tx));
        else if (saved) fail("unavailable");
        return;
      }
    }
    if (!active.current) return;
    const result = await bridge.start();
    if (!active.current) return;
    if (result.ok) onClose();
    else fail(result.error);
  }
  function row(name: LiveAgentPermissionName) {
    const [title, hint, Icon] = descriptions[name];
    const state = report?.permissions[name];
    const granted = state === "granted";
    const canDrag = name === "accessibility" || name === "screen";
    const pane = pendingPane === name && (state === "missing" || state === "denied");
    return (
      <div
        key={name}
        className="rounded-xl border bg-background/80 p-3.5 text-left shadow-xs motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1"
      >
        <div className="flex items-center gap-3">
          <span
            className="grid size-10 shrink-0 place-items-center rounded-xl text-white shadow-sm"
            style={{
              background:
                name === "screen"
                  ? "linear-gradient(145deg,#44b6ff,#3356d9)"
                  : name === "accessibility"
                    ? "linear-gradient(145deg,#b998fd,#6541c6)"
                    : "linear-gradient(145deg,#60cbb4,#067583)",
            }}
          >
            <Icon aria-hidden className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">{tx(title)}</div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {state === "relaunch"
                ? tx("Quit and reopen {host} to apply this change.", { host })
                : state === "restricted"
                  ? tx("Restricted by this Mac’s administrator.")
                  : tx(hint)}
            </p>
          </div>
          {granted ? (
            <span
              role="status"
              className="flex items-center gap-1 text-xs font-medium text-primary motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-75 motion-safe:duration-300"
            >
              <CheckCircle2Icon className="size-4" />
              {tx("Allowed")}
            </span>
          ) : state === "relaunch" ? (
            window.desktopBridge?.relaunchForComputerUse && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await window.desktopBridge?.relaunchForComputerUse?.();
                  })
                }
              >
                {tx("Quit and reopen")}
              </Button>
            )
          ) : (
            <Button
              size="sm"
              variant="default"
              disabled={busy || !state || state === "restricted"}
              onClick={() => void run(() => allow(name))}
            >
              {tx("Allow")}
            </Button>
          )}
        </div>
        {state === "relaunch" && canDrag && (
          <div className="flex flex-wrap gap-1">
            <Button
              variant="link"
              size="sm"
              disabled={busy}
              onClick={() => void run(() => allow(name))}
            >
              {tx("Open System Settings")}
            </Button>
            <Button
              variant="link"
              size="sm"
              disabled={busy}
              onClick={() => void run(() => allow(name, true))}
            >
              {tx("Show in Finder")}
            </Button>
          </div>
        )}
        {pane && (
          <div className="mt-3 border-t pt-3 text-xs text-muted-foreground">
            {canDrag
              ? tx("Drag {host} from the card into the macOS list, then switch it on.", { host })
              : tx("Turn on {host} in System Settings.", { host })}
            {(canDrag || name === "inputMonitoring") && (
              <Button
                size="sm"
                variant="link"
                disabled={busy}
                onClick={() => void run(() => allow(name, true))}
              >
                {tx("Show in Finder")}
              </Button>
            )}
          </div>
        )}
      </div>
    );
  }
  const checkAgain = (
    <Button
      disabled={busy}
      variant="outline"
      onClick={() =>
        void run(async () => {
          await refresh();
        })
      }
    >
      {busy ? tx("Checking…") : tx("Check again")}
    </Button>
  );
  const voiceReady = !!report && !missingVoice.length;
  const instruction =
    light === "day"
      ? tx("Make it sunset")
      : light === "sunset"
        ? tx("Make it night")
        : tx("Make it daytime");
  const phrase = page === "voice" ? tx("Can you hear me?") : instruction;
  const listening = phase === "listening" || phase === "recognizing";
  const recognized =
    phase === "heard" || phase === "day" || phase === "sunset" || phase === "night";
  const title =
    phase === "preparing"
      ? tx("Getting ready…")
      : listening
        ? tx("Listening…")
        : phase === "missed"
          ? tx("I didn’t catch that")
          : phase === "unavailable"
            ? tx("Speech is unavailable")
            : recognized
              ? phase === "heard"
                ? tx("I can hear you")
                : phase === "day"
                  ? tx("It’s daytime")
                  : phase === "night"
                    ? tx("Night has fallen")
                    : tx("The sun is setting")
              : page === "voice"
                ? tx("Hear a sample reply")
                : tx("Welcome to {name}", { name: LIVE_AGENT_NAME });
  const hint =
    phase === "preparing"
      ? tx("Select the square to cancel.")
      : listening
        ? tx("Say “{phrase}”. Pause to finish or select the square to cancel.", { phrase })
        : phase === "unavailable"
          ? tx("Check your microphone and on-device dictation, then try again.")
          : phase === "missed"
            ? tx("Select the mic and say “{phrase}”.", { phrase })
            : playing
              ? tx("Your microphone is off. Select the square to end playback.")
              : page === "voice"
                ? recognized
                  ? tx("Your microphone is off. You can try another voice or go back.")
                  : tx("Choose a voice, then ask “Can you hear me?” This only plays a sample.")
                : showVoiceAccess && !voiceReady
                  ? tx("Allow voice on this Mac to try the scene, or continue without it.")
                  : phase === "heard"
                    ? tx("To change this scene, try saying “{phrase}”.", { phrase })
                    : recognized
                      ? tx("Your mic is off. Try “{phrase}” next.", { phrase })
                      : tx(
                          "Click the mic and say “{phrase}” or pick a time of day. Only this scene changes.",
                          { phrase },
                        );
  const titles = {
    welcome: title,
    access: report?.ready ? tx("Access is ready") : tx("Allow access on this Mac"),
    voice: title,
    model: tx("Choose a vision model"),
    review: tx("Review your setup"),
    shortcut: tx("Your shortcut is {keys}", { keys: macShortcut(config?.shortcut ?? "") }),
  };
  const copy = {
    welcome: hint,
    access: tx("Turn on {host} in System Settings. Persi will bring you back here.", { host }),
    voice: hint,
    model: tx(
      "Persi uses this model to understand your screen. Checking availability sends no screen or prompt.",
    ),
    review:
      config?.mode === "act"
        ? tx(
            "Persi can click and type for you. Move the pointer to pause, or press Esc twice to stop.",
          )
        : tx("Start in {mode}. Press Esc twice to stop.", {
            mode: config?.mode === "guide" ? "Guide" : "Dry run",
          }),
    shortcut: tx(
      "After setup, press it in the app you want help with. Move the pointer to pause. Press Esc twice to stop.",
    ),
  };
  return (
    <>
      {page === "welcome" || page === "voice" ? (
        <HandsScene
          light={light}
          change={(next) => {
            setPhase(null);
            setLight(next);
          }}
          phase={phase}
          level={level}
          busy={busy || practicing || (page === "voice" && !voiceReady)}
          playing={playing}
          onMic={() =>
            practicing ? void leavePractice() : rehearse("voiceCheck", page === "voice")
          }
        />
      ) : page === "shortcut" ? (
        <HandsArtwork shortcut={config?.shortcut ?? ""} />
      ) : page === "access" ? (
        <div aria-hidden className="relative h-44 shrink-0 overflow-hidden bg-primary sm:h-52">
          <img
            src={accessArt}
            alt=""
            className="size-full object-cover motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 motion-safe:duration-500"
          />
        </div>
      ) : (
        <div className="mx-auto mt-10 grid size-14 place-items-center rounded-dialog bg-primary/10 text-primary">
          <MonitorIcon className="size-8" />
        </div>
      )}
      <div
        className="flex flex-col items-center gap-2 px-6 pt-6 text-center sm:px-10"
        aria-live="polite"
      >
        <DialogTitle className="text-2xl font-semibold tracking-tight">{titles[page]}</DialogTitle>
        <DialogDescription className="max-w-sm text-sm text-muted-foreground">
          {copy[page]}
        </DialogDescription>
        {page === "welcome" &&
          showVoiceAccess &&
          (report ? (
            <div className="mt-2 grid w-full gap-2">{voiceRows.map(row)}</div>
          ) : (
            checkAgain
          ))}
        {page === "welcome" && conflict !== undefined && (
          <div className="mt-2 w-full rounded-xl bg-muted p-3 text-sm">
            {!error && (
              <p role="alert">
                {tx("{shortcut} is taken. Choose another shortcut to enable Hands.", {
                  shortcut: macShortcut(conflict),
                })}
              </p>
            )}
            <div className="mt-2 flex flex-wrap justify-center gap-2">
              {["Control+Alt+H", "Control+Alt+K", "Control+Alt+J"]
                .filter(
                  (shortcut) => !conflicts.includes(shortcut) && shortcut !== config?.shortcut,
                )
                .map((shortcut) => (
                  <Button
                    key={shortcut}
                    variant="outline"
                    disabled={busy}
                    onClick={() => void run(() => begin(false, shortcut))}
                  >
                    {macShortcut(shortcut)}
                  </Button>
                ))}
              <Button variant="link" disabled={busy} onClick={() => advanced()}>
                {tx("More shortcuts")}
              </Button>
            </div>
          </div>
        )}
        {page === "access" && config && (
          <>
            {config.mode !== "act" && (
              <p className="mb-2 text-xs text-muted-foreground">
                {config.mode === "guide"
                  ? tx("Persi points to controls. You make every click.")
                  : tx("Persi previews actions without clicking or typing.")}
              </p>
            )}
            <div className="grid w-full gap-2">
              {report?.required
                .filter(
                  (name) =>
                    (report.permissions[name] !== "granted" || asked.includes(name)) &&
                    (name !== "inputMonitoring" ||
                      config.mode === "guide" ||
                      report.permissions.accessibility === "granted"),
                )
                .map(row)}
            </div>
          </>
        )}
        {page === "voice" && !practicing && (
          <>
            {!report ? (
              checkAgain
            ) : missingVoice.length > 0 ? (
              <div className="mt-2 grid w-full gap-2">{voiceRows.map(row)}</div>
            ) : (
              <>
                <div className="mt-2 flex flex-wrap justify-center gap-2">
                  {report?.hasRehearsal && (
                    <Button disabled={busy} onClick={() => rehearse("rehearsalCheck", true)}>
                      {tx("Try ElevenLabs demo")}
                    </Button>
                  )}
                  {paid && (
                    <Button
                      variant={report?.hasRehearsal ? "outline" : "default"}
                      disabled={busy}
                      onClick={() => rehearse("elevenLabsCheck", true)}
                    >
                      {tx("Try ElevenLabs")}
                    </Button>
                  )}
                  <Button
                    variant={paid || report?.hasRehearsal ? "outline" : "default"}
                    disabled={busy}
                    onClick={() => rehearse("voiceCheck", true)}
                  >
                    {tx("Try Mac voice")}
                  </Button>
                </div>
                {report?.hasRehearsal && (
                  <p className="text-xs text-muted-foreground">
                    {tx("The demo plays a saved ElevenLabs reply offline. Repeat it for free.")}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  {paid
                    ? tx(
                        "ElevenLabs receives one sample sentence. Voice credits apply. Your audio stays on this Mac.",
                      )
                    : report?.hasRehearsal
                      ? null
                      : canEditVoice
                        ? tx("The Mac voice is free. ElevenLabs is optional.")
                        : tx("The Mac voice is free.")}
                </p>
              </>
            )}
            {canEditVoice && (
              <Button variant="link" size="sm" disabled={busy} onClick={() => setVoiceOpen(true)}>
                {paid ? tx("Change ElevenLabs voice") : tx("Connect ElevenLabs")}
              </Button>
            )}
            {canEditVoice && voiceOpen && (
              <VoiceSettings
                startWithElevenLabs
                controlledOpen
                onControlledOpenChange={setVoiceOpen}
              />
            )}
          </>
        )}
        {page === "model" && config && (
          <div className="mt-3 grid w-full gap-3 text-left text-sm">
            {config.provider === "openai" && (
              <>
                {(!config.hasKey || models?.length === 0 || error) && (
                  <Input
                    disabled={busy}
                    type="password"
                    autoComplete="off"
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    aria-label={tx("OpenAI API key")}
                    placeholder={tx("OpenAI API key")}
                  />
                )}
                <Button
                  variant="outline"
                  disabled={busy || (!config.hasKey && !key.trim()) || !bridge.visionModels}
                  onClick={() => void run(checkModels)}
                >
                  {key.trim() ? tx("Save key and check models") : tx("Check available models")}
                </Button>
                {models?.length === 0 && (
                  <p>{tx("No supported vision models were listed for this key.")}</p>
                )}
                {LIVE_AGENT_VISION_MODELS.filter((p) => models?.includes(p.value)).map((p) => (
                  <Button
                    key={p.value}
                    variant="outline"
                    className="h-auto justify-between whitespace-normal py-2 text-left aria-pressed:border-primary aria-pressed:bg-primary/10 sm:h-auto"
                    aria-pressed={p.value === model}
                    disabled={busy}
                    onClick={() => setModel(p.value)}
                  >
                    <span>
                      {p.label}
                      <span className="block text-xs font-normal">{tx(p.hint)}</span>
                    </span>
                    <span className="text-xs">
                      {tx("${input} in · ${output} out", {
                        input: p.prices.inputPerM,
                        output: p.prices.outputPerM,
                      })}
                    </span>
                  </Button>
                ))}
                <div className="text-xs text-muted-foreground">
                  {tx(
                    "OpenAI bills API usage per million tokens at the rates shown. Your session cap is ${cap}.",
                    { cap: config.capUsd },
                  )}
                </div>
              </>
            )}
            {status?.reason &&
              (config.provider !== "openai" ||
                !["no_model", "no_key", "no_price"].includes(status.reason)) && (
                <p>{statusReasonText(status.reason, config.decider, tx)}</p>
              )}
            <p className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">
              {tx(
                "ChatGPT subscription access for screen tasks is unavailable in this build. Try voice without a key or use a compatible server.",
              )}
            </p>
            <Button variant="link" onClick={() => advanced()} disabled={busy}>
              {config.provider === "openai-compatible"
                ? tx("Configure compatible server")
                : tx("Compatible server and advanced options")}
            </Button>
          </div>
        )}
        {page === "review" && config && status && (
          <div className="mt-2 grid w-full gap-3 rounded-lg bg-muted p-4 text-left text-sm">
            <div>
              <p className="font-medium">
                {tx("Vision model")} · {config.model}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {tx(
                  "The planner receives your screen, request and control names. Audio stays on this Mac.",
                )}
              </p>
            </div>
            <label className="flex flex-wrap items-center justify-between gap-2 font-medium">
              {tx("Action checks")}
              <select
                className="min-w-0 max-w-full rounded-md border bg-background px-2 py-1.5 text-sm font-normal"
                value={config.decider}
                disabled={busy}
                onChange={(event) => {
                  const decider = LIVE_AGENT_DECIDERS.find((value) => value === event.target.value);
                  if (!decider || decider === config.decider) return;
                  void run(async () => {
                    await read({ decider });
                  });
                }}
              >
                <option value="planner">{tx("Same as vision model")}</option>
                <option value="openai-decisions">{tx("OpenAI Decisions")}</option>
                <option value="jev">Jev</option>
                <option value="off">{tx("Built-in rules only")}</option>
              </select>
            </label>
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {config.decider === "planner"
                ? tx("{model} checks proposed actions using the same connection.", {
                    model: config.model,
                  })
                : config.decider === "openai-decisions"
                  ? config.hasDecisionsKey
                    ? tx("{model} uses the separate OpenAI key saved for checks.", {
                        model: OPENAI_DECISIONS_MODEL,
                      })
                    : config.provider === "openai" && config.hasKey
                      ? tx("{model} uses your vision model’s OpenAI key.", {
                          model: OPENAI_DECISIONS_MODEL,
                        })
                      : tx("{model} needs an OpenAI key for checks.", {
                          model: OPENAI_DECISIONS_MODEL,
                        })
                  : config.decider === "jev"
                    ? tx(
                        "Jev uses the provider and key saved on this Mac in Models › Tracks › Advanced.",
                      )
                    : tx("No model receives action checks. Built-in rules still apply.")}
              {config.decider !== "off" &&
                " " +
                  tx(
                    "The checker receives your request, the action and its target. API charges may apply.",
                  )}
            </p>
            {(config.decider === "jev" || config.decider === "openai-decisions") && (
              <Button
                size="sm"
                variant="link"
                className="justify-self-start"
                disabled={busy}
                onClick={() => advanced(config.decider === "jev" ? "jev" : undefined)}
              >
                {config.decider === "jev" ? tx("Configure Jev") : tx("Manage OpenAI key")}
              </Button>
            )}
            {!ready && status.reason && (
              <p role="alert">{statusReasonText(status.reason, config.decider, tx)}</p>
            )}
            <p className="font-medium">
              {tx("Recipients")} · {status.recipients.join(", ") || tx("This Mac only")}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {config.speak
                ? tx("Spoken replies use your Mac voice.")
                : tx("Replies appear on screen. Speech is off.")}
            </p>
          </div>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive-foreground">
            {error}
          </p>
        )}
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 p-5 pt-7">
        {page === "welcome" ? (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => void leavePractice(() => void run(() => begin(true)))}
          >
            <Volume2Icon />
            {tx("Voice options")}
          </Button>
        ) : (
          <Button
            disabled={busy}
            variant="ghost"
            onClick={() =>
              void leavePractice(() =>
                go(
                  page === "access" || page === "voice" || page === "shortcut"
                    ? "welcome"
                    : page === "review" && models
                      ? "model"
                      : "shortcut",
                ),
              )
            }
          >
            <ChevronLeftIcon />
            {tx("Back")}
          </Button>
        )}
        {page === "welcome" && (
          <Button
            disabled={busy}
            onClick={() =>
              void leavePractice(
                () =>
                  void run(async () => {
                    if (!config) {
                      await read();
                      return;
                    }
                    await begin(false);
                  }),
              )
            }
          >
            {!config && error ? tx("Retry") : config?.enabled ? tx("Continue") : tx("Enable Hands")}
          </Button>
        )}
        {page === "access" && !report?.ready && checkAgain}
        {page === "shortcut" && (
          <Button disabled={busy} onClick={() => go(canReview ? "review" : "model")}>
            {tx("Continue")}
          </Button>
        )}
        {page === "model" && config?.provider === "openai" && (
          <Button disabled={busy || !models?.includes(model)} onClick={() => void run(choose)}>
            {tx("Continue")}
          </Button>
        )}
        {page === "review" && (
          <Button
            disabled={busy || !ready || !report?.ready || !status?.recipients.length}
            onClick={() => void run(launch)}
          >
            {consent ? tx("Start Hands") : tx("Agree and start")}
          </Button>
        )}
      </div>
    </>
  );
}
